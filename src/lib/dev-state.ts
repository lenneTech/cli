/**
 * State persistence for `lt dev`.
 *
 * Two stores:
 * - Central registry at `~/.lenneTech/projects.json` — index of all
 *   known projects, used by `lt dev status --all`, the Claude Code
 *   plugin hook, and conflict detection.
 * - Per-project state at `<root>/.lt-dev/state.json` — PIDs of the
 *   currently running `lt dev up` session.
 *
 * Both files are JSON, atomically written, and schema-versioned.
 */
import { spawnSync } from 'child_process';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'fs';
import { homedir } from 'os';
import { dirname, isAbsolute, join } from 'path';

/**
 * Health of a single supervised dev component (api or app).
 *
 * `lt dev` starts each component as a detached `pnpm start` / `pnpm dev` wrapper
 * and records THAT wrapper's PID in the session. But the wrapper is the top of a
 * chain — e.g. `pnpm start` → `sh -c "migrate:up && start:local"` → `pnpm` →
 * `nodemon` → `ts-node src/main.ts` — and when the inner ts-node process crashes
 * (a known ts-node-under-load instability), nodemon survives and prints
 * "waiting for file changes". The recorded wrapper PID is therefore still alive
 * even though nothing listens on the internal port. Liveness needs BOTH signals:
 *
 *   - `running`  — wrapper PID alive AND the internal port is bound (truly serving)
 *   - `starting` — wrapper PID alive, port not bound YET, but still within the
 *                  startup grace window after `lt dev up`. A component (esp. the
 *                  API: swc compile + Mongo connect + route registration) can take
 *                  15-30s+ to bind its port; during that window "port free" means
 *                  BOOTING, not crashed. Reporting it as `crashed` was a
 *                  false-positive that made users restart a healthy, still-booting
 *                  stack.
 *   - `crashed`  — wrapper PID alive BUT the port is free AND the grace window has
 *                  elapsed (zombie supervisor; the inner process died —
 *                  `lt dev up` restarts just this component)
 *   - `dead`     — no live wrapper PID at all
 */
export type ComponentHealth = 'crashed' | 'dead' | 'running' | 'starting';

/**
 * How long after `lt dev up` a not-yet-bound-but-PID-alive component is treated
 * as `starting` (booting) rather than `crashed`. Covers the slow API boot
 * (compile + Mongo + Better Auth + AI tools + migrations) with headroom.
 */
export const STARTUP_GRACE_MS = 60_000;

/** One component's presence + health, used by {@link partitionComponentStates}. */
export interface ComponentPresence {
  /** Classified health of the component. */
  health: ComponentHealth;
  /** Component label, e.g. `'api'` / `'app'`. */
  name: string;
  /** Whether the project actually has this component (registered port or recorded PID). */
  present: boolean;
}

/** Per-project session state (PIDs of detached processes). */
export interface DevSessionState {
  pids: { api?: number; app?: number };
  /**
   * When each recorded process started ({@link startTimeToRecord}, read right after the spawn).
   * A pid names a process only until it ends; after a reboot or a crash the OS hands the number
   * to another one, a browser or an editor. This is the proof a signal needs that the pid still
   * names the process `lt dev` started (`dev-process.ts#dropStalePids`). `null`: recorded, but
   * the start could not be read, so the pid alone proves nothing. Absent: written by a CLI before
   * this field, or on Windows, where it is not read; the checks from before apply.
   */
  pidStarts?: { api?: null | string; app?: null | string };
  startedAt: string;
}

/** Injection points for {@link processStartTime}, so every branch is assertable from any host. */
export interface ProcessStartOptions {
  /** Default: `process.platform`. */
  platform?: NodeJS.Platform;
  /** Default: `fs.readFileSync(path, 'utf8')`. */
  readFile?: (path: string) => string;
  /** Default: run the command and return its stdout, or null when it could not run. */
  run?: (command: string, args: string[], env: NodeJS.ProcessEnv) => null | string;
}

/** Central registry stored at `~/.lenneTech/projects.json`. */
export interface ProjectsRegistry {
  projects: Record<string, ProjectsRegistryEntry>;
  version: 1;
}

