/**
 * Ephemeral, isolated test session for `lt dev test`.
 *
 * Brings up a SECOND, fully separate stack (own URLs, own internal ports,
 * own Caddy block, own database) that runs PARALLEL to — and never touches —
 * the developer's `lt dev up` session. Used to run the Playwright E2E suite
 * against a dedicated database so a developer can keep working in their own
 * environment while tests run, and so a test run never pollutes dev data. That
 * database outlives the run — the CLI never drops it — so the API is migrated
 * before it starts, like every other environment (DEV-3289).
 *
 * Topology (for slug `acme`):
 *   - dev session  : acme.localhost / api.acme.localhost   → db `<…>-local`
 *   - test session : acme-test.localhost / api.acme-test.… → db `<…>-test`
 *
 * Both halves run BUILT for speed + prod-fidelity: the API COMPILED (from `dist`,
 * because ts-node intermittently dies mid-run) and the App as the production Nitro
 * output (`nuxt build` → `node .output/server/index.mjs`, no Vite cold-compile).
 * Each falls back to its dev runner (`pnpm start` / `pnpm dev`) when no build
 * output is found. The API's runtime follows the project (`resolveApiRuntime`):
 * a Bun-built bundle is started with `bun`, everything else with `node`.
 *
 * bringUp waits for BOTH halves to answer and THROWS when one never does, so the
 * suite can never run against a dead stack (DEV-3208) — see `isStackServing` for
 * what counts as answering.
 *
 * Lifecycle: `bringUpTestSession` → run Playwright → `tearDownTestSession`.
 * Teardown is idempotent and residue-free (processes, Caddy block, env bridge,
 * session file, registry entry), so a stale session is always safely reclaimed.
 */

import { existsSync, readdirSync, rmSync } from 'fs';
import { cpus, totalmem } from 'os';
import { join } from 'path';

import { reloadCaddy, removeProjectBlock, upsertProjectBlock } from './caddy';
import {
  applyPendingMigrations,
  applyTestSeed,
  findCompiledEntry,
  hasTestSeedScript,
  resolveApiRuntime,
  TEST_SEED_SCRIPT,
} from './dev-api-launch';
import { buildDevEnv, internalUrl } from './dev-env';
import { clearEnvBridge, writeEnvBridge } from './dev-env-bridge';
import { buildTestIdentity, DevIdentity } from './dev-identity';
import { type PackageManagerCommand, pickPackageManager } from './dev-package-manager';
import { addToGitignore, autoPatch } from './dev-patches';
import {
  dropStalePids,
  groupRunsInside,
  isProcessTreeAlive,
  nestedCheckout,
  probePorts,
  processCwd,
  processOrigin,
  type ProcessOrigin,
  projectRootSpellings,
  runChildInherit,
  runChildToFile,
  spawnDetached,
  terminateProcessGroup,
  waitForHttp,
} from './dev-process';
import { deriveDbName, deriveTestDbName, DevProjectLayout } from './dev-project';
import { describeSqlFailure, ensureSqlDatabase, planStackDatabases, sqlDriverLabel } from './dev-sql';
import {
  createOutcomeDir,
  formatTestCounts,
  mergeTestOutcomes,
  outcomeReporterEnv,
  readTestOutcome,
  removeOutcomeDir,
  type TestOutcome,
} from './dev-test-outcome';
import { mainCheckoutApiDir } from './dev-ticket';
import { detectFrontendKind } from './frontend-kind';
import { isWindows, spawnCmdSync } from './platform';
import { isPathInside } from './safe-paths';

/** Per-bring-up options. `shardIndex` selects an isolated shard stack; `skipBuild` reuses an existing build. */
export interface BringUpOptions {
  /** Override the dev DB the test DB is derived from (per-ticket isolation). */
  devDbName?: string;
  shardIndex?: number;
  skipBuild?: boolean;
  /** The stack belongs to a worktree without a ticket: its registry entry is marked for `lt dev prune` (DEV-4564). */
  worktree?: boolean;
}

/** Injection points for {@link missingChromiumLibraries}. */
export interface ChromiumLibraryDeps {
  exists?: (path: string) => boolean;
  platform?: NodeJS.Platform;
  readdir?: (dir: string) => string[];
  /** Runs a program without a shell; `stdout` only. */
  run?: (command: string, args: readonly string[], cwd: string) => { status: null | number; stdout: string };
}

/** Inputs of {@link startTestApi}. */
export interface StartTestApiOptions {
  apiDir: string;
  /** The API process env. The migration runs with it too, which is what makes both reach the same DB. */
  apiEnv: NodeJS.ProcessEnv;
  /** The test DB — named in the abort when its migration fails. */
  dbName: string;
  log: TestSessionLogger;
  /** Log file the detached API writes to. */
  logFile: string;
  /** Reuse the existing build (sibling shards). */
  skipBuild?: boolean;
}
import {
  allocateInternalPort,
  clearSession,
  type DevSessionState,
  isPidAlive,
  loadRegistry,
  loadSession,
  type ProjectsRegistryEntry,
  saveRegistry,
  saveSession,
  startTimeToRecord,
  takenInternalPorts,
  TEST_SESSION_FILE,
  withRegistryLock,
} from './dev-state';

/** What `bringUpTestSession` does about a test port that something already listens on. */
export type TestPortClaim =
  { command: string; cwd: string; kind: 'reclaim'; pid: number; port: number } | { kind: 'refuse'; message: string };

/** Result of a successful bring-up. */
export interface TestSessionContext {
  /**
   * Absolute path to THIS stack's API log (`<root>/.lt-dev/api.test[.<i>].log`),
   * or undefined for an app-only project. Exported to the Playwright child as
   * `NEST_SERVER_LOG` so the auth E2E specs read the email-verification token
   * from the correct isolated log — the spec's own upward-search only knows the
   * unsharded `api.test.log`, never the per-shard `api.test.<i>.log`.
   */
  apiLogPath?: string;
  apiUrl: string;
  /** The App-process env (URLs, CA, flags) — pass this (plus MONGO_URI) to the Playwright child. */
  appEnv: NodeJS.ProcessEnv;
  appUrl: string;
  dbName: string;
  pids: { api?: number; app?: number };
  testIdentity: DevIdentity;
}

/** Minimal logger so this module integrates with the gluegun print toolbox. */
export interface TestSessionLogger {
  dim: (msg: string) => string;
  info: (msg: string) => void;
  warn: (msg: string) => void;
}

/**
 * The Chromium binaries inside one Playwright install location: `chrome` of a full build and
 * `chrome-headless-shell` of the headless shell, in whichever `chrome*` folder the build unpacked
 * to (`chrome-linux64`, `chrome-linux-arm64`, `chrome-headless-shell-linux64`, the older
 * `chrome-linux`, …).
 * @param dir - An install location (`playwrightInstallLocations`)
 * @param deps - Injection points (tests)
 */
export function chromiumExecutables(dir: string, deps: ChromiumLibraryDeps = {}): string[] {
  const exists = deps.exists ?? existsSync;
  let entries: string[];
  try {
    entries = (deps.readdir ?? ((d: string) => readdirSync(d)))(dir);
  } catch {
    return [];
  }
  return entries
    .filter((entry) => entry.startsWith('chrome'))
    .flatMap((entry) => ['chrome', 'chrome-headless-shell'].map((bin) => join(dir, entry, bin)))
    .filter((path) => exists(path));
}

/**
 * Make sure the Playwright browser build the app's OWN playwright version needs
 * is installed. A freshly created (or freshly updated) project ships a
 * playwright.config, but the per-version browser build
 * (`chromium_headless_shell-<rev>`) may be missing from the machine cache —
 * every spec then fails with "Executable doesn't exist" (observed: 16/16
 * failures on a brand-new project, easily misread as a broken stack).
 * `playwright install chromium` is idempotent and returns in about a second
 * when the build is already cached, so running it up front costs nothing and
 * removes a whole class of first-run failures. Best-effort: if the install
 * fails (offline), the suite still runs and Playwright's own error explains it.
 *
 * On Linux the browser also needs system libraries that no download brings
 * (Ubuntu Server, WSL: 46 of 59 specs failed on `libglib-2.0.so.0`, with no word
 * about the cause). Playwright's own warning for that never fires for Chrome for
 * Testing builds ({@link missingChromiumLibraries}), so `ldd` on the installed
 * binaries decides, and the warning is turned into the one command that installs
 * them ({@link playwrightHostDepsCommand}).
 */
