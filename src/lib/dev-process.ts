/**
 * Process + port helpers for `lt dev`.
 *
 * - `spawnDetached`: detached child whose stdout/stderr go to a log file.
 *   The Claude Code session does NOT block waiting for it, and `lt dev down`
 *   can SIGTERM the entire process group (`killProcessGroup`, gated by
 *   `planTermination`).
 * - `probePorts`: which of a set of ports has a listener (a TCP connect, so it
 *   answers on every platform) and — where the platform can say — who holds it.
 */
import { ChildProcess, spawn } from 'child_process';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
} from 'fs';
import { request as httpRequest } from 'http';
import { request as httpsRequest } from 'https';
import { Socket } from 'net';
import { dirname, join, resolve } from 'path';

import { type DevSessionState, isPidAlive, isValidPid, processStartTime } from './dev-state';
import { isWindows, spawnCmd, spawnCmdSync } from './platform';
import { isPathInside } from './safe-paths';

/**
 * Who is bound to each of `ports`, and whether that could be established at all.
 *
 * Two questions, deliberately separated, because they have different failure
 * modes and different consumers:
 *
 * - **`bound`** — "is something listening?" Answered by a TCP connect to
 *   127.0.0.1 from Node itself. No external tool, identical on every platform,
 *   and it cannot fail open: a connect either succeeds or it does not.
 * - **`owners`** — "which process?" Needs a tool (`lsof`, `netstat`), so it can
 *   be unavailable. Only three call sites care: the two "port already in use by
 *   X" messages and `reclaimPort`, which KILLS the pid it finds.
 *
 * The predecessor answered both from one `lsof` call and returned an EMPTY MAP
 * when lsof was missing — indistinguishable from "nothing is bound". Every
 * component then classified as `crashed` and `lt dev up` restarted a perfectly
 * healthy stack; `reclaimPort` silently reclaimed nothing and the respawn landed
 * on an occupied port. `ownersUnavailable` exists so a caller can say "I could
 * not tell" instead of acting on an absence of evidence.
 */
/** stdout of a command, or null when it could not run at all. */
export type CaptureStdout = (command: string, args: string[]) => Promise<null | string>;

export interface PortProbe {
  /** Ports with a listener. Reliable on every platform. */
  bound: Set<number>;
  /** Owning process per bound port, where the platform could name it. */
  owners: Map<number, { command: string; pid: number }>;
  /** True when the owner lookup could not run — NOT "no owners found". */
  ownersUnavailable: boolean;
}

/**
 * Injection points, so both owner-lookup branches — and the "no tool available"
 * path — stay assertable from any host. A branch only the other platform runs is
 * an unchecked branch; the same reasoning as `platform.ts`.
 */
export interface PortProbeOptions {
  /** Default: spawn the command and collect stdout. */
  capture?: CaptureStdout;
  /** Default: `process.platform`. */
  platform?: NodeJS.Platform;
}

/** Injection points for `processCwd`, so every branch is assertable from any host. */
export interface ProcessCwdOptions {
  /** Default: spawn the command and collect stdout. */
  capture?: CaptureStdout;
  /** Default: `process.platform`. */
  platform?: NodeJS.Platform;
  /** Default: `fs.readlinkSync`. */
  readLink?: (path: string) => string;
}

/** Injection points for `groupRunsInside`, so every branch is assertable from any host. */
export interface ProcessGroupOptions extends ProcessCwdOptions {
  /** Default: `fs.existsSync`. Asks whether a directory holds a `.git` entry (`nestedCheckout`). */
  exists?: (path: string) => boolean;
}

/**
 * Who a process belongs to, read off its process group (see `processOrigin`).
 *
 * - `gone`: the group's leader has exited. Its members are orphans of a start that ended.
 * - `running`: the leader still runs. `adopted` says whether the process that spawned it
 *   has ended (its parent is now init, pid 1). A Linux session with a subreaper
 *   (`systemd --user`) adopts there instead; that reads as not adopted, which only costs a
 *   refusal: an IDE started from a terminal in the project with `code .` is adopted by the
 *   same subreaper and keeps the project as its working directory;
 *   otherwise `parentPid` names the starter that still runs. `leaderCwd` is where the
 *   leader runs: an app launched from the Dock or Finder is adopted by birth and leads the
 *   group of everything it spawns, but it does not run inside a project.
 */
export type ProcessOrigin =
  | {
      adopted: boolean;
      leader: 'running';
      leaderCommand?: string;
      leaderCwd?: string;
      parentCommand?: string;
      parentPid: number;
      pgid: number;
    }
  | { leader: 'gone'; pgid: number };

/** Injection points for `processOrigin`, so every branch is assertable from any host. */
export interface ProcessOriginOptions extends ProcessCwdOptions {
  /** Default: `isPidAlive`. */
  isAlive?: (pid: number) => boolean;
  /** Default: `fs.readFileSync(path, 'utf8')`. */
  readFile?: (path: string) => string;
}

/**
 * What {@link checkRecordedPid} established about a pid read from a session file.
 *
 * - `legacy`: no start time recorded (a CLI before the field, or Windows): the checks from before apply.
 * - `not-running`: no process has the pid. Whether a group it led still runs as ours is for the group
 *   checks (`isProcessTreeAlive`, `groupRunsInside`) to decide, as before.
 * - `same`: the process with the pid started at the recorded time, so it is the one `lt dev` started.
 * - `stale`: the pid now names another process (`reused`), or that cannot be ruled out
 *   (`unverifiable`: its start cannot be read now, or could not be when it was recorded).
 */
export type RecordedPidCheck =
  | { kind: 'legacy' }
  | { kind: 'not-running' }
  | { kind: 'same' }
  | { kind: 'stale'; reason: 'reused' | 'unverifiable' };

/** Injection points for {@link checkRecordedPid} / {@link dropStalePids}. */
export interface RecordedPidOptions {
  /** Default: `isPidAlive`. */
  isAlive?: (pid: number) => boolean;
  /** Default: `processStartTime`. */
  startTime?: (pid: number) => string | undefined;
}

