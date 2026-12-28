/**
 * Tests for the pure / observable parts of `dev-test-session`.
 *
 * The full `bringUpTestSession` is not unit-tested here — it spawns real
 * dev servers and reloads Caddy, which only makes sense in a manual
 * integration run (see `dev-service-e2e.manual.ts` for the existing
 * pattern). Everything that can be observed without those side effects
 * is covered: identity + db-name resolution, `hasTestSession` toggling,
 * and the idempotent / residue-free behaviour of `tearDownTestSession`
 * across registry, session file, and env bridge.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve as resolvePath } from 'path';

// Redirect side-effecting paths BEFORE importing the modules under test. vitest evaluates
// every import before the first statement: only a hoisted block runs early enough.
const { REGISTRY_TMP } = await vi.hoisted(async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lt-dev-test-session-reg-'));
  process.env.LT_DEV_REGISTRY_PATH = path.join(dir, 'projects.json');
  process.env.LT_DEV_CADDYFILE = path.join(dir, 'Caddyfile');
  return { REGISTRY_TMP: dir };
});

import { writeEnvBridge } from '../src/lib/dev-env-bridge';
import { buildTestIdentity, DevIdentity } from '../src/lib/dev-identity';
import { pickPackageManager } from '../src/lib/dev-package-manager';
import type { ProcessOrigin } from '../src/lib/dev-process';
import { DevProjectLayout } from '../src/lib/dev-project';
import { loadRegistry, saveRegistry, saveSession, TEST_SESSION_FILE } from '../src/lib/dev-state';
import { outcomeReporterPath, PLAYWRIGHT_EXTRA_REPORTER_ENV, TEST_OUTCOME_DIR_ENV } from '../src/lib/dev-test-outcome';
import {
  bringUpTestSession,
  buildShardPlaywrightInvocation,
  buildTestAppEnv,
  buildShardRunnerEnv,
  buildTestRunnerEnv,
  chromiumExecutables,
  ensurePlaywrightBrowsers,
  hasTestSession,
  isStackServing,
  lddMissingLibraries,
  missingChromiumLibraries,
  planTestPortClaim,
  playwrightHostDepsCommand,
  playwrightHostDepsMissing,
  playwrightInstallLocations,
  resolveTestSession,
  shardReportDir,
  tearDownTestSession,
  TEST_INITIAL_ADMIN_ENV,
  TEST_NITRO_OUTPUT_DIR,
  TEST_NUXT_BUILD_DIR,
  testAppEntryCandidates,
  testAppStartPlan,
  testBuildIgnoreGlobs,
  TestSessionLogger,
  unreachableStackError,
} from '../src/lib/dev-test-session';
import { isAlive, spawnOrphanedGroup } from './support/orphaned-group';

const silentLog: TestSessionLogger = {
  dim: (s) => s,
  info: () => undefined,
  warn: () => undefined,
};

/**
 * The module under test, as source text.
 *
 * `bringUpTestSession` spawns real servers and reloads Caddy, so a few
 * invariants about HOW it wires its helpers can only be pinned statically. Read
 * once at module scope — two independent reads of the same file in sibling
 * `describe` blocks was a maintenance wrinkle, not two different facts.
 */
const source = readFileSync(join(__dirname, '..', 'src', 'lib', 'dev-test-session.ts'), 'utf8');