export function ensurePlaywrightBrowsers(
  appDir: string,
  pm: PackageManagerCommand,
  logInfo?: (message: string) => void,
  logWarning?: (message: string) => void,
  deps: {
    /** Runs `playwright install chromium` (tests). */
    install?: (bin: string, args: string[], cwd: string) => { error?: Error; status: null | number; stderr?: string };
    /** {@link missingChromiumLibraries} (tests). */
    missing?: (appDir: string, pm: PackageManagerCommand) => string[];
  } = {},
): void {
  const note = (): void => {
    logInfo?.('playwright install chromium failed — continuing (the suite reports missing browsers itself).');
  };
  try {
    const args = pm.exec('playwright', ['install', 'chromium']);
    // `spawnCmdSync` (spawnSync) does NOT throw on a non-zero exit, unlike the
    // `execFileSync` this replaced — so the status is checked explicitly.
    // Without it the failure would be silent and the suite would die later on a
    // missing browser, which reads as a broken spec rather than a missing install.
    const result = (
      deps.install ??
      ((bin, argv, cwd) => spawnCmdSync(bin, argv, { cwd, stdio: ['ignore', 'ignore', 'pipe'], timeout: 300_000 }))
    )(pm.bin, args, appDir);
    if (result.error || result.status !== 0) {
      note();
      return;
    }
    const missing = (deps.missing ?? missingChromiumLibraries)(appDir, pm);
    if (missing.length > 0 || playwrightHostDepsMissing(result.stderr)) {
      const names =
        missing.length > 3 ? `${missing.slice(0, 3).join(', ')} and ${missing.length - 3} more` : missing.join(', ');
      const warn = logWarning ?? logInfo;
      warn?.(
        `Chromium cannot start here: system libraries it needs are missing${names ? ` (${names})` : ''}, so every browser spec would fail.`,
      );
      warn?.(`  Install them once: ${playwrightHostDepsCommand(pm)}`);
    }
  } catch {
    note();
  }
}

/**
 * The libraries `ldd` reports as `not found` (glibc's format: `\tlibglib-2.0.so.0 => not found`,
 * a library may appear twice; `ldd` still exits 0).
 * @param stdout - Output of `ldd <binary>`
 */
export function lddMissingLibraries(stdout: string): string[] {
  const missing = new Set<string>();
  for (const line of stdout.split('\n')) {
    const match = line.match(/^\s*(\S+)\s+=>\s+not found\s*$/);
    if (match) missing.add(match[1]);
  }
  return [...missing];
}

/**
 * Linux: the system libraries the installed Chromium builds cannot load, from `ldd` on each.
 *
 * Playwright's own check after `playwright install` misses them: playwright-core 1.64.1 looks
 * for the binaries in `chrome-linux/`, but Chrome for Testing unpacks to `chrome-linux64/` or
 * `chrome-linux-arm64/`. The check finds nothing, passes, and writes a marker that skips it for
 * 30 days (measured on Ubuntu 24.04: stderr empty, exit 0, then 46 specs failed on
 * `libglib-2.0.so.0`). The install locations come from `playwright install --dry-run chromium`,
 * which honours `PLAYWRIGHT_BROWSERS_PATH`.
 * @param appDir - The app project (its Playwright decides the build)
 * @param pm - The app's package manager
 * @param deps - Injection points (tests)
 * @returns The missing libraries in `ldd`'s order, i.e. the one Chromium fails on first (`libglib-2.0.so.0`
 *   on a bare Ubuntu) leads; never sorted: by code point `libX*` came first and buried it in "and N more".
 *   Empty when none, not Linux, or nothing could be checked
 */
export function missingChromiumLibraries(
  appDir: string,
  pm: PackageManagerCommand,
  deps: ChromiumLibraryDeps = {},
): string[] {
  if ((deps.platform ?? process.platform) !== 'linux') return [];
  const run =
    deps.run ??
    ((command: string, args: readonly string[], cwd: string) => {
      const result = spawnCmdSync(command, args, { cwd, stdio: ['ignore', 'pipe', 'ignore'], timeout: 60_000 });
      return { status: result.status, stdout: result.stdout ?? '' };
    });
  const dryRun = run(pm.bin, pm.exec('playwright', ['install', '--dry-run', 'chromium']), appDir);
  if (dryRun.status !== 0) return [];
  const missing = new Set<string>();
  for (const dir of playwrightInstallLocations(dryRun.stdout)) {
    for (const binary of chromiumExecutables(dir, deps)) {
      lddMissingLibraries(run('ldd', [binary], appDir).stdout).forEach((lib) => missing.add(lib));
    }
  }
  return [...missing];
}

/**
 * The command that installs the browser's system libraries on Linux (`playwright install-deps`,
 * which runs apt-get). `env PATH=…` keeps the user's PATH under sudo, where a Node from fnm/nvm
 * and its package manager are otherwise not found.
 * @param pm - The app's package manager
 */
export function playwrightHostDepsCommand(pm: PackageManagerCommand): string {
  return `sudo env "PATH=$PATH" ${[pm.bin, ...pm.exec('playwright', ['install-deps', 'chromium'])].join(' ')}`;
}

/**
 * Whether `playwright install` reported missing system libraries ("Playwright Host validation
 * warning … Host system is missing dependencies to run browsers", playwright-core 1.64).
 * @param stderr - stderr of `playwright install`
 */
export function playwrightHostDepsMissing(stderr: null | string | undefined): boolean {
  return Boolean(stderr && /Host system is missing dependencies to run browsers/i.test(stderr));
}

/**
 * The install locations `playwright install --dry-run` prints (`  Install location:    <dir>`).
 * @param stdout - Its output
 */
export function playwrightInstallLocations(stdout: string): string[] {
  return stdout
    .split('\n')
    .map((line) => line.match(/^\s*Install location:\s+(.+?)\s*$/)?.[1])
    .filter((dir): dir is string => Boolean(dir) && dir !== '<system>');
}

const TEST_API_LOG = 'api.test.log';
const TEST_APP_LOG = 'app.test.log';
const TEST_BRIDGE_FILE = '.env.test';
/** Internal port band for the test stack — distinct from the dev band (4000+). */
const TEST_PORT_BASE = 4500;

/**
 * What `lt dev down` and the test teardown report for a recorded pid that exited while a group
 * of that id still runs elsewhere (`groupRunsInside`): left running, never stopped (DEV-3153).
 */
export const FOREIGN_GROUP_NOTE =
  'already dead; its process group id now belongs to processes outside this project, left running';

/**
 * Throwaway initial-admin credentials for the isolated `lt dev test` database.
 *
 * The nest-server core auto-parses these `NSC__…` vars into
 * `systemSetup.initialAdmin.*` and seeds the admin ONCE on an empty DB (it never
 * overwrites an existing admin), so a set-up system exists before the suite runs.
 * A fresh template project's standard auth E2E specs assume such a system — they
 * do no self-setup — so without this they fail LOCALLY on a test DB that has no
 * users yet (its first run, or after a global-setup reset it).
 * These are the exact values the lt-monorepo template CI uses
 * (`.gitlab-ci.yml` / `.github/workflows/test.yml`), keeping CI ↔ local parity.
 *
 * Injected ONLY into the `lt dev test` API process (its DB is the dedicated
 * `<…>-test` one), NEVER into `lt dev up` — no surprise admin in the dev DB.
 */
export const TEST_INITIAL_ADMIN_ENV: NodeJS.ProcessEnv = {
  NSC__SYSTEM_SETUP__INITIAL_ADMIN__EMAIL: 'ci-admin@test.com',
  NSC__SYSTEM_SETUP__INITIAL_ADMIN__NAME: 'CI Admin',
  NSC__SYSTEM_SETUP__INITIAL_ADMIN__PASSWORD: 'CiThrowawayAdmin123!',
};

/**
 * The Nuxt build directory the test stack's app process uses — never the one
 * `nuxt dev` / the IDE write (`.nuxt`), never the check chain's (`.nuxt-check`).
 *
 * `@nuxt/cli` takes its lock ON the build directory
 * (`acquireLock(nuxt.options.buildDir)`), so sharing it does not merely
 * interleave writes — it makes the second command ABORT: a `lt dev test` next to
 * a parked `lt dev up` died with "Another Nuxt dev is already running", the test
 * app never started, and every spec then failed on a missing selector. That
 * reads like broken specs while being pure infrastructure, which is what made it
 * expensive to diagnose. A directory of its own frees the lock and the writes in
 * one move.
 *
 * Projects whose `nuxt.config.ts` does not (yet) read `NUXT_BUILD_DIR` simply
 * ignore it, so this needs no per-project case distinction.
 */
export const TEST_NUXT_BUILD_DIR = '.nuxt-test';

/**
 * The Nitro OUTPUT directory the test stack builds into (DEV-2724).
 *
 * A second axis from `TEST_NUXT_BUILD_DIR`, not a duplicate of it: `buildDir`
 * and Nitro's `output.dir` are unrelated knobs, so isolating the former left
 * `.output/` shared. That matters here more than anywhere else, because this
 * stack does not run `nuxt dev` — it serves the production bundle, rebuilding on
 * every run, and therefore overwrites the tree a local `pnpm run build` (or a
 * server started from it) is using.
 *
 * NEITHER variable is framework-native — verified against `@nuxt/schema` 4.4.8,
 * `nitropack` 2.13.4 and `c12`: none of them reads `NUXT_BUILD_DIR` or
 * `NITRO_OUTPUT_DIR`. Both levers are opened by the project's own
 * `nuxt.config.ts` (`buildDir: process.env.NUXT_BUILD_DIR || '.nuxt'`,
 * `nitro.output.dir: process.env.NITRO_OUTPUT_DIR || '.output'`); nuxt-base-starter
 * ≥ 2.16.0 ships both. Do NOT write "unlike NUXT_BUILD_DIR, …" here: that
 * asymmetric contrast silently promotes one of them to a framework feature and
 * makes readers forward only the other, which reintroduces the collision this
 * whole mechanism exists to prevent.
 *
 * Projects that forward neither simply keep building into `.nuxt` / `.output`,
 * which is why `testAppEntryCandidates()` still looks there.
 */