/** One project's persistent metadata. */
export interface ProjectsRegistryEntry {
  /** Database name, when known. */
  dbName?: string;
  /**
   * The databases this stack uses, as credential-free URLs (`postgres://127.0.0.1:5432/<db>`,
   * `mongodb://127.0.0.1/<db>`). Recorded only for a project on SQL; a stack on MongoDB alone
   * leaves it out (its `dbName` says everything, and its entry stays as it always was). Read it
   * through {@link registryDbUrls}.
   */
  dbUrls?: string[];
  /** Internal ports (Caddy upstreams) — frozen on first `up`. */
  internalPorts: { api?: number; app?: number };
  /**
   * Databases the user explicitly kept via `lt ticket stop --keep-db`, recorded on
   * the MAIN project's entry (the ticket's own entry is deleted on stop). The
   * orphan-DB sweep (`lt dev prune` / `lt dev up`) must never collect these.
   */
  keptDbs?: string[];
  /** ISO timestamp of last `up`. */
  lastUsedAt?: string;
  /** Absolute project root. */
  path: string;
  /** Subdomain hostnames (`<sub> → <hostname>.localhost`). */
  subdomains: Record<string, string>;
  /**
   * Set on the stacks of a git worktree without a ticket (`<slug>-wt-<folder>`, DEV-4564),
   * the dev stack and its `lt dev test` stack alike. Once the worktree folder is gone,
   * `lt dev prune` drops the databases this entry names and then removes the entry and
   * its Caddy block (`planWorktreeStackSweep`); the plain dead-entry prune leaves it alone,
   * so the record survives until its databases are gone.
   */
  worktree?: true;
}

/**
 * Aggregate a stack's per-component health into a single summary state for the
 * `lt dev status --all` glyph. Precedence mirrors the honest-liveness rules:
 *   - `running`  — every present component is serving
 *   - `degraded` — at least one running AND at least one not (mixed up/down)
 *   - `starting` — none running yet, but at least one still booting (grace window)
 *   - `crashed`  — none running/booting, but at least one crashed (supervisor up, port free)
 *   - `stopped`  — nothing present, or all dead
 */
export type StackHealth = 'crashed' | 'degraded' | 'running' | 'starting' | 'stopped';

/**
 * Classify a component's true health from its recorded wrapper PID plus whether
 * its internal port is actually bound (caller provides the port probe result,
 * typically from a single {@link import('./dev-process').listenSnapshot} call).
 *
 * When `startedAt` is supplied, a PID-alive-but-port-unbound component is reported
 * as `starting` (booting) rather than `crashed` for the first {@link STARTUP_GRACE_MS}
 * after `lt dev up` — see the {@link ComponentHealth} doc block for the full state
 * model and the false-positive it prevents.
 */
export function classifyComponentHealth(opts: {
  pid?: number;
  portBound: boolean;
  /** Session start (ISO). When given, a not-yet-bound component within the grace window is `starting`. */
  startedAt?: string;
  /** Override the startup grace window (ms). Defaults to {@link STARTUP_GRACE_MS}. */
  startupGraceMs?: number;
}): ComponentHealth {
  const wrapperAlive = typeof opts.pid === 'number' && isPidAlive(opts.pid);
  if (!wrapperAlive) return 'dead';
  if (opts.portBound) return 'running';
  // Wrapper alive but the port is not bound. Within the startup grace window after
  // `lt dev up` this is a still-BOOTING component, not a crash (avoids the
  // false-positive that told users to restart a healthy, still-booting stack).
  const graceMs = opts.startupGraceMs ?? STARTUP_GRACE_MS;
  if (opts.startedAt) {
    const ageMs = Date.now() - new Date(opts.startedAt).getTime();
    if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < graceMs) return 'starting';
  }
  return 'crashed';
}

/**
 * Split present components into those still booting (`starting`) vs. genuinely
 * down (present, not running, not starting). A `starting` component is booting,
 * not down — it must NEVER appear in the "restart the down half" hint, otherwise
 * the user is told to restart a healthy, still-booting stack.
 */
export function partitionComponentStates(components: ComponentPresence[]): { down: string[]; starting: string[] } {
  const starting = components.filter((c) => c.present && c.health === 'starting').map((c) => c.name);
  const down = components
    .filter((c) => c.present && c.health !== 'running' && c.health !== 'starting')
    .map((c) => c.name);
  return { down, starting };
}