describe('dev-test-session', () => {
  let projectRoot: string;
  let layout: DevProjectLayout;
  let baseIdentity: DevIdentity;

  beforeEach(() => {
    projectRoot = mkdtempSync(join(tmpdir(), 'lt-dev-test-session-proj-'));
    // Reset registry between tests.
    writeFileSync(process.env.LT_DEV_REGISTRY_PATH!, JSON.stringify({ projects: {}, version: 1 }));

    layout = {
      apiDir: join(projectRoot, 'projects', 'api'),
      appDir: join(projectRoot, 'projects', 'app'),
      root: projectRoot,
      workspace: true,
    };
    baseIdentity = {
      root: projectRoot,
      slug: 'acme',
      subdomains: {
        api: { hostname: 'api.acme.localhost', isPrimaryApp: false, subdir: 'projects/api' },
        app: { hostname: 'acme.localhost', isPrimaryApp: true, subdir: 'projects/app' },
      },
    };
  });

  afterEach(() => {
    rmSync(projectRoot, { force: true, recursive: true });
  });

  afterAll(() => {
    rmSync(REGISTRY_TMP, { force: true, recursive: true });
  });

  describe('resolveTestSession', () => {
    test('test identity + dbName fall back to <slug>-test', () => {
      // apiDir does not exist on disk → deriveDbName falls back to <slug>-local
      // → deriveTestDbName strips -local and appends -test.
      const { dbName, testIdentity } = resolveTestSession({ ...layout, apiDir: null }, baseIdentity);
      expect(testIdentity.slug).toBe('acme-test');
      expect(testIdentity.subdomains.app.hostname).toBe('acme-test.localhost');
      expect(dbName).toBe('acme-test');
    });

    test('honors a custom dbName from config.env.ts', () => {
      const apiSrc = join(projectRoot, 'src');
      require('fs').mkdirSync(apiSrc, { recursive: true });
      writeFileSync(join(apiSrc, 'config.env.ts'), `    dbName: 'custom-name-local',\n`);
      // Point apiDir at the synthetic project root we just populated.
      const customLayout: DevProjectLayout = { ...layout, apiDir: projectRoot };
      const { dbName } = resolveTestSession(customLayout, baseIdentity);
      expect(dbName).toBe('custom-name-test');
    });

    test('per-ticket devDbName override → test DB derived from the ticket DB (+ shard suffix)', () => {
      // `lt ticket test` passes the ticket dev DB so each ticket gets its OWN
      // test DB (never shared between tickets), and sharding still appends `-<i>`.
      const a = resolveTestSession(layout, baseIdentity, undefined, 'acme-shop-system-2200');
      expect(a.dbName).toBe('acme-shop-system-2200-test');
      const b = resolveTestSession(layout, baseIdentity, 2, 'acme-shop-system-2200');
      expect(b.dbName).toBe('acme-shop-system-2200-test-2');
    });
  });

  describe('TEST_INITIAL_ADMIN_ENV', () => {
    // Drift guard: `lt dev test` seeds the isolated test DB with these exact
    // NSC__… admin vars so a fresh template project's auth E2E specs run locally
    // against a set-up system — the same values the lt-monorepo CI uses. If the
    // template CI credentials change, this must change with them (CI ↔ local).
    test('matches the lt-monorepo CI initial-admin credentials exactly', () => {
      expect(TEST_INITIAL_ADMIN_ENV).toEqual({
        NSC__SYSTEM_SETUP__INITIAL_ADMIN__EMAIL: 'ci-admin@test.com',
        NSC__SYSTEM_SETUP__INITIAL_ADMIN__NAME: 'CI Admin',
        NSC__SYSTEM_SETUP__INITIAL_ADMIN__PASSWORD: 'CiThrowawayAdmin123!',
      });
    });
  });

  // DEV-2715 — `lt dev test` and a parked `lt dev up` used to share
  // `projects/app/.nuxt`. `@nuxt/cli` takes its lock ON the build dir
  // (`acquireLock(nuxt.options.buildDir)`), so the test stack's `nuxt build`
  // aborted outright against a running dev server ("Another Nuxt dev is already
  // running") — the app never came up and every spec failed on a missing
  // selector, a failure that reads like broken specs but is pure infrastructure.
  // Giving the test stack its own build dir frees the lock and the writes.
  describe('DEV-2715 — the test stack gets its own Nuxt build dir', () => {
    test('the test build dir is distinct from BOTH the dev and the check one', () => {
      // `.nuxt` is what `nuxt dev` / the IDE use, `.nuxt-check` is the gate dir
      // (DEV-2708). Colliding with either resurrects a lock conflict, so pin the
      // value rather than merely asserting it is "set to something".
      expect(TEST_NUXT_BUILD_DIR).toBe('.nuxt-test');
      expect(TEST_NUXT_BUILD_DIR).not.toBe('.nuxt');
      expect(TEST_NUXT_BUILD_DIR).not.toBe('.nuxt-check');
    });

    test('buildTestAppEnv pins NUXT_BUILD_DIR and leaves every other var untouched', () => {
      // The app env carries the whole isolated stack (ports, URLs, proxy flag).
      // Rebuilding it instead of extending it would silently drop that.
      //
      // Asserted as "carries the base forward + pins this one var" rather than as
      // an exact-shape `toEqual`: the helper legitimately grew a second pin
      // (NITRO_OUTPUT_DIR, DEV-2724), and an exact match here would force every
      // future isolation knob to edit THIS test — where a green run would then
      // mean "the list was updated", not "nothing was lost". The exact shape is
      // pinned once, in the DEV-2724 block below.
      const base = {
        NUXT_PUBLIC_API_PROXY: 'false',
        NUXT_PUBLIC_SITE_URL: 'https://acme-test.localhost',
        PORT: '4501',
      };
      expect(buildTestAppEnv(base)).toMatchObject({ ...base, NUXT_BUILD_DIR: TEST_NUXT_BUILD_DIR });
    });

    test('an inherited NUXT_BUILD_DIR loses — the isolation is fail-closed', () => {
      // Deliberately NOT the "defaults first, explicit override wins" shape used
      // for TEST_INITIAL_ADMIN_ENV: there the override is a credential choice,
      // here it is the one thing that must hold. `buildDevEnv` seeds the app env
      // from `process.env`, so a shell that happens to export NUXT_BUILD_DIR
      // (e.g. left over from debugging a check run) would otherwise hand the test
      // stack the dev — or the gate — dir straight back.
      expect(buildTestAppEnv({ NUXT_BUILD_DIR: '.nuxt' }).NUXT_BUILD_DIR).toBe(TEST_NUXT_BUILD_DIR);
      expect(buildTestAppEnv({ NUXT_BUILD_DIR: '.nuxt-check' }).NUXT_BUILD_DIR).toBe(TEST_NUXT_BUILD_DIR);
    });

    test('does not mutate the env it was handed', () => {
      // The same object is passed to the API side and returned in the context;
      // mutating it in place would leak the test build dir into both.
      const base: NodeJS.ProcessEnv = { PORT: '4501' };
      buildTestAppEnv(base);
      expect(base).toEqual({ PORT: '4501' });
    });

    // `bringUpTestSession` spawns real servers and reloads Caddy, so it is not
    // unit-testable here (see this file's header). The assertions above prove the
    // helper in isolation — worth nothing unless the app path actually routes
    // through it. The two below pin that wiring statically, against the source.
    //
    // Deliberately NOT occurrence COUNTS. A `toHaveLength(1)` on
    // `devEnv.app.env` / `'.output/server/index.mjs'` was measured against a
    // mutation matrix: it produced 4 false failures on behaviour-neutral edits
    // (a renamed local, one extra legitimate read, a reflowed comment quoting the
    // path, extracting the list into a constant) while still MISSING the case
    // that matters most — handing a spawn site `env: process.env` passed every
    // count assertion. A count pins an invariant nobody agreed to; these two pin
    // the derivation and the absence of the known-bad spelling, which is all a
    // source-level check can honestly claim.
    test('no app process is started with the un-isolated dev env', () => {
      // `env: devEnv.app.env` is exactly the pre-fix shape: it inherits the
      // default build dir, so both `nuxt build` and the `nuxt dev` fallback take
      // the lock on `.nuxt`.
      expect(source).not.toMatch(/env:\s*devEnv\.app\.env/);
    });

    test('the app env is derived from the dev env via buildTestAppEnv', () => {
      // Pins the derivation itself. Without it, `env: appEnv` could refer to any
      // locally-built object and the assertion above would pass vacuously.
      expect(source).toMatch(/const\s+appEnv\s*=\s*buildTestAppEnv\(\s*devEnv\.app\.env\s*,?\s*\)/);
    });
  });

  // DEV-2724 — the OUTPUT dir is a second, independent axis. DEV-2715 split the
  // BUILD dir and that was enough to free the lock (`@nuxt/cli` locks the build
  // dir), but `.output/` stayed shared. For this stack that is not an edge case:
  // it serves the production bundle, so it runs a full `nuxt build` on EVERY run
  // and overwrites whatever a local `pnpm run build` — or a server started from
  // it — is using.
  describe('DEV-2724 — the test stack gets its own Nitro output dir', () => {
    test('the test output dir is distinct from the shared one', () => {
      expect(TEST_NITRO_OUTPUT_DIR).toBe('.output-test');
      expect(TEST_NITRO_OUTPUT_DIR).not.toBe('.output');
    });

    test('buildTestAppEnv pins NITRO_OUTPUT_DIR and NG_OUTPUT_DIR alongside NUXT_BUILD_DIR', () => {
      const base = { NUXT_PUBLIC_API_PROXY: 'false', PORT: '4501' };
      expect(buildTestAppEnv(base)).toEqual({
        ...base,
        NG_OUTPUT_DIR: TEST_NITRO_OUTPUT_DIR,
        NITRO_OUTPUT_DIR: TEST_NITRO_OUTPUT_DIR,
        NUXT_BUILD_DIR: TEST_NUXT_BUILD_DIR,
      });
    });

    test('an inherited NITRO_OUTPUT_DIR loses too — fail-closed, like the build dir', () => {
      // Same reasoning as the NUXT_BUILD_DIR case: `buildDevEnv` seeds the app env
      // from `process.env`, so an exported value would otherwise hand the test
      // stack the shared output tree straight back.
      expect(buildTestAppEnv({ NITRO_OUTPUT_DIR: '.output' }).NITRO_OUTPUT_DIR).toBe(TEST_NITRO_OUTPUT_DIR);
    });

    test('an Angular app builds into the same isolated dir via NG_OUTPUT_DIR, inherited value or not', () => {
      // ng-base-starter's `build` honours NG_OUTPUT_DIR and writes the same
      // `server/index.mjs` shim, so the entry lookup and the teardown need no Angular case.
      expect(buildTestAppEnv({}).NG_OUTPUT_DIR).toBe(TEST_NITRO_OUTPUT_DIR);
      expect(buildTestAppEnv({ NG_OUTPUT_DIR: '.output' }).NG_OUTPUT_DIR).toBe(TEST_NITRO_OUTPUT_DIR);
    });

    // THE trap of this ticket. Redirecting the build without redirecting the
    // lookup means the spawn finds no entry, silently falls back to `pnpm dev`
    // (slow, cold-compiles routes) — and that fallback is a second `nuxt dev`,
    // so it re-takes the build-dir lock the previous ticket just freed. The
    // failure is invisible: the suite still runs, just slower and unisolated.
    describe('testAppEntryCandidates', () => {
      test('looks in the isolated output dir', () => {
        expect(testAppEntryCandidates()).toContain(`${TEST_NITRO_OUTPUT_DIR}/server/index.mjs`);
      });

      test('still falls back to the shared .output', () => {
        // A project whose `nuxt.config.ts` does not (yet) read NITRO_OUTPUT_DIR
        // ignores the env var and keeps building into `.output`. Dropping this
        // candidate would push every not-yet-updated project onto the slow
        // `pnpm dev` fallback.
        expect(testAppEntryCandidates()).toContain('.output/server/index.mjs');
      });

      test('prefers the isolated dir over the shared one', () => {
        // Order is load-bearing, not cosmetic: `.find(existsSync)` takes the
        // FIRST hit, and a stale `.output/` from an earlier local build usually
        // exists. With the shared dir first, an updated project would serve that
        // stale bundle while its fresh build sat unused in `.output-test`.
        const candidates = testAppEntryCandidates();
        expect(candidates.indexOf(`${TEST_NITRO_OUTPUT_DIR}/server/index.mjs`)).toBeLessThan(
          candidates.indexOf('.output/server/index.mjs'),
        );
      });
    });

    test('the spawn actually uses the candidate list', () => {
      // The helper above is worth nothing unless the app path routes through it.
      // Pinned statically so a future edit cannot re-inline a bare '.output'.
      // No occurrence COUNT here — the previous `toHaveLength(1)` also matched
      // the path inside prose comments, so reflowing one turned the suite red
      // without any behaviour change (measured). The derivation is the invariant.
      expect(source).toMatch(/const\s+appEntry\s*=\s*findTestAppEntry\(/);
      expect(source).toMatch(/function findTestAppEntry\([^)]*\)[^{]*\{\s*return testAppEntryCandidates\(\)/);
    });
  });

  describe('compiled API start (DEV-3208, DEV-3289)', () => {
    // What `startTestApi` does — runtime per project, migration before the
    // server — is covered by behaviour in `dev-test-session-api.test.ts`. What
    // only the source can show is that `bringUpTestSession` goes through it,
    // with the env the API runs with.
    test('bring-up starts the API through startTestApi, handing it the API env', () => {
      expect(source).toMatch(/startTestApi\(\{[^}]*\bapiEnv\b[^}]*\}\)/);
    });

    test('the spawn derives its runtime instead of hardcoding node', () => {
      // `nest-base` bundles with `Bun.build({ target: 'bun' })`; under node that
      // output dies instantly with "__require is not a function".
      expect(source).toMatch(/spawnDetached\(\s*resolveApiRuntime\(\s*apiDir\s*\)/);
      expect(source).not.toMatch(/spawnDetached\(\s*'node',\s*\[\s*entry/);
    });

    test('the bring-up log claims no DB reset the CLI does not perform (DEV-3289)', () => {
      // It read "reset before the suite by Playwright global-setup" — true only for
      // projects whose global-setup drops the DB, which the starter's does not.
      // The claim pointed a diagnosis away from the un-migrated, long-lived test DB.
      expect(source).not.toMatch(/reset before the suite/);
    });
  });

  describe('SQL database of the test stack', () => {
    // What the plan decides is covered by behaviour in `dev-sql.test.ts`. What only the source
    // can show is that the bring-up asks for the stack's OWN database and refuses without one:
    // otherwise the suite and its migrations run against the developer's dev database.
    test('the plan never keeps the configured database', () => {
      expect(source).toMatch(/planStackDatabases\(\{[^}]*keepConfiguredSqlDb:\s*false/);
      expect(source).not.toMatch(/keepConfiguredSqlDb:\s*true/);
    });

    test('a stack that cannot get its own SQL database is refused, not started', () => {
      expect(source).toMatch(/if\s*\(\s*databases\.sqlProblem\s*\)\s*\{\s*throw\s/);
    });
  });

  describe('isStackServing — readiness predicate (DEV-3208)', () => {
    test('accepts a 2xx', () => {
      // `@lenne.tech/nest-server` answers 200 on /meta.
      expect(isStackServing(200)).toBe(true);
      expect(isStackServing(204)).toBe(true);
    });

    test('accepts a 404 — the upstream ANSWERED, which is what readiness means', () => {
      // This is the load-bearing case. `nest-base` has no /meta at all (it is a
      // nest-server endpoint), so a healthy nest-base API returns 404 there —
      // verified against a live one. Requiring 2xx would abort every nest-base
      // project's `lt dev test` on a perfectly healthy API, which is strictly
      // worse than the warn-only behaviour this ticket replaces.
      expect(isStackServing(404)).toBe(true);
    });

    test('accepts a redirect', () => {
      // A Nitro app root commonly 302s to a locale prefix.
      expect(isStackServing(302)).toBe(true);
    });

    test('rejects the gateway errors Caddy returns while the upstream boots', () => {
      // Caddy answers 502 the whole time its upstream is not yet listening, so
      // accepting it would report "ready" for a server that never came up — the
      // exact false-green this ticket exists to remove.
      expect(isStackServing(502)).toBe(false);
      expect(isStackServing(503)).toBe(false);
      expect(isStackServing(504)).toBe(false);
    });

    test('rejects curl’s could-not-connect (0)', () => {
      expect(isStackServing(0)).toBe(false);
    });

    test('accepts a 500 — the app answered, it is the suite’s job to judge it', () => {
      // A 500 comes FROM the upstream, so the process is serving. Readiness is
      // liveness, not health; failing here would hide the app's own error behind
      // an infrastructure abort.
      expect(isStackServing(500)).toBe(true);
    });
  });

  describe('unreachableStackError (DEV-3208)', () => {
    test('names the component, the URL, and the log that explains it', () => {
      const err = unreachableStackError('API', 'https://api.acme-test.localhost/meta', '/p/.lt-dev/api.test.log');
      expect(err).toBeInstanceOf(Error);
      expect(err.message).toContain('API');
      expect(err.message).toContain('https://api.acme-test.localhost/meta');
      // The log is the only place the real cause (a crash on boot) is written —
      // an abort that withholds it just moves the guesswork one step later.
      expect(err.message).toContain('/p/.lt-dev/api.test.log');
    });

    test('works for a component with no log file', () => {
      const err = unreachableStackError('App', 'https://acme-test.localhost', undefined);
      expect(err.message).toContain('App');
      expect(err.message).not.toContain('undefined');
    });
  });

  describe('bring-up aborts instead of testing against a dead stack (DEV-3208)', () => {
    test('an unreachable API throws rather than warning', () => {
      // The whole defect: the old code only `log.warn`-ed, so Playwright ran the
      // full suite against a dead API — every data-dependent spec passing
      // trivially or skipping. A run that checks nothing looked exactly like a
      // run that checks everything, which is worse than a red run.
      expect(source).toMatch(/if\s*\(\s*!apiReady\s*\)\s*throw\s+unreachableStackError\(/);
      expect(source).not.toMatch(/log\.warn\([^)]*did not answer 2xx/);
    });

    test('an unreachable App throws too', () => {
      // Same class of defect on the other half: the app wait used to discard its
      // result entirely, so a never-booting app surfaced as N confusing selector
      // failures instead of one clear cause.
      expect(source).toMatch(/if\s*\(\s*!appReady\s*\)\s*throw\s+unreachableStackError\(/);
    });

    test('both waits give up early when the process is already gone', () => {
      // Without the liveness guard, an API that crashes in 300ms still costs the
      // full 120s timeout before the abort above can fire.
      // Bounded lookahead, not `[^)]*`: the argument itself is an arrow function,
      // so its own `()` ends a negated-paren class before the match can land.
      expect(source).toMatch(/waitForHttp\([\s\S]{0,120}?gone\(pids\.api\)/);
      expect(source).toMatch(/waitForHttp\([\s\S]{0,120}?gone\(pids\.app\)/);
      expect(source).toMatch(/const\s+gone\s*=[^;]*isPidAlive/);
    });

    test('both waits use the shared readiness predicate, not the lenient default', () => {
      // The app wait used to pass `undefined` and take waitForHttp's default,
      // which accepts ANY status — Caddy's 502 included. That made the app half
      // of the check meaningless, and now that it throws it has to be right.
      expect(source).toMatch(/waitForHttp\(\s*appProbeUrl,\s*90_000,\s*isStackServing/);
      expect(source).toMatch(/waitForHttp\(\s*`\$\{apiProbeUrl\}\/meta`,\s*120_000,\s*isStackServing/);
    });

    test('both waits probe the LOOPBACK address, not the *.localhost name', () => {
      // Node is what asks here, and on Windows `*.localhost` does not resolve for
      // Node at all — the waits would time out against a stack that is up, and
      // bring-up aborts before Playwright ever starts. Probing the port also
      // measures the component rather than Caddy, which is the better question
      // for "is it alive".
      expect(source).toMatch(/const\s+appProbeUrl\s*=\s*internalUrl\(appPort\)/);
      expect(source).toMatch(/const\s+apiProbeUrl\s*=\s*internalUrl\(apiPort\)/);
      // …while the human-facing messages keep the name the developer opens.
      expect(source).toMatch(/unreachableStackError\('App',\s*appUrl/);
      expect(source).toMatch(/unreachableStackError\('API',\s*`\$\{apiUrl\}\/meta`/);
    });
  });

  describe('hasTestSession', () => {
    test('false by default', () => {
      expect(hasTestSession(projectRoot)).toBe(false);
    });
    test('true after saving a test session', () => {
      saveSession(
        projectRoot,
        { pids: { api: 4_000_000, app: 4_000_001 }, startedAt: '2026-06-05T00:00:00Z' },
        TEST_SESSION_FILE,
      );
      expect(hasTestSession(projectRoot)).toBe(true);
    });
    test('does not leak across the dev session file', () => {
      // A normal `lt dev up` session must NOT make hasTestSession() truthy.
      saveSession(projectRoot, { pids: { api: 4_000_002 }, startedAt: '2026-06-05T00:00:00Z' });
      expect(hasTestSession(projectRoot)).toBe(false);
    });
  });

  describe('tearDownTestSession — idempotent + residue-free', () => {
    test('no-op when nothing exists (silent)', async () => {
      const result = await tearDownTestSession(layout, baseIdentity, silentLog, { silent: true });
      expect(result.stopped).toEqual([]);
      expect(hasTestSession(projectRoot)).toBe(false);
    });

    test('removes session file, registry entry, and env bridge', async () => {
      // Seed: session file, registry entry, env bridge.
      saveSession(
        projectRoot,
        { pids: { api: 4_000_010, app: 4_000_011 }, startedAt: '2026-06-05T00:00:00Z' },
        TEST_SESSION_FILE,
      );

      const testId = buildTestIdentity(baseIdentity);
      const reg = loadRegistry();
      reg.projects[testId.slug] = {
        dbName: 'acme-test',
        internalPorts: { api: 4500, app: 4501 },
        path: projectRoot,
        subdomains: { api: testId.subdomains.api.hostname, app: testId.subdomains.app.hostname },
      };
      saveRegistry(reg);

      writeEnvBridge(
        projectRoot,
        {
          api: { env: { PORT: '4500' }, internalPort: 4500 },
          app: { env: { APP_URL: 'https://acme-test.localhost' }, internalPort: 4501 },
        },
        'acme-test',
        '.env.test',
      );
      expect(existsSync(join(projectRoot, '.lt-dev', '.env.test'))).toBe(true);

      // Act — silent so the missing real caddy daemon never warns.
      const result = await tearDownTestSession(layout, baseIdentity, silentLog, { silent: true });

      // Both PIDs report back as "already dead" (we deliberately used bogus PIDs).
      expect(result.stopped).toEqual(
        expect.arrayContaining([
          expect.stringContaining('api (pid 4000010, already dead)'),
          expect.stringContaining('app (pid 4000011, already dead)'),
        ]),
      );
      expect(hasTestSession(projectRoot)).toBe(false);
      expect(loadRegistry().projects[testId.slug]).toBeUndefined();
      expect(existsSync(join(projectRoot, '.lt-dev', '.env.test'))).toBe(false);
    });

    // DEV-3153: the recorded pid was the `pnpm dev` wrapper of the App fallback. It
    // exited, its `nuxt dev` kept the port, and the teardown reported
    // "app (pid …, already dead)" and moved on. Every following run then failed
    // with "port 4501 already in use" or ran against the stale server.
    (process.platform === 'win32' ? test.skip : test)(
      'stops what an exited wrapper left running instead of calling it already dead',
      async () => {
        const group = await spawnOrphanedGroup(undefined, projectRoot);
        try {
          saveSession(
            projectRoot,
            { pids: { app: group.leaderPid }, startedAt: '2026-12-09T00:00:00Z' },
            TEST_SESSION_FILE,
          );

          const result = await tearDownTestSession(layout, baseIdentity, silentLog, { silent: true });

          expect(isAlive(group.childPid)).toBe(false);
          expect(result.stopped).toContain(
            `app (pid ${group.leaderPid}, had exited; stopped the processes it left running)`,
          );
        } finally {
          group.cleanup();
        }
      },
    );

    // A stale session file names a pid that exited long ago; its number can now be the id of
    // an unrelated group whose leader exited too (a login shell's jobs, an app's helpers).
    (process.platform === 'win32' ? test.skip : test)(
      'leaves a group alone that runs outside the project under a recorded pid',
      async () => {
        const elsewhere = mkdtempSync(join(tmpdir(), 'lt-dev-test-session-foreign-'));
        const group = await spawnOrphanedGroup(undefined, elsewhere);
        try {
          saveSession(
            projectRoot,
            { pids: { app: group.leaderPid }, startedAt: '2026-12-09T00:00:00Z' },
            TEST_SESSION_FILE,
          );

          const result = await tearDownTestSession(layout, baseIdentity, silentLog, { silent: true });

          expect(isAlive(group.childPid)).toBe(true);
          expect(result.stopped.join('\n')).toContain(`app (pid ${group.leaderPid}, already dead; its process group`);
        } finally {
          group.cleanup();
          rmSync(elsewhere, { force: true, recursive: true });
        }
      },
    );

    test('second call is a clean no-op (idempotent)', async () => {
      saveSession(projectRoot, { pids: { api: 4_000_020 }, startedAt: '2026-06-05T00:00:00Z' }, TEST_SESSION_FILE);
      await tearDownTestSession(layout, baseIdentity, silentLog, { silent: true });
      const second = await tearDownTestSession(layout, baseIdentity, silentLog, { silent: true });
      expect(second.stopped).toEqual([]);
    });

    test('does not touch the dev session or its registry entry', async () => {
      // Seed a normal dev session + dev registry entry — neither must be removed.
      saveSession(projectRoot, { pids: { api: 4_000_030 }, startedAt: '2026-06-05T00:00:00Z' });
      const reg = loadRegistry();
      reg.projects[baseIdentity.slug] = {
        dbName: 'acme-local',
        internalPorts: { api: 4000, app: 4001 },
        path: projectRoot,
        subdomains: { api: 'api.acme.localhost', app: 'acme.localhost' },
      };
      saveRegistry(reg);

      await tearDownTestSession(layout, baseIdentity, silentLog, { silent: true });

      // Dev side completely untouched.
      const after = loadRegistry();
      expect(after.projects[baseIdentity.slug]).toBeDefined();
      expect(after.projects[baseIdentity.slug].dbName).toBe('acme-local');
    });

    // DEV-4180 (a customer project, `lt dev test --shard 2`): every shard's bring-up starts with a silent
    // teardown of its own stack, and that teardown removed the shared `.nuxt-test` / `.output-test`.
    // Shard 2 thereby deleted the build shard 1 had just produced and was serving, found no entry,
    // and fell back to `nuxt dev` on the same build dir: 22 specs failed for unrelated reasons.
    describe('the shared test build belongs to the stack that builds it', () => {
      const seedBuild = (): string[] => {
        const appDir = layout.appDir as string;
        mkdirSync(join(appDir, TEST_NUXT_BUILD_DIR), { recursive: true });
        mkdirSync(join(appDir, TEST_NITRO_OUTPUT_DIR, 'server'), { recursive: true });
        writeFileSync(join(appDir, TEST_NITRO_OUTPUT_DIR, 'server', 'index.mjs'), '');
        return [join(appDir, TEST_NUXT_BUILD_DIR), join(appDir, TEST_NITRO_OUTPUT_DIR)];
      };

      test('a sibling shard keeps it: shard 2 never deletes the build shard 1 serves from', async () => {
        const dirs = seedBuild();
        await tearDownTestSession(layout, baseIdentity, silentLog, { shardIndex: 2, silent: true });
        for (const dir of dirs) expect(existsSync(dir)).toBe(true);
      });

      test.each([
        ['shard 1', 1],
        ['an unsharded stack', undefined],
      ])('%s, which built it, removes it', async (_label, shardIndex) => {
        const dirs = seedBuild();
        await tearDownTestSession(layout, baseIdentity, silentLog, { shardIndex, silent: true });
        for (const dir of dirs) expect(existsSync(dir)).toBe(false);
      });
    });
  });

  describe('testAppStartPlan: how the test App starts', () => {
    test('a finished build with an entry is served as built', () => {
      expect(testAppStartPlan({ appBuild: 0, appEntry: '/app/.output-test/server/index.mjs', skipBuild: false })).toBe(
        'built',
      );
      expect(testAppStartPlan({ appBuild: 0, appEntry: '/app/.output-test/server/index.mjs', skipBuild: true })).toBe(
        'built',
      );
    });

    test('a sibling shard without an entry aborts: `nuxt dev` would rewrite the build dir shard 1 serves', () => {
      expect(testAppStartPlan({ appBuild: 0, appEntry: undefined, skipBuild: true })).toBe('abort');
    });

    test('the stack that builds falls back to `dev` when its own build failed or produced no entry', () => {
      expect(testAppStartPlan({ appBuild: 1, appEntry: undefined, skipBuild: false })).toBe('dev');
      expect(testAppStartPlan({ appBuild: null, appEntry: '/app/.output/server/index.mjs', skipBuild: false })).toBe(
        'dev',
      );
      expect(testAppStartPlan({ appBuild: 0, appEntry: undefined, skipBuild: false })).toBe('dev');
    });

    test('bringUpTestSession follows the plan and aborts instead of starting `dev` (wiring)', () => {
      const source = readFileSync(join(__dirname, '..', 'src', 'lib', 'dev-test-session.ts'), 'utf8');
      expect(source).toMatch(/testAppStartPlan\(\{/);
      // A late abort leaves nothing unfound: the API is in the session file since its start,
      // before the App build (DEV-3153). The behaviour is pinned in
      // `dev-test-session-bringup.test.ts`; this keeps the order visible from the source.
      expect(source).toMatch(/pids\.api = apiSpawn\.pid;[\s\S]{0,600}saveSession\([\s\S]*runScript\('build'\)/);
    });

    // Release review of 1.58.5: the abort came after the API start, the registry port and the
    // Caddy block, and before the session file, so that API kept running unfound and the next
    // sharded run failed on its port. The decision now comes before anything is reserved.
    test('a sibling shard without a build stops before reserving a port or starting anything', async () => {
      const registryBefore = loadRegistry();

      await expect(
        bringUpTestSession(layout, baseIdentity, silentLog, { shardIndex: 2, skipBuild: true }),
      ).rejects.toThrow(/shard 2 reuses the App build of shard 1, but no built entry exists/);

      expect(loadRegistry()).toEqual(registryBefore);
      expect(existsSync(join(projectRoot, '.lt-dev', 'state.test.2.json'))).toBe(false);
    });
  });

  // DEV-3153: allocation skips only the ports the registry names, so a process an earlier
  // run left behind sits on exactly the port this run allocates again. The working
  // directory is the one fact that ties such a listener to this checkout.
  describe('planTestPortClaim (DEV-3153)', () => {
    const owner = { command: 'node', pid: 4242 };
    // The `pnpm` wrapper that led the group has exited: the ticket's leftover.
    const leaderGone: ProcessOrigin = { leader: 'gone', pgid: 4200 };
    const base = {
      origin: leaderGone,
      owner,
      platform: 'darwin' as NodeJS.Platform,
      port: 4500,
      projectRoots: ['/work/acme'],
    };
    const running = (fields: Partial<Extract<ProcessOrigin, { leader: 'running' }>>): ProcessOrigin => ({
      adopted: true,
      leader: 'running',
      leaderCommand: 'node',
      leaderCwd: '/work/acme/projects/api',
      parentCommand: 'launchd',
      parentPid: 1,
      pgid: 4242,
      ...fields,
    });

    test('a leftover running inside the project is reclaimed', () => {
      expect(planTestPortClaim({ ...base, cwd: '/work/acme/projects/app' })).toEqual({
        command: 'node',
        cwd: '/work/acme/projects/app',
        kind: 'reclaim',
        pid: 4242,
        port: 4500,
      });
    });

    test('any spelling of the project root counts (macOS reports /private/var for /var)', () => {
      const claim = planTestPortClaim({
        ...base,
        cwd: '/private/var/t/acme/projects/api',
        projectRoots: ['/var/t/acme', '/private/var/t/acme'],
      });
      expect(claim.kind).toBe('reclaim');
    });

    test('a sibling checkout of the same project is not inside it', () => {
      expect(planTestPortClaim({ ...base, cwd: '/work/acme-2314/projects/app' })).toEqual({
        kind: 'refuse',
        message:
          'test internal port 4500 already in use by node (pid 4242), which runs outside this project ' +
          '(/work/acme-2314/projects/app) and was left running.',
      });
    });

    test('a working directory that could not be read is never a match', () => {
      expect(planTestPortClaim({ ...base, cwd: undefined })).toEqual({
        kind: 'refuse',
        message:
          'test internal port 4500 already in use by node (pid 4242), whose working directory could not be read, ' +
          'so it was left running.',
      });
    });

    test('a leftover whose run ended and whose leader init adopted is reclaimed', () => {
      const claim = planTestPortClaim({ ...base, cwd: '/work/acme/projects/api', origin: running({}) });
      expect(claim.kind).toBe('reclaim');
    });

    // A server started by hand in the project (a terminal, an editor, an agent's shell), or the
    // stack of a `lt dev test` that still runs: its working directory is in the project too.
    test('a process whose starter still runs is no leftover, even inside the project', () => {
      expect(
        planTestPortClaim({
          ...base,
          cwd: '/work/acme/projects/api',
          origin: running({ adopted: false, parentCommand: 'zsh', parentPid: 777 }),
        }),
      ).toEqual({
        kind: 'refuse',
        message:
          'test internal port 4500 already in use by node (pid 4242), whose starter zsh (pid 777) still runs, ' +
          'so it is no leftover and was left running.',
      });
    });

    // An app launched from the Dock is adopted by init at birth and leads the group of every
    // process it spawns, a debug session in the project included. Its leader runs elsewhere.
    test('a process in the group of an app that runs outside the project is refused', () => {
      expect(
        planTestPortClaim({
          ...base,
          cwd: '/work/acme/projects/api',
          origin: running({ leaderCommand: 'Code Helper', leaderCwd: '/', pgid: 900 }),
        }),
      ).toEqual({
        kind: 'refuse',
        message:
          'test internal port 4500 already in use by node (pid 4242), whose process group belongs to ' +
          'Code Helper (pid 900) outside this project (/), so it was left running.',
      });
      expect(
        planTestPortClaim({ ...base, cwd: '/work/acme/projects/api', origin: running({ leaderCwd: undefined }) }).kind,
      ).toBe('refuse');
    });

    // A worktree inside the checkout (`.claude/worktrees/<name>`, a `.git` file at its top) or
    // a submodule is another checkout, even though its path lies under the project root.
    test('a process in a checkout nested in the project is refused', () => {
      // `exists` receives platform paths (`D:\work\…` on Windows), hence `resolvePath`.
      const exists = (path: string) => path === resolvePath('/work/acme/.claude/worktrees/feat/.git');
      const cwd = '/work/acme/.claude/worktrees/feat/projects/api';
      expect(planTestPortClaim({ ...base, cwd, exists })).toEqual({
        kind: 'refuse',
        message:
          'test internal port 4500 already in use by node (pid 4242), which runs in another checkout nested in ' +
          `this project (${resolvePath('/work/acme/.claude/worktrees/feat')}) and was left running.`,
      });
      // The adopted leader is held to the same rule as the owner.
      expect(
        planTestPortClaim({
          ...base,
          cwd: '/work/acme/projects/api',
          exists,
          origin: running({ leaderCwd: cwd }),
        }).kind,
      ).toBe('refuse');
      // The project root's own `.git` does not count: it is this checkout.
      expect(
        planTestPortClaim({
          ...base,
          cwd: '/work/acme/projects/api',
          exists: (path) => path === '/work/acme/.git',
        }).kind,
      ).toBe('reclaim');
    });

    test('a process group that could not be read is never a match', () => {
      expect(planTestPortClaim({ ...base, cwd: '/work/acme/projects/app', origin: undefined })).toEqual({
        kind: 'refuse',
        message:
          'test internal port 4500 already in use by node (pid 4242), whose process group could not be read, ' +
          'so it was left running.',
      });
    });

    test('an owner the platform could not name is refused as before', () => {
      expect(planTestPortClaim({ ...base, cwd: undefined, owner: undefined })).toEqual({
        kind: 'refuse',
        message: 'test internal port 4500 already in use by an unidentified process.',
      });
    });

    test('Windows keeps the plain refusal, even for a process inside the project', () => {
      expect(
        planTestPortClaim({
          ...base,
          cwd: 'C:\\work\\acme\\projects\\app',
          platform: 'win32',
          projectRoots: ['C:\\work\\acme'],
        }),
      ).toEqual({ kind: 'refuse', message: 'test internal port 4500 already in use by node (pid 4242).' });
    });
  });

  describe('buildShardPlaywrightInvocation (DEV-2676 skip-gate regression)', () => {
    // Both fixtures pass an EXPLICIT env so the resolution is hermetic: a runner
    // shell that exports the documented `LT_PM_BIN` / `LT_PNPM_BIN` overrides must
    // not flip the pnpm fixture off its fallback (no lockfile + empty env → pnpm).
    const pnpm = pickPackageManager('/does-not-exist', {} as NodeJS.ProcessEnv);
    const npm = pickPackageManager('/does-not-exist', { LT_PM_BIN: 'npm' } as NodeJS.ProcessEnv);

    test('NEVER injects a --reporter flag — that would replace the project reporter list', () => {
      // The whole ticket: a CLI `--reporter` REPLACES playwright.config.ts's
      // `reporter` array, dropping the DEV-2098 no-skips release gate. The shard
      // path must therefore leave the reporter to the project config.
      const { args } = buildShardPlaywrightInvocation(pnpm, 1, 2, [], '/tmp/report');
      // `.startsWith('--reporter')` subsumes the exact old `--reporter=line` string.
      expect(args.some((a) => a.startsWith('--reporter'))).toBe(false);
    });

    test('pnpm: exec playwright test --shard=i/N with forwarded args, no reporter', () => {
      const { args } = buildShardPlaywrightInvocation(pnpm, 2, 3, ['forms-audit', '--grep', 'E32'], '/tmp/r');
      expect(args).toEqual(['exec', 'playwright', 'test', '--shard=2/3', 'forms-audit', '--grep', 'E32']);
    });

    test('npm: keeps the `--` separator before the binary, still no reporter', () => {
      const { args } = buildShardPlaywrightInvocation(npm, 1, 2, [], '/tmp/r');
      expect(args).toEqual(['exec', '--', 'playwright', 'test', '--shard=1/2']);
      expect(args.some((a) => a.startsWith('--reporter'))).toBe(false);
    });

    test('isolates the HTML reporter per shard + forces open:never (shard-safe, generic no-op)', () => {
      // The one config reporter that is shard-hostile: N shards share one project
      // dir and would all write `playwright-report/`. A per-shard output dir +
      // `open: never` keep them from racing; both env vars are inert when the
      // project has no HTML reporter.
      const { env } = buildShardPlaywrightInvocation(pnpm, 4, 4, [], '/root/.lt-dev/shard.4.playwright-report');
      expect(env.PLAYWRIGHT_HTML_OPEN).toBe('never');
      expect(env.PLAYWRIGHT_HTML_OUTPUT_DIR).toBe('/root/.lt-dev/shard.4.playwright-report');
      // Pin the env to EXACTLY these two keys: it is spread into the real shard
      // process, so a stray key would silently shadow one of its vars.
      expect(Object.keys(env).sort()).toEqual(['PLAYWRIGHT_HTML_OPEN', 'PLAYWRIGHT_HTML_OUTPUT_DIR']);
    });

    test('npm: forwarded args survive verbatim AFTER the `--` separator, in order', () => {
      const { args } = buildShardPlaywrightInvocation(npm, 2, 2, ['forms-audit', '--grep', 'E32'], '/tmp/r');
      expect(args).toEqual(['exec', '--', 'playwright', 'test', '--shard=2/2', 'forms-audit', '--grep', 'E32']);
    });

    test('shardReportDir gives each shard its OWN report dir — the isolation guarantee', () => {
      // The per-shard-distinctness (which buildShardPlaywrightInvocation only
      // echoes) lives here, so prove it directly: same root, different index →
      // different dir. This is what stops N shards racing on one report folder.
      // The expectation is built with `join` rather than spelled out: the helper
      // hands a real filesystem path to Playwright, so `\` is the correct
      // separator on Windows and a `/`-literal would only pin the POSIX spelling.
      expect(shardReportDir('/root', 1)).toBe(join('/root', '.lt-dev', 'shard.1.playwright-report'));
      expect(shardReportDir('/root', 1)).not.toBe(shardReportDir('/root', 2));
    });
  });
});

describe('Chromium system libraries on Linux (lt dev test)', () => {
  test("reads Playwright's own host validation warning, which `playwright install` prints with exit 0", () => {
    const stderr = [
      'Playwright Host validation warning: ',
      '╔══════════════════════════════════════════════════════╗',
      '║ Host system is missing dependencies to run browsers. ║',
      '║ Please install them with the following command:      ║',
      '║     sudo pnpm exec playwright install-deps           ║',
    ].join('\n');
    expect(playwrightHostDepsMissing(stderr)).toBe(true);
    expect(playwrightHostDepsMissing('')).toBe(false);
    expect(playwrightHostDepsMissing(null)).toBe(false);
    expect(playwrightHostDepsMissing('Downloading Chromium 140 … done')).toBe(false);
  });

  test("names install-deps in the app's package manager, keeping PATH under sudo (fnm/nvm)", () => {
    const pnpm = pickPackageManager('/does-not-exist', {} as NodeJS.ProcessEnv);
    const npm = pickPackageManager('/does-not-exist', { LT_PM_BIN: 'npm' } as NodeJS.ProcessEnv);
    expect(playwrightHostDepsCommand(pnpm)).toBe('sudo env "PATH=$PATH" pnpm exec playwright install-deps chromium');
    expect(playwrightHostDepsCommand(npm)).toBe('sudo env "PATH=$PATH" npm exec -- playwright install-deps chromium');
  });
});

describe('testBuildIgnoreGlobs (.gitignore of the test build trees)', () => {
  test('an Angular app gets only .output-* (no .nuxt tree), a Nuxt app both', () => {
    const angular = mkdtempSync(join(tmpdir(), 'lt-ignore-ng-'));
    const nuxt = mkdtempSync(join(tmpdir(), 'lt-ignore-nuxt-'));
    try {
      writeFileSync(join(angular, 'angular.json'), '{}');
      writeFileSync(join(nuxt, 'nuxt.config.ts'), 'export default {};');
      expect(testBuildIgnoreGlobs(angular)).toEqual(['.output-*']);
      expect(testBuildIgnoreGlobs(nuxt)).toEqual(['.nuxt-*', '.output-*']);
    } finally {
      rmSync(angular, { force: true, recursive: true });
      rmSync(nuxt, { force: true, recursive: true });
    }
  });
});

describe('missing Chromium libraries on Linux, decided by ldd (Playwright 1.64.1 never warns)', () => {
  // `playwright install --dry-run chromium` of playwright-core 1.64.1 (captured on macOS; the
  // Linux run prints the same lines with these paths, see the 1.58.1 retest on Ubuntu 24.04 arm64).
  const DRY_RUN = [
    'Chrome for Testing 156.0.8078.4 (playwright chromium v1248)',
    '  Install location:    /home/dev/.cache/ms-playwright/chromium-1248',
    '  Download url:        https://cdn.playwright.dev/builds/cft/156.0.8078.4/linux-arm64/chrome-linux-arm64.zip',
    '',
    'FFmpeg (playwright ffmpeg v1013)',
    '  Install location:    /home/dev/.cache/ms-playwright/ffmpeg-1013',
    '  Download url:        https://cdn.playwright.dev/dbazure/download/playwright/builds/ffmpeg/1013/ffmpeg-linux-arm64.zip',
    '',
    'Chrome Headless Shell 156.0.8078.4 (playwright chromium-headless-shell v1248)',
    '  Install location:    /home/dev/.cache/ms-playwright/chromium_headless_shell-1248',
    '  Download url:        https://cdn.playwright.dev/builds/cft/156.0.8078.4/linux-arm64/chrome-headless-shell-linux-arm64.zip',
    '',
  ].join('\n');
  // `ldd` of glibc on Ubuntu 24.04 aarch64 with one library removed (captured verbatim): the
  // missing one is listed twice, and ldd exits 0.
  const LDD_REAL = [
    '\tlinux-vdso.so.1 (0x0000ffffb2629000)',
    '\tlibapt-private.so.0.0 => /lib/aarch64-linux-gnu/libapt-private.so.0.0 (0x0000ffffb2530000)',
    '\tlibapt-pkg.so.6.0 => not found',
    '\tlibstdc++.so.6 => /lib/aarch64-linux-gnu/libstdc++.so.6 (0x0000ffffb22a0000)',
    '\tlibc.so.6 => /lib/aarch64-linux-gnu/libc.so.6 (0x0000ffffb20a0000)',
    '\t/lib/ld-linux-aarch64.so.1 (0x0000ffffb25e0000)',
    '\tlibapt-pkg.so.6.0 => not found',
  ].join('\n');

  test('reads every install location from the dry run', () => {
    expect(playwrightInstallLocations(DRY_RUN)).toEqual([
      '/home/dev/.cache/ms-playwright/chromium-1248',
      '/home/dev/.cache/ms-playwright/ffmpeg-1013',
      '/home/dev/.cache/ms-playwright/chromium_headless_shell-1248',
    ]);
  });

  test('reads the not-found libraries from real ldd output, once each', () => {
    expect(lddMissingLibraries(LDD_REAL)).toEqual(['libapt-pkg.so.6.0']);
    expect(lddMissingLibraries('\tlibc.so.6 => /lib/aarch64-linux-gnu/libc.so.6 (0x0000ffffb20a0000)')).toEqual([]);
  });

  test("finds the binaries in the Chrome for Testing folders Playwright's own check misses", () => {
    const root = mkdtempSync(join(tmpdir(), 'lt-pw-cache-'));
    try {
      const make = (rel: string) => {
        const file = join(root, rel);
        mkdirSync(join(file, '..'), { recursive: true });
        writeFileSync(file, '');
      };
      make('chromium-1248/chrome-linux-arm64/chrome');
      make('chromium_headless_shell-1248/chrome-headless-shell-linux-arm64/chrome-headless-shell');
      make('ffmpeg-1013/ffmpeg-linux');
      expect(chromiumExecutables(join(root, 'chromium-1248'))).toEqual([
        join(root, 'chromium-1248/chrome-linux-arm64/chrome'),
      ]);
      expect(chromiumExecutables(join(root, 'chromium_headless_shell-1248'))).toEqual([
        join(root, 'chromium_headless_shell-1248/chrome-headless-shell-linux-arm64/chrome-headless-shell'),
      ]);
      expect(chromiumExecutables(join(root, 'ffmpeg-1013'))).toEqual([]);
      expect(chromiumExecutables(join(root, 'not-there'))).toEqual([]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test('dry run, then ldd on each binary: the union of what is missing', () => {
    const pnpm = pickPackageManager('/does-not-exist', {} as NodeJS.ProcessEnv);
    const calls: string[] = [];
    const files: Record<string, string[]> = {
      '/home/dev/.cache/ms-playwright/chromium-1248': ['chrome-linux-arm64', 'INSTALLATION_COMPLETE'],
      '/home/dev/.cache/ms-playwright/chromium_headless_shell-1248': ['chrome-headless-shell-linux-arm64'],
      '/home/dev/.cache/ms-playwright/ffmpeg-1013': ['ffmpeg-linux'],
    };
    // Built with the same `join` as the code, so the expectation holds on the Windows runner too.
    const chrome = join('/home/dev/.cache/ms-playwright/chromium-1248', 'chrome-linux-arm64', 'chrome');
    const shell = join(
      '/home/dev/.cache/ms-playwright/chromium_headless_shell-1248',
      'chrome-headless-shell-linux-arm64',
      'chrome-headless-shell',
    );
    const missing = missingChromiumLibraries('/app', pnpm, {
      exists: (path) => [chrome, shell].includes(path),
      platform: 'linux',
      readdir: (dir) => files[dir] ?? [],
      run: (command, args) => {
        calls.push([command, ...args].join(' '));
        if (command === 'ldd') {
          return {
            status: 0,
            stdout:
              args[0] === chrome
                ? '\tlibglib-2.0.so.0 => not found\n\tlibnss3.so => not found'
                : '\tlibglib-2.0.so.0 => not found',
          };
        }
        return { status: 0, stdout: DRY_RUN };
      },
    });
    expect(missing).toEqual(['libglib-2.0.so.0', 'libnss3.so']);
    expect(calls).toEqual(['pnpm exec playwright install --dry-run chromium', `ldd ${chrome}`, `ldd ${shell}`]);
  });

  test("keeps ldd's order, so the library Chromium fails on first leads the warning", () => {
    // The not-found libraries in ldd's order on a bare Ubuntu 24.04 arm64 (1.58.2 retest). Sorted
    // by code point, libXcomposite came first and libglib-2.0 vanished in "and 17 more".
    const notFound = (libs: string) =>
      libs
        .split(' ')
        .map((lib) => `\t${lib} => not found`)
        .join('\n');
    const chromeLibs =
      'libglib-2.0.so.0 libgobject-2.0.so.0 libnspr4.so libnss3.so libnssutil3.so libsmime3.so libgio-2.0.so.0 libatk-1.0.so.0 libatk-bridge-2.0.so.0 libcups.so.2 libxkbcommon.so.0 libasound.so.2 libgbm.so.1 libcairo.so.2 libpango-1.0.so.0 libXcomposite.so.1 libXdamage.so.1 libXfixes.so.3 libXrandr.so.2 libatspi.so.0';
    const shellLibs =
      'libglib-2.0.so.0 libgobject-2.0.so.0 libnspr4.so libnss3.so libnssutil3.so libgio-2.0.so.0 libatk-1.0.so.0 libXcomposite.so.1 libXdamage.so.1 libXfixes.so.3 libXrandr.so.2 libgbm.so.1 libxkbcommon.so.0 libasound.so.2 libatspi.so.0';
    const pnpm = pickPackageManager('/does-not-exist', {} as NodeJS.ProcessEnv);
    const chrome = join('/home/dev/.cache/ms-playwright/chromium-1248', 'chrome-linux-arm64', 'chrome');
    const shell = join(
      '/home/dev/.cache/ms-playwright/chromium_headless_shell-1248',
      'chrome-headless-shell-linux-arm64',
      'chrome-headless-shell',
    );
    const missing = missingChromiumLibraries('/app', pnpm, {
      exists: (path) => [chrome, shell].includes(path),
      platform: 'linux',
      readdir: (dir) =>
        dir.endsWith('chromium-1248')
          ? ['chrome-linux-arm64']
          : dir.endsWith('chromium_headless_shell-1248')
            ? ['chrome-headless-shell-linux-arm64']
            : [],
      run: (command, args) =>
        command === 'ldd'
          ? { status: 0, stdout: notFound(args[0] === chrome ? chromeLibs : shellLibs) }
          : { status: 0, stdout: DRY_RUN },
    });
    expect(missing.slice(0, 3)).toEqual(['libglib-2.0.so.0', 'libgobject-2.0.so.0', 'libnspr4.so']);
    expect(missing).toHaveLength(20);

    const warnings: string[] = [];
    ensurePlaywrightBrowsers('/app', pnpm, undefined, (m) => warnings.push(m), {
      install: () => ({ status: 0, stderr: '' }),
      missing: () => missing,
    });
    expect(warnings[0]).toContain('(libglib-2.0.so.0, libgobject-2.0.so.0, libnspr4.so and 17 more)');
  });

  test('not Linux, or a dry run that fails: nothing checked, nothing reported', () => {
    const pnpm = pickPackageManager('/does-not-exist', {} as NodeJS.ProcessEnv);
    let ran = false;
    const run = () => {
      ran = true;
      return { status: 1, stdout: '' };
    };
    expect(missingChromiumLibraries('/app', pnpm, { platform: 'darwin', run })).toEqual([]);
    expect(ran).toBe(false);
    expect(missingChromiumLibraries('/app', pnpm, { platform: 'linux', run })).toEqual([]);
  });
});

describe('ensurePlaywrightBrowsers warns before the suite (the 1.58.1 hint never came)', () => {
  const pnpm = pickPackageManager('/does-not-exist', {} as NodeJS.ProcessEnv);
  // What Playwright 1.64.1 really does on a fresh Ubuntu: exit 0, nothing on stderr.
  const silentInstall = () => ({ status: 0, stderr: '' });

  test('libraries missing although Playwright stays silent: a warning that names them and the fix', () => {
    const warnings: string[] = [];
    ensurePlaywrightBrowsers('/app', pnpm, undefined, (m) => warnings.push(m), {
      install: silentInstall,
      missing: () => ['libasound.so.2', 'libglib-2.0.so.0', 'libnss3.so', 'libnspr4.so'],
    });
    expect(warnings[0]).toContain('libasound.so.2, libglib-2.0.so.0, libnss3.so and 1 more');
    expect(warnings[1]).toBe(`  Install them once: ${playwrightHostDepsCommand(pnpm)}`);
  });

  test('nothing missing: no warning', () => {
    const warnings: string[] = [];
    ensurePlaywrightBrowsers('/app', pnpm, undefined, (m) => warnings.push(m), {
      install: silentInstall,
      missing: () => [],
    });
    expect(warnings).toEqual([]);
  });

  test('a failed install says so and skips the library check', () => {
    const infos: string[] = [];
    let checked = false;
    ensurePlaywrightBrowsers('/app', pnpm, (m) => infos.push(m), undefined, {
      install: () => ({ status: 1, stderr: '' }),
      missing: () => {
        checked = true;
        return ['libglib-2.0.so.0'];
      },
    });
    expect(infos[0]).toContain('playwright install chromium failed');
    expect(checked).toBe(false);
  });
});

describe('buildShardRunnerEnv — the Playwright runner of one lt dev test --shard', () => {
  const base = {
    apiLogPath: '/p/.lt-dev/api.test.2.log',
    appEnv: { BASE_URL: 'https://api.shop-test-2.localhost', PATH: '/usr/bin' },
    dbName: 'shop-test-2',
    outcomeDir: '/tmp/o2',
    reporterEnv: { PLAYWRIGHT_HTML_OPEN: 'never', PLAYWRIGHT_HTML_OUTPUT_DIR: '/p/.lt-dev/shard.2.playwright-report' },
    total: 3,
  };

  test("loads lt's outcome reporter, so a shard that skipped every test cannot read as passed", () => {
    // Inline in runShardedTestSession, dropping this spread left every suite green (1.64.1 review).
    expect(buildShardRunnerEnv(base)).toMatchObject({
      [PLAYWRIGHT_EXTRA_REPORTER_ENV]: outcomeReporterPath(),
      [TEST_OUTCOME_DIR_ENV]: '/tmp/o2',
    });
  });

  test("keeps the shard's stack, database, API log and HTML report isolation", () => {
    expect(buildShardRunnerEnv(base)).toMatchObject({
      BASE_URL: 'https://api.shop-test-2.localhost',
      LT_DEV_TEST_SHARDS: '3',
      MONGO_URI: 'mongodb://127.0.0.1/shop-test-2',
      NEST_SERVER_LOG: '/p/.lt-dev/api.test.2.log',
      PATH: '/usr/bin',
      PLAYWRIGHT_HTML_OPEN: 'never',
      PLAYWRIGHT_HTML_OUTPUT_DIR: '/p/.lt-dev/shard.2.playwright-report',
    });
    expect(buildShardRunnerEnv({ ...base, apiLogPath: undefined })).not.toHaveProperty('NEST_SERVER_LOG');
  });

  test('a reporter the shell already sets is kept', () => {
    const env = buildShardRunnerEnv({ ...base, appEnv: { [PLAYWRIGHT_EXTRA_REPORTER_ENV]: '/my/reporter.js' } });
    expect(env[PLAYWRIGHT_EXTRA_REPORTER_ENV]).toBe('/my/reporter.js');
    expect(env).not.toHaveProperty(TEST_OUTCOME_DIR_ENV);
  });
});

describe('buildTestRunnerEnv — the Playwright runner of an unsharded lt dev test', () => {
  test("carries the test build dirs, so a spec that starts the built server finds this run's build", () => {
    // ng-base-starter's ssr-internal-api-url.spec.ts starts `${NG_OUTPUT_DIR:-.output}/server/index.mjs`
    // itself. Without NG_OUTPUT_DIR it looked in `.output/` and skipped, although the stack had just
    // built `.output-test/`; the sharded runner already got the dirs through ctx.appEnv.
    const env = buildTestRunnerEnv({ baseEnv: { PATH: '/usr/bin' }, bridgeEnv: {}, dbName: 'shop-test' });
    expect(env).toMatchObject({
      NG_OUTPUT_DIR: TEST_NITRO_OUTPUT_DIR,
      NITRO_OUTPUT_DIR: TEST_NITRO_OUTPUT_DIR,
      NUXT_BUILD_DIR: TEST_NUXT_BUILD_DIR,
      PATH: '/usr/bin',
    });
  });

  test('the test build dirs win over a shell export, as for the app process', () => {
    const env = buildTestRunnerEnv({
      baseEnv: { NG_OUTPUT_DIR: '.output', NITRO_OUTPUT_DIR: '.output' },
      bridgeEnv: {},
      dbName: 'shop-test',
    });
    expect(env.NG_OUTPUT_DIR).toBe(TEST_NITRO_OUTPUT_DIR);
    expect(env.NITRO_OUTPUT_DIR).toBe(TEST_NITRO_OUTPUT_DIR);
  });

  test('keeps the bridge, the stack database and the API log as before', () => {
    const env = buildTestRunnerEnv({
      apiLogPath: '/p/.lt-dev/api.test.log',
      baseEnv: { BASE_URL: 'https://api.shop.localhost', MONGO_URI: 'mongodb://127.0.0.1/shop-local' },
      bridgeEnv: { BASE_URL: 'https://api.shop-test.localhost', LT_DEV_ACTIVE: 'true' },
      dbName: 'shop-test',
    });
    expect(env).toMatchObject({
      BASE_URL: 'https://api.shop-test.localhost',
      LT_DEV_ACTIVE: 'true',
      MONGO_URI: 'mongodb://127.0.0.1/shop-test',
      NEST_SERVER_LOG: '/p/.lt-dev/api.test.log',
    });
    expect(buildTestRunnerEnv({ baseEnv: {}, bridgeEnv: {}, dbName: 'shop-test' })).not.toHaveProperty(
      'NEST_SERVER_LOG',
    );
  });
  test("with an outcome dir, Playwright also loads lt's outcome reporter (counts for a run that skipped everything)", () => {
    const env = buildTestRunnerEnv({ baseEnv: {}, bridgeEnv: {}, dbName: 'shop-test', outcomeDir: '/tmp/o' });
    expect(env).toMatchObject({
      [PLAYWRIGHT_EXTRA_REPORTER_ENV]: outcomeReporterPath(),
      [TEST_OUTCOME_DIR_ENV]: '/tmp/o',
    });
    expect(buildTestRunnerEnv({ baseEnv: {}, bridgeEnv: {}, dbName: 'shop-test' })).not.toHaveProperty(
      PLAYWRIGHT_EXTRA_REPORTER_ENV,
    );
  });

  test('a reporter the shell or the bridge already sets is kept', () => {
    const env = buildTestRunnerEnv({
      baseEnv: { [PLAYWRIGHT_EXTRA_REPORTER_ENV]: '/my/reporter.js' },
      bridgeEnv: {},
      dbName: 'shop-test',
      outcomeDir: '/tmp/o',
    });
    expect(env[PLAYWRIGHT_EXTRA_REPORTER_ENV]).toBe('/my/reporter.js');
    expect(env).not.toHaveProperty(TEST_OUTCOME_DIR_ENV);
  });
});