export const TEST_NITRO_OUTPUT_DIR = '.output-test';

/**
 * Heuristic for the default local shard count (`--shard auto` / bare `--shard`).
 *
 * Unlike CI — where each shard gets its OWN container (CPU + RAM), so N is just
 * the runner-matrix width — local shards all share ONE machine: every shard runs
 * a built Nuxt/Nitro server + headless Chromium + a compiled API, which together
 * peak at ~2 PERFORMANCE cores during SSR render. The catch is headroom: once the
 * shards' peak demand reaches the perf-core count there is nothing left for the
 * OS / mongod / orchestrator, SSR slows 2-3x, and timing-sensitive navigations
 * FAIL no matter how generous their timeout (true over-subscription).
 *
 * Measured on an M2 Max (8 perf + 4 eff cores, 12 logical) on a heavy built-SSR
 * suite: N=2 → 7.4 min, 0 failures (stable); N=3 → 8.7 min, flaky; N=4 → 6-10 min
 * (high variance), flaky. So the stable optimum is ~perfCores/4 — half the perf
 * cores busy, half free as headroom. On Apple silicon ~2/3 of logical cores are
 * perf cores, so `logical/6 ≈ perfCores/4`. This default deliberately FAVOURS a
 * green, repeatable run over the fastest-on-paper N. Cap by RAM (~4 GB/shard),
 * clamp to [2, 8].
 *
 * A LIGHTER suite (no built SSR, fast tests) or a bigger box can take more —
 * override with an explicit `--shard N`. Always measure N vs N±1 (wall-clock AND
 * flakes) to tune. Higher N also needs generous navigation timeouts under load
 * (see the project's shard-aware `LT_DEV_TEST_SHARDS` timeout handling).
 */
export function autoShardCount(): number {
  const logical = cpus().length || 4;
  const byCpu = Math.floor(logical / 6);
  const byRam = Math.floor(totalmem() / 1024 ** 3 / 4);
  return Math.max(2, Math.min(byCpu, byRam, 8));
}

/**
 * Bring up the isolated test stack. Tears down any stale test session first,
 * so this is safe to call even if a previous run crashed.
 */