export interface RotateResult {
  /** Path the previous log was moved to (only set when `rotated`). */
  archivePath?: string;
  /** Size in bytes of the previous log before rotation (only set when `rotated`). */
  previousSize?: number;
  rotated: boolean;
}

/** Options for `runChildInherit` — synchronous child with inherited stdio. */
export interface RunChildOptions {
  cwd: string;
  env: NodeJS.ProcessEnv;
}

/** A pid `planTermination` has cleared for signalling. Not constructible elsewhere. */
export type SignalTarget = number & { readonly __signalTarget: true };

export interface SpawnOptions {
  cwd: string;
  env: NodeJS.ProcessEnv;
  logFile: string;
}

/** A session pid {@link dropStalePids} took out, with the note that says why it was left running. */
export interface StalePid {
  name: 'api' | 'app';
  note: string;
  pid: number;
}

/**
 * Injection points, so both termination paths stay assertable from any host
 * without a single real signal leaving the test process.
 */
export interface TerminateOptions {
  /** Default: `isPidAlive`. */
  isAlive?: (pid: number) => boolean;
  /** Default: a signal-0 probe of the process group (POSIX only). Injected in tests. */
  isGroupAlive?: (pgid: number) => boolean;
  /** Default: `process.platform`. */
  platform?: NodeJS.Platform;
  /** Default: spawn the command. Injected in tests. */
  run?: (command: string, args: string[]) => { status: null | number };
  /** Default: `process.kill`. Injected in tests. */
  signal?: (pid: number, signal: NodeJS.Signals) => void;
}

/**
 * What `planTermination` decided for a pid: whom to signal, or why nobody.
 *
 * `group` carries the pid as a `SignalTarget`, the only type `signalGroup`
 * accepts — so no code path can put a minus in front of a number that did not
 * pass the plan first.
 */
export type TerminationPlan =
  | { kind: 'group'; target: SignalTarget }
  | { kind: 'refuse'; reason: string }
  | { kind: 'taskkill'; target: SignalTarget };

/** How `lt dev` reports a recorded pid that now names a process that started later. */
export const REUSED_PID_NOTE = 'already dead; its pid now belongs to another process, left running';

/** How `lt dev` reports a recorded pid whose process cannot be proven to be the one it started. */
export const UNVERIFIED_PID_NOTE = 'cannot be confirmed as the process lt dev started, left running';

/**
 * Whether a pid read from a session file still names the process `lt dev` started, judged by the
 * start time recorded next to it (`DevSessionState.pidStarts`). The pid is a number the OS hands
 * out again once its process has ended, after a reboot or a crash, and a signal to it then reaches
 * whatever got it: a browser, an editor, and its whole process group.
 * @param pid - The recorded pid
 * @param recorded - Its recorded start: text, `null` (could not be read), or `undefined` (none recorded)
 */
export function checkRecordedPid(
  pid: number,
  recorded: null | string | undefined,
  options: RecordedPidOptions = {},
): RecordedPidCheck {
  if (recorded === undefined) return { kind: 'legacy' };
  const isAlive = options.isAlive ?? isPidAlive;
  if (!isAlive(pid)) return { kind: 'not-running' };
  const live = recorded === null ? undefined : (options.startTime ?? processStartTime)(pid);
  if (live !== undefined && live === recorded) return { kind: 'same' };
  // A process that exits while its start is read leaves an unreadable start, not another process.
  if (live === undefined && !isAlive(pid)) return { kind: 'not-running' };
  return { kind: 'stale', reason: live === undefined ? 'unverifiable' : 'reused' };
}

/**
 * How a detached child is actually launched on this platform.
 *
 * POSIX raises the soft file-descriptor limit before exec-ing the real command.
 * macOS's default soft RLIMIT_NOFILE is 256 (launchd/system default), inherited
 * by the terminal that runs `lt dev up` and therefore by these detached children
 * — it is NOT a consequence of the lt-dev LaunchAgent (which runs only Caddy).
 * The dev file-watcher (nest/nuxt → chokidar) exhausts a soft-256 limit on a
 * monorepo → intermittent "EMFILE: too many open files, watch" crashes on boot
 * that force a manual `lt dev up`. Hence `sh -c "ulimit …; exec …"`:
 *   - `exec` replaces the shell IN PLACE → the recorded PID and the detached
 *     process group are still the real process (PID tracking + group-kill in
 *     `terminateProcessGroup` keep working).
 *   - `"$0" "$@"` pass cmd + args verbatim — no shell-quoting / injection.
 *   - the cascade tries a high limit first, falling back on machines with a
 *     lower `kern.maxfilesperproc`; `2>/dev/null` keeps it best-effort.
 *
 * Windows has no `/bin/sh` and no RLIMIT_NOFILE, but it needs a wrapper for a
 * different reason: **without one the log stays empty.** `detached` starts the
 * child without a console. When that child is `cmd.exe` (cross-spawn runs every
 * `.cmd` shim, `pnpm.cmd` included, through it), the console program below it
 * gets a NEW console, and Windows then replaces the standard handles that
 * `cmd.exe` merely inherited, our log file among them. The output lands in an
 * extra console window instead, and `.lt-dev/*.log` stays at 0 bytes while the
 * app runs. Measured on windows-latest (fake `pnpm.cmd` → node → node grandchild):
 * 0 bytes this way, and 0 bytes even when `cmd.exe` redirects with `>>` itself.
 * On the laptop an API died on start and its error sat unseen in that window.
 *
 * The fix is a small Node process in between (`windowsTrampoline`). libuv hands
 * it the file explicitly, and it starts the real command with `stdio: 'inherit'`,
 * which passes the handles explicitly again, so `cmd.exe` gets a console of its
 * own and its children inherit both. Measured the same way: 94 child + 46
 * grandchild lines in the file. The recorded pid is the trampoline's, so
 * `taskkill /T` from it reaches the whole tree.
 *
 * Note for the POSIX path: because `spawn('/bin/sh', …)` almost always succeeds,
 * a bogus `cmd` does not surface as `pid === undefined` — the inner `exec` fails
 * (exit 127) a few ms later. Callers briefly record a live-then-dead PID, which
 * `classifyComponentHealth` reaps as `dead`/`crashed` on the next status/up. We
 * deliberately don't watch for that here: a detached, unref'd child's 127 exit is
 * racy to observe, and callers must be self-correcting against real crashes anyway.
 */