/** See {@link StackHealth} for the precedence rules this implements. */
export function summarizeStackHealth(components: ComponentHealth[]): StackHealth {
  if (components.length === 0) return 'stopped';
  if (components.every((h) => h === 'running')) return 'running';
  if (components.some((h) => h === 'running')) return 'degraded';
  if (components.some((h) => h === 'starting')) return 'starting';
  if (components.some((h) => h === 'crashed')) return 'crashed';
  return 'stopped';
}

const REGISTRY_PATH = process.env.LT_DEV_REGISTRY_PATH || join(homedir(), '.lenneTech', 'projects.json');
const SESSION_DIR = '.lt-dev';
const SESSION_FILE = 'state.json';
/** Session file for the ephemeral `lt dev test` stack (runs parallel to the dev session). */
export const TEST_SESSION_FILE = 'state.test.json';

/**
 * Ports the Fetch standard blocks (https://fetch.spec.whatwg.org/#port-blocking). Node's `fetch`
 * (undici) refuses them before it connects, with `TypeError: fetch failed`, cause `bad port`, and
 * browsers refuse them too. A component on such a port serves, but every `fetch` of it fails:
 * an API on 4045 broke Nuxt's SSR calls through `NUXT_API_URL` and `generate-types` (excel-toolbox,
 * 2026-11-24). Both bands `lt dev` allocates from contain some: 4045 and 4190 (dev, 4000+), 5060
 * and 5061 (test, 4500+). The list is the one Node 26 enforces, read off its own `fetch`;
 * `__tests__/dev-state.test.ts` checks every entry against the running Node.
 */
export const FETCH_BLOCKED_PORTS: ReadonlySet<number> = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104, 109, 110,
  111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532,
  540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061,
  6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080,
]);

/** Result of {@link planInternalPort}. */
export interface InternalPortPlan {
  /** A registered port that had to be given up because it is fetch-blocked. */
  movedFrom?: number;
  /** The port the component gets, or undefined when it needs none. */
  port?: number;
  /** True when `port` is the registered one, so its listener may be our own running component. */
  reused: boolean;
}

/** Result of {@link detectSlugConflict} — another checkout already owns this slug. */
export interface SlugConflict {
  /** The registered path that differs from the current checkout. */
  otherPath: string;
  /** True if that other checkout currently has a live `lt dev up` session. */
  otherSessionAlive: boolean;
}

/**
 * Allocate a free internal port for a Caddy upstream.
 *
 * Strategy: try sequential ports starting from `start`, skipping any
 * that are already in use and every port in {@link FETCH_BLOCKED_PORTS}.
 * The range 4000-4999 is conventional for lt dev internal ports — well
 * above the deprecated 3000/3001 range.
 */
export function allocateInternalPort(start: number, taken: Set<number>): number {
  for (let p = start; p < start + 1000; p++) {
    if (!taken.has(p) && !isFetchBlockedPort(p)) return p;
  }
  throw new Error(`No free internal port in range [${start}, ${start + 1000})`);
}

/** Remove session state file (called by `lt dev down`). */
export function clearSession(root: string, sessionFile: string = SESSION_FILE): void {
  const file = join(root, SESSION_DIR, sessionFile);
  if (existsSync(file)) {
    try {
      rmSync(file);
    } catch {
      /* best-effort */
    }
  }
}

/**
 * Detect when `slug` is registered to a DIFFERENT checkout than `root`. Two
 * clones of the same project share a package.json "name" → the same slug → the
 * same Caddy block / internal ports / database, so running both via `lt dev`
 * collides (and one's `lt dev down` can unroute the other). Returns null when
 * there is no conflict (no registry entry, or the entry belongs to THIS checkout).
 */
export function detectSlugConflict(slug: string, root: string): null | SlugConflict {
  const entry = loadRegistry().projects[slug];
  // A relative stored path cannot be compared to anything: its base is lost, so
  // it names a different directory from every cwd. Entries like that were written
  // by `lt fullstack init` before the path was absolutised, and comparing one
  // produced "slug 't-5' is also registered to another checkout: t-5". Claiming a
  // conflict we cannot establish is worse than staying quiet — the next registry
  // write from inside the project repairs the entry anyway.
  if (!entry?.path || !isVerifiablePath(entry.path) || sameRealPath(entry.path, root)) return null;
  const session = loadSession(entry.path);
  const otherSessionAlive =
    !!session && [session.pids.api, session.pids.app].some((p) => typeof p === 'number' && isPidAlive(p));
  return { otherPath: entry.path, otherSessionAlive };
}