export async function bringUpTestSession(
  layout: DevProjectLayout,
  baseIdentity: DevIdentity,
  log: TestSessionLogger,
  opts: BringUpOptions = {},
): Promise<TestSessionContext> {
  const { devDbName, shardIndex, skipBuild, worktree } = opts;
  const names = testStackNames(shardIndex);
  const { dbName, testIdentity } = resolveTestSession(layout, baseIdentity, shardIndex, devDbName);

  // Always start from a clean slate — reclaim a stale/crashed test session.
  await tearDownTestSession(layout, baseIdentity, log, { shardIndex, silent: true });

  // A sibling shard serves shard 1's App build. Decide that it exists before anything is
  // reserved or started: an abort after the API start left that API, its registry port and
  // its Caddy block behind with no session file to find them by, and the next sharded run
  // then failed on the occupied port.
  if (skipBuild && layout.appDir && !findTestAppEntry(layout.appDir)) {
    throw new Error(siblingBuildMissingMessage(shardIndex, layout.appDir));
  }

  // Self-heal legacy hardcoded ports BEFORE the build below — the test API runs
  // COMPILED (`node dist/...`), so config.env.ts must already honour the injected
  // `PORT` or the compiled bundle binds 3000 and misses Caddy. Belt-and-suspenders
  // for a project that never ran `lt dev up` first; idempotent and only ever
  // touches the three configs (never CLAUDE.md), so it is ticket-safe. Mirrors the
  // self-heal in `lt dev up` (see commands/dev/up.ts).
  {
    const filesToPatch: string[] = [];
    if (layout.apiDir) {
      const apiCfg = join(layout.apiDir, 'src', 'config.env.ts');
      if (existsSync(apiCfg)) filesToPatch.push(apiCfg);
    }
    if (layout.appDir) {
      for (const rel of ['nuxt.config.ts', 'playwright.config.ts']) {
        const f = join(layout.appDir, rel);
        if (existsSync(f)) filesToPatch.push(f);
      }
    }
    for (const r of filesToPatch.map((f) => autoPatch(f))) {
      if (r.patched) log.info(`patched ${r.replacements}× in ${r.file} (env-aware ports for lt dev test)`);
    }
  }

  // A project on PostgreSQL / MySQL / MariaDB gets this stack's own SQL database, created when
  // missing. Where that is impossible the run is REFUSED rather than pointed at the configured
  // database: an E2E suite against the developer's data is what this stack exists to prevent.
  const databases = planStackDatabases({
    apiDir: layout.apiDir,
    baseEnv: process.env,
    dbName,
    keepConfiguredSqlDb: false,
    mainApiDir: mainCheckoutApiDir(layout),
  });
  if (databases.sqlProblem) {
    throw new Error(`the test stack needs its own SQL database and cannot get one: ${databases.sqlProblem}.`);
  }
  if (databases.sql) {
    const ensured = ensureSqlDatabase(databases.sql, [layout.apiDir, layout.root]);
    if (ensured.failure) {
      throw new Error(
        `SQL database "${databases.sql.name}" is not available: ${describeSqlFailure(ensured.failure, databases.sql)}`,
      );
    }
    if (ensured.created) log.info(`created ${sqlDriverLabel(databases.sql.driver)} database "${databases.sql.name}"`);
    if (ensured.warning) log.info(ensured.warning);
  }

  // Allocate internal ports AND reserve them in the registry ATOMICALLY, under a
  // cross-process lock — so two parallel `lt dev test` runs (different ticket
  // worktrees) can never read the registry, pick the same free ports, and both
  // try to bind them during the long build window (the port-allocation race).
  // The lock is held ONLY for this section, which is fast unless a leftover has to
  // be stopped first (bounded at about 4 s); the build below runs unlocked + fully
  // in parallel. Allocation avoids every other registry entry (dev session +
  // sibling shards); a port that something listens on anyway is probed below.
  let apiPort: number | undefined;
  let appPort: number | undefined;
  await withRegistryLock(async () => {
    const reg = loadRegistry();
    const taken = takenInternalPorts(reg, testIdentity.slug);
    apiPort = layout.apiDir ? allocateInternalPort(TEST_PORT_BASE, taken) : undefined;
    if (apiPort) taken.add(apiPort);
    appPort = layout.appDir ? allocateInternalPort(TEST_PORT_BASE, taken) : undefined;

    // A port something already listens on is either a leftover of an earlier run of this
    // project, which is stopped, or a refusal naming its owner (DEV-3153).
    const portsToCheck = [apiPort, appPort].filter((p): p is number => typeof p === 'number');
    const probe = await probePorts(portsToCheck);
    for (const port of portsToCheck) {
      if (probe.bound.has(port)) await reclaimTestPort(port, probe.owners.get(port), layout.root, log);
    }

    // Reserve immediately (still under the lock) so a concurrent run sees these
    // ports as taken. PIDs are written to the session file after spawn, below.
    const subdomainMap: Record<string, string> = {};
    for (const [k, v] of Object.entries(testIdentity.subdomains)) subdomainMap[k] = v.hostname;
    reg.projects[testIdentity.slug] = {
      dbName,
      // Recorded for a project on SQL only (see `ProjectsRegistryEntry.dbUrls`).
      ...(databases.sql ? { dbUrls: databases.displayUrls } : {}),
      internalPorts: { api: apiPort, app: appPort },
      lastUsedAt: new Date().toISOString(),
      path: layout.root,
      subdomains: subdomainMap,
      ...(worktree ? { worktree: true as const } : {}),
    };
    saveRegistry(reg);
  });

  // Caddy block for the test URLs (slug-keyed → no cross-stack conflict; safe
  // outside the lock).
  const routes = [];
  if (testIdentity.subdomains.api && apiPort)
    routes.push({ hostname: testIdentity.subdomains.api.hostname, upstreamPort: apiPort });
  if (testIdentity.subdomains.app && appPort)
    routes.push({ hostname: testIdentity.subdomains.app.hostname, upstreamPort: appPort });
  if (routes.length === 0) throw new Error('test session has no subdomains to expose (need an app project).');
  upsertProjectBlock(testIdentity.slug, routes);
  const reload = await reloadCaddy();
  if (!reload.ok) throw new Error(`caddy reload failed:\n${reload.stderr}`);

  const apiUrl = testIdentity.subdomains.api ? `https://${testIdentity.subdomains.api.hostname}` : '';
  const appUrl = testIdentity.subdomains.app ? `https://${testIdentity.subdomains.app.hostname}` : '';

  log.info('');
  log.info(`Starting isolated test stack "${testIdentity.slug}"`);
  if (appUrl) log.info(`  app: ${appUrl}  →  127.0.0.1:${appPort}`);
  if (apiUrl) log.info(`  api: ${apiUrl}  →  127.0.0.1:${apiPort}`);
  // No claim about resetting here: the CLI never drops this DB, and whether a
  // project's global-setup does is the project's business. The claim used to be
  // printed unconditionally and sent a diagnosis looking for a reset that never
  // happened instead of at the un-migrated DB (DEV-3289).
  databases.displayUrls.forEach((url) => log.info(`  db:  ${url}`));
  log.info('');

  const devEnv = buildDevEnv({
    apiInternalPort: apiPort ?? 0,
    // The built server this stack runs reads no `.env` at all, so a key the project set
    // there has to be forwarded explicitly — that is the whole reason this argument exists.
    appDir: layout.appDir,
    appInternalPort: appPort ?? 0,
    baseEnv: process.env,
    databases,
    dbName,
    identity: testIdentity,
  });

  // Every app process below — the build, the built server, and the dev-server
  // fallback — runs with THIS env, so the test stack never touches the build dir
  // `nuxt dev` and the IDE use. Declared out here because the session context
  // hands it to the Playwright child as well.
  const appEnv = buildTestAppEnv(devEnv.app.env);

  const pids: { api?: number; app?: number } = {};
  // When each one started: what lets a later teardown tell it from a process that got its pid since.
  const pidStarts: NonNullable<DevSessionState['pidStarts']> = {};

  // --- API: compiled (`node dist`) for stability, migrated first; falls back to
  // the project's own start script (see `startTestApi`). ---
  if (layout.apiDir && apiPort) {
    // Seed a throwaway initial admin into the isolated test DB so the standard
    // auth E2E specs run against a set-up system — locally exactly like the
    // lt-monorepo template CI. Defaults first so an explicitly inherited
    // `NSC__…INITIAL_ADMIN__…` still wins (deliberate override respected). Only
    // reached from `lt dev test` — `lt dev up` never calls bringUpTestSession.
    const apiEnv = { ...TEST_INITIAL_ADMIN_ENV, ...devEnv.api.env, NODE_ENV: 'local' };
    const apiSpawn = await startTestApi({
      apiDir: layout.apiDir,
      apiEnv,
      dbName,
      log,
      logFile: join(layout.root, '.lt-dev', names.apiLog),
      skipBuild,
    });
    if (apiSpawn) {
      pids.api = apiSpawn.pid;
      pidStarts.api = startTimeToRecord(apiSpawn.pid);
      // Recorded the moment it runs (DEV-3153). The App build below takes minutes, and a
      // Ctrl-C, a failed build or the late abort in that window ends the run through a
      // teardown that finds the stack by this file alone. Written only after the App had
      // started, the API outlived every such run, kept its port, and the next run failed
      // with "test internal port … already in use".
      saveSession(layout.root, { pids, pidStarts, startedAt: new Date().toISOString() }, names.sessionFile);
    }
  }

  // --- App: BUILT (`nuxt build` → `node .output/server/index.mjs`) for speed +
  // prod-fidelity; fall back to the Nuxt dev server when no build output exists.
  // The built server has no Vite cold-compile (which dominates a dev-mode suite
  // — ~84% of runtime) and runs the SAME production bundle a deployment ships.
  // buildDevEnv sets NUXT_PUBLIC_API_PROXY=false, so the built app talks
  // cross-origin to the test API exactly like prod (the injected session cookie
  // must be a cross-subdomain DOMAIN cookie — see the project's parseCookieHeader).
  // Rebuilt every run so the suite never hits stale code (no build-skip / reuse).
  // `appEnv` pins NUXT_BUILD_DIR to its own dir, which is what lets this run next
  // to a parked `lt dev up` at all: the Nuxt lock sits on the build dir, so the
  // build below used to abort outright against a running dev server (DEV-2715).
  // The fallback needs it just as much — that path IS a second `nuxt dev`.
  // It also pins NITRO_OUTPUT_DIR (DEV-2724), so the rebuild below stops
  // overwriting the `.output/` a local `pnpm run build` is serving — and the
  // entry lookup moves with it, or the spawn would find nothing and drop to the
  // slow `pnpm dev` fallback. ---
  if (layout.appDir && appPort) {
    // The isolated build trees are new names this CLI invented, so a project
    // whose `.gitignore` predates the starter's `.nuxt-*` / `.output-*` globs
    // leaves them UNTRACKED — a `git add -A` away from committing a Nitro
    // bundle (which inlines runtimeConfig defaults), and enough to make
    // `lt ticket stop` see uncommitted work. Idempotent, like every other
    // `addToGitignore` call.
    for (const glob of testBuildIgnoreGlobs(layout.appDir)) addToGitignore(layout.appDir, glob);

    const appPm = pickPackageManager(layout.appDir);
    let appBuild: null | number = 0;
    if (!skipBuild) {
      log.info(log.dim('Building App (nuxt build, for speed + prod-fidelity) …'));
      appBuild = await runChildInherit(appPm.bin, appPm.runScript('build'), {
        cwd: layout.appDir,
        env: appEnv,
      });
    }
    const appEntry = findTestAppEntry(layout.appDir);
    const plan = testAppStartPlan({ appBuild, appEntry, skipBuild });
    if (plan === 'abort') {
      // Checked at the start already; the entry vanished in between. The session file names
      // the API since its start, so the teardown that follows the error finds and stops it.
      throw new Error(siblingBuildMissingMessage(shardIndex, layout.appDir));
    }
    let appSpawn: ReturnType<typeof spawnDetached>;
    if (plan === 'built') {
      appSpawn = spawnDetached('node', [appEntry], {
        cwd: layout.appDir,
        env: appEnv,
        logFile: join(layout.root, '.lt-dev', names.appLog),
      });
    } else {
      log.warn(`built app not available — falling back to \`${appPm.bin} dev\` (slower: cold-compiles routes).`);
      appSpawn = spawnDetached(appPm.bin, appPm.runScript('dev'), {
        cwd: layout.appDir,
        env: appEnv,
        logFile: join(layout.root, '.lt-dev', names.appLog),
      });
    }
    if (appSpawn) {
      pids.app = appSpawn.pid;
      pidStarts.app = startTimeToRecord(appSpawn.pid);
    }
  }

  // Persist the session with both PIDs (the API's alone was recorded at its start). The
  // registry entry (ports) was already reserved BEFORE the build, above, to avoid a
  // concurrent-allocation race between parallel ticket test runs.
  saveSession(layout.root, { pids, pidStarts, startedAt: new Date().toISOString() }, names.sessionFile);

  // ENV bridge for external tooling (kept separate from the dev `.env`).
  writeEnvBridge(layout.root, devEnv, dbName, names.bridgeFile);

  // THIS stack's log paths. Resolved BEFORE the readiness waits below, because
  // the abort messages point at them: the log is the only place a crash-on-boot
  // is recorded, and an abort that withholds it just relocates the guesswork.
  // `apiLogPath` is also handed to the caller so the auth E2E specs (via
  // NEST_SERVER_LOG) read the exact isolated log — correct per shard.
  const apiLogPath = layout.apiDir ? join(layout.root, '.lt-dev', names.apiLog) : undefined;
  const appLogPath = layout.appDir ? join(layout.root, '.lt-dev', names.appLog) : undefined;

  // Both waits below ABORT rather than warn (DEV-3208). A warning let Playwright
  // run the whole suite against a dead stack: every data-dependent spec passed
  // trivially or skipped, so a run that verified NOTHING was indistinguishable
  // from one that verified everything — worse than a red run, because nobody
  // goes looking. `isStackServing` decides what counts as up, and the liveness
  // guard turns a crash-on-boot into an abort in the same 300ms it took to
  // happen, instead of after the full timeout.
  //
  // `gone` is deliberately true for an ABSENT pid too: reaching here means the
  // spawn was attempted, so no pid means it failed outright and there is nothing
  // left to wait for. Being wrong here costs nothing — the timeout still bounds
  // the wait, so this only ever makes the abort arrive sooner.
  const gone = (pid?: number) => pid === undefined || !isPidAlive(pid);

  // The probes go to the LOOPBACK address, not the public name: this is Node
  // asking, and on Windows `*.localhost` does not resolve for Node at all — the
  // waits would time out against a stack that is up, and `bringUpTestSession`
  // aborts before Playwright ever starts. Probing the port directly also measures
  // the component rather than the proxy, which is the better question here.
  // The public name stays in the MESSAGES, because that is what the developer
  // opens; the loopback pair is printed next to it above.
  const appProbeUrl = internalUrl(appPort) || appUrl;
  const apiProbeUrl = internalUrl(apiPort) || apiUrl;

  // Wait for the test App to answer.
  if (appUrl) {
    log.info(log.dim(`Waiting for ${appUrl} …`));
    const appReady = await waitForHttp(appProbeUrl, 90_000, isStackServing, () => gone(pids.app));
    if (!appReady) throw unreachableStackError('App', appUrl, appLogPath);
  }
  // Wait for the test API to actually SERVE before handing off to Playwright.
  // Previously bringUp only waited for the App, so a compiled API still
  // connecting to its database made the first specs skip via the suite's
  // `ensureApiReachableOrSkip` guard (the API-readiness race).
  if (apiUrl) {
    log.info(log.dim(`Waiting for ${apiUrl}/meta …`));
    const apiReady = await waitForHttp(`${apiProbeUrl}/meta`, 120_000, isStackServing, () => gone(pids.api));
    if (!apiReady) throw unreachableStackError('API', `${apiUrl}/meta`, apiLogPath);
  }

  return { apiLogPath, apiUrl, appEnv, appUrl, dbName, pids, testIdentity };
}

