import { existsSync } from 'fs';
import { GluegunCommand } from 'gluegun';
import { join } from 'path';

import { ExtendedGluegunToolbox } from '../../interfaces/extended-gluegun-toolbox';
import {
  caddyAvailable,
  CaddyRoute,
  healCaddyfile,
  reloadCaddy,
  removeProjectBlock,
  upsertProjectBlock,
} from '../../lib/caddy';
import { CommandHelp } from '../../lib/command-help';
import { isApiCompiledRequested, startCompiledApi } from '../../lib/dev-api-launch';
import { caddyGateOutcome, ensureLtDevCaddy, printCaddyGate } from '../../lib/dev-caddy-gate';
import { buildDevEnv } from '../../lib/dev-env';
import { writeEnvBridge } from '../../lib/dev-env-bridge';
import { classicFallbackLine } from '../../lib/dev-fallback';
import { buildIdentity } from '../../lib/dev-identity';
import { describeLog, diagnoseLog } from '../../lib/dev-log-tail';
import { pickPackageManager } from '../../lib/dev-package-manager';
import { addToGitignore, agentDocFiles, autoPatch, patchClaudeMd } from '../../lib/dev-patches';
import { privilegedPortProblem } from '../../lib/dev-privileged-ports';
import {
  dropStalePids,
  killProcessGroup,
  probePorts,
  spawnDetached,
  terminateProcessGroup,
} from '../../lib/dev-process';
import { deriveDbName, resolveLayout } from '../../lib/dev-project';
import { collectDevPrunePlan, removeWorktreeStackRecords } from '../../lib/dev-prune';
import { caddyRestartCommand, resolveCaddyBin } from '../../lib/dev-service';
import {
  describeSqlFailure,
  displaySqlUrl,
  dropSqlDatabases,
  ensureSqlDatabase,
  listSqlDatabaseNames,
  localSqlSource,
  planStackDatabases,
  sqlDriverLabel,
  sqlRemovalTargets,
} from '../../lib/dev-sql';
import { waitForStartup } from '../../lib/dev-startup';
import {
  classifyComponentHealth,
  type ComponentHealth,
  detectSlugConflict,
  type DevSessionState,
  healthAfterStackPortMove,
  loadRegistry,
  loadSession,
  planStackPorts,
  saveRegistry,
  saveSession,
  startTimeToRecord,
  STARTUP_GRACE_MS,
  takenInternalPorts,
  withRegistryLock,
} from '../../lib/dev-state';
import {
  dropDatabases,
  gitMainRepoRoot,
  listDatabaseNames,
  mainCheckoutApiDir,
  resolveDevIdentity,
} from '../../lib/dev-ticket';
import { detectFrontendKind } from '../../lib/frontend-kind';

/**
 * Start API + App behind Caddy with project-specific URLs.
 *
 * Pre-flight:
 * - Caddy must be installed and running (otherwise points to install)
 * - No existing `lt dev up` session for THIS project
 * - Internal upstream ports must be free
 *
 * Process:
 * 1. Resolve layout + identity
 * 2. Allocate (or reuse) internal upstream ports
 * 3. Upsert Caddy block + reload
 * 4. Spawn API + App detached, log into `<root>/.lt-dev/{api,app}.log`
 * 5. Persist registry entry + session state
 *
 * Env-vars injected (see lib/dev-env.ts):
 *   PORT, BASE_URL, APP_URL, NUXT_API_URL, NUXT_PUBLIC_API_URL,
 *   NUXT_PUBLIC_SITE_URL, NG_* (the same values for an Angular app, plus
 *   NG_PUBLIC_STORAGE_PREFIX), NUXT_SESSION_PASSWORD,
 *   NSC__MONGOOSE__URI, NSC__BASE_URL, NSC__APP_URL, DATABASE_URL,
 *   NUXT_PUBLIC_API_PROXY=false (Caddy makes vite-proxy obsolete).
 */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)}GB`;
}

function formatRotationNote(label: string, archivePath: string, previousSize: number): string {
  const size = formatBytes(previousSize);
  const huge = previousSize > 100 * 1024 * 1024 ? ' (large — consider fixing noisy warnings)' : '';
  return `Rotated previous ${label} log → ${archivePath} (${size})${huge}`;
}

/**
 * Print the project's bound URLs (app, api, db) as a small info block.
 *
 * Used in two places so the user always sees the URLs next to the PIDs —
 * once after a successful `up` and once when `up` short-circuits on
 * "Already running". Falls back gracefully when only one of api/app is
 * present (single-side projects).
 */
function printProjectUrls(
  info: (message: string) => void,
  options: {
    apiHostname?: string;
    apiUpstreamPort?: number;
    appHostname?: string;
    appUpstreamPort?: number;
    /** Credential-free database URLs (`registryDbUrls`). */
    dbUrls?: string[];
  },
): void {
  if (options.appHostname) {
    const arrow = options.appUpstreamPort ? `  →  127.0.0.1:${options.appUpstreamPort}` : '';
    info(`  app: https://${options.appHostname}${arrow}`);
  }
  if (options.apiHostname) {
    const arrow = options.apiUpstreamPort ? `  →  127.0.0.1:${options.apiUpstreamPort}` : '';
    info(`  api: https://${options.apiHostname}${arrow}`);
  }
  for (const url of options.dbUrls ?? []) {
    info(`  db:  ${url}`);
  }
}