export function detachedSpawnCommand(
  cmd: string,
  args: string[],
  platform: NodeJS.Platform = process.platform,
  nodePath: string = process.execPath,
): { args: string[]; command: string } {
  if (platform === 'win32') return { args: ['-e', windowsTrampoline(), '--', cmd, ...args], command: nodePath };
  const raiseFdLimit = 'ulimit -n 65536 2>/dev/null || ulimit -n 10240 2>/dev/null || true';
  return { args: ['-c', `${raiseFdLimit}; exec "$0" "$@"`, cmd, ...args], command: '/bin/sh' };
}

/**
 * The session without the pids that {@link checkRecordedPid} found `stale`, and those pids with
 * their notes. Asked before anything signals a recorded pid or its group, or decides on one
 * (`lt dev down`, the `lt dev test` teardown, `lt dev up`): such a pid is never signalled, and
 * it leaves the session with its start time. Every other pid stays for the checks from before.
 * The given session is not changed.
 */
export function dropStalePids(
  session: DevSessionState | null,
  options: RecordedPidOptions = {},
): { session: DevSessionState | null; stale: StalePid[] } {
  if (!session) return { session, stale: [] };
  const pids = { ...session.pids };
  const pidStarts = { ...session.pidStarts };
  const stale: StalePid[] = [];
  for (const name of ['api', 'app'] as const) {
    const pid = pids[name];
    if (pid === undefined) continue;
    const check = checkRecordedPid(pid, pidStarts[name], options);
    if (check.kind !== 'stale') continue;
    stale.push({ name, note: check.reason === 'reused' ? REUSED_PID_NOTE : UNVERIFIED_PID_NOTE, pid });
    delete pids[name];
    delete pidStarts[name];
  }
  return { session: { ...session, pids, pidStarts }, stale };
}

/**
 * Whether every member of process group `pgid` runs inside the project at `root` (POSIX), and
 * there is at least one. False when the members cannot be listed or a working directory cannot
 * be read: the answer that leaves the group alone (DEV-3153).
 *
 * Asked before stopping a group whose recorded leader has already exited. A session file
 * outlives its processes (a reboot, a killed `lt`), and by the time it is read the recorded
 * pid can be the id of an unrelated group whose leader exited as well: a login shell's
 * leftover jobs, an app's helper processes. Every component `lt dev` starts runs in the API or
 * App directory, so a group of its own passes, and those do not.
 */
export async function groupRunsInside(pgid: number, root: string, options: ProcessGroupOptions = {}): Promise<boolean> {
  const members = await processGroupMembers(pgid, options);
  if (!members || members.length === 0) return false;
  const roots = projectRootSpellings(root);
  for (const pid of members) {
    const cwd = await processCwd(pid, options);
    if (cwd === undefined || !roots.some((r) => isPathInside(r, cwd))) return false;
    if (nestedCheckout(cwd, roots, options.exists) !== undefined) return false;
  }
  return true;
}

/**
 * HTTP status of `url`, or null when the request could not be made at all.
 *
 * Node's own client rather than `curl`. That removes three separate hazards at
 * once, all of which were live:
 *
 * - **`curl -o /dev/null` fails on Windows.** `/dev/null` is a file path there,
 *   not the null device (`NUL` is), so curl exits **23 — "client returned ERROR
 *   on write"** *after* a perfectly successful request. Any caller reading the
 *   exit code concluded the service was down. That is exactly what made
 *   `lt dev up` refuse with "caddy daemon is not running" against a Caddy that
 *   was running and answering 200.
 * - **`curl` is an external dependency** we do not need.
 * - a spawn per probe, where a socket does.
 *
 * TLS verification is off for https URLs, matching the `-k` this replaces: the
 * targets are local Caddy vhosts with a private CA.
 */
export function httpStatus(url: string, timeoutMs = 2000): Promise<null | number> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (value: null | number): void => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    try {
      const parsed = new URL(url);
      const client = parsed.protocol === 'https:' ? httpsRequest : httpRequest;
      const request = client(url, { rejectUnauthorized: false, timeout: timeoutMs }, (response) => {
        // The body is irrelevant; draining it lets the socket close promptly.
        response.resume();
        done(response.statusCode ?? null);
      });
      request.on('timeout', () => {
        request.destroy();
        done(null);
      });
      request.on('error', () => done(null));
      request.end();
    } catch {
      done(null);
    }
  });
}

/**
 * True when something accepts a TCP connection on `127.0.0.1:port`.
 *
 * 127.0.0.1 rather than `localhost`: the components bind it explicitly
 * (`dev-env.ts` sets `HOST`/`NITRO_HOST`) and Caddy proxies to it, while
 * `localhost` can resolve to `::1` first and miss an IPv4-only listener — the
 * trap `caddy.ts` already documents for the reverse proxy.
 */
export function isPortBound(port: number, timeoutMs = 700): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new Socket();
    let settled = false;
    const done = (value: boolean): void => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
    socket.connect(port, '127.0.0.1');
  });
}

/**
 * Whether anything started under `pid` still runs: the pid itself or, on POSIX,
 * any member of the process group it leads.
 *
 * The pid `lt dev` records for a component is the head of a tree (`pnpm dev` →
 * `nuxt dev` → its worker). The head can exit while the rest keeps running and
 * holding the port, so "the recorded pid is dead" does not mean "the component
 * is gone" (DEV-3153). A group exists for as long as one member runs, and its id
 * is not handed to a new process meanwhile, so asking the group is safe even
 * after the leader's pid is free.
 *
 * Windows has no such groups; the pid alone decides there. A pid
 * `planTermination` refuses is never probed as a group: `-1` would address every
 * process of the user.
 */