/**
 * Build the Playwright CLI argv + per-shard env overrides for ONE shard of a
 * `lt dev test --shard` run.
 *
 * DEV-2676 — reporter handling: this path must NOT pass `--reporter`. A CLI
 * `--reporter` REPLACES the project's whole `reporter` list from
 * playwright.config.ts (Playwright resolves CLI-over-config, it never appends —
 * `Runner._parseConfig` in playwright's `lib/runner/index.js` does
 * `result.reporter = [...configOverrides.reporter]`), silently dropping any
 * release gate a project wires in AS a reporter. One project's DEV-2098 gate (`./tests/no-skips.reporter.ts`)
 * turns a run RED when a spec was skipped; the old `--reporter=line` here
 * clobbered it, so a skipped test passed with exit 0 under `--shard` — the exact
 * hole this closes. Omitting `--reporter` lets the configured reporters run (the
 * gate included); Playwright auto-prepends a compact `line` (local) / `dot` (CI)
 * reporter when none of them claim stdio, so the captured per-shard log stays
 * readable without us overriding anything.
 *
 * The HTML reporter is the only common config reporter that is shard-hostile:
 * every shard shares one project dir and would write the same
 * `playwright-report/`, racing each other's report files. We hand each shard its
 * own HTML output dir and force `open: never` (defensive — the non-TTY,
 * file-captured child never auto-opens a browser anyway). Both env vars are
 * inert for a project without an HTML reporter, so the fix stays generic.
 *
 * Playwright is invoked via the manager's `exec` (NOT `<pm> run test:e2e -- …`):
 * forwarding option flags through `<pm> run`'s `--` is unreliable — pnpm passed
 * the separator on to Playwright, which then read `--shard` as a file FILTER, so
 * every shard ran the whole suite. `exec` hands args straight to the binary
 * (mirrors CI); the helper inserts `--` for npm so those flags survive.
 */
export function buildShardPlaywrightInvocation(
  pm: PackageManagerCommand,
  shardIndex: number,
  total: number,
  forwarded: readonly string[],
  htmlReportDir: string,
): { args: string[]; env: NodeJS.ProcessEnv } {
  return {
    args: pm.exec('playwright', ['test', `--shard=${shardIndex}/${total}`, ...forwarded]),
    env: {
      PLAYWRIGHT_HTML_OPEN: 'never',
      PLAYWRIGHT_HTML_OUTPUT_DIR: htmlReportDir,
    },
  };
}

/**
 * The env of ONE shard's Playwright runner under `lt dev test --shard`: the shard stack's app
 * env, lt's outcome reporter (so the command can tell a passed shard from one that skipped every
 * test, `dev-test-outcome.ts`), the shard count, this shard's database and API log, and the
 * per-shard reporter overrides of {@link buildShardPlaywrightInvocation}.
 *
 * A pure helper so the outcome wiring is pinned by a test: the sharded orchestrator itself runs
 * real stacks and has no unit test, and inline, dropping the reporter env left every suite green.
 */
export function buildShardRunnerEnv(opts: {
  apiLogPath?: string;
  appEnv: NodeJS.ProcessEnv;
  dbName: string;
  outcomeDir: string;
  reporterEnv: NodeJS.ProcessEnv;
  total: number;
}): NodeJS.ProcessEnv {
  const { apiLogPath, appEnv, dbName, outcomeDir, reporterEnv, total } = opts;
  return {
    ...appEnv,
    ...outcomeReporterEnv(appEnv, outcomeDir),
    // Signals the project's playwright.config that the suite runs under concurrent sharded
    // load, so it can relax navigation / test timeouts without loosening them for serial runs.
    LT_DEV_TEST_SHARDS: String(total),
    MONGO_URI: `mongodb://127.0.0.1/${dbName}`,
    // Point the auth E2E specs at THIS shard's API log so they find the
    // email-verification token — the spec's upward-search only knows the
    // unsharded `api.test.log`, never the per-shard `api.test.<i>.log`.
    ...(apiLogPath ? { NEST_SERVER_LOG: apiLogPath } : {}),
    ...reporterEnv,
  };
}

/**
 * The env the test stack's APP process runs with: the isolated dev env plus its
 * own build and output dirs (Nuxt: `NUXT_BUILD_DIR` + `NITRO_OUTPUT_DIR`, Angular:
 * `NG_OUTPUT_DIR`).
 *
 * The pin goes LAST on purpose — unlike `TEST_INITIAL_ADMIN_ENV`, which is
 * spread first so a deliberately inherited credential still wins. Here the
 * isolation IS the contract: `buildDevEnv` seeds the app env from `process.env`,
 * so a shell that exports `NUXT_BUILD_DIR` (left over from debugging a check
 * run, say) would otherwise hand the test stack the dev — or the gate — dir
 * straight back, and the collision returns silently.
 */
export function buildTestAppEnv(appEnv: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return {
    ...appEnv,
    // ng-base-starter's `build` writes to `NG_OUTPUT_DIR` (default `.output`) and puts the
    // same `server/index.mjs` shim there, so one directory name serves both frameworks:
    // `testAppEntryCandidates()` and the teardown need no Angular case.
    NG_OUTPUT_DIR: TEST_NITRO_OUTPUT_DIR,
    NITRO_OUTPUT_DIR: TEST_NITRO_OUTPUT_DIR,
    NUXT_BUILD_DIR: TEST_NUXT_BUILD_DIR,
  };
}

/**
 * The env of the unsharded `lt dev test` runner (Playwright): the inherited env, the
 * test ENV bridge, this stack's database and API log, and the test build dirs
 * (`NG_OUTPUT_DIR`, `NITRO_OUTPUT_DIR`, `NUXT_BUILD_DIR`) from {@link buildTestAppEnv},
 * as the sharded runner gets them through `ctx.appEnv`.
 *
 * Without the build dirs a spec that starts the BUILT server itself looked in `.output/`
 * and skipped, although the stack had just built `.output-test/`: ng-base-starter's
 * `ssr-internal-api-url.spec.ts` (`${NG_OUTPUT_DIR:-.output}/server/index.mjs`), which
 * checks that no page carries the internal API address, never ran under `lt dev test`.
 * Both starters' Playwright configs skip their `webServer` under `LT_DEV_ACTIVE`, so the
 * dirs change nothing else there.
 *
 * With `outcomeDir`, Playwright also loads lt's outcome reporter next to the project's
 * reporters, so the command can tell a run that passed from one that skipped every test
 * (`dev-test-outcome.ts`).
 */
export function buildTestRunnerEnv(opts: {
  apiLogPath?: string;
  baseEnv: NodeJS.ProcessEnv;
  bridgeEnv: NodeJS.ProcessEnv;
  dbName: string;
  outcomeDir?: string;
}): NodeJS.ProcessEnv {
  const { apiLogPath, baseEnv, bridgeEnv, dbName, outcomeDir } = opts;
  const inherited = { ...baseEnv, ...bridgeEnv };
  return {
    ...buildTestAppEnv(inherited),
    // THIS db, for a project whose global-setup resets or cleans it (allow-listed).
    MONGO_URI: `mongodb://127.0.0.1/${dbName}`,
    // Point the auth E2E specs directly at the isolated test API log so they
    // read the email-verification token without relying on the spec's upward
    // filesystem search (the CI already documents `lt dev test` as doing this).
    ...(apiLogPath ? { NEST_SERVER_LOG: apiLogPath } : {}),
    ...(outcomeDir ? outcomeReporterEnv(inherited, outcomeDir) : {}),
  };
}

/** True when a test session file exists (used by status/down). */
export function hasTestSession(root: string): boolean {
  return loadSession(root, TEST_SESSION_FILE) !== null;
}

/**
 * Whether an HTTP status proves the component ITSELF answered.
 *
 * Readiness here means liveness, not health: the question is "did my process get
 * far enough to serve HTTP", not "did it like this particular request". So a 404
 * and a 500 both count as ready — they came FROM the upstream — while Caddy's
 * gateway errors do not, because Caddy returns those for the entire window in
 * which its upstream is not yet listening.
 *
 * The 404 case is the load-bearing one. The API probe targets `/meta`, an
 * endpoint `@lenne.tech/nest-server` provides and `nest-base` does not: a healthy
 * nest-base API answers 404 there (verified against a live one). The previous
 * strict-2xx predicate was harmless while a failed wait only logged a warning,
 * but this module now ABORTS on it — under strict 2xx that would block
 * `lt dev test` for every nest-base project on a perfectly healthy API, which is
 * worse than the false-green it replaces. Probing a list of per-framework paths
 * would work too, but it needs updating for every new template; "something other
 * than the proxy answered" needs no such list.
 */
export function isStackServing(status: number): boolean {
  return status > 0 && ![502, 503, 504].includes(status);
}

/**
 * The abort thrown when the test DB cannot be migrated.
 *
 * An abort rather than a warning for the same reason as `unreachableStackError`:
 * a suite run on an un-migrated DB tests a data state no environment has, and
 * whatever it reports is about the test setup, not about the feature. Unlike the
 * API's boot, `migrate:up` runs in the foreground, so its output is already on
 * screen right above this message.
 */
export function migrationFailedError(dbName: string, exitCode: null | number): Error {
  return new Error(
    `migrate:up failed (exit ${String(exitCode)}) against the test DB "${dbName}" — test API not started, ` +
      'because a suite on an un-migrated DB tests a state no environment has. The migration output is above.',
  );
}