/**
 * The health `lt dev up` acts on for a component whose env names a port that just moved (see
 * {@link planStackPorts}). Such a component restarts even when it serves: the env of a running
 * process cannot change, and a kept App would go on calling the API's OLD internal port through
 * `NUXT_API_URL` / `NG_API_URL`, which is exactly the blocked port the move left.
 *
 * Which env names which port: the moved component's own (`PORT`), and the App's for the API's
 * port. The API reads no internal URL of the App, so an App-only move leaves the API alone.
 * A dead component stays `dead`; anything alive becomes `crashed`, so its supervisor group is
 * terminated before the restart instead of left running on the old port.
 * @param health - What `classifyComponentHealth` reported, or undefined for an absent component
 * @param envNamesMovedPort - The component's env carries a port that moved in this run
 */
export function healthAfterPortMove(
  health: ComponentHealth | undefined,
  envNamesMovedPort: boolean,
): ComponentHealth | undefined {
  if (!envNamesMovedPort || health === undefined || health === 'dead') return health;
  return 'crashed';
}

/**
 * {@link healthAfterPortMove} for both components of a stack, read off the plan
 * {@link planStackPorts} returned: the API restarts when its own port moved, the App when
 * either port moved. The pairing lives here rather than in `lt dev up`, where checking only
 * the App's own move type-checks, passes every other test, and leaves the App calling the
 * API's old blocked port while each later `lt dev up` reports "already running".
 * @param health - What `classifyComponentHealth` reported per component, undefined for an absent one
 * @param plan - The port plan of this run
 */
export function healthAfterStackPortMove(
  health: { api?: ComponentHealth; app?: ComponentHealth },
  plan: { api: InternalPortPlan; app: InternalPortPlan },
): { api?: ComponentHealth; app?: ComponentHealth } {
  const apiMoved = plan.api.movedFrom !== undefined;
  return {
    api: healthAfterPortMove(health.api, apiMoved),
    app: healthAfterPortMove(health.app, apiMoved || plan.app.movedFrom !== undefined),
  };
}

/** Whether Node's `fetch` and browsers refuse this port (see {@link FETCH_BLOCKED_PORTS}). */
export function isFetchBlockedPort(port: number): boolean {
  return FETCH_BLOCKED_PORTS.has(port);
}

/**
 * Check whether a process with the given PID is currently alive.
 *
 * Signal 0 delivers nothing; it only asks the kernel whether the target exists
 * and may be signalled. The two failures mean opposite things, and collapsing
 * them was a bug:
 *
 * - `ESRCH` — no such process. Dead.
 * - `EPERM` — **the process EXISTS**, this user may not signal it.
 *
 * Reading `EPERM` as dead made `classifyComponentHealth` report a running
 * component as `dead`, so `lt dev up` killed and restarted a healthy stack.
 * Reproducible on any POSIX machine: `process.kill(1, 0)` throws `EPERM`.
 * More likely on Windows, where an elevated shell is ordinary.
 */
export function isPidAlive(pid: number): boolean {
  if (!isValidPid(pid)) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === 'EPERM';
  }
}

/** Validate a PID — positive integer, within plausible range. */
export function isValidPid(pid: unknown): pid is number {
  return typeof pid === 'number' && Number.isInteger(pid) && pid > 0 && pid < 4_194_304;
}

/**
 * True when a stored registry path can be checked against the file system.
 *
 * A relative path in the registry has lost the directory it was relative TO, so
 * `existsSync` / `realpathSync` answer about whatever directory the current
 * process started in. Every such answer is meaningless, and two of them were
 * actively harmful: `planRegistryPrune` reclaimed a live project's slug and
 * reserved ports, and `detectSlugConflict` reported a project as colliding with
 * itself. Legacy entries are therefore treated as "cannot determine" rather than
 * as "gone"; running any `lt dev` command inside the project rewrites the entry
 * with an absolute path and clears the condition.
 */