export function isProcessTreeAlive(pid: number, options: TerminateOptions = {}): boolean {
  const isAlive = options.isAlive ?? isPidAlive;
  const plan = planTermination(pid, options.platform);
  if (plan.kind !== 'group') return isAlive(pid);
  const isGroupAlive = options.isGroupAlive ?? groupAlive;
  return isAlive(plan.target) || isGroupAlive(plan.target);
}

/**
 * End a detached process tree: SIGTERM to its group on POSIX (single-PID
 * fallback), `taskkill /T /F` on Windows — forceful there, see `killWindowsTree`.
 *
 * Returns false without signalling anything when `planTermination` refuses the pid.
 */
export function killProcessGroup(pid: number, options: TerminateOptions = {}): boolean {
  const plan = planTermination(pid, options.platform);
  if (plan.kind === 'refuse') return false;
  if (plan.kind === 'taskkill') return killWindowsTree(plan.target, options);
  return signalGroup(plan.target, 'SIGTERM', options);
}

/**
 * The checkout nested in the project that `dir` lies in, if any: the nearest directory between
 * `dir` and the project root (the root itself excluded) that holds a `.git` entry. A worktree
 * Claude Code keeps under `.claude/worktrees/<name>` (a `.git` file at its top) and a submodule
 * are other checkouts, even though their paths lie under the root (DEV-3153).
 * @param roots - The project root in each spelling (`projectRootSpellings`)
 */
export function nestedCheckout(
  dir: string,
  roots: string[],
  exists: (path: string) => boolean = existsSync,
): string | undefined {
  for (const root of roots) {
    const top = resolve(root);
    if (!isPathInside(top, dir)) continue;
    for (let current = resolve(dir); current !== top && isPathInside(top, current); current = dirname(current)) {
      if (exists(join(current, '.git'))) return current;
    }
  }
  return undefined;
}

/**
 * Decide whether `pid` may be signalled, and how. Pure — the only gate between
 * a number read from disk (`state.json`) or from `lsof` and a real signal.
 *
 * Refused, and why each one matters:
 * - **Not a plausible pid** (`isValidPid`): 0, negative, fractional, NaN.
 * - **pid 1** on POSIX: `-1` is not a process group, it is the kill(2)
 *   BROADCAST — every process this user may signal. On 2026-09-23 a test called
 *   `killProcessGroup(1)`; the SIGTERM took down every terminal and session and
 *   the Mac rebooted two minutes later. A corrupted `state.json` holding `1`
 *   would do the same through `lt dev down`. And pid 1 itself is launchd/init.
 * - **pid ≤ 4** on Windows: 0 is the idle process, 4 is `System`.
 * - **This process and its parent**: a group signal to either reaches the CLI
 *   itself and whatever launched it.
 */
export function planTermination(
  pid: unknown,
  platform: NodeJS.Platform = process.platform,
  self: { pid: number; ppid: number } = { pid: process.pid, ppid: process.ppid },
): TerminationPlan {
  if (!isValidPid(pid)) return { kind: 'refuse', reason: `not a valid pid: ${String(pid)}` };
  const windows = isWindows(platform);
  if (pid <= (windows ? 4 : 1)) return { kind: 'refuse', reason: `pid ${pid} is a system process` };
  if (pid === self.pid || pid === self.ppid) return { kind: 'refuse', reason: `pid ${pid} is this CLI or its parent` };
  const target = pid as SignalTarget;
  return windows ? { kind: 'taskkill', target } : { kind: 'group', target };
}

/**
 * Probe `ports` for listeners and, where the platform can tell, their owners.
 *
 * The connects run in parallel — one round trip to loopback, not N.
 */
export async function probePorts(ports: number[], options: PortProbeOptions = {}): Promise<PortProbe> {
  const unique = [...new Set(ports)];
  if (unique.length === 0) {
    return { bound: new Set(), owners: new Map(), ownersUnavailable: false };
  }

  const results = await Promise.all(unique.map(async (port) => [port, await isPortBound(port)] as const));
  const bound = new Set(results.filter(([, up]) => up).map(([port]) => port));

  if (bound.size === 0) {
    // Nothing to attribute; skip the subprocess entirely.
    return { bound, owners: new Map(), ownersUnavailable: false };
  }

  const owners = await portOwners([...bound], options);
  return { bound, owners: owners ?? new Map(), ownersUnavailable: owners === null };
}

/**
 * The working directory of a running process, or `undefined` when it cannot be read:
 * the process is gone, belongs to another user, or the platform offers no way.
 *
 * Linux reads `/proc/<pid>/cwd`; macOS, and a Linux without a readable procfs, ask
 * `lsof -a -p <pid> -d cwd -Fn`, whose name line starts with `n`. Windows is never
 * asked. Callers treat `undefined` as "leave it alone": it is the one answer that
 * cannot be mistaken for a match (DEV-3153).
 */
export async function processCwd(pid: number, options: ProcessCwdOptions = {}): Promise<string | undefined> {
  const platform = options.platform ?? process.platform;
  if (!isValidPid(pid) || isWindows(platform)) return undefined;
  if (platform === 'linux') {
    try {
      return (options.readLink ?? readlinkSync)(`/proc/${pid}/cwd`);
    } catch {
      // No procfs, or not ours to read: lsof below may still answer.
    }
  }
  const out = await (options.capture ?? captureStdout)('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn']);
  const name = out?.split('\n').find((line) => line.startsWith('n'));
  return name ? name.slice(1) : undefined;
}

/**
 * Who a process belongs to: its process group, whether the group's leader still runs,
 * and if so who started that leader and where it runs. `undefined` when the platform
 * cannot say (DEV-3153).
 *
 * `lt dev` spawns every server detached, so each leads its own group, runs in the
 * project, and has the `lt` run as its parent. Once that run is over, the leader has
 * either exited (a `pnpm` wrapper) or been adopted by init. A server started by hand (a
 * terminal, an editor, an agent's shell) has a starter that still runs. Telling the two
 * apart is the caller's decision (`planTestPortClaim`); this only reads the facts.
 *
 * Reads `/proc/<pid>/stat` on Linux, else `ps -o pgid=,ppid=`. Windows is never asked.
 */