/**
 * Decide what to do about a test port that a process already listens on (DEV-3153).
 *
 * Allocation skips only the ports the registry names, so a process that an earlier run of
 * this stack left behind (the teardown dropped the registry entry, the process stayed) holds
 * exactly the port this run allocates again. Such a leftover is reclaimed, but only when both
 * hold:
 * - its working directory lies inside this project, and not in another checkout nested in it
 *   (`nestedCheckout`: a worktree under `.claude/worktrees/`, a submodule). That ties the
 *   listener to this checkout, not to a parallel checkout of the same project, which shares
 *   this project's test slug, or to anything else on the machine.
 * - it is orphaned (`processOrigin`): its process group's leader has exited, or was adopted
 *   by init and runs inside this project too. A server someone started in the project by
 *   hand (a terminal, an editor, an agent's shell) has a starter that still runs, and so has
 *   a live `lt dev test` stack: neither is a leftover, whatever the registry says. A process
 *   an app launched from the Dock spawned sits in that app's group, which init adopted at
 *   birth: the app itself runs outside the project, and that refuses it.
 * Everything else is refused with the owner named, as before: an owner the platform could not
 * name, a working directory or origin that could not be read, and any owner on Windows, which
 * reads neither.
 * @param input.projectRoots - The project root as given and as resolved: macOS reports
 *   `/private/var/…` for a root under `/var/…`
 */
export function planTestPortClaim(input: {
  cwd: string | undefined;
  /** Default: `fs.existsSync`. Asks whether a directory holds a `.git` entry (`nestedCheckout`). */
  exists?: (path: string) => boolean;
  origin: ProcessOrigin | undefined;
  owner: undefined | { command: string; pid: number };
  platform?: NodeJS.Platform;
  port: number;
  projectRoots: string[];
}): TestPortClaim {
  const { cwd, origin, owner, port, projectRoots } = input;
  if (!owner)
    return { kind: 'refuse', message: `test internal port ${port} already in use by an unidentified process.` };
  const held = `test internal port ${port} already in use by ${owner.command} (pid ${owner.pid})`;
  if (isWindows(input.platform)) return { kind: 'refuse', message: `${held}.` };
  if (cwd === undefined) {
    return { kind: 'refuse', message: `${held}, whose working directory could not be read, so it was left running.` };
  }
  if (!projectRoots.some((root) => isPathInside(root, cwd))) {
    return { kind: 'refuse', message: `${held}, which runs outside this project (${cwd}) and was left running.` };
  }
  const inNestedCheckout = (dir: string): TestPortClaim | undefined => {
    const nested = nestedCheckout(dir, projectRoots, input.exists);
    return nested === undefined
      ? undefined
      : {
          kind: 'refuse',
          message: `${held}, which runs in another checkout nested in this project (${nested}) and was left running.`,
        };
  };
  const nestedOwner = inNestedCheckout(cwd);
  if (nestedOwner) return nestedOwner;
  if (origin === undefined) {
    return { kind: 'refuse', message: `${held}, whose process group could not be read, so it was left running.` };
  }
  if (origin.leader === 'running') {
    if (!origin.adopted) {
      const starter = `${origin.parentCommand ?? 'process'} (pid ${origin.parentPid})`;
      return {
        kind: 'refuse',
        message: `${held}, whose starter ${starter} still runs, so it is no leftover and was left running.`,
      };
    }
    const leaderCwd = origin.leaderCwd;
    if (leaderCwd === undefined || !projectRoots.some((root) => isPathInside(root, leaderCwd))) {
      const leader = `${origin.leaderCommand ?? 'process'} (pid ${origin.pgid})`;
      return {
        kind: 'refuse',
        message: `${held}, whose process group belongs to ${leader} outside this project (${leaderCwd ?? 'unknown directory'}), so it was left running.`,
      };
    }
    const nestedLeader = inNestedCheckout(leaderCwd);
    if (nestedLeader) return nestedLeader;
  }
  return { command: owner.command, cwd, kind: 'reclaim', pid: owner.pid, port };
}

/** Build the dedicated test identity + test DB name for a project. */
export function resolveTestSession(
  layout: DevProjectLayout,
  baseIdentity: DevIdentity,
  shardIndex?: number,
  devDbName?: string,
): {
  dbName: string;
  testIdentity: DevIdentity;
} {
  const names = testStackNames(shardIndex);
  const testIdentity = buildTestIdentity(baseIdentity, names.identitySuffix);
  // For a ticket worktree the caller passes the ticket dev DB (e.g.
  // `acme-shop-system-2200`), so each ticket's test DB is its own
  // (`…-2200-test[-<shard>]`) and tickets never share a test database.
  const baseDb = devDbName ?? deriveDbName(layout.apiDir, baseIdentity.slug);
  const dbName = deriveTestDbName(baseDb) + names.dbSuffix;
  return { dbName, testIdentity };
}

/**
 * Run the suite SHARDED across `total` fully-isolated stacks in parallel — the
 * local equivalent of the CI `parallel: N` + `--shard=i/N` matrix, but on one
 * machine: each shard gets its own URLs/ports/Caddy block AND its own DB
 * (`<…>-test-<i>`), so there is zero cross-shard data contention (the reason
 * in-process `workers > 1` against a single stack produces false results —
 * `cleanupTestEntities` / "pick any active season" collide).
 *
 * The first shard builds the API + App; siblings reuse that build (`skipBuild`),
 * since the bundles are shard-agnostic (URLs come from runtime env). Stacks are
 * brought up sequentially (builds + Caddy reloads serialise cleanly), then the
 * N Playwright `--shard=i/N` processes run CONCURRENTLY, each against its own
 * stack, output captured to `.lt-dev/shard.<i>.test.log`. Returns exit code 0 iff
 * every shard exited 0, plus the summed test counts when every shard reported them
 * (`dev-test-outcome.ts`; the command decides from both). Teardown is the caller's
 * responsibility (so `--keep` works).
 */
export async function runShardedTestSession(
  layout: DevProjectLayout,
  baseIdentity: DevIdentity,
  log: TestSessionLogger,
  opts: { devDbName?: string; forwarded: string[]; pm: PackageManagerCommand; total: number; worktree?: boolean },
): Promise<{ exitCode: number; outcome?: TestOutcome }> {
  ensurePlaywrightBrowsers(layout.appDir as string, opts.pm, log.info, log.warn);
  const total = Math.max(2, Math.floor(opts.total));
  const contexts: Array<{ ctx: TestSessionContext; index: number }> = [];

  // Bring up the N isolated stacks sequentially (shard 1 builds; 2..N reuse).
  for (let index = 1; index <= total; index++) {
    log.info('');
    log.info(`▶ shard ${index}/${total}: bringing up isolated stack …`);
    const ctx = await bringUpTestSession(layout, baseIdentity, log, {
      devDbName: opts.devDbName,
      shardIndex: index,
      skipBuild: index > 1,
      worktree: opts.worktree,
    });
    contexts.push({ ctx, index });
  }

  // Run the N Playwright shards CONCURRENTLY, each against its own stack/DB.
  log.info('');
  log.info(`Running ${total} Playwright shards in parallel (one isolated stack each) …`);
  const appDir = layout.appDir as string;
  const results = await Promise.all(
    contexts.map(async ({ ctx, index }) => {
      // `LT_DEV_TEST_SHARDS` signals to the project's playwright.config that the
      // suite runs under concurrent sharded load, so it can relax navigation /
      // test timeouts (N built SSR servers + N Chromium saturate the CPU and slow
      // every navigation) without loosening them for serial runs.
      // Reporter + shard args come from the shared helper, which deliberately
      // does NOT inject `--reporter` so the project's own release gate (e.g.
      // a project's DEV-2098 no-skips reporter) still runs under `--shard` (DEV-2676),
      // and isolates the HTML report per shard.
      const reportDir = shardReportDir(layout.root, index);
      const { args, env: reporterEnv } = buildShardPlaywrightInvocation(
        opts.pm,
        index,
        total,
        opts.forwarded,
        reportDir,
      );
      const outcomeDir = createOutcomeDir();
      const env = buildShardRunnerEnv({
        apiLogPath: ctx.apiLogPath,
        appEnv: ctx.appEnv,
        dbName: ctx.dbName,
        outcomeDir,
        reporterEnv,
        total,
      });
      const logFile = join(layout.root, '.lt-dev', `shard.${index}.test.log`);
      try {
        const code = await runChildToFile(opts.pm.bin, args, { cwd: appDir, env, logFile });
        return { code, index, logFile, outcome: readTestOutcome(outcomeDir) };
      } finally {
        removeOutcomeDir(outcomeDir);
      }
    }),
  );

  // Aggregate per-shard exit codes into a single result.
  let failed = 0;
  log.info('');
  for (const r of results.sort((a, b) => a.index - b.index)) {
    const ok = r.code === 0;
    if (!ok) failed++;
    const counts = r.outcome ? `, ${formatTestCounts(r.outcome)}` : '';
    log.info(`  shard ${r.index}/${total}: ${ok ? 'exit 0' : `FAILED (exit ${r.code})`}${counts}  (log: ${r.logFile})`);
  }
  return { exitCode: failed === 0 ? 0 : 1, outcome: mergeTestOutcomes(results.map((r) => r.outcome)) };
}

/**
 * The abort thrown when the API's `seed:test` script fails against the test DB. An abort for the
 * same reason as {@link migrationFailedError}: the suite would log in with accounts that do not
 * exist and report that as failing specs. The seed runs in the foreground, so its output is above.
 */