export function isVerifiablePath(storedPath: string | undefined): storedPath is string {
  return !!storedPath && isAbsolute(storedPath);
}

/** Load the central registry; returns an empty one if missing or unreadable. */
export function loadRegistry(): ProjectsRegistry {
  if (!existsSync(REGISTRY_PATH)) return { projects: {}, version: 1 };
  try {
    const parsed = JSON.parse(readFileSync(REGISTRY_PATH, 'utf8'));
    if (parsed && typeof parsed === 'object' && parsed.version === 1 && typeof parsed.projects === 'object') {
      return normalizeRegistry(parsed as ProjectsRegistry);
    }
  } catch {
    /* fall through */
  }
  return { projects: {}, version: 1 };
}

/** Load session state for a project root. */
export function loadSession(root: string, sessionFile: string = SESSION_FILE): DevSessionState | null {
  const file = join(root, SESSION_DIR, sessionFile);
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    if (
      parsed &&
      typeof parsed === 'object' &&
      typeof parsed.pids === 'object' &&
      typeof parsed.startedAt === 'string'
    ) {
      // Validate PIDs
      const pids: { api?: number; app?: number } = {};
      if (isValidPid(parsed.pids.api)) pids.api = parsed.pids.api;
      if (isValidPid(parsed.pids.app)) pids.app = parsed.pids.app;
      // A start time belongs to its pid: kept only next to one, and only as written (text or null).
      const pidStarts: NonNullable<DevSessionState['pidStarts']> = {};
      for (const name of ['api', 'app'] as const) {
        const start = parsed.pidStarts?.[name];
        if (pids[name] !== undefined && (typeof start === 'string' || start === null)) pidStarts[name] = start;
      }
      return Object.keys(pidStarts).length > 0
        ? { pids, pidStarts, startedAt: parsed.startedAt }
        : { pids, startedAt: parsed.startedAt };
    }
  } catch {
    /* fall through */
  }
  return null;
}

/**
 * The internal port a component gets on `lt dev up`: its registered one, unless that is
 * fetch-blocked, else a freshly allocated one when the component exists.
 *
 * A blocked registered port is given up rather than kept, because the stack cannot work on it:
 * the component serves, every `fetch` of it fails with `bad port`. Registries written before the
 * allocator skipped those ports still carry them, and `lt dev up` reuses a registered port as
 * long as the entry lives, so without this the broken port would stay for good.
 * @param opts.needed - The component exists in this project (`layout.apiDir` / `layout.appDir`)
 * @param opts.registered - The port the registry entry records for it, if any
 * @param opts.start - First port of the band to allocate from
 * @param opts.taken - Ports other stacks hold; not modified
 */
export function planInternalPort(opts: {
  needed: boolean;
  registered?: number;
  start: number;
  taken: Set<number>;
}): InternalPortPlan {
  const { needed, registered, start, taken } = opts;
  if (registered && !isFetchBlockedPort(registered)) return { port: registered, reused: true };
  const port = needed ? allocateInternalPort(start, taken) : undefined;
  return registered ? { movedFrom: registered, port, reused: false } : { port, reused: false };
}

/**
 * The internal ports of one stack's API and App on `lt dev up`, each per {@link planInternalPort}.
 *
 * `taken` holds the OTHER stacks' ports only (`takenInternalPorts` leaves this slug out, so a
 * registered port can be reused). A port that moves must not land on the port its sibling keeps:
 * the old allocator registered `{ api: 4045, app: 4046 }` once 4000-4044 were taken, and the API,
 * moved off 4045, got 4046 — the App's own port. With the App running, `lt dev up` then refused on
 * every run ("already in use"); with it stopped, both were registered and started on one port.
 * So the ports that stay are reserved before anything is allocated.
 * @param opts.needed - Which components this project has
 * @param opts.registered - The ports the registry entry records
 * @param opts.start - First port of the band to allocate from
 * @param opts.taken - Ports other stacks hold; not modified
 */
export function planStackPorts(opts: {
  needed: { api: boolean; app: boolean };
  registered: { api?: number; app?: number };
  start: number;
  taken: Set<number>;
}): { api: InternalPortPlan; app: InternalPortPlan } {
  const { needed, registered, start } = opts;
  const taken = new Set(opts.taken);
  for (const own of [registered.api, registered.app]) {
    if (own && !isFetchBlockedPort(own)) taken.add(own);
  }
  const api = planInternalPort({ needed: needed.api, registered: registered.api, start, taken });
  if (api.port) taken.add(api.port);
  const app = planInternalPort({ needed: needed.app, registered: registered.app, start, taken });
  return { api, app };
}