export async function processOrigin(
  pid: number,
  options: ProcessOriginOptions = {},
): Promise<ProcessOrigin | undefined> {
  const platform = options.platform ?? process.platform;
  if (!isValidPid(pid) || isWindows(platform)) return undefined;
  const isAlive = options.isAlive ?? isPidAlive;
  const pgid = (await processIds(pid, platform, options))?.pgid;
  // pgid 0 / 1 belong to the kernel and init: nothing `lt dev` starts lives there.
  if (pgid === undefined || pgid <= 1) return undefined;
  if (!isAlive(pgid)) return { leader: 'gone', pgid };
  const parentPid = (await processIds(pgid, platform, options))?.ppid;
  if (parentPid === undefined) return isAlive(pgid) ? undefined : { leader: 'gone', pgid };
  const parentCommand = await processCommand(parentPid, platform, options);
  return {
    adopted: parentPid === 1,
    leader: 'running',
    leaderCommand: await processCommand(pgid, platform, options),
    leaderCwd: await processCwd(pgid, options),
    parentCommand,
    parentPid,
    pgid,
  };
}

/**
 * The project root as given and as resolved. `lsof` and `/proc` report real paths, so a root
 * under a symlink (macOS reports `/private/var/…` for `/var/…`) must be compared in both.
 */
export function projectRootSpellings(root: string): string[] {
  try {
    const resolved = realpathSync(root);
    return resolved === root ? [root] : [root, resolved];
  } catch {
    return [root];
  }
}

/**
 * Rotate a log file: rename existing `<logFile>` to `<logFile>.1`, dropping
 * any previous `.1`. Keeps exactly one prior generation so the most recent
 * `lt dev down`-able session stays inspectable without unbounded growth.
 *
 * Returns `{ rotated: false }` when no prior log exists.
 */
export function rotateLogFile(logFile: string): RotateResult {
  let previousSize: number;
  try {
    previousSize = statSync(logFile).size;
  } catch {
    return { rotated: false };
  }
  const archivePath = `${logFile}.1`;
  try {
    unlinkSync(archivePath);
  } catch {
    /* nothing to remove */
  }
  try {
    renameSync(logFile, archivePath);
  } catch {
    return { rotated: false };
  }
  return { archivePath, previousSize, rotated: true };
}

/**
 * Run a child to completion with inherited stdio. Resolves with the exit code.
 *
 * Counterpart of `spawnDetached`: foreground, synchronous-feeling, used for
 * commands the user must see live output from (build, test runners).
 * Errors during spawn resolve as exit code `1` so callers can branch on a
 * single integer instead of try/catch.
 */
export function runChildInherit(cmd: string, args: string[], opts: RunChildOptions): Promise<null | number> {
  return new Promise((resolve) => {
    const child = spawnCmd(cmd, args, { cwd: opts.cwd, env: opts.env, stdio: 'inherit' });
    child.on('error', () => resolve(1));
    child.on('close', (code) => resolve(code));
  });
}

/**
 * Run a child to completion with stdout+stderr redirected to a log file.
 * Resolves with the exit code (`1` on spawn error). Like `runChildInherit` but
 * non-interleaving — used to run several children CONCURRENTLY (e.g. parallel
 * Playwright shards) without their console output clobbering each other.
 */
export function runChildToFile(cmd: string, args: string[], opts: SpawnOptions): Promise<null | number> {
  mkdirSync(dirname(opts.logFile), { recursive: true });
  // Rotate so each run starts with a fresh log (one prior generation kept as
  // `<logFile>.1`) instead of appending run-on-run.
  rotateLogFile(opts.logFile);
  const out = openSync(opts.logFile, 'a');
  const close = () => {
    try {
      closeSync(out);
    } catch {
      /* already closed */
    }
  };
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = spawnCmd(cmd, args, { cwd: opts.cwd, env: opts.env, stdio: ['ignore', out, out] });
    } catch {
      close();
      return resolve(1);
    }
    child.on('error', () => {
      close();
      resolve(1);
    });
    child.on('close', (code) => {
      close();
      resolve(code);
    });
  });
}

/**
 * Spawn a detached child whose stdio is redirected to a log file.
 *
 * Rotates any previous log first (one generation kept as `<logFile>.1`) so
 * each session starts with a fresh file. Prevents the multi-day accumulation
 * that produced ~10 GB logs under continuous `up`/`down` cycles.
 *
 * The parent's copy of the log file descriptor is closed in `finally`
 * — the child has already inherited its own fd before `spawn` returns,
 * so closing prevents fd leaks and avoids racing-write artifacts on
 * filesystems where O_APPEND is not atomic.
 *
 * See `detachedSpawnCommand` for how the child is launched per platform.
 *
 * Returns the child PID, or undefined if spawn failed.
 */
export function spawnDetached(
  cmd: string,
  args: string[],
  opts: SpawnOptions,
): undefined | { pid: number; rotated: RotateResult } {
  mkdirSync(dirname(opts.logFile), { recursive: true });
  const rotated = rotateLogFile(opts.logFile);
  const out = openSync(opts.logFile, 'a');

  let child: ChildProcess | undefined;
  try {
    const spawned = detachedSpawnCommand(cmd, args);
    child = spawnCmd(spawned.command, spawned.args, {
      cwd: opts.cwd,
      detached: true,
      env: opts.env,
      stdio: ['ignore', out, out],
      // Windows only: keep the trampoline's console out of sight. No effect on POSIX.
      windowsHide: true,
    });
    // spawn reports "could not start this at all" (missing executable, bad cwd)
    // through an ASYNCHRONOUS 'error' event — the try/catch around spawn() never
    // sees it. With no listener, Node escalates an unhandled 'error' to a process
    // crash, so one unstartable child would take the whole CLI down with it. That
    // is not hypothetical: on Windows `/bin/sh` does not exist, and this line is
    // what turned that into "Test suite failed to run" instead of one red test.
    // Nothing to do but swallow it — the child is detached and its log file is
    // already closed below; callers are self-correcting against a dead PID.
    child.on('error', () => undefined);
    child.unref();
    if (child.pid === undefined) return undefined;
    return { pid: child.pid, rotated };
  } catch {
    return undefined;
  } finally {
    try {
      closeSync(out);
    } catch {
      /* fd already inherited by child; ignore */
    }
  }
}