export function seedFailedError(dbName: string, exitCode: null | number): Error {
  return new Error(
    `${TEST_SEED_SCRIPT} failed (exit ${String(exitCode)}) against the test DB "${dbName}" — test API not started, ` +
      'because a suite on an unseeded DB fails on missing data, not on the feature. The seed output is above.',
  );
}

/**
 * The per-shard HTML report directory. Distinct per shard (the `<index>` in the
 * path) so N shards never race on a shared `playwright-report/` — this is the
 * actual isolation `buildShardPlaywrightInvocation`'s `PLAYWRIGHT_HTML_OUTPUT_DIR`
 * relies on. Extracted as a pure helper so the shard-distinctness guarantee is
 * unit-testable without booting the (deliberately untested) real orchestrator.
 */
export function shardReportDir(root: string, shardIndex: number): string {
  return join(root, '.lt-dev', `shard.${shardIndex}.playwright-report`);
}

/**
 * Start the test stack's API: build → apply pending migrations → start the
 * compiled bundle, or fall back to the project's own `start` script when no
 * bundle is available.
 *
 * The compiled start bypasses that `start` script and therefore the
 * `migrate:up` it chains in front of the server. The test DB outlives every
 * run — the CLI never drops it — so without the explicit step here it drifted
 * behind every environment that does migrate (DEV-3289). The migration runs
 * with `apiEnv`, the API's own env, so both resolve the same database, and
 * before the spawn, because the API syncs its indexes against whatever it finds
 * on boot. A failed migration throws `migrationFailedError`.
 *
 * After the migration the API's own `seed:test` script runs, when it has one
 * (`applyTestSeed`), with the same env: specs that log in with the project's
 * seeded accounts otherwise fail on a missing user (BNE, DEV-4429). The fallback
 * path migrates first in that case, because the seed needs a migrated database
 * before the `start` script gets to its own migration. A failed seed throws
 * `seedFailedError`.
 *
 * `skipBuild` (sibling shards) reuses the dist the first shard produced but
 * still migrates: every shard has a database of its own. Without `seed:test` the
 * fallback does not migrate itself — the `start` script it runs owns that, exactly
 * as under `lt dev up`. Per-directory package manager, like `lt dev up`: a monorepo with
 * an npm API and a pnpm App must drive each with its own.
 */
export async function startTestApi(opts: StartTestApiOptions): Promise<ReturnType<typeof spawnDetached>> {
  const { apiDir, apiEnv, dbName, log, logFile, skipBuild } = opts;
  const apiPm = pickPackageManager(apiDir);
  let build: null | number = 0;
  if (!skipBuild) {
    log.info(log.dim('Building API (compiled, for stable long runs) …'));
    build = await runChildInherit(apiPm.bin, apiPm.runScript('build'), { cwd: apiDir, env: process.env });
  }
  const entry = findCompiledEntry(apiDir);

  if (build === 0 && entry) {
    const migration = await applyPendingMigrations({ apiDir, env: apiEnv, pm: apiPm });
    if (migration.status === 'failed') throw migrationFailedError(dbName, migration.exitCode);
    if (migration.status === 'skipped') log.info(log.dim(`no migrate:up script — ${dbName} is not migrated`));
    await seedTestDb(apiDir, apiEnv, apiPm, dbName, log);
    // Runtime follows the PROJECT, never a hardcoded default: a `nest-base` API
    // bundles with `Bun.build({ target: 'bun' })` and dies under node with
    // "__require is not a function" (DEV-3208).
    return spawnDetached(resolveApiRuntime(apiDir), [entry], { cwd: apiDir, env: apiEnv, logFile });
  }

  log.warn(`compiled API not available — falling back to \`${apiPm.bin} start\` (TypeScript sources).`);
  // The `start` script migrates only on its way to the server, but `seed:test` has to run before
  // the server, on a migrated database: migrate here first, and the script's own run finds
  // nothing left to do.
  if (hasTestSeedScript(apiDir)) {
    const migration = await applyPendingMigrations({ apiDir, env: apiEnv, pm: apiPm });
    if (migration.status === 'failed') throw migrationFailedError(dbName, migration.exitCode);
    await seedTestDb(apiDir, apiEnv, apiPm, dbName, log);
  }
  return spawnDetached(apiPm.bin, apiPm.runScript('start'), { cwd: apiDir, env: apiEnv, logFile });
}

/**
 * Tear down the unsharded test stack AND every sharded stack discovered on disk
 * (`state.test.<i>.json` in `.lt-dev/`). Used by `lt dev test down` so a
 * `--keep`-ed sharded run is fully reclaimed by one command.
 */
export async function tearDownAllTestSessions(
  layout: DevProjectLayout,
  baseIdentity: DevIdentity,
  log: TestSessionLogger,
  opts: { silent?: boolean } = {},
): Promise<{ stopped: string[] }> {
  const stopped: string[] = [];
  // Unsharded session first.
  const base = await tearDownTestSession(layout, baseIdentity, log, { silent: opts.silent });
  stopped.push(...base.stopped);

  // Then any sharded sessions still on disk.
  let entries: string[] = [];
  try {
    entries = readdirSync(join(layout.root, '.lt-dev'));
  } catch {
    /* no .lt-dev dir → nothing sharded to reclaim */
  }
  const shardIndices = entries
    .map((f) => f.match(/^state\.test\.(\d+)\.json$/))
    .filter((m): m is RegExpMatchArray => m !== null)
    .map((m) => Number(m[1]))
    .sort((a, b) => a - b);
  for (const shardIndex of shardIndices) {
    const r = await tearDownTestSession(layout, baseIdentity, log, { shardIndex, silent: opts.silent });
    stopped.push(...r.stopped);
  }
  return { stopped };
}

/**
 * Tear down the test stack: stop processes, remove the Caddy block, clear the
 * env bridge + session file + registry entry. Idempotent + residue-free.
 */
export async function tearDownTestSession(
  layout: DevProjectLayout,
  baseIdentity: DevIdentity,
  log: TestSessionLogger,
  opts: { shardIndex?: number; silent?: boolean } = {},
): Promise<{ stopped: string[] }> {
  const names = testStackNames(opts.shardIndex);
  const testIdentity = buildTestIdentity(baseIdentity, names.identitySuffix);
  const stopped: string[] = [];

  // A recorded pid that names another process by now (a reboot, a crash) is never signalled
  // (`dropStalePids`). Named even in a silent teardown: the bring-up of every run starts with one,
  // and it is where a session file from before a reboot is found.
  const { session, stale } = dropStalePids(loadSession(layout.root, names.sessionFile));
  for (const { name, note, pid } of stale) {
    stopped.push(`${name} (pid ${pid}, ${note})`);
    if (opts.silent) log.info(log.dim(`test stack: ${name} (pid ${pid}, ${note})`));
  }
  if (session) {
    for (const [name, pid] of Object.entries(session.pids) as [string, number | undefined][]) {
      if (!pid) continue;
      if (!isProcessTreeAlive(pid)) {
        stopped.push(`${name} (pid ${pid}, already dead)`);
        continue;
      }
      // The recorded pid can be gone while what it started still holds the port:
      // the `pnpm dev` wrapper of the App fallback exits, its `nuxt dev` stays.
      // Calling that "already dead" left the port taken for every following run
      // (DEV-3153), so the group is stopped either way, but only while it still runs in
      // this project: a stale session file's pid can by now name an unrelated group.
      const exited = !isPidAlive(pid);
      if (exited && !(await groupRunsInside(pid, layout.root))) {
        stopped.push(`${name} (pid ${pid}, ${FOREIGN_GROUP_NOTE})`);
        continue;
      }
      const note = exited ? ', had exited; stopped the processes it left running' : '';
      // SIGTERM → wait → SIGKILL. A compiled `node dist` API catches SIGTERM
      // for graceful shutdown and can hang on open Mongo connections, so a
      // single SIGTERM would leave it listening + holding the test DB. Escalate
      // to guarantee the residue-free teardown promise.
      const gone = await terminateProcessGroup(pid);
      stopped.push(gone ? `${name} (pid ${pid}${note})` : `${name} (pid ${pid}, SURVIVED SIGKILL!)`);
    }
    clearSession(layout.root, names.sessionFile);
  }

  const removed = removeProjectBlock(testIdentity.slug);
  if (removed) {
    const r = await reloadCaddy();
    if (r.foreign && !opts.silent) {
      log.warn(`Removed the test block from lt dev's Caddyfile, but did not reload:\n${r.stderr}`);
    } else if (!r.ok && !opts.silent) {
      log.warn(`Removed test Caddy block but reload failed: ${r.stderr.split('\n')[0]}`);
    }
  }

  clearEnvBridge(layout.root, names.bridgeFile);

  // Drop the registry entry so the test slug + ports are reclaimed. A worktree stack keeps a
  // record under its own slug, so `lt dev prune` still finds its test databases once the
  // worktree is gone (`worktreeRecordAfterTest`).
  const reg = loadRegistry();
  const testEntry = reg.projects[testIdentity.slug];
  if (testEntry) {
    delete reg.projects[testIdentity.slug];
    const record = worktreeRecordAfterTest(testEntry, reg.projects[baseIdentity.slug]);
    if (record) reg.projects[baseIdentity.slug] = record;
    saveRegistry(reg);
  }

  // Reclaim the isolated build trees. They are rebuilt from scratch on every
  // run, so keeping them buys nothing and costs 37-294 MB per project —
  // permanently, since nothing else ever removes them. Only the SUFFIXED names
  // are touched: a project that does not forward the env vars builds into the
  // shared `.nuxt` / `.output`, which belong to the developer's own
  // `pnpm run build`.
  //
  // Only the stack that BUILDS them removes them: the unsharded one, or shard 1.
  // Sibling shards reuse shard 1's build (`skipBuild`), and every bring-up starts
  // with a silent teardown of its own stack, so shard 2 used to delete the build
  // shard 1 had just produced and was serving from (DEV-4180).
  if (layout.appDir && (opts.shardIndex === undefined || opts.shardIndex <= 1)) {
    for (const dir of [TEST_NUXT_BUILD_DIR, TEST_NITRO_OUTPUT_DIR]) {
      const path = join(layout.appDir, dir);
      try {
        if (existsSync(path)) {
          rmSync(path, { force: true, recursive: true });
          stopped.push(`${dir}/`);
        }
      } catch {
        // Best effort — a locked build tree must not fail the teardown.
      }
    }
  }

  if (!opts.silent && stopped.length > 0) log.info(`Stopped test stack: ${stopped.join(', ')}`);
  return { stopped };
}