const UpCommand: GluegunCommand = {
  alias: ['u'],
  description: 'Start API + App behind Caddy',
  hidden: false,
  name: 'up',
  run: async (toolbox: ExtendedGluegunToolbox) => {
    const {
      filesystem,
      parameters,
      print: { colors, error, info, success, warning },
    } = toolbox;

    const layout = resolveLayout(filesystem.cwd(), filesystem);
    if (!layout.apiDir && !layout.appDir) {
      error(
        'No lt project detected at this path. Expected an API (src/config.env.ts or nest-cli.json), ' +
          'an App (nuxt.config.ts or angular.json), or a monorepo with projects/api and/or projects/app.',
      );
      if (!parameters.options.fromGluegunMenu) process.exit(1);
      return 'dev up: not a project';
    }
    // When lt dev up cannot start the stack, the project still runs the classic way; every
    // failure below that is about Caddy or a crashing component says so, in the same words as the
    // CLAUDE.md block (dev-fallback.ts).
    const printFallback = (): void =>
      info(
        colors.dim(
          classicFallbackLine(
            { api: Boolean(layout.apiDir), app: Boolean(layout.appDir) },
            toolbox.pm.run('start', toolbox.pm.detect(layout.root)),
          ),
        ),
      );

    // Pre-flight: Caddy
    if (!(await caddyAvailable())) {
      error('caddy is not installed. Run `lt dev install` first.');
      printFallback();
      if (!parameters.options.fromGluegunMenu) process.exit(1);
      return 'dev up: caddy missing';
    }
    // Repairs the Caddyfile, starts Caddy on Windows, and refuses a Caddy lt dev did not start.
    const caddyState = await ensureLtDevCaddy();
    if (!caddyState.ok) {
      printCaddyGate(caddyState, { error, info });
      printFallback();
      if (!parameters.options.fromGluegunMenu) process.exit(1);
      return `dev up: ${caddyGateOutcome(caddyState)}`;
    }
    if (caddyState.started)
      info(
        colors.dim(
          `Started Caddy (no service ${process.platform === 'win32' ? 'on Windows' : 'without systemd'}; \`lt dev up\` starts it when needed).`,
        ),
      );

    // Ticket-aware: in a `lt ticket` worktree (tagged by a `.lt-dev/ticket`
    // marker) — or with an explicit `--ticket <name>` — the slug / URLs / DB are
    // suffixed so the stack is fully isolated from the base dev session and every
    // other ticket. Any other linked git worktree (a Claude Code worktree under
    // `.claude/worktrees/<name>`) gets `<slug>-wt-<folder>` the same way (DEV-4564).
    // The main checkout keeps the plain project identity.
    const { dbName, identity, ticket, worktree } = resolveDevIdentity(layout, { ticket: parameters.options.ticket });

    // `--api-compiled`: run the API compiled (`node dist`) instead of ts-node.
    // Trades hot reload for stability — ts-node intermittently dies under browser
    // load without a stacktrace (DEV-2525); `lt dev test` already runs compiled.
    const apiCompiled = isApiCompiledRequested(parameters.options);

    // Guard against two checkouts of the SAME project (same package.json "name"
    // → same slug → shared URLs / ports / DB / Caddy block). If another checkout
    // is already RUNNING under this slug, abort with a clear message — otherwise
    // both fight over the same ports and one `lt dev down` unroutes the other.
    {
      const conflict = detectSlugConflict(identity.slug, layout.root);
      if (conflict?.otherSessionAlive) {
        error(`Slug "${identity.slug}" is already in use by another RUNNING checkout:`);
        info(colors.dim(`  ${conflict.otherPath}`));
        info('Two checkouts of the same project share URLs / ports / database and collide.');
        info('Stop it there (`lt dev down`), or give THIS checkout a distinct package.json "name".');
        if (!parameters.options.fromGluegunMenu) process.exit(1);
        return 'dev up: slug in use by another checkout';
      }
    }

    // Auto-establish every prerequisite so the user never has to run `lt dev
    // init` first: CLAUDE.md URL block (base only) + `.gitignore` + the code
    // patches that make config.env.ts / nuxt.config.ts / playwright.config.ts
    // honour the env `lt dev` injects (PORT, URLs).
    {
      // NEVER patch the git-tracked CLAUDE.md for a ticket worktree: it would
      // differ per worktree and risk committing ticket-specific URLs. The lt-dev
      // plugin hook surfaces the ticket context per prompt instead (from the
      // gitignored `.lt-dev/ticket` marker). For the base project we keep the
      // committed URL block up to date as before.
      // Always keep `.lt-dev/` (state, env bridge, ticket marker) out of git.
      if (addToGitignore(layout.root, '.lt-dev/')) {
        info(colors.dim('added `.lt-dev/` to .gitignore'));
      }
    }

    // Self-heal legacy hardcoded ports instead of just warning. An unmigrated
    // project hardcodes `port: 3000`/`3001` and ignores the injected `PORT`, so
    // it binds the framework defaults and misses Caddy → the (ticket) URLs don't
    // route and collide with parallel stacks. `autoPatch` is idempotent (no-op on
    // an already-env-aware config) and only ever touches config.env.ts /
    // nuxt.config.ts / playwright.config.ts — never CLAUDE.md — so it is safe in a
    // ticket worktree. In a worktree these are uncommitted patches; `lt ticket
    // stop` recognises a pristine lt-dev patch and tears down without `--force`.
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
      const patched = filesToPatch.map((f) => autoPatch(f)).filter((r) => r.patched);
      if (patched.length > 0) {
        patched.forEach((r) => success(`patched ${r.replacements}× in ${r.file} (env-aware ports for lt dev)`));
        if (ticket) {
          info(
            colors.dim(
              worktree
                ? '  (worktree config self-healed — commit it to migrate the project, or discard it before you commit)'
                : '  (worktree config self-healed — auto-discarded on `lt ticket stop`, or commit it to migrate the project)',
            ),
          );
        }
      }
    }

    // The databases this stack uses. A project on PostgreSQL / MySQL / MariaDB gets its own SQL
    // database per stack, created here when missing — unlike MongoDB, a SQL server does not create
    // one on first use. The base dev stack keeps the database its configuration names, so the
    // developer's data stays where it is; a ticket stack gets `<base>-<id>` (see dev-sql.ts).
    const databases = planStackDatabases({
      apiDir: layout.apiDir,
      baseEnv: process.env,
      dbName,
      keepConfiguredSqlDb: !ticket,
      mainApiDir: mainCheckoutApiDir(layout),
    });
    if (databases.sqlProblem) {
      warning(`SQL database not isolated: ${databases.sqlProblem}.`);
      info(colors.dim("  This stack uses the database the API's configuration names, shared with every other stack."));
    }
    if (databases.sql) {
      const ensured = ensureSqlDatabase(databases.sql, [layout.apiDir, layout.root]);
      if (ensured.failure) {
        error(
          `SQL database "${databases.sql.name}" is not available: ${describeSqlFailure(ensured.failure, databases.sql)}`,
        );
        if (!parameters.options.fromGluegunMenu) process.exit(1);
        return 'dev up: sql database unavailable';
      }
      if (ensured.created) {
        info(colors.dim(`created ${sqlDriverLabel(databases.sql.driver)} database "${databases.sql.name}"`));
      }
      if (ensured.warning) warning(ensured.warning);
    }

    // Load any existing session up-front. The "is it already running?" decision
    // is deliberately deferred until AFTER port allocation: a recorded wrapper
    // PID being alive is NOT proof a component serves (a crashed ts-node leaves
    // nodemon alive), so we probe the actual internal ports once we know them.
    // A recorded pid the OS has handed to another process since (a reboot, a crash) is dropped
    // here, before anything decides on it (`dropStalePids`): alive with its port free, it read as
    // a crashed component, and the restart below stopped its whole process group.
    const { session: existingSession, stale: stalePids } = dropStalePids(loadSession(layout.root));
    for (const { name, note, pid } of stalePids) info(colors.dim(`${name} (pid ${pid}, ${note})`));

    // Allocate internal ports (reuse existing if registered), verify they are
    // free, AND reserve them in the registry — all ATOMICALLY under a cross-
    // process lock, so two simultaneous `lt ticket start` (each → `lt dev up`)
    // can never grab the same ports.
    let apiPort: number | undefined;
    let appPort: number | undefined;
    // A registered port on the fetch block list (`bad port`) is given up for a fresh one.
    let apiPortMovedFrom: number | undefined;
    let appPortMovedFrom: number | undefined;
    let portPlan: ReturnType<typeof planStackPorts> = { api: { reused: false }, app: { reused: false } };
    try {
      await withRegistryLock(async () => {
        const reg = loadRegistry();
        const entry = reg.projects[identity.slug];
        const plan = planStackPorts({
          needed: { api: Boolean(layout.apiDir), app: Boolean(layout.appDir) },
          registered: entry?.internalPorts ?? {},
          start: 4000,
          taken: takenInternalPorts(reg, identity.slug),
        });
        portPlan = plan;
        apiPort = plan.api.port;
        apiPortMovedFrom = plan.api.movedFrom;
        const apiPortReused = plan.api.reused;
        appPort = plan.app.port;
        appPortMovedFrom = plan.app.movedFrom;
        const appPortReused = plan.app.reused;

        // Only FRESHLY allocated ports must be verified free here. A reused
        // (registered) port may legitimately be bound by our own still-healthy
        // component; the spawn phase below decides per-component whether to keep
        // or restart it (and reclaims a reused port held by a crashed/orphaned
        // process). Free-checking a reused port would falsely abort a partial
        // restart of just the crashed half.
        const portsToCheck = [apiPortReused ? undefined : apiPort, appPortReused ? undefined : appPort].filter(
          (p): p is number => typeof p === 'number',
        );
        const probe = await probePorts(portsToCheck);
        for (const p of portsToCheck) {
          if (!probe.bound.has(p)) continue;
          const owner = probe.owners.get(p);
          // The port is occupied either way; naming the occupant is a courtesy the
          // platform may not be able to extend.
          throw new Error(
            owner
              ? `Internal port ${p} already in use by ${owner.command} (pid ${owner.pid}).`
              : `Internal port ${p} already in use by an unidentified process.`,
          );
        }

        // Reserve immediately so a concurrent `lt dev up` sees these as taken.
        const subdomainMap: Record<string, string> = {};
        for (const [k, v] of Object.entries(identity.subdomains)) subdomainMap[k] = v.hostname;
        reg.projects[identity.slug] = {
          dbName,
          // Recorded for a project on SQL only (see `ProjectsRegistryEntry.dbUrls`).
          ...(databases.sql || databases.sqlProblem ? { dbUrls: databases.displayUrls } : {}),
          internalPorts: { api: apiPort, app: appPort },
          lastUsedAt: new Date().toISOString(),
          path: layout.root,
          subdomains: subdomainMap,
          // A worktree stack's entry records its databases for `lt dev prune` (DEV-4564).
          ...(worktree ? { worktree: true as const } : {}),
        };
        saveRegistry(reg);
      });
    } catch (e) {
      error((e as Error).message);
      if (!parameters.options.fromGluegunMenu) process.exit(1);
      return 'dev up: port in use';
    }
    for (const [name, from, to] of [
      ['api', apiPortMovedFrom, apiPort],
      ['app', appPortMovedFrom, appPort],
    ] as const) {
      if (from)
        warning(
          `${name}: internal port ${from} is blocked by fetch (Node and browsers fail with "bad port") → moving to ${to ?? '-'}`,
        );
    }
    if (apiPortMovedFrom && appPort) info('app restarts too: its NUXT_API_URL / NG_API_URL name the API port.');

    // The CLAUDE.md URL block names both addresses: the `*.localhost` name a
    // browser opens and, for a script, the env var that carries the loopback
    // address. Not the port itself: the base CLAUDE.md is git-tracked too, and the
    // port differs per machine, so writing it here dirtied every checkout on each
    // `lt dev up` (see `patchClaudeMd`). NEVER for a ticket worktree: that
    // CLAUDE.md would carry per-ticket URLs into a commit.
    if (!ticket) {
      const patched = agentDocFiles(layout.root, [layout.root, layout.apiDir, layout.appDir].filter(Boolean))
        .map((f) =>
          patchClaudeMd(f, {
            databases,
            dbName,
            frontend: layout.appDir ? detectFrontendKind(layout.appDir) : undefined,
            identity,
          }),
        )
        .filter((r) => r.patched);
      if (patched.length > 0) {
        info(colors.dim(`updated CLAUDE.md URL block in ${patched.length} file(s)`));
      }
    }

    // ── Health-aware (re)start decision ──────────────────────────────────────
    // Probe the just-resolved ports so we can tell a still-serving component
    // from a crashed one (supervisor PID alive, port free). Only dead/crashed
    // components get (re)started; a running one keeps serving untouched — and a
    // still-BOOTING one (`starting`: PID alive, port not bound yet, within the
    // startup grace window after a recent `up`) is ALSO kept, not force-restarted.
    // Passing `startedAt` is what lets the classifier distinguish that boot window
    // from a real crash — otherwise a re-run of `lt dev up` during the API's slow
    // boot would kill the still-booting component and reset its progress (the very
    // false-positive the `starting` state exists to prevent).
    const hasApi = Boolean(layout.apiDir && existsSync(join(layout.apiDir, 'package.json')) && apiPort);
    const hasApp = Boolean(layout.appDir && existsSync(join(layout.appDir, 'package.json')) && appPort);
    const healthProbe = await probePorts([apiPort, appPort].filter((p): p is number => typeof p === 'number'));
    // A component whose env names a port that moved is restarted even when it serves: a moved
    // component still runs on its OLD port, and a kept App would keep calling the API's old one
    // (see `healthAfterStackPortMove`).
    const { api: apiHealth, app: appHealth } = healthAfterStackPortMove(
      {
        api: hasApi
          ? classifyComponentHealth({
              pid: existingSession?.pids.api,
              portBound: !!apiPort && healthProbe.bound.has(apiPort),
              startedAt: existingSession?.startedAt,
            })
          : undefined,
        app: hasApp
          ? classifyComponentHealth({
              pid: existingSession?.pids.app,
              portBound: !!appPort && healthProbe.bound.has(appPort),
              startedAt: existingSession?.startedAt,
            })
          : undefined,
      },
      portPlan,
    );
    // A component we leave running untouched is either serving (`running`) or
    // still within its boot grace window (`starting`).
    const isKeepable = (h: ComponentHealth | undefined): boolean => h === 'running' || h === 'starting';

    // All present components already serving → nothing to do.
    const presentHealth = [apiHealth, appHealth].filter((h): h is ComponentHealth => h !== undefined);
    if (presentHealth.length > 0 && presentHealth.every((h) => h === 'running')) {
      warning(
        `Already running (api pid ${existingSession?.pids.api ?? '-'}, app pid ${existingSession?.pids.app ?? '-'}) — all components healthy.`,
      );
      const existingEntry = loadRegistry().projects[identity.slug];
      printProjectUrls(info, {
        apiHostname: identity.subdomains.api?.hostname,
        apiUpstreamPort: existingEntry?.internalPorts.api,
        appHostname: identity.subdomains.app?.hostname,
        appUpstreamPort: existingEntry?.internalPorts.app,
        // App-only projects have no database — don't advertise a URL nothing listens on.
        dbUrls: identity.subdomains.api ? databases.displayUrls : undefined,
      });
      // The upsert below is never reached on this path, so a running stack would otherwise keep a
      // block without the loopback guard (reachable from the LAN) and a Caddyfile that still has
      // the `default_bind` of CLI 1.51.0/1.51.1, which makes every Caddy reload fail on macOS.
      const runningRoutes: CaddyRoute[] = [];
      if (identity.subdomains.api && existingEntry?.internalPorts.api)
        runningRoutes.push({
          hostname: identity.subdomains.api.hostname,
          upstreamPort: existingEntry.internalPorts.api,
        });
      if (identity.subdomains.app && existingEntry?.internalPorts.app)
        runningRoutes.push({
          hostname: identity.subdomains.app.hostname,
          upstreamPort: existingEntry.internalPorts.app,
        });
      const caddyfileChanged =
        runningRoutes.length > 0 ? upsertProjectBlock(identity.slug, runningRoutes) : healCaddyfile();
      if (caddyfileChanged || caddyState.healed) {
        const reload = await reloadCaddy();
        if (reload.ok) info('Caddy config refreshed: this stack answers requests from this machine only.');
        else warning(`caddy reload failed:\n${reload.stderr}`);
      }
      info('Run `lt dev down` first to force a full restart.');
      if (!parameters.options.fromGluegunMenu) process.exit();
      return 'dev up: already running';
    }

    // Partial restart — at least one component is kept (running or still booting)
    // and at least one is down. Announce what we keep vs. restart so the user sees
    // the honest state. A `starting` component is kept (booting), NOT restarted.
    const partialRestart = presentHealth.some(isKeepable);
    if (partialRestart) {
      const announceDecision = (name: 'api' | 'app', h: ComponentHealth | undefined, pid?: number, port?: number) => {
        if (h === 'running') info(colors.dim(`${name} healthy (pid ${pid}) → keeping`));
        else if (h === 'starting') info(colors.cyan(`${name} still booting (pid ${pid}) → keeping (grace window)`));
        else if (h) warning(`${name} ${h} (port ${port} not serving) → restarting`);
      };
      announceDecision('api', apiHealth, existingSession?.pids.api, apiPort);
      announceDecision('app', appHealth, existingSession?.pids.app, appPort);
    }

    // Caddy block + reload.
    const routes: CaddyRoute[] = [];
    if (identity.subdomains.api && apiPort)
      routes.push({ hostname: identity.subdomains.api.hostname, upstreamPort: apiPort });
    if (identity.subdomains.app && appPort)
      routes.push({ hostname: identity.subdomains.app.hostname, upstreamPort: appPort });
    if (routes.length === 0) {
      error('No subdomains to expose (project has neither api nor app).');
      if (!parameters.options.fromGluegunMenu) process.exit(1);
      return 'dev up: nothing to expose';
    }
    upsertProjectBlock(identity.slug, routes);
    const reload = await reloadCaddy();
    if (!reload.ok) {
      error(`caddy reload failed:\n${reload.stderr}`);
      // Linux: no cap_net_bind_service on the caddy binary (dev-privileged-ports.ts).
      if (/permission denied/i.test(reload.stderr)) {
        const bin = await resolveCaddyBin();
        const portProblem = bin ? await privilegedPortProblem(bin) : null;
        if (portProblem) {
          info(portProblem.reason);
          portProblem.commands.forEach((command) => info(`  ${colors.cyan(command)}`));
        } else if (bin && process.platform === 'linux') {
          // The file has the capability, the running Caddy does not: it started before `setcap`.
          info('caddy may bind ports 80 and 443, but the running Caddy started before that was allowed.');
          info(`  Restart it: ${colors.cyan(caddyRestartCommand())}`);
        }
      }
      printFallback();
      if (!parameters.options.fromGluegunMenu) process.exit(1);
      return 'dev up: caddy reload failed';
    }

    info('');
    info(
      colors.bold(`Starting "${identity.slug}"`) +
        (ticket ? colors.dim(worktree ? ` (worktree stack ${ticket})` : ` (ticket ${ticket})`) : ''),
    );
    if (identity.subdomains.app) info(`  app: https://${identity.subdomains.app.hostname}  →  127.0.0.1:${appPort}`);
    if (identity.subdomains.api)
      info(
        `  api: https://${identity.subdomains.api.hostname}  →  127.0.0.1:${apiPort}${
          apiCompiled ? colors.dim('  (compiled, no hot reload)') : ''
        }`,
      );
    if (identity.subdomains.api) databases.displayUrls.forEach((url) => info(`  db:  ${url}`));
    info('');

    // Build env per process.
    const devEnv = buildDevEnv({
      apiInternalPort: apiPort ?? 0,
      // Lets `buildDevEnv` consult the app's own `.env` for keys a project may have set
      // itself, so `lt dev` never replaces one of its values with a derived fallback.
      appDir: layout.appDir,
      appInternalPort: appPort ?? 0,
      baseEnv: process.env,
      databases,
      dbName,
      identity,
    });

    const pids: { api?: number; app?: number } = {};
    // When each one started: what lets a later `lt dev down` tell it from a process that got its pid since.
    const pidStarts: NonNullable<DevSessionState['pidStarts']> = {};
    const rotationNotes: string[] = [];
    const started: string[] = [];
    const kept: string[] = [];
    // Every component a start was tried for: a failed `--api-compiled` migration starts nothing,
    // and that must fail the command like a component that dies (DEV-4130).
    const attempted: ('api' | 'app')[] = [];

    // Free a reused internal port before respawning: stop a CRASHED component's
    // still-alive supervisor group (otherwise its idle nodemon leaks and a
    // second one stacks on top), and kill any orphaned listener squatting the
    // port (e.g. a ts-node whose supervisor already died). No-op on a clean
    // first start (no prev PID, port free).
    const reclaimPort = async (prevPid: number | undefined, port: number | undefined, health: ComponentHealth) => {
      if (health === 'crashed' && prevPid) await terminateProcessGroup(prevPid);
      if (!port || !healthProbe.bound.has(port)) return;
      const owner = healthProbe.owners.get(port);
      if (owner?.pid) {
        await terminateProcessGroup(owner.pid);
        return;
      }
      // Occupied, but the platform could not name the occupant — so there is
      // nothing to terminate. Saying so beats respawning onto a taken port and
      // letting the component fail with an address-in-use nobody connects to this.
      warning(
        `port ${port} is in use and the occupant could not be identified` +
          `${healthProbe.ownersUnavailable ? ' (no lsof, ss or netstat available)' : ''} — ` +
          'not reclaiming it; the component may fail to bind.',
      );
    };

    if (hasApi && layout.apiDir && apiPort) {
      if (isKeepable(apiHealth)) {
        pids.api = existingSession?.pids.api;
        pidStarts.api = existingSession?.pidStarts?.api;
        kept.push('api');
        // `--api-compiled` only takes effect when the API (re)starts; a running or
        // still-booting API is kept as-is (force-restarting it would contradict the
        // keep logic), so tell the user how to switch a currently-live ts-node API
        // to compiled.
        if (apiCompiled)
          info(colors.dim('  --api-compiled: API already running/booting — `lt dev down` first to switch it.'));
      } else {
        await reclaimPort(existingSession?.pids.api, apiPort, apiHealth ?? 'dead');
        // Per-component PM detection: a monorepo may have an npm api and a
        // pnpm app, and the legacy hard-coded `pnpm start` would silently
        // regenerate a foreign lockfile + crash on un-approved build
        // scripts when run against an npm-only project.
        const apiPm = pickPackageManager(layout.apiDir);
        const apiLogFile = join(layout.root, '.lt-dev', 'api.log');
        attempted.push('api');
        const apiResult = apiCompiled
          ? await startCompiledApi({
              apiDir: layout.apiDir,
              env: devEnv.api.env,
              log: { info, warn: warning },
              logFile: apiLogFile,
              pm: apiPm,
            })
          : spawnDetached(apiPm.bin, apiPm.runScript('start'), {
              cwd: layout.apiDir,
              env: devEnv.api.env,
              logFile: apiLogFile,
            });
        if (apiResult) {
          pids.api = apiResult.pid;
          pidStarts.api = startTimeToRecord(apiResult.pid);
          started.push('api');
          if (apiResult.rotated.rotated && apiResult.rotated.archivePath !== undefined) {
            rotationNotes.push(
              formatRotationNote('api', apiResult.rotated.archivePath, apiResult.rotated.previousSize ?? 0),
            );
          }
        }
      }
    }
    if (hasApp && layout.appDir && appPort) {
      if (isKeepable(appHealth)) {
        pids.app = existingSession?.pids.app;
        pidStarts.app = existingSession?.pidStarts?.app;
        kept.push('app');
      } else {
        await reclaimPort(existingSession?.pids.app, appPort, appHealth ?? 'dead');
        const appPm = pickPackageManager(layout.appDir);
        attempted.push('app');
        const appResult = spawnDetached(appPm.bin, appPm.runScript('dev'), {
          cwd: layout.appDir,
          env: devEnv.app.env,
          logFile: join(layout.root, '.lt-dev', 'app.log'),
        });
        if (appResult) {
          pids.app = appResult.pid;
          pidStarts.app = startTimeToRecord(appResult.pid);
          started.push('app');
          if (appResult.rotated.rotated && appResult.rotated.archivePath !== undefined) {
            rotationNotes.push(
              formatRotationNote('app', appResult.rotated.archivePath, appResult.rotated.previousSize ?? 0),
            );
          }
        }
      }
    }

    // Persist the session (PIDs) — merging kept (running/booting) + freshly
    // started PIDs. The registry entry (ports) was already reserved atomically
    // above. Reset the session clock ONLY when something was actually (re)started:
    //   - A freshly restarted component MUST get "now" so its startup grace window
    //     is measured from its real start — inheriting a stale `startedAt` would
    //     make a just-restarted, still-booting component read as `crashed` during
    //     its own boot (a kept `running` component is classified by port-bound, not
    //     `startedAt`, so a fresh timestamp never mis-ages it).
    //   - When nothing was started (all kept — e.g. both still booting), preserve
    //     the original so repeated `up` during a boot can't keep extending the
    //     grace window indefinitely.
    const startedAt =
      started.length > 0 ? new Date().toISOString() : (existingSession?.startedAt ?? new Date().toISOString());
    saveSession(layout.root, { pids, pidStarts, startedAt });

    // "Started" only once a fresh component listens (DEV-4130). Watching the pids for
    // 3 s missed an API that died later in its start (`migrate:up` after ts-node had
    // compiled): exit 0, and Caddy answered 502. Same rule as `lt dev status`: a slow
    // boot is waited for, a dead pid or no port after the grace window fails, with
    // what the log says (or that it is empty).
    if (started.length > 0) info(colors.dim(`Waiting for ${started.join('+')} to listen …`));
    const startup = await waitForStartup(
      attempted.map((name) => ({ name, pid: pids[name], port: name === 'api' ? apiPort : appPort })),
    );
    if (startup.failed.length > 0) {
      for (const { name, pid, state } of startup.failed) {
        if (state === 'not-started') {
          // Nothing was spawned, so the log file still holds the previous session.
          error(`${name} was not started (see the output above).`);
          continue;
        }
        error(
          state === 'dead'
            ? `${name} exited during its start (pid ${pid}).`
            : `${name} is still running but did not listen on its port within ${STARTUP_GRACE_MS / 1000}s (pid ${pid}): it crashed during its start.`,
        );
        describeLog(diagnoseLog(join(layout.root, '.lt-dev', `${name}.log`))).forEach((l) => info(l));
      }
      printFallback();
      if (!parameters.options.fromGluegunMenu) process.exit(1);
      return `dev up: ${startup.failed.map((f) => f.name).join('+')} failed on start`;
    }

    // Write the ENV bridge so external tools (Playwright, IDE test runners,
    // custom shell scripts) can pick up the URLs without inheriting our shell.
    const bridgePath = writeEnvBridge(layout.root, devEnv, dbName);
    info(colors.dim(`ENV bridge: ${bridgePath}`));

    const summary =
      started.length === 0
        ? kept.length > 0
          ? `Kept ${kept.join('+')} (already running or booting)`
          : 'Nothing restarted'
        : kept.length > 0
          ? `Restarted ${started.join('+')} (kept ${kept.join('+')})`
          : `Started ${started.join('+')}`;
    success(`${summary}: api pid=${pids.api ?? '-'}, app pid=${pids.app ?? '-'}`);
    // Echo the bound URLs next to the PIDs as well — the "Starting" block
    // prints them before the spawn, but on a long boot log they scroll out
    // of view, so repeating them here keeps PID + URL visually grouped.
    printProjectUrls(info, {
      apiHostname: identity.subdomains.api?.hostname,
      apiUpstreamPort: apiPort,
      appHostname: identity.subdomains.app?.hostname,
      appUpstreamPort: appPort,
      dbUrls: identity.subdomains.api ? databases.displayUrls : undefined,
    });
    info(colors.dim('Logs: <root>/.lt-dev/api.log, <root>/.lt-dev/app.log'));
    for (const note of rotationNotes) info(colors.dim(note));
    info(colors.dim('Stop with: lt dev down'));

    // Best-effort: kill orphaned children if neither spawned (unlikely, but tidy).
    if (Object.keys(pids).length === 0) {
      warning('Nothing was spawned. Check package.json scripts (`start` for api, `dev` for app).');
      if (pids.api) killProcessGroup(pids.api);
      if (pids.app) killProcessGroup(pids.app);
    }

    // AUTO-PRUNE — restarting an environment is the moment to clean up after its
    // predecessors: orphaned ticket DBs (ids from this repo's own feat/* branches,
    // no live worktree/registry entry, `--keep-db` records excluded), stale shard
    // test DBs, and dead-path registry entries. Same guards as `lt dev prune`;
    // best-effort and non-blocking — a failure here must never affect `up` itself.
    // Opt out with `--no-prune`.
    if (parameters.options.prune !== false) {
      try {
        let mainRepoRoot = layout.root;
        try {
          mainRepoRoot = gitMainRepoRoot(layout.root);
        } catch {
          /* not a git repo — registry prune still applies */
        }
        const mainLayout = resolveLayout(mainRepoRoot, filesystem);
        const baseSlug = buildIdentity(mainRepoRoot).slug;
        const plan = collectDevPrunePlan({
          loadRegistry,
          mainRepoRoot,
          // Always observe (not only with an own api dir): the smoke-test sweep is
          // global, and mongosh against the local default URI needs no project driver.
          observedDbNames: listDatabaseNames(undefined, [mainLayout.apiDir, mainRepoRoot].filter(Boolean)),
          projectDevDb: deriveDbName(mainLayout.apiDir, baseSlug),
          slug: baseSlug,
        });
        const dbTargets = [
          ...new Set([
            ...plan.orphan.targets,
            ...plan.shardTargets,
            ...plan.smokeTargets,
            ...plan.worktreeStacks.targets,
          ]),
        ];
        // A worktree stack's record goes only once its databases are provably gone.
        let worktreeDropsFailed = false;
        if (dbTargets.length > 0) {
          const { dropped, reason } = dropDatabases(dbTargets, undefined, [mainLayout.apiDir, mainRepoRoot]);
          if (dropped.length > 0) {
            info(colors.dim(`Pruned ${dropped.length} orphaned test/ticket database(s): ${dropped.join(', ')}`));
          }
          if (reason) {
            worktreeDropsFailed = true;
            info(
              colors.dim(
                `(prune incomplete — ${reason === 'no-mongosh' ? 'mongosh missing' : 'MongoDB unreachable'}; run \`lt dev prune\` later)`,
              ),
            );
          }
        }
        // The same sweep on the project's own SQL server (PostgreSQL / MySQL / MariaDB), under the
        // same guards; `sqlRemovalTargets` additionally keeps the database the configuration names.
        const sqlSource = localSqlSource(mainLayout.apiDir, process.env);
        const sqlDriverPaths = [mainLayout.apiDir, mainRepoRoot];
        const sqlObserved = sqlSource ? listSqlDatabaseNames(sqlSource, sqlDriverPaths) : null;
        // Without a SQL listing nothing is certain about the SQL side of a worktree stack.
        let worktreeKeys = sqlSource && !sqlObserved ? [] : plan.worktreeStacks.keys;
        if (sqlSource && sqlObserved) {
          const sqlPlan = collectDevPrunePlan({
            loadRegistry,
            mainRepoRoot,
            observedDbNames: sqlObserved,
            projectDevDb: deriveDbName(mainLayout.apiDir, baseSlug),
            slug: baseSlug,
          });
          worktreeKeys = worktreeKeys.filter((key) => sqlPlan.worktreeStacks.keys.includes(key));
          const { targets } = sqlRemovalTargets(sqlSource, [
            ...new Set([
              ...sqlPlan.orphan.targets,
              ...sqlPlan.shardTargets,
              ...sqlPlan.smokeTargets,
              ...sqlPlan.worktreeStacks.targets,
            ]),
          ]);
          if (targets.length > 0) {
            const { dropped, failure } = dropSqlDatabases(sqlSource, targets, sqlDriverPaths);
            if (dropped.length > 0) {
              info(colors.dim(`Pruned ${dropped.length} orphaned test/ticket SQL database(s): ${dropped.join(', ')}`));
            }
            if (failure) {
              worktreeDropsFailed = true;
              const where = { display: displaySqlUrl(sqlSource.url), driver: sqlSource.driver };
              info(
                colors.dim(
                  `(SQL prune incomplete — ${describeSqlFailure(failure, where)} Run \`lt dev prune\` later.)`,
                ),
              );
            }
          }
        }
        // Stacks of deleted worktrees (DEV-4564): their databases are gone now, so their
        // registry entry and Caddy block follow.
        if (!worktreeDropsFailed && worktreeKeys.length > 0) {
          const { blocksRemoved, removed } = await removeWorktreeStackRecords(worktreeKeys, {
            loadRegistry,
            removeBlock: removeProjectBlock,
            saveRegistry,
            withLock: withRegistryLock,
          });
          if (blocksRemoved > 0) await reloadCaddy();
          if (removed.length > 0) {
            info(colors.dim(`Pruned the stack of ${removed.length} deleted worktree(s): ${removed.join(', ')}`));
          }
        }
        if (plan.registryPrune.length > 0) {
          // Under the registry lock: a parallel `lt dev up` (another project) may be
          // REGISTERING right now — an unlocked read-modify-write here would clobber
          // its fresh entry (classic lost update; observed with two simultaneous ups).
          const removed = await withRegistryLock(() => {
            const reg = loadRegistry();
            const gone: string[] = [];
            for (const key of plan.registryPrune) {
              if (reg.projects[key] && !existsSync(reg.projects[key].path)) {
                delete reg.projects[key];
                gone.push(key);
              }
            }
            if (gone.length > 0) {
              saveRegistry(reg);
            }
            return gone;
          });
          if (removed.length > 0) {
            info(
              colors.dim(
                `Pruned ${removed.length} dead registry entr${removed.length === 1 ? 'y' : 'ies'}: ${removed.join(', ')} (ports reclaimed)`,
              ),
            );
          }
        }
      } catch {
        /* never block `up` on cleanup */
      }
    }

    if (!parameters.options.fromGluegunMenu) process.exit();
    return `dev up: api=${pids.api}, app=${pids.app}`;
  },
};