/**
 * Terminate a detached process group RELIABLY: SIGTERM the group, wait up to
 * `graceMs` for it to exit, then SIGKILL anything still alive.
 *
 * Needed because a compiled NestJS API (`node dist`) installs shutdown hooks
 * that catch SIGTERM and can hang on open Mongo connections — a single
 * SIGTERM then "succeeds" (the call returns) while the process keeps
 * listening on its port and holding DB connections. `lt dev test`'s
 * residue-free teardown promise depends on the process actually being gone,
 * so we escalate to SIGKILL after a grace period.
 *
 * Polls every 150ms so a process that exits cleanly returns near-instantly
 * (only a hung process waits the full `graceMs`). Returns true if the process
 * tree is gone by the end, false if something survived even SIGKILL.
 *
 * "Gone" means the whole tree (`isProcessTreeAlive`), not only `pid`: a leader
 * that already exited can leave members of its group holding the port, and
 * those are stopped and waited for like a live leader (DEV-3153).
 */
export async function terminateProcessGroup(
  pid: number,
  graceMs = 4000,
  options: TerminateOptions = {},
): Promise<boolean> {
  const plan = planTermination(pid, options.platform);
  if (plan.kind === 'refuse') return false;
  const running = () => isProcessTreeAlive(plan.target, options);
  if (!running()) return true;

  // Phase 1 — graceful: SIGTERM the group (single-PID fallback inside).
  // On Windows there is no such thing: `killProcessGroup` is already `/T /F`
  // there, so the two phases collapse into one. The polling stays, because the
  // RETURN VALUE still has to be honest about whether the pid actually went.
  killProcessGroup(plan.target, options);
  const deadline = Date.now() + Math.max(0, graceMs);
  while (Date.now() < deadline) {
    if (!running()) return true;
    await delay(150);
  }

  // Phase 2 — forced: SIGKILL the group, then the single PID.
  if (!running()) return true;
  if (plan.kind === 'taskkill') {
    // Nothing harder exists; a second `/T /F` is the only escalation there is.
    killWindowsTree(plan.target, options);
  } else {
    signalGroup(plan.target, 'SIGKILL', options);
  }
  await delay(150);
  return !running();
}

/**
 * Whether a bound port whose owner {@link probePorts} could not name belongs to lt dev's Caddy:
 * only when the Caddy admin port is just as unnamed. A Caddy started from a file with a
 * capability is non-dumpable, so lsof / ss of the same user see none of its sockets. A root
 * daemon on :80 (nginx, apache) is invisible too, but then lt dev's Caddy on the admin port is
 * visible, and the unseen occupant is someone else.
 * @param probe - A probe that covered `port` AND `adminPort`
 * @param port - The port in question (80 / 443)
 * @param adminPort - Caddy's admin port
 */
export function unseenOwnerIsCaddy(probe: PortProbe, port: number, adminPort: number): boolean {
  return (
    !probe.ownersUnavailable &&
    probe.bound.has(port) &&
    !probe.owners.has(port) &&
    probe.bound.has(adminPort) &&
    !probe.owners.has(adminPort)
  );
}

/**
 * Poll an HTTPS/HTTP URL until a matching response is observed or `timeoutMs`
 * elapses.
 *
 * Used to wait for dev servers to become reachable before the next step
 * (typically running a test suite). By default treats ANY HTTP status (1xx-5xx)
 * as "up" — a 404 means the server is bound and answering, which is usually
 * what we want to know. Pass `ready` to require a stricter status: an API
 * readiness probe wants a real 2xx on `/meta`, because Caddy answers 502 while
 * its upstream is still booting and the default predicate would accept that
 * prematurely (the cause of the test-suite API-readiness race). Uses `curl`
 * because it is universally available and handles HTTPS-with-self-signed-cert
 * (Caddy) via `-k` for free.
 *
 * Resolves `true` on the first matching response, `false` on timeout. Never rejects.
 */
export function waitForHttp(
  url: string,
  timeoutMs: number,
  ready: (status: number) => boolean = (status) => status >= 100 && status < 600,
  /**
   * Optional early exit: return `true` once there is nothing left to wait FOR —
   * typically "the process I am waiting on has exited". Without it a server that
   * crashes on boot is indistinguishable from one that is still starting, and the
   * caller burns the entire timeout (120s for the `lt dev test` API) before
   * learning something that was decided in the first 300ms.
   */
  abort: () => boolean = () => false,
): Promise<boolean> {
  const start = Date.now();
  return new Promise((resolve) => {
    const tick = (): void => {
      httpStatus(url, 2000).then((status) => {
        if (status !== null && ready(status)) {
          return resolve(true);
        }
        // Order matters: a LAST probe already ran above, so a server that came up
        // just before dying is still reported ready. Only then does `abort` end it.
        if (abort()) {
          return resolve(false);
        }
        if (Date.now() - start >= timeoutMs) {
          return resolve(false);
        }
        setTimeout(tick, 250);
      });
    };
    tick();
  });
}

/**
 * Source of the Windows trampoline (see `detachedSpawnCommand`), run as `node -e`.
 * cross-spawn is required by absolute path because `-e` resolves modules from the
 * child's cwd, i.e. the user's project, not from the CLI. It exits with the
 * command's code, so a dead command still reads as a dead pid.
 */
export function windowsTrampoline(): string {
  const crossSpawnPath = JSON.stringify(require.resolve('cross-spawn'));
  return [
    `const spawn = require(${crossSpawnPath});`,
    'const [cmd, ...args] = process.argv.slice(1);',
    "const child = spawn(cmd, args, { stdio: 'inherit', windowsHide: true });",
    "child.on('error', (e) => { process.stderr.write('lt dev: could not start ' + cmd + ': ' + e.message + '\\n'); process.exit(127); });",
    "child.on('exit', (code) => process.exit(code === null ? 1 : code));",
  ].join(' '); // one line: a newline inside a Windows command-line argument is asking for trouble
}