/**
 * When the process with this pid started, as the OS reports it, or `undefined` when that cannot be
 * read: no such process, no tool, and always on Windows, which is never asked (like
 * `processCwd` / `processOrigin`). Opaque text, only ever compared with another reading.
 *
 * - Linux: the boot id and field 22 of `/proc/<pid>/stat` (clock ticks after boot). Neither moves
 *   when the clock is set, and the boot id tells two boots apart.
 * - Elsewhere (macOS, a Linux without readable procfs): `ps -o lstart= -p <pid>`, in the C locale
 *   and UTC because its text follows both (a German macOS prints `Fr. 11 Dez. 21:10:24 2026`).
 *   One-second resolution is enough: a pid is handed out again only after its process has ended.
 */
export function processStartTime(pid: number, options: ProcessStartOptions = {}): string | undefined {
  const platform = options.platform ?? process.platform;
  if (!isValidPid(pid) || platform === 'win32') return undefined;
  if (platform === 'linux') {
    try {
      const read = options.readFile ?? ((path: string) => readFileSync(path, 'utf8'));
      const stat = read(`/proc/${pid}/stat`);
      // The command name sits in parentheses and may contain some itself; after the last `)` the
      // fields count from 3 (state), so starttime, field 22, is the 20th.
      const ticks = stat
        .slice(stat.lastIndexOf(')') + 1)
        .trim()
        .split(/\s+/)[19];
      const bootId = read('/proc/sys/kernel/random/boot_id').trim();
      if (bootId && ticks && /^\d+$/.test(ticks)) return `${bootId}/${ticks}`;
    } catch {
      // No procfs, or the process is gone: ps below has the last word.
    }
  }
  const out = (options.run ?? stdoutOf)('ps', ['-o', 'lstart=', '-p', String(pid)], {
    ...process.env,
    LC_ALL: 'C',
    TZ: 'UTC',
  });
  return out?.trim().replace(/\s+/g, ' ') || undefined;
}

/**
 * The databases a registry entry's stack uses, for display: the recorded URLs of a SQL project,
 * else the MongoDB URL of its `dbName`. Empty for an App-only stack.
 */
export function registryDbUrls(entry: Pick<ProjectsRegistryEntry, 'dbName' | 'dbUrls'>): string[] {
  if (entry.dbUrls) return entry.dbUrls;
  return entry.dbName ? [`mongodb://127.0.0.1/${entry.dbName}`] : [];
}

/**
 * True if two paths resolve to the same location (normalising symlinks, e.g. /var → /private/var).
 *
 * `.native` rather than plain `realpathSync`, because on Windows the JS
 * implementation follows symlinks but keeps 8.3 short components: a path spelled
 * `C:\Users\RUNNER~1\…` and the same directory spelled `C:\Users\runneradmin\…`
 * stay different strings. Both spellings occur in practice — `os.tmpdir()` hands
 * out the short form while git prints the long one — so a registry entry written
 * under one and a cwd under the other would read as a DIFFERENT checkout. The
 * native variant asks the OS for the final name and collapses both.
 * No behavioural difference on POSIX.
 */
export function sameRealPath(a: string, b: string): boolean {
  try {
    return realpathSync.native(a) === realpathSync.native(b);
  } catch {
    return a === b;
  }
}

/** Atomically persist the registry. */
export function saveRegistry(reg: ProjectsRegistry): void {
  mkdirSync(dirname(REGISTRY_PATH), { recursive: true });
  const tmp = `${REGISTRY_PATH}.tmp`;
  writeFileSync(tmp, JSON.stringify(reg, null, 2), 'utf8');
  // rename is atomic on POSIX
  writeFileSync(REGISTRY_PATH, readFileSync(tmp, 'utf8'), 'utf8');
  try {
    rmSync(tmp);
  } catch {
    /* best-effort */
  }
}