export const help: CommandHelp = {
  aliases: ['u'],
  configuration:
    'Ephemeral dev-orchestration flags — no lt.config counterpart. Override the spawn binary for both processes via the LT_PNPM_BIN env var.',
  description:
    'Start the API + App behind Caddy under stable https://<slug>.localhost URLs. Health-aware and idempotent: re-running (re)starts only the component(s) that are not truly serving.',
  examples: ['dev up', 'dev up --api-compiled', 'dev up --ticket DEV-1234'],
  features: [
    'Registers a Caddy block and allocates opaque internal ports (4000+).',
    'Spawns API + App detached; persists PIDs to <root>/.lt-dev/state.json.',
    'Self-heals legacy hardcoded ports and restarts only the down component(s).',
  ],
  name: 'up',
  options: [
    {
      description:
        'Run the API compiled (node dist/src/main.js) instead of ts-node — trades hot reload for stability under browser load (DEV-2525). Builds + migrates first; falls back to the ts-node start if the build fails. Only applies when the API (re)starts.',
      flag: '--api-compiled',
      type: 'boolean',
    },
    {
      description:
        'Suffix the slug / URLs / DB for an isolated ticket stack (also auto-detected from a .lt-dev/ticket marker).',
      flag: '--ticket',
      type: 'string',
    },
  ],
};

module.exports = Object.assign(UpCommand, { help });