/** stdout of a command, or null when it could not run. */
function captureStdout(command: string, args: string[]): Promise<null | string> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'ignore'] });
    let stdout = '';
    let errored = false;
    child.stdout?.on('data', (b) => (stdout += String(b)));
    child.on('error', () => (errored = true));
    child.on('close', () => resolve(errored ? null : stdout));
  });
}

/** Promise-based delay used by the graceful→forced termination escalation. */
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Signal-0 probe of the group `target` leads: true while any member exists.
 * Delivers nothing. EPERM still means the group exists, just not ours to signal.
 */
function groupAlive(target: SignalTarget): boolean {
  try {
    sendToGroup(target, 0, (pid, signal) => process.kill(pid, signal));
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === 'EPERM';
  }
}

/**
 * Windows has no process groups in this sense, and **no gentle step.**
 *
 * `taskkill /PID <pid> /T` without `/F` was measured on a Windows laptop (a node
 * parent with two children holding port 3999): it fails on the children ("must be
 * forcefully terminated") and leaves the port bound — i.e. it looks like a refusal,
 * not like a graceful stop. Only `/T /F` actually ends the tree and frees the
 * port. So on Windows this function is forceful where its POSIX twin is polite,
 * and two consequences follow that a caller has to know:
 *
 * - **Shutdown hooks do not run.** No SIGTERM handler, no `onApplicationShutdown`,
 *   no ordered close of a Mongo connection. In practice the components write
 *   nothing on exit that the next start does not rebuild, but "in practice" is not
 *   "never": a project that holds something open at shutdown gets no chance there.
 * - **`/T` walks the child TREE from a snapshot, not a process group.** A
 *   grandchild that has been re-parented (its parent exited first) is no longer in
 *   that tree and survives. The negative-PID kill on POSIX has no such hole,
 *   because group membership is inherited and does not change when a parent dies.
 *
 * The pid is the one `spawnDetached` recorded. On Windows that is cross-spawn's
 * `cmd.exe`, and the package manager plus everything it started hang below it — so
 * the tree walk should reach them. That part is NOT yet measured on a real
 * `lt dev` stack — only on the synthetic tree above.
 */
function killWindowsTree(target: SignalTarget, options: TerminateOptions): boolean {
  const run = options.run ?? ((command: string, args: string[]) => spawnCmdSync(command, args, { stdio: 'ignore' }));
  const isAlive = options.isAlive ?? isPidAlive;
  const result = run('taskkill', ['/PID', String(target), '/T', '/F']);
  // taskkill exits non-zero when the pid is already gone, which is success for us.
  return result.status === 0 || !isAlive(target);
}

/** `lsof` path. Parses the positional column layout. */
async function lsofPortOwners(
  ports: number[],
  capture: CaptureStdout,
): Promise<Map<number, { command: string; pid: number }> | null> {
  const portArgs = ports.flatMap((p) => ['-iTCP', `-iTCP:${p}`]);
  const stdout = await capture('lsof', ['-sTCP:LISTEN', '-nP', ...portArgs]);
  if (stdout === null) return null;

  const result = new Map<number, { command: string; pid: number }>();
  for (const line of stdout.split('\n')) {
    if (!line || line.startsWith('COMMAND')) continue;
    const parts = line.trim().split(/\s+/);
    if (parts.length < 9) continue;
    const portMatch = parts[8].match(/:(\d+)$/);
    if (!portMatch) continue;
    const port = Number(portMatch[1]);
    if (ports.includes(port) && /\(LISTEN\)/.test(line)) {
      result.set(port, { command: parts[0], pid: Number(parts[1]) });
    }
  }
  return result;
}

/**
 * Owning process per port, or null when the lookup could not run.
 *
 * POSIX asks `lsof`. Windows asks `netstat -ano` for the pid and `tasklist` for
 * the name — both ship with the OS and neither needs PowerShell, so this works
 * in cmd.exe too.
 */
async function portOwners(
  ports: number[],
  options: PortProbeOptions,
): Promise<Map<number, { command: string; pid: number }> | null> {
  const capture = options.capture ?? captureStdout;
  if (isWindows(options.platform)) return windowsPortOwners(ports, capture);
  // Minimal Linux images (Ubuntu Server, WSL, containers) ship `ss` (iproute2) but no `lsof`.
  return (await lsofPortOwners(ports, capture)) ?? ssPortOwners(ports, capture);
}

/**
 * The executable name of a running process, for a message only: `/proc/<pid>/comm` on
 * Linux, else `ps -o comm=` (macOS prints a full path there, so only its last segment).
 */
async function processCommand(
  pid: number,
  platform: NodeJS.Platform,
  options: ProcessOriginOptions,
): Promise<string | undefined> {
  if (platform === 'linux') {
    try {
      const comm = (options.readFile ?? ((path) => readFileSync(path, 'utf8')))(`/proc/${pid}/comm`).trim();
      if (comm) return comm;
    } catch {
      // No procfs: ps below may still answer.
    }
  }
  const out = (await (options.capture ?? captureStdout)('ps', ['-o', 'comm=', '-p', String(pid)]))?.trim();
  return out ? out.split('/').pop() : undefined;
}

/**
 * Pids of the running members of process group `pgid`, or `undefined` when they cannot be
 * listed: `ps -axo pid=,pgid=`, else (a Linux image without procps) every `/proc/<pid>/stat`.
 */
async function processGroupMembers(pgid: number, options: ProcessGroupOptions): Promise<number[] | undefined> {
  const out = await (options.capture ?? captureStdout)('ps', ['-axo', 'pid=,pgid=']);
  if (out) {
    return out
      .split('\n')
      .map((line) => line.trim().split(/\s+/).map(Number))
      .filter(([pid, group]) => group === pgid && Number.isInteger(pid) && pid > 0)
      .map(([pid]) => pid);
  }
  if ((options.platform ?? process.platform) !== 'linux') return undefined;
  try {
    return readdirSync('/proc')
      .filter((entry) => /^\d+$/.test(entry))
      .filter((entry) => {
        try {
          const stat = readFileSync(`/proc/${entry}/stat`, 'utf8');
          return (
            Number(
              stat
                .slice(stat.lastIndexOf(')') + 1)
                .trim()
                .split(/\s+/)[2],
            ) === pgid
          );
        } catch {
          return false;
        }
      })
      .map(Number);
  } catch {
    return undefined;
  }
}