/**
 * Where to look for the built server entry, in priority order.
 *
 * The isolated dir comes FIRST and that ordering is load-bearing: `.find()` takes
 * the first hit and a stale `.output/` from an earlier local build is the normal
 * case, so the shared path first would serve that stale bundle while the fresh
 * build sat unused. The shared path remains as a fallback for projects whose
 * `nuxt.config.ts` does not forward `NITRO_OUTPUT_DIR` yet — without it they
 * would find no entry at all and drop to the slow `pnpm dev` fallback, which is
 * a second `nuxt dev` and re-takes the build-dir lock DEV-2715 just freed.
 */
export function testAppEntryCandidates(): string[] {
  return [`${TEST_NITRO_OUTPUT_DIR}/server/index.mjs`, '.output/server/index.mjs'];
}

/**
 * How the test stack's App starts: from its built entry (`built`), as `<pm> dev` when the stack
 * built the App itself and that build failed or left no entry (`dev`, the slow fallback), or not at
 * all (`abort`) for a sibling shard that reuses shard 1's build and finds no entry. Its `dev` would
 * be a second `nuxt dev` on the same `NUXT_BUILD_DIR` and rewrite the build shard 1 serves from
 * (DEV-4180: 22 unrelated spec failures in a customer project under `--shard 2`).
 */
export function testAppStartPlan(opts: {
  appBuild: null | number;
  appEntry: string | undefined;
  skipBuild?: boolean;
}): 'abort' | 'built' | 'dev' {
  if (opts.appBuild === 0 && opts.appEntry) return 'built';
  return opts.skipBuild ? 'abort' : 'dev';
}

/**
 * The `.gitignore` globs for the isolated build trees of the test stack's app. An Angular app
 * builds no `.nuxt*` tree (its test build goes to `NG_OUTPUT_DIR`, i.e. `.output-test`), and the
 * `.nuxt-*` entry left every fresh Angular project dirty after its first `lt dev test`.
 * @param appDir - The app project
 */
export function testBuildIgnoreGlobs(appDir: string): string[] {
  return detectFrontendKind(appDir) === 'angular' ? ['.output-*'] : ['.nuxt-*', '.output-*'];
}

/**
 * The abort thrown when a test-stack component never becomes reachable.
 *
 * Phrased as an abort, not a diagnosis, because the cause lives in the component's
 * own log and nowhere else — the process is detached, so its stderr never reaches
 * this terminal. Naming the log file is therefore the whole value of the message:
 * an abort that only says "did not come up" moves the guesswork one step later
 * instead of ending it.
 *
 * `lt dev test` catches this, reports it, tears the stack down and exits non-zero,
 * so Playwright never starts (DEV-3208).
 */
export function unreachableStackError(component: 'API' | 'App', url: string, logFile?: string): Error {
  const where = logFile ? ` Why it never came up: ${logFile}` : '';
  return new Error(
    `Test ${component} never became reachable at ${url} — aborting before Playwright runs, ` +
      `because a suite run against a dead ${component} passes trivially and proves nothing.${where}`,
  );
}

/**
 * The record a worktree stack keeps once its test stack is torn down, or null when there is
 * nothing to keep: the test stack is no worktree stack, or the worktree's own record exists
 * already (`lt dev up` wrote it). Without ports, routes, a session or a database name (an
 * entry without an API subdomain keeps none, `normalizeRegistry`), it only tells
 * `lt dev prune` that the stack exists: the worktree sweep (`planWorktreeStackSweep`)
 * finds databases through such a record alone, scoped by the stack id, so a worktree that
 * only ever ran `lt dev test` would otherwise leave its test databases behind for good
 * (DEV-4564).
 */
export function worktreeRecordAfterTest(
  testEntry: ProjectsRegistryEntry,
  existing: ProjectsRegistryEntry | undefined,
  now: Date = new Date(),
): null | ProjectsRegistryEntry {
  if (testEntry.worktree !== true || existing) return null;
  return {
    internalPorts: {},
    lastUsedAt: now.toISOString(),
    path: testEntry.path,
    subdomains: {},
    worktree: true,
  };
}

/** The first built App entry of {@link testAppEntryCandidates} that exists in `appDir`. */
function findTestAppEntry(appDir: string): string | undefined {
  return testAppEntryCandidates()
    .map((rel) => join(appDir, rel))
    .find((p) => existsSync(p));
}

/**
 * Free a test port for this stack when a leftover of an earlier run of this project holds
 * it, otherwise throw (see {@link planTestPortClaim}). Runs inside the registry lock, so no
 * parallel run allocates the port meanwhile; the stop is bounded (SIGTERM, 4 s, SIGKILL).
 * A port still taken afterwards is an error, never a retry.
 */
async function reclaimTestPort(
  port: number,
  owner: undefined | { command: string; pid: number },
  projectRoot: string,
  log: TestSessionLogger,
): Promise<void> {
  const cwd = owner ? await processCwd(owner.pid) : undefined;
  const origin = owner ? await processOrigin(owner.pid) : undefined;
  const claim = planTestPortClaim({ cwd, origin, owner, port, projectRoots: projectRootSpellings(projectRoot) });
  if (claim.kind === 'refuse') throw new Error(claim.message);
  log.warn(
    `port ${port} was still held by ${claim.command} (pid ${claim.pid}) in ${claim.cwd}, ` +
      'left over from an earlier run of this project; stopping it.',
  );
  const gone = await terminateProcessGroup(claim.pid);
  if (!gone || (await probePorts([port])).bound.has(port)) {
    throw new Error(`test internal port ${port} is still in use after stopping ${claim.command} (pid ${claim.pid}).`);
  }
}

/** Run the API's `seed:test` against the test DB (see `applyTestSeed`); throws when it fails. */
async function seedTestDb(
  apiDir: string,
  apiEnv: NodeJS.ProcessEnv,
  apiPm: PackageManagerCommand,
  dbName: string,
  log: TestSessionLogger,
): Promise<void> {
  const seed = await applyTestSeed({ apiDir, env: apiEnv, pm: apiPm });
  if (seed.status === 'failed') throw seedFailedError(dbName, seed.exitCode);
  if (seed.status === 'applied') log.info(log.dim(`seeded ${dbName} (${TEST_SEED_SCRIPT})`));
}

/** Why a sibling shard does not start: it serves shard 1's build, and there is none. */
function siblingBuildMissingMessage(shardIndex: number | undefined, appDir: string): string {
  return (
    `shard ${shardIndex} reuses the App build of shard 1, but no built entry exists ` +
    `(${testAppEntryCandidates().join(', ')} in ${appDir}). It does not start \`nuxt dev\` instead: ` +
    `that would rewrite ${TEST_NUXT_BUILD_DIR}/, which shard 1 serves from. ` +
    'Check the App build output of shard 1 above, or run without --shard.'
  );
}

/**
 * Resolve the per-stack file/identity names. For a sharded run (`shardIndex`
 * given) everything gets a `.<i>` / `-<i>` suffix so N stacks coexist without
 * clobbering each other's session file, env bridge, logs, Caddy block or DB.
 * Unsharded (shardIndex undefined) keeps the original single-stack names.
 */
function testStackNames(shardIndex?: number): {
  apiLog: string;
  appLog: string;
  bridgeFile: string;
  dbSuffix: string;
  identitySuffix: string;
  sessionFile: string;
} {
  const sharded = shardIndex !== undefined;
  return {
    apiLog: sharded ? `api.test.${shardIndex}.log` : TEST_API_LOG,
    appLog: sharded ? `app.test.${shardIndex}.log` : TEST_APP_LOG,
    bridgeFile: sharded ? `${TEST_BRIDGE_FILE}.${shardIndex}` : TEST_BRIDGE_FILE,
    dbSuffix: sharded ? `-${shardIndex}` : '',
    identitySuffix: sharded ? `-test-${shardIndex}` : '-test',
    sessionFile: sharded ? `state.test.${shardIndex}.json` : TEST_SESSION_FILE,
  };
}