/** Persist session state for a project root. */
export function saveSession(root: string, state: DevSessionState, sessionFile: string = SESSION_FILE): void {
  const dir = join(root, SESSION_DIR);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, sessionFile), JSON.stringify(state, null, 2), 'utf8');
}

/**
 * The start time to record next to a pid `lt dev` has just started (`DevSessionState.pidStarts`):
 * the reading of {@link processStartTime}; `null` when it failed, so the pid never counts as
 * proven; `undefined` on Windows, where nothing is read and the entry keeps the checks from before.
 */
export function startTimeToRecord(pid: number, options: ProcessStartOptions = {}): null | string | undefined {
  if ((options.platform ?? process.platform) === 'win32') return undefined;
  return processStartTime(pid, options) ?? null;
}

/** Collect all internal ports already claimed across the registry. */
export function takenInternalPorts(reg: ProjectsRegistry, excludeSlug?: string): Set<number> {
  const ports = new Set<number>();
  for (const [slug, entry] of Object.entries(reg.projects)) {
    if (slug === excludeSlug) continue;
    if (entry.internalPorts.api) ports.add(entry.internalPorts.api);
    if (entry.internalPorts.app) ports.add(entry.internalPorts.app);
  }
  return ports;
}

/**
 * Drop a `dbName` from any entry that has no `api` subdomain. An App-only
 * project has no database, yet older registries (written before `lt dev up`
 * stopped persisting one for App-only stacks) still carry a derived name.
 * Normalizing once on load lets every reader test `entry.dbName` alone,
 * instead of repeating `entry.dbName && entry.subdomains.api` at each display.
 */
function normalizeRegistry(reg: ProjectsRegistry): ProjectsRegistry {
  for (const entry of Object.values(reg.projects)) {
    if (entry && !entry.subdomains?.api) {
      delete entry.dbName;
      delete entry.dbUrls;
    }
  }
  return reg;
}

/** stdout of a short command (`ps`), or null when it could not run. */
function stdoutOf(command: string, args: string[], env: NodeJS.ProcessEnv): null | string {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    env,
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: 5000,
  });
  return result.error ? null : result.stdout;
}

const LOCK_PATH = `${REGISTRY_PATH}.lock`;

/**
 * Run `fn` while holding an EXCLUSIVE lock on the registry, so concurrent
 * `lt dev` invocations — e.g. two parallel `lt dev test` in different ticket
 * worktrees — cannot read-modify-write the registry, or allocate the SAME
 * internal ports, at the same time. (Without this, two simultaneous test runs
 * both read the registry before either saves, both pick the same free ports,
 * and the second server fails to bind — the port-allocation race.)
 *
 * The lock is a single atomically-created lock file (`openSync(..,'wx')`); a
 * stale lock left by a crashed process (older than `staleMs`) is reclaimed.
 * Keep `fn` SHORT — allocation + reservation only, NEVER across a build/spawn.
 */
export async function withRegistryLock<T>(
  fn: () => Promise<T> | T,
  opts: { staleMs?: number; timeoutMs?: number } = {},
): Promise<T> {
  const staleMs = opts.staleMs ?? 30_000;
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const start = Date.now();
  mkdirSync(dirname(LOCK_PATH), { recursive: true });
  let fd: null | number = null;
  while (fd === null) {
    try {
      fd = openSync(LOCK_PATH, 'wx'); // atomic exclusive create — throws if held
    } catch {
      try {
        if (Date.now() - statSync(LOCK_PATH).mtimeMs > staleMs) unlinkSync(LOCK_PATH); // reclaim a crashed holder
      } catch {
        /* lock vanished between calls — just retry */
      }
      if (Date.now() - start > timeoutMs) throw new Error(`registry lock busy for >${timeoutMs}ms (${LOCK_PATH})`);
      await delay(40 + Math.floor(Math.random() * 60)); // jittered backoff
    }
  }
  try {
    return await fn();
  } finally {
    try {
      closeSync(fd);
    } catch {
      /* ignore */
    }
    try {
      unlinkSync(LOCK_PATH);
    } catch {
      /* ignore */
    }
  }
}

/** Promise-based delay for the lock retry loop. */
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Path constants exported for tests + status displays. */
export const paths = {
  registry: REGISTRY_PATH,
  sessionDir: SESSION_DIR,
  sessionFile: SESSION_FILE,
};