/**
 * Process group and parent of a running process, or `undefined` when they cannot be read.
 * Linux reads `/proc/<pid>/stat`: the command name sits in parentheses and may itself
 * contain spaces or parentheses, so the fields are counted from the LAST `)`. Elsewhere,
 * and on a Linux without a readable procfs, `ps -o pgid=,ppid=` answers.
 */
async function processIds(
  pid: number,
  platform: NodeJS.Platform,
  options: ProcessOriginOptions,
): Promise<undefined | { pgid: number; ppid: number }> {
  const parse = (pgid: string | undefined, ppid: string | undefined) =>
    pgid && ppid && /^\d+$/.test(pgid) && /^\d+$/.test(ppid) ? { pgid: Number(pgid), ppid: Number(ppid) } : undefined;
  if (platform === 'linux') {
    try {
      const stat = (options.readFile ?? ((path) => readFileSync(path, 'utf8')))(`/proc/${pid}/stat`);
      // After `pid (comm) `: state ppid pgrp …
      const [, ppid, pgrp] = stat
        .slice(stat.lastIndexOf(')') + 1)
        .trim()
        .split(/\s+/);
      const ids = parse(pgrp, ppid);
      if (ids) return ids;
    } catch {
      // No procfs, or the process is gone: ps below has the last word.
    }
  }
  const out = await (options.capture ?? captureStdout)('ps', ['-o', 'pgid=,ppid=', '-p', String(pid)]);
  const [pgid, ppid] = (out ?? '').trim().split(/\s+/);
  return parse(pgid, ppid);
}

/**
 * The one place in `src/` that addresses a process GROUP, i.e. sends to a negative
 * pid. It accepts only a `SignalTarget`, a pid `planTermination` has cleared, never
 * a raw number: `-1` would address every process of the user. Signal 0 delivers
 * nothing and only asks whether the group exists (`groupAlive`).
 */
function sendToGroup<S extends 0 | NodeJS.Signals>(
  target: SignalTarget,
  signal: S,
  send: (pid: number, signal: S) => void,
): void {
  send(-target, signal);
}

/**
 * Signal the group `target` leads (through `sendToGroup`), or the single pid when
 * there is no such group. Returns true when either took the signal.
 */
function signalGroup(target: SignalTarget, signal: NodeJS.Signals, options: TerminateOptions): boolean {
  const send = options.signal ?? ((pid: number, sig: NodeJS.Signals) => process.kill(pid, sig));
  try {
    sendToGroup(target, signal, send);
    return true;
  } catch {
    // Not a group leader, or the group is gone: fall back to the pid itself.
    try {
      send(target, signal);
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * `ss -ltnp` path (Linux without `lsof`). Lists LISTENING TCP sockets only, so a client
 * connection on the same port never reads as its owner. A socket of another user's process
 * carries no `users:` column for us and stays unattributed, as with `lsof`.
 */
async function ssPortOwners(
  ports: number[],
  capture: CaptureStdout,
): Promise<Map<number, { command: string; pid: number }> | null> {
  const stdout = await capture('ss', ['-ltnp']);
  if (stdout === null) return null;

  const result = new Map<number, { command: string; pid: number }>();
  for (const line of stdout.split('\n')) {
    // `LISTEN 0 4096 127.0.0.1:4000 0.0.0.0:* users:(("node",pid=4242,fd=23))`
    const parts = line.trim().split(/\s+/);
    if (parts.length < 5 || parts[0] !== 'LISTEN') continue;
    const portMatch = parts[3].match(/:(\d+)$/);
    const owner = line.match(/users:\(\("([^"]+)",pid=(\d+)/);
    if (!portMatch || !owner) continue;
    const port = Number(portMatch[1]);
    if (ports.includes(port) && !result.has(port)) result.set(port, { command: owner[1], pid: Number(owner[2]) });
  }
  return result;
}

/** `netstat -ano` + `tasklist` path. */
async function windowsPortOwners(
  ports: number[],
  capture: CaptureStdout,
): Promise<Map<number, { command: string; pid: number }> | null> {
  const netstat = await capture('netstat', ['-ano']);
  if (netstat === null) return null;

  const pidByPort = new Map<number, number>();
  for (const line of netstat.split('\n')) {
    // `  TCP    127.0.0.1:4000   0.0.0.0:0   LISTENING   1234`
    const parts = line.trim().split(/\s+/);
    if (parts.length < 5 || !/^TCP$/i.test(parts[0]) || !/^LISTENING$/i.test(parts[3])) continue;
    const portMatch = parts[1].match(/:(\d+)$/);
    const pid = Number(parts[4]);
    if (!portMatch || !Number.isInteger(pid)) continue;
    const port = Number(portMatch[1]);
    if (ports.includes(port) && !pidByPort.has(port)) pidByPort.set(port, pid);
  }

  const names = await windowsProcessNames([...new Set(pidByPort.values())], capture);
  const result = new Map<number, { command: string; pid: number }>();
  for (const [port, pid] of pidByPort) {
    result.set(port, { command: names.get(pid) ?? String(pid), pid });
  }
  return result;
}

/** Image name per pid via `tasklist`, best effort — an unnamed pid is still a pid. */
async function windowsProcessNames(pids: number[], capture: CaptureStdout): Promise<Map<number, string>> {
  const names = new Map<number, string>();
  if (pids.length === 0) return names;
  // `/FO CSV /NH` keeps the output parseable without a header line.
  const filters = pids.flatMap((pid) => ['/FI', `PID eq ${pid}`]);
  const out = await capture('tasklist', [...filters, '/FO', 'CSV', '/NH']);
  if (out === null) return names;
  for (const line of out.split('\n')) {
    const match = line.match(/^"([^"]+)","(\d+)"/);
    if (match) names.set(Number(match[2]), match[1]);
  }
  return names;
}
