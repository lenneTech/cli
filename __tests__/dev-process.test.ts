import { spawn } from 'child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve as resolvePath } from 'path';

import {
  detachedSpawnCommand,
  rotateLogFile,
  runChildInherit,
  spawnDetached,
  terminateProcessGroup,
  unseenOwnerIsCaddy,
  waitForHttp,
  windowsTrampoline,
} from '../src/lib/dev-process';
import * as devProcessModule from '../src/lib/dev-process';
import * as devStateModule from '../src/lib/dev-state';
import * as platformModule from '../src/lib/platform';
import { OrphanedGroup, spawnOrphanedGroup } from './support/orphaned-group';

describe('rotateLogFile', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'lt-dev-process-'));
  });

  afterEach(() => {
    rmSync(dir, { force: true, recursive: true });
  });

  it('returns rotated:false when there is no prior log', () => {
    const result = rotateLogFile(join(dir, 'app.log'));
    expect(result.rotated).toBe(false);
    expect(result.archivePath).toBeUndefined();
  });

  it('moves an existing log to <name>.1 and reports its prior size', () => {
    const log = join(dir, 'app.log');
    writeFileSync(log, 'hello\n');

    const result = rotateLogFile(log);

    expect(result.rotated).toBe(true);
    expect(result.archivePath).toBe(`${log}.1`);
    expect(result.previousSize).toBe(6);
    expect(existsSync(log)).toBe(false);
    expect(readFileSync(`${log}.1`, 'utf8')).toBe('hello\n');
  });

  it('overwrites a prior generation so disk usage stays bounded', () => {
    const log = join(dir, 'app.log');
    writeFileSync(`${log}.1`, 'oldest');
    writeFileSync(log, 'newer');

    const result = rotateLogFile(log);

    expect(result.rotated).toBe(true);
    expect(readFileSync(`${log}.1`, 'utf8')).toBe('newer');
    expect(existsSync(log)).toBe(false);
  });
});

describe('runChildInherit', () => {
  it('resolves with the child exit code', async () => {
    const code = await runChildInherit('node', ['-e', 'process.exit(0)'], { cwd: process.cwd(), env: process.env });
    expect(code).toBe(0);
  });

  it('propagates non-zero exit codes', async () => {
    const code = await runChildInherit('node', ['-e', 'process.exit(7)'], { cwd: process.cwd(), env: process.env });
    expect(code).toBe(7);
  });

  it('resolves with 1 when the binary cannot be spawned', async () => {
    const code = await runChildInherit('lt-dev-definitely-not-a-real-binary', [], {
      cwd: process.cwd(),
      env: process.env,
    });
    expect(code).toBe(1);
  });
});

describe('detachedSpawnCommand', () => {
  const raiseFd = expect.stringContaining('ulimit -n');

  it('wraps the command in sh -c on POSIX so the fd limit is raised first', () => {
    const { args, command } = detachedSpawnCommand('node', ['server.js', '--port=1'], 'darwin');
    expect(command).toBe('/bin/sh');
    expect(args[0]).toBe('-c');
    expect(args[1]).toEqual(raiseFd);
    // `"$0" "$@"` — cmd and args travel as positional parameters, never
    // interpolated into the script, so nothing needs shell-quoting.
    expect(args.slice(2)).toEqual(['node', 'server.js', '--port=1']);
  });

  it('keeps `exec` so the recorded PID is the real process, not a shell', () => {
    // terminateProcessGroup kills the recorded PID's group. Without `exec` the
    // shell would stay in between and the PID would not be the server.
    const { args } = detachedSpawnCommand('node', ['server.js'], 'linux');
    expect(args[1]).toEqual(expect.stringContaining('exec "$0" "$@"'));
  });

  it('runs the command through a Node trampoline on Windows, never /bin/sh', () => {
    // No /bin/sh there (spawning it emits an async 'error'), and the trampoline is
    // what keeps the log from staying empty — see `detachedSpawnCommand`.
    const { args, command } = detachedSpawnCommand('pnpm', ['run', 'dev'], 'win32', 'C:\\node\\node.exe');
    expect(command).toBe('C:\\node\\node.exe');
    expect(args[0]).toBe('-e');
    expect(args[1]).toContain('cross-spawn');
    expect(args[1]).toContain("stdio: 'inherit'");
    expect(args[1]).not.toContain('\n');
    // `--` ends node's own options; cmd and args follow verbatim.
    expect(args.slice(2)).toEqual(['--', 'pnpm', 'run', 'dev']);
  });
});

describe('windowsTrampoline — runs on every platform, so its behaviour is tested here', () => {
  const run = (...args: string[]) =>
    require('child_process').spawnSync(process.execPath, ['-e', windowsTrampoline(), '--', ...args], {
      encoding: 'utf8',
    });

  it('passes stdout, stderr and the exit code through', () => {
    const r = run(process.execPath, '-e', 'console.log("to-out"); console.error("to-err"); process.exit(7)');
    expect(r.stdout).toBe('to-out\n');
    expect(r.stderr).toBe('to-err\n');
    expect(r.status).toBe(7);
  });

  it('turns a command that cannot start into exit 127 with a readable line', () => {
    const r = run('lt-dev-no-such-command-xyz');
    expect(r.status).toBe(127);
    expect(r.stderr).toContain('lt dev: could not start lt-dev-no-such-command-xyz');
  });
});

describe('spawnDetached error handling', () => {
  it('survives a command that cannot be spawned at all', async () => {
    // spawn reports a missing executable through an asynchronous 'error' event,
    // which a try/catch around spawn() cannot see. With no listener attached,
    // Node treats it as an unhandled 'error' and terminates the process — so
    // this test failing looks like the whole suite crashing, which is exactly
    // what happened on Windows where /bin/sh is absent.
    const logFile = join(tmpdir(), `lt-dev-spawn-guard-${String(Date.now())}.log`);
    const opts = { cwd: tmpdir(), env: process.env, logFile };
    expect(() => spawnDetached('lt-definitely-not-a-real-binary-xyz', [], opts)).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(true).toBe(true); // reached only if no unhandled 'error' killed the run
  });
});

describe('waitForHttp', () => {
  it('resolves false on timeout for an unreachable URL', async () => {
    // RFC 5737 TEST-NET-1 is non-routable, so the curl probe is guaranteed
    // to time out without hitting an unrelated service. Keep the budget
    // tight so the test stays under jest's default 5s timeout.
    const ok = await waitForHttp('https://192.0.2.1:1/', 1_500);
    expect(ok).toBe(false);
  });

  it('gives up early when `abort` reports the process is gone', async () => {
    // A server that crashes on boot never answers, so the full timeout is pure
    // dead time — 120s of it for the `lt dev test` API. `abort` lets the caller
    // stop as soon as the PID it is waiting on has exited.
    const start = Date.now();
    const ok = await waitForHttp('https://192.0.2.1:1/', 60_000, undefined, () => true);
    expect(ok).toBe(false);
    expect(Date.now() - start).toBeLessThan(10_000);
  });

  it('keeps polling while `abort` stays false', async () => {
    // The guard must not short-circuit a server that is merely still booting.
    // Probe a port that REFUSES (a server not listening yet) rather than the
    // black-holed TEST-NET address the timeout test uses: there every probe
    // burns curl's full `--max-time 2`, so only two probes fit into the budget
    // with ~0.4s to spare — and `retry` skips `abort` once the budget is spent.
    // Under load the second probe missed that window and the test failed with
    // `calls === 1` on unchanged code. A refused connection returns in
    // milliseconds, so the 500ms poll interval decides the count, not the
    // machine. (Windows retries a refused connect for up to ~2s, which is no
    // slower than the black hole was.)
    let calls = 0;
    const ok = await waitForHttp('https://127.0.0.1:1/', 5_000, undefined, () => {
      calls++;
      return false;
    });
    expect(ok).toBe(false);
    expect(calls).toBeGreaterThan(1);
  });
});

describe('terminateProcessGroup', () => {
  // Track spawned PIDs so a failed assertion never leaks a real process.
  const spawned: number[] = [];

  /** Spawn a detached (own process-group leader) node child running `code`. */
  function spawnDetachedNode(code: string): number {
    const child = spawn('node', ['-e', code], { detached: true, stdio: 'ignore' });
    child.unref();
    const pid = child.pid as number;
    spawned.push(pid);
    return pid;
  }

  function isAlive(pid: number): boolean {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }

  afterEach(() => {
    for (const pid of spawned.splice(0)) {
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        /* ignore */
      }
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        /* ignore */
      }
    }
  });

  it('returns false for an invalid PID', async () => {
    await expect(terminateProcessGroup(0)).resolves.toBe(false);
  });

  it('returns true for a valid-but-already-dead PID', async () => {
    // A PID in range that is virtually certain not to be running.
    await expect(terminateProcessGroup(2_000_001, 200)).resolves.toBe(true);
  });

  it('terminates a SIGTERM-respecting process gracefully (fast path)', async () => {
    const pid = spawnDetachedNode('setInterval(() => {}, 1000)');
    // Give the child a moment to actually start.
    await new Promise((r) => setTimeout(r, 100));
    expect(isAlive(pid)).toBe(true);

    const gone = await terminateProcessGroup(pid, 3000);
    expect(gone).toBe(true);
    expect(isAlive(pid)).toBe(false);
  });

  it('escalates to SIGKILL when the process ignores SIGTERM', async () => {
    // This child traps SIGTERM and never exits — exactly the compiled-NestJS
    // graceful-shutdown-hangs-on-Mongo case the escalation exists for.
    const pid = spawnDetachedNode("process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)");
    await new Promise((r) => setTimeout(r, 100));
    expect(isAlive(pid)).toBe(true);

    // SIGTERM is ignored → only the SIGKILL fallback after the short grace can
    // reap it. A tiny grace keeps the test fast.
    const gone = await terminateProcessGroup(pid, 400);
    expect(gone).toBe(true);
    expect(isAlive(pid)).toBe(false);
  });

  // DEV-3153: the recorded pid is a wrapper (`pnpm dev`); it can exit while what
  // it started keeps the port. Asking only the recorded pid called that
  // "already gone" and left the port taken for every following run.
  describe('a group whose leader already exited (DEV-3153)', () => {
    const itPosix = process.platform === 'win32' ? it.skip : it;
    const groups: OrphanedGroup[] = [];

    afterEach(() => {
      for (const group of groups.splice(0)) group.cleanup();
    });

    itPosix('stops the member that outlived its leader', async () => {
      const group = await spawnOrphanedGroup();
      groups.push(group);
      expect(isAlive(group.leaderPid)).toBe(false);
      expect(isAlive(group.childPid)).toBe(true);

      await expect(terminateProcessGroup(group.leaderPid, 3000)).resolves.toBe(true);
      expect(isAlive(group.childPid)).toBe(false);
    });

    itPosix('escalates to SIGKILL when that member ignores SIGTERM', async () => {
      const group = await spawnOrphanedGroup("process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)");
      groups.push(group);

      await expect(terminateProcessGroup(group.leaderPid, 400)).resolves.toBe(true);
      expect(isAlive(group.childPid)).toBe(false);
    });
  });
});

// DEV-3153: `lt dev test` frees a test port only from a process that runs inside the
// project, so the working directory has to be read, and "cannot tell" must stay distinct.
describe('processCwd', () => {
  const { processCwd } = devProcessModule;
  const noLsof = async (): Promise<null | string> => {
    throw new Error('lsof must not run');
  };

  it('reads /proc/<pid>/cwd on Linux', async () => {
    const asked: string[] = [];
    const cwd = await processCwd(4242, {
      capture: noLsof,
      platform: 'linux',
      readLink: (path) => {
        asked.push(path);
        return '/home/dev/acme/projects/app';
      },
    });
    expect(cwd).toBe('/home/dev/acme/projects/app');
    expect(asked).toEqual(['/proc/4242/cwd']);
  });

  it('falls back to lsof when /proc cannot be read, and takes its name line', async () => {
    const calls: string[][] = [];
    const cwd = await processCwd(4242, {
      capture: async (command, args) => {
        calls.push([command, ...args]);
        return 'p4242\nfcwd\nn/home/dev/acme/projects/api\n';
      },
      platform: 'linux',
      readLink: () => {
        throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      },
    });
    expect(cwd).toBe('/home/dev/acme/projects/api');
    expect(calls).toEqual([['lsof', '-a', '-p', '4242', '-d', 'cwd', '-Fn']]);
  });

  it('asks lsof on macOS', async () => {
    const cwd = await processCwd(4242, { capture: async () => 'p4242\nfcwd\nn/Users/dev/acme\n', platform: 'darwin' });
    expect(cwd).toBe('/Users/dev/acme');
  });

  it('is undefined when nothing names it: no lsof, or no such process', async () => {
    await expect(processCwd(4242, { capture: async () => null, platform: 'darwin' })).resolves.toBeUndefined();
    await expect(processCwd(4242, { capture: async () => '', platform: 'darwin' })).resolves.toBeUndefined();
  });

  it('never looks on Windows, and never for an invalid pid', async () => {
    const capture = vi.fn(async () => 'n/x');
    await expect(processCwd(4242, { capture, platform: 'win32' })).resolves.toBeUndefined();
    await expect(processCwd(0, { capture, platform: 'darwin' })).resolves.toBeUndefined();
    expect(capture).not.toHaveBeenCalled();
  });

  (process.platform === 'win32' ? it.skip : it)('names the directory a real process runs in', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'lt-cwd-')));
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { cwd: dir, stdio: 'ignore' });
    try {
      await new Promise((resolve) => setTimeout(resolve, 150));
      await expect(processCwd(child.pid as number)).resolves.toBe(dir);
    } finally {
      child.kill('SIGKILL');
      rmSync(dir, { force: true, recursive: true });
    }
  });
});

describe('groupRunsInside / nestedCheckout (DEV-3153)', () => {
  const { groupRunsInside, nestedCheckout } = devProcessModule;
  /** A fake `ps -axo pid=,pgid=` and `lsof -d cwd` over the given processes. */
  const host =
    (procs: Array<{ cwd?: string; pgid: number; pid: number }>) =>
    async (command: string, args: string[]): Promise<null | string> => {
      if (command === 'ps') return procs.map((p) => `  ${p.pid}  ${p.pgid}`).join('\n') + '\n';
      const pid = Number(args[args.indexOf('-p') + 1]);
      const cwd = procs.find((p) => p.pid === pid)?.cwd;
      return cwd ? `p${pid}\nfcwd\nn${cwd}\n` : '';
    };
  const options = (procs: Array<{ cwd?: string; pgid: number; pid: number }>) => ({
    capture: host(procs),
    exists: () => false,
    platform: 'darwin' as NodeJS.Platform,
  });

  it('is true when every member of the group runs inside the project', async () => {
    const procs = [
      { cwd: '/work/acme/projects/app', pgid: 900, pid: 901 },
      { cwd: '/work/acme/projects/app', pgid: 900, pid: 902 },
      { cwd: '/Users/dev', pgid: 1, pid: 50 },
    ];
    await expect(groupRunsInside(900, '/work/acme', options(procs))).resolves.toBe(true);
  });

  // The stale-pid case: the recorded number is now the id of a login shell's leftover jobs.
  it('is false as soon as one member runs elsewhere, or cannot be read', async () => {
    await expect(
      groupRunsInside(
        900,
        '/work/acme',
        options([
          { cwd: '/work/acme/projects/app', pgid: 900, pid: 901 },
          { cwd: '/Users/dev', pgid: 900, pid: 902 },
        ]),
      ),
    ).resolves.toBe(false);
    await expect(groupRunsInside(900, '/work/acme', options([{ pgid: 900, pid: 901 }]))).resolves.toBe(false);
    await expect(groupRunsInside(900, '/work/acme', options([]))).resolves.toBe(false);
  });

  it('is false for a group running in a checkout nested in the project', async () => {
    const procs = [{ cwd: '/work/acme/.claude/worktrees/feat/projects/app', pgid: 900, pid: 901 }];
    await expect(
      groupRunsInside(900, '/work/acme', {
        ...options(procs),
        exists: (path) => path === resolvePath('/work/acme/.claude/worktrees/feat/.git'),
      }),
    ).resolves.toBe(false);
  });

  // `exists` receives platform paths (`D:\work\acme\.git` on Windows), hence `resolvePath`.
  it('nestedCheckout names the nearest .git below the root, never the root itself', () => {
    const exists = (path: string) =>
      ['/work/acme/.git', '/work/acme/.claude/worktrees/feat/.git', '/work/acme/vendor/lib/.git']
        .map((p) => resolvePath(p))
        .includes(path);
    expect(nestedCheckout('/work/acme/.claude/worktrees/feat/projects/api', ['/work/acme'], exists)).toBe(
      resolvePath('/work/acme/.claude/worktrees/feat'),
    );
    expect(nestedCheckout('/work/acme/vendor/lib', ['/work/acme'], exists)).toBe(resolvePath('/work/acme/vendor/lib'));
    expect(nestedCheckout('/work/acme/projects/api', ['/work/acme'], exists)).toBeUndefined();
    expect(nestedCheckout('/work/acme', ['/work/acme'], exists)).toBeUndefined();
    expect(nestedCheckout('/elsewhere/x', ['/work/acme'], exists)).toBeUndefined();
  });
});

describe('processOrigin (DEV-3153)', () => {
  const { processOrigin } = devProcessModule;
  /** A fake `ps`: answers `pgid=,ppid=`, `comm=` and lsof's cwd from the tables given. */
  const psFrom =
    (ids: Record<number, [number, number]>, comms: Record<number, string>, cwds: Record<number, string> = {}) =>
    async (command: string, args: string[]): Promise<null | string> => {
      const pid = Number(args[args.indexOf('-p') + 1]);
      if (command === 'lsof') return cwds[pid] ? `p${pid}\nfcwd\nn${cwds[pid]}\n` : '';
      if (args.includes('pgid=,ppid=')) return ids[pid] ? `  ${ids[pid][0]}   ${ids[pid][1]}\n` : '';
      return comms[pid] ? `${comms[pid]}\n` : '';
    };
  const alive =
    (...pids: number[]) =>
    (pid: number) =>
      pids.includes(pid);

  it('says the leader is gone when the group outlived it: the ticket leftover', async () => {
    const origin = await processOrigin(4242, {
      capture: psFrom({ 4242: [4200, 1] }, {}),
      isAlive: alive(4242),
      platform: 'darwin',
    });
    expect(origin).toEqual({ leader: 'gone', pgid: 4200 });
  });

  it('names an adopted leader, its command and where it runs', async () => {
    const origin = await processOrigin(4242, {
      capture: psFrom(
        { 4200: [4200, 1], 4242: [4200, 4200] },
        { 1: '/sbin/launchd', 4200: '/usr/local/bin/pnpm' },
        {
          4200: '/work/acme/projects/app',
        },
      ),
      isAlive: alive(4200, 4242),
      platform: 'darwin',
    });
    expect(origin).toEqual({
      adopted: true,
      leader: 'running',
      leaderCommand: 'pnpm',
      leaderCwd: '/work/acme/projects/app',
      parentCommand: 'launchd',
      parentPid: 1,
      pgid: 4200,
    });
  });

  it('names a starter that still runs as not adopted', async () => {
    const origin = await processOrigin(4242, {
      capture: psFrom({ 4242: [4242, 777] }, { 777: '-zsh', 4242: 'node' }, { 4242: '/work/acme' }),
      isAlive: alive(777, 4242),
      platform: 'darwin',
    });
    expect(origin).toMatchObject({ adopted: false, leader: 'running', parentCommand: '-zsh', parentPid: 777 });
  });

  it('reads /proc/<pid>/stat on Linux, counting fields from the last parenthesis', async () => {
    const files: Record<string, string> = {
      // A command name may contain spaces and parentheses.
      '/proc/4242/stat': '4242 (node (worker) x) S 4200 4200 4200 0 -1 4194560 ...',
      '/proc/4200/stat': '4200 (pnpm) S 1 4200 4200 0 -1 4194560 ...',
      '/proc/1/comm': 'systemd\n',
      '/proc/4200/comm': 'pnpm\n',
    };
    const origin = await processOrigin(4242, {
      capture: async () => {
        throw new Error('ps must not run');
      },
      isAlive: alive(4200, 4242),
      platform: 'linux',
      readFile: (path) => {
        if (path in files) return files[path];
        throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      },
      readLink: () => '/home/dev/acme/projects/app',
    });
    expect(origin).toEqual({
      adopted: true,
      leader: 'running',
      leaderCommand: 'pnpm',
      leaderCwd: '/home/dev/acme/projects/app',
      parentCommand: 'systemd',
      parentPid: 1,
      pgid: 4200,
    });
  });

  // A subreaper also adopts an IDE started with `code .` from a terminal in the project, which
  // keeps the project as its working directory. Only init counts, so that IDE's group is refused.
  it('counts only init as adoption, not a subreaper such as systemd --user', async () => {
    const ids = { 4242: [4242, 900] as [number, number] };
    const origin = await processOrigin(4242, {
      capture: psFrom(ids, { 900: 'systemd', 4242: 'node' }, { 4242: '/home/dev/acme' }),
      isAlive: alive(900, 4242),
      platform: 'linux',
      readFile: () => {
        throw new Error('no procfs');
      },
      readLink: () => {
        throw new Error('no procfs');
      },
    });
    expect(origin).toMatchObject({ adopted: false, parentCommand: 'systemd', parentPid: 900 });
  });

  it('is undefined when nothing can be read, for the group of init, on Windows and for an invalid pid', async () => {
    const capture = vi.fn(async () => '');
    await expect(processOrigin(4242, { capture, platform: 'darwin' })).resolves.toBeUndefined();
    await expect(
      processOrigin(4242, { capture: psFrom({ 4242: [1, 1] }, {}), isAlive: alive(1), platform: 'darwin' }),
    ).resolves.toBeUndefined();
    const never = vi.fn(async () => 'x');
    await expect(processOrigin(4242, { capture: never, platform: 'win32' })).resolves.toBeUndefined();
    await expect(processOrigin(0, { capture: never, platform: 'darwin' })).resolves.toBeUndefined();
    expect(never).not.toHaveBeenCalled();
  });

  // What a server started by hand looks like: its starter (here this worker) still runs.
  (process.platform === 'win32' ? it.skip : it)('reads a real detached child as started by this process', async () => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
    try {
      await new Promise((resolve) => setTimeout(resolve, 150));
      await expect(processOrigin(child.pid as number)).resolves.toMatchObject({
        adopted: false,
        leader: 'running',
        parentPid: process.pid,
        pgid: child.pid,
      });
    } finally {
      process.kill(-(child.pid as number), 'SIGKILL');
    }
  });

  (process.platform === 'win32' ? it.skip : it)('reads a real group whose leader exited as gone', async () => {
    const group = await spawnOrphanedGroup();
    try {
      await expect(processOrigin(group.childPid)).resolves.toEqual({ leader: 'gone', pgid: group.leaderPid });
    } finally {
      group.cleanup();
    }
  });
});

describe('isProcessTreeAlive', () => {
  const { isProcessTreeAlive } = devProcessModule;

  /** Answers fixed liveness and records every group the code asks about. */
  const probe = (leader: boolean, group: boolean, platform: NodeJS.Platform = 'linux') => {
    const groupsAsked: number[] = [];
    return {
      groupsAsked,
      options: {
        isAlive: () => leader,
        isGroupAlive: (pgid: number) => {
          groupsAsked.push(pgid);
          return group;
        },
        platform,
      },
    };
  };

  it('is alive while the recorded pid runs', () => {
    expect(isProcessTreeAlive(4242, probe(true, false).options)).toBe(true);
  });

  it('is alive when only the group of an exited leader is left (POSIX)', () => {
    const p = probe(false, true);
    expect(isProcessTreeAlive(4242, p.options)).toBe(true);
    expect(p.groupsAsked).toEqual([4242]);
  });

  it('is gone when neither the pid nor its group exists', () => {
    expect(isProcessTreeAlive(4242, probe(false, false).options)).toBe(false);
  });

  it('on Windows the pid alone decides: there are no such groups to ask', () => {
    const p = probe(false, true, 'win32');
    expect(isProcessTreeAlive(4242, p.options)).toBe(false);
    expect(p.groupsAsked).toEqual([]);
  });

  it('never probes a refused pid as a group: -1 addresses every process of the user', () => {
    const p = probe(false, true);
    expect(isProcessTreeAlive(1, p.options)).toBe(false);
    expect(p.groupsAsked).toEqual([]);
  });
});

// After a reboot, or long enough after a crash, the OS hands a recorded pid to another process.
// The start time recorded next to it is the proof that it still names the process lt dev started.
describe('checkRecordedPid / dropStalePids — a stored pid is signalled only with proof', () => {
  const { checkRecordedPid, dropStalePids } = devProcessModule;
  const RECORDED = 'Mon Dec 1 09:00:00 2026';
  const LATER = 'Fri Dec 11 08:15:42 2026';

  /** A fake host: running pids and when each started (`undefined`: runs, start unreadable). */
  const host = (live: Record<number, string | undefined>) => {
    const asked: number[] = [];
    return {
      asked,
      options: {
        isAlive: (pid: number) => pid in live,
        startTime: (pid: number) => {
          asked.push(pid);
          return live[pid];
        },
      },
    };
  };

  it('is the same process when the live start equals the record', () => {
    expect(checkRecordedPid(4242, RECORDED, host({ 4242: RECORDED }).options)).toEqual({ kind: 'same' });
  });

  it('is stale when the pid now names a process that started at another time', () => {
    expect(checkRecordedPid(4242, RECORDED, host({ 4242: LATER }).options)).toEqual({
      kind: 'stale',
      reason: 'reused',
    });
  });

  it('is stale when the live start cannot be read, or could not be when it was recorded', () => {
    expect(checkRecordedPid(4242, RECORDED, host({ 4242: undefined }).options)).toEqual({
      kind: 'stale',
      reason: 'unverifiable',
    });
    const h = host({ 4242: RECORDED });
    expect(checkRecordedPid(4242, null, h.options)).toEqual({ kind: 'stale', reason: 'unverifiable' });
    // A `null` record proves nothing, whatever the process says now.
    expect(h.asked).toEqual([]);
  });

  // The leader exited: no process has the pid. Whether its group is ours is `groupRunsInside`'s
  // question (DEV-3153), not one a start time can answer.
  it('leaves a pid nobody runs under to the group checks', () => {
    const h = host({});
    expect(checkRecordedPid(4242, RECORDED, h.options)).toEqual({ kind: 'not-running' });
    expect(h.asked).toEqual([]);
  });

  it('reads a pid that exits while its start is read as not running, not as another process', () => {
    let alive = true;
    const check = checkRecordedPid(4242, RECORDED, {
      isAlive: () => alive,
      startTime: () => {
        alive = false;
        return undefined;
      },
    });
    expect(check).toEqual({ kind: 'not-running' });
  });

  // Written by a CLI before the start times, or on Windows: the checks from before decide.
  it('reads nothing for an entry without a start time', () => {
    const h = host({ 4242: LATER });
    expect(checkRecordedPid(4242, undefined, h.options)).toEqual({ kind: 'legacy' });
    expect(h.asked).toEqual([]);
  });

  it('drops a stale pid and its start from the session, names it, and keeps the rest', () => {
    const session = {
      pids: { api: 4242, app: 4343 },
      pidStarts: { api: RECORDED, app: RECORDED },
      startedAt: '2026-12-01T09:00:00Z',
    };
    const { session: kept, stale } = dropStalePids(session, host({ 4242: LATER, 4343: RECORDED }).options);
    expect(kept).toEqual({ pids: { app: 4343 }, pidStarts: { app: RECORDED }, startedAt: '2026-12-01T09:00:00Z' });
    expect(stale).toEqual([
      { name: 'api', note: 'already dead; its pid now belongs to another process, left running', pid: 4242 },
    ]);
    // The input is not changed: a caller may still need what was recorded.
    expect(session.pids).toEqual({ api: 4242, app: 4343 });
  });

  it('keeps legacy, running and exited entries, and passes no session through as none', () => {
    const session = { pids: { api: 4242, app: 4343 }, pidStarts: { app: RECORDED }, startedAt: 'x' };
    expect(dropStalePids(session, host({ 4242: LATER }).options)).toEqual({ session, stale: [] });
    expect(dropStalePids(null)).toEqual({ session: null, stale: [] });
  });

  it('names an unverifiable pid differently from a reused one', () => {
    const session = { pids: { app: 4242 }, pidStarts: { app: null }, startedAt: 'x' };
    expect(dropStalePids(session, host({ 4242: RECORDED }).options).stale).toEqual([
      { name: 'app', note: 'cannot be confirmed as the process lt dev started, left running', pid: 4242 },
    ]);
  });
});

describe('spawnDetached (sh/exec FD-limit wrapper)', () => {
  let dir: string;
  const spawnedPids: number[] = [];

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'lt-dev-spawn-'));
  });

  afterEach(async () => {
    // Children exit on their own (write + exit); this is a belt-and-braces sweep.
    for (const pid of spawnedPids.splice(0)) {
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        /* already gone (and a negative pid is not a process group on Windows) */
      }
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        /* already gone */
      }
    }
    // Wait for the log file's writer to actually let go before removing the dir.
    // Windows refuses to unlink a file that is still open, so a child that has
    // been signalled but not yet reaped makes rmSync throw ENOTEMPTY — which
    // failed the two tests above in teardown while their assertions had passed.
    // POSIX unlinks a still-open file happily, which is why this never showed up
    // locally. `maxRetries` covers the same race for the kill itself.
    await new Promise((resolve) => setTimeout(resolve, 50));
    rmSync(dir, { force: true, maxRetries: 10, recursive: true, retryDelay: 50 });
  });

  /** Poll the detached child's log file until it has content or the budget elapses. */
  async function readLogWhenReady(logFile: string, budgetMs = 3_000): Promise<string> {
    const deadline = Date.now() + budgetMs;
    while (Date.now() < deadline) {
      if (existsSync(logFile)) {
        const content = readFileSync(logFile, 'utf8');
        if (content.length > 0) return content;
      }
      await new Promise((r) => setTimeout(r, 25));
    }
    return existsSync(logFile) ? readFileSync(logFile, 'utf8') : '';
  }

  // POSIX only: on Windows the recorded pid is deliberately the trampoline's (see
  // `detachedSpawnCommand`). It lives exactly as long as the command, and
  // `taskkill /T` from it reaches the whole tree, which is what the pid is for there.
  (process.platform === 'win32' ? it.skip : it)('preserves PID identity through the wrapper — the recorded pid IS the real process', async () => {
    const logFile = join(dir, 'pid.log');
    const result = spawnDetached('node', ['-e', 'process.stdout.write(String(process.pid))'], {
      cwd: process.cwd(),
      env: process.env,
      logFile,
    });
    if (!result) throw new Error('spawnDetached returned undefined');
    spawnedPids.push(result.pid);

    const reported = (await readLogWhenReady(logFile)).trim();
    // `exec` replaces the shell in-place, so the child's own process.pid must equal
    // the pid spawnDetached recorded — the invariant PID-tracking + group-kill rely on.
    expect(reported).toBe(String(result.pid));
  });

  it('passes args verbatim — no shell word-splitting, glob, or command substitution', async () => {
    const logFile = join(dir, 'args.log');
    // Args laden with shell metacharacters: if any were re-parsed by the `sh -c`
    // wrapper, the echoed values would differ (or `pwned`/`nope` would execute).
    const args = ['a; b | c', '$(echo pwned)', 'has spaces', '`echo nope`', '*'];
    const result = spawnDetached(
      'node',
      ['-e', 'process.stdout.write(JSON.stringify(process.argv.slice(1)))', ...args],
      { cwd: process.cwd(), env: process.env, logFile },
    );
    if (!result) throw new Error('spawnDetached returned undefined');
    spawnedPids.push(result.pid);

    const out = (await readLogWhenReady(logFile)).trim();
    expect(JSON.parse(out)).toEqual(args);
  });

  // POSIX only, and that is the point rather than a gap: Windows has no
  // RLIMIT_NOFILE, so `detachedSpawnCommand` deliberately spawns the command
  // directly there and there is no wrapper to observe. What Windows guarantees
  // instead — that the command is spawned with no shell in between — is asserted
  // in the `detachedSpawnCommand` block above, on every platform.
  const itPosix = process.platform === 'win32' ? it.skip : it;

  itPosix('raises the soft file-descriptor limit above the problematic default before exec', async () => {
    const logFile = join(dir, 'ulimit.log');
    const result = spawnDetached('sh', ['-c', 'ulimit -n'], {
      cwd: process.cwd(),
      env: process.env,
      logFile,
    });
    if (!result) throw new Error('spawnDetached returned undefined');
    spawnedPids.push(result.pid);

    const raw = (await readLogWhenReady(logFile)).trim();
    // The cascade raises the soft limit well past the macOS default soft-256 the
    // chokidar watcher exhausts (or leaves an already-higher / unlimited value intact).
    if (raw !== 'unlimited') {
      expect(Number(raw)).toBeGreaterThan(256);
    }
  });
});

describe('probePorts', () => {
  const nodeNet = require('net');

  const { isPortBound, probePorts } = devProcessModule;

  const listen = (): Promise<{ close: () => void; port: number }> =>
    new Promise((resolve) => {
      const server = nodeNet.createServer();
      // Drop every accepted socket at once: `server.close()` stops new
      // connections but waits for open ones, which left Jest with an open handle.
      server.on('connection', (socket: { destroy: () => void }) => socket.destroy());
      server.unref();
      server.listen(0, '127.0.0.1', () =>
        resolve({ close: () => server.close(), port: (server.address() as { port: number }).port }),
      );
    });

  it('sees a listener and reports a closed port as free', async () => {
    const server = await listen();
    try {
      expect(await isPortBound(server.port)).toBe(true);
    } finally {
      server.close();
    }
    // Same port, now nothing behind it.
    expect(await isPortBound(server.port)).toBe(false);
  });

  it('separates "bound" from "who owns it"', async () => {
    const server = await listen();
    try {
      const probe = await probePorts([server.port]);
      // Measured by a TCP connect — reliable on every platform.
      expect(probe.bound.has(server.port)).toBe(true);
      // The owner lookup needs a tool and may legitimately come up empty; what
      // must never happen is an unavailable lookup reading as "nothing bound".
      // That was the predecessor's failure mode: an empty map on a missing lsof,
      // which classified every running component as crashed.
      if (probe.ownersUnavailable) {
        expect(probe.owners.size).toBe(0);
      } else if (probe.owners.has(server.port)) {
        expect(probe.owners.get(server.port).pid).toBe(process.pid);
      }
    } finally {
      server.close();
    }
  });

  it('asks nothing and reports nothing for an empty port list', async () => {
    const probe = await probePorts([]);
    expect([probe.bound.size, probe.owners.size, probe.ownersUnavailable]).toEqual([0, 0, false]);
  });

  it('does not report free ports as owner-unavailable', async () => {
    // Nothing bound means nothing to attribute, so the owner lookup never runs —
    // and must not be reported as having failed.
    const probe = await probePorts([1]);
    expect(probe.ownersUnavailable).toBe(false);
  });
});

describe('isPidAlive and EPERM', () => {
  const { isPidAlive } = devStateModule;

  it('treats a process it may not signal as alive, not dead', () => {
    // `process.kill(1, 0)` throws EPERM on POSIX: PID 1 exists, we may not
    // signal it. Reading that as "dead" made `lt dev up` restart a healthy
    // component. On Windows an elevated process produces the same situation.
    expect(isPidAlive(process.pid)).toBe(true);
    if (process.platform !== 'win32') {
      expect(isPidAlive(1)).toBe(true);
    }
  });

  it('still reports a genuinely absent pid as dead', async () => {
    // A pid that has provably exited, rather than a high number that merely
    // looks unused — `pid_max` is configurable, so "probably nobody" is not a
    // property a test may rely on.
    const { spawnCmd } = platformModule;
    const child = spawnCmd(process.execPath, ['-e', ''], { stdio: 'ignore' });
    const pid: number = child.pid;
    await new Promise((resolve) => child.on('close', resolve));
    expect(isPidAlive(pid)).toBe(false);
  });
});

describe('probePorts owner lookup — both platform branches, from any host', () => {
  const nodeNet = require('net');

  const { probePorts } = devProcessModule;

  const listen = (): Promise<{ close: () => void; port: number }> =>
    new Promise((resolve) => {
      const server = nodeNet.createServer();
      server.on('connection', (socket: { destroy: () => void }) => socket.destroy());
      server.unref();
      server.listen(0, '127.0.0.1', () =>
        resolve({ close: () => server.close(), port: (server.address() as { port: number }).port }),
      );
    });

  it('reports ownersUnavailable when the tool cannot run — and still knows the port is bound', async () => {
    // THE failure mode this rewrite exists for. The predecessor returned an empty
    // map when `lsof` was missing, which is indistinguishable from "nothing is
    // bound": every component then classified as crashed and `lt dev up`
    // restarted a healthy stack. `bound` comes from a TCP connect, so it stays
    // true regardless; only the attribution is lost, and it says so.
    const server = await listen();
    try {
      const probe = await probePorts([server.port], { capture: async () => null, platform: 'linux' });
      expect(probe.bound.has(server.port)).toBe(true);
      expect(probe.ownersUnavailable).toBe(true);
      expect(probe.owners.size).toBe(0);
    } finally {
      server.close();
    }
  });

  it('without lsof (minimal Linux), falls back to ss, and only to LISTENING sockets', async () => {
    const server = await listen();
    const ss = [
      'State  Recv-Q Send-Q Local Address:Port  Peer Address:Port Process',
      // An accepted connection carries the SERVER's port in its local column and comes first:
      // without the LISTEN filter its pid would be read as the owner, and `reclaimPort` kills it.
      `ESTAB  0      0      127.0.0.1:${server.port}      127.0.0.1:51000 users:(("curl",pid=9999,fd=3))`,
      'LISTEN 0      4096   0.0.0.0:80           0.0.0.0:*',
      `LISTEN 0      511    127.0.0.1:${server.port}     0.0.0.0:*     users:(("node",pid=4242,fd=23))`,
    ].join('\n');
    const asked: string[] = [];
    const capture = async (command: string): Promise<null | string> => {
      asked.push(command);
      return command === 'ss' ? ss : null;
    };
    try {
      const probe = await probePorts([server.port], { capture, platform: 'linux' });
      expect(asked).toEqual(['lsof', 'ss']);
      expect(probe.ownersUnavailable).toBe(false);
      expect(probe.owners.get(server.port)).toEqual({ command: 'node', pid: 4242 });
    } finally {
      server.close();
    }
  });

  it('parses lsof output', async () => {
    const server = await listen();
    const lsof = [
      'COMMAND   PID USER   FD   TYPE DEVICE SIZE/OFF NODE NAME',
      `node    4242 me     23u  IPv4 0x1234      0t0  TCP 127.0.0.1:${server.port} (LISTEN)`,
    ].join('\n');
    try {
      const probe = await probePorts([server.port], { capture: async () => lsof, platform: 'darwin' });
      expect(probe.ownersUnavailable).toBe(false);
      expect(probe.owners.get(server.port)).toEqual({ command: 'node', pid: 4242 });
    } finally {
      server.close();
    }
  });

  it('parses netstat + tasklist output — the Windows branch, exercised here', async () => {
    const server = await listen();
    const capture = async (command: string): Promise<string> => {
      if (command === 'netstat') {
        return [
          'Aktive Verbindungen',
          '  Proto  Lokale Adresse         Remoteadresse          Status           PID',
          // The ESTABLISHED row comes FIRST on purpose: a client connection to
          // the same port carries a different pid, and the first match wins. If
          // the LISTENING filter were dropped, this test would report the
          // connecting process instead of the server — which is what
          // `reclaimPort` would then terminate.
          `  TCP    127.0.0.1:${server.port}        127.0.0.1:51000        ESTABLISHED     9999`,
          '  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       900',
          `  TCP    127.0.0.1:${server.port}        0.0.0.0:0              LISTENING       7654`,
        ].join('\n');
      }
      return '"caddy.exe","7654","Console","1","52.000 K"';
    };
    try {
      const probe = await probePorts([server.port], { capture, platform: 'win32' });
      expect(probe.ownersUnavailable).toBe(false);
      // The LISTENING row wins over the ESTABLISHED one despite coming later,
      // and the name comes from tasklist rather than being left as a bare pid.
      expect(probe.owners.get(server.port)).toEqual({ command: 'caddy.exe', pid: 7654 });
    } finally {
      server.close();
    }
  });

  it('falls back to the bare pid when tasklist says nothing', async () => {
    const server = await listen();
    const capture = async (command: string): Promise<string> =>
      command === 'netstat'
        ? `  TCP    127.0.0.1:${server.port}   0.0.0.0:0   LISTENING   31337`
        : 'INFORMATION: No tasks are running which match the specified criteria.';
    try {
      const probe = await probePorts([server.port], { capture, platform: 'win32' });
      expect(probe.owners.get(server.port)).toEqual({ command: '31337', pid: 31337 });
    } finally {
      server.close();
    }
  });
});

describe('httpStatus — the probe that replaced `curl -o /dev/null`', () => {
  const nodeHttp = require('http');

  const { httpStatus, waitForHttp } = devProcessModule;

  const serve = (handler: (req: unknown, res: { end: () => void; statusCode: number }) => void) =>
    new Promise<{ close: () => void; url: string }>((resolve) => {
      const server = nodeHttp.createServer(handler);
      server.unref();
      server.listen(0, '127.0.0.1', () =>
        resolve({
          close: () => server.close(),
          url: `http://127.0.0.1:${(server.address() as { port: number }).port}/`,
        }),
      );
    });

  it('reports the status of a reachable endpoint', async () => {
    // The regression this guards: `curl -fsS -o /dev/null` exits 23 on Windows —
    // `/dev/null` is a file path there, not the null device — AFTER a successful
    // request. Callers read the exit code, so a running Caddy answering 200 was
    // reported as "daemon is not running". Nothing in the response was wrong;
    // only writing it to nowhere failed.
    const server = await serve((_req, res) => {
      res.statusCode = 204;
      res.end();
    });
    try {
      expect(await httpStatus(server.url)).toBe(204);
    } finally {
      server.close();
    }
  });

  it('reports a 500 as a status, not as unreachable', async () => {
    // "Reachable" and "healthy" are different questions; `caddyDaemonRunning`
    // asks the first one.
    const server = await serve((_req, res) => {
      res.statusCode = 500;
      res.end();
    });
    try {
      expect(await httpStatus(server.url)).toBe(500);
    } finally {
      server.close();
    }
  });

  it('returns null when nothing answers', async () => {
    const server = await serve((_req, res) => res.end());
    const url = server.url;
    server.close();
    expect(await httpStatus(url, 700)).toBeNull();
  });

  it('waitForHttp gives up within its budget when nothing comes up', async () => {
    const started = Date.now();
    const ok = await waitForHttp('http://127.0.0.1:1/', 900);
    expect(ok).toBe(false);
    expect(Date.now() - started).toBeLessThan(8000);
  });

  it('waitForHttp stops early once `abort` says there is nothing left to wait for', async () => {
    const started = Date.now();
    const ok = await waitForHttp('http://127.0.0.1:1/', 30_000, undefined, () => true);
    expect(ok).toBe(false);
    // The point of `abort`: a component that died on boot must not burn the full
    // timeout (120s for the `lt dev test` API).
    expect(Date.now() - started).toBeLessThan(5000);
  });
});

describe('planTermination — the only gate between a stored number and a signal', () => {
  const { planTermination } = devProcessModule;
  const self = { pid: 50_000, ppid: 49_999 };

  it('refuses pid 1 on POSIX: `-1` is the kill(2) broadcast, not a group', () => {
    // 2026-09-23: exactly this pid, sent through the real signal path by a test,
    // SIGTERMed every process of the user and rebooted the Mac.
    expect(planTermination(1, 'darwin', self).kind).toBe('refuse');
    expect(planTermination(1, 'linux', self).kind).toBe('refuse');
  });

  it('refuses the Windows system pids 0 and 4, and allows the next one', () => {
    expect(planTermination(4, 'win32', self).kind).toBe('refuse');
    expect(planTermination(8, 'win32', self)).toEqual({ kind: 'taskkill', target: 8 });
  });

  it('refuses this CLI and its parent', () => {
    expect(planTermination(self.pid, 'linux', self).kind).toBe('refuse');
    expect(planTermination(self.ppid, 'linux', self).kind).toBe('refuse');
  });

  it('refuses what a corrupted state.json can hold', () => {
    for (const pid of [0, -5, 1.5, Number.NaN, '4242', null, undefined]) {
      expect(planTermination(pid, 'linux', self).kind).toBe('refuse');
    }
  });

  it('plans a group signal for an ordinary pid', () => {
    expect(planTermination(2, 'linux', self)).toEqual({ kind: 'group', target: 2 });
  });
});

describe('killProcessGroup / terminateProcessGroup — every signal injected, none real', () => {
  const { killProcessGroup, terminateProcessGroup: terminate } = devProcessModule;

  /** Records instead of acting. Nothing here may reach `process.kill` or `taskkill`. */
  const fake = (aliveChecks: boolean[] = [], groupChecks: boolean[] = []) => {
    const signals: [number, string][] = [];
    const runs: { args: string[]; command: string }[] = [];
    let checks = 0;
    let groupCheckCount = 0;
    return {
      options: (platform: NodeJS.Platform) => ({
        isAlive: () => aliveChecks[Math.min(checks++, aliveChecks.length - 1)] ?? false,
        isGroupAlive: () => groupChecks[Math.min(groupCheckCount++, groupChecks.length - 1)] ?? false,
        platform,
        run: (command: string, args: string[]) => {
          runs.push({ args, command });
          return { status: 0 };
        },
        signal: (pid: number, sig: string) => {
          signals.push([pid, sig]);
        },
      }),
      runs,
      signals,
    };
  };

  it('sends nothing for pid 1 on POSIX', () => {
    const f = fake();
    expect(killProcessGroup(1, f.options('linux'))).toBe(false);
    expect(f.signals).toEqual([]);
  });

  it('sends SIGTERM to the group of an ordinary pid on POSIX', () => {
    const f = fake();
    expect(killProcessGroup(4242, f.options('linux'))).toBe(true);
    expect(f.signals).toEqual([[-4242, 'SIGTERM']]);
  });

  it('uses `taskkill /T /F` on Windows — `/F` is not optional', () => {
    // Measured: `taskkill /PID <pid> /T` WITHOUT `/F` fails on the children and
    // leaves the port bound — a refusal, not a graceful stop.
    const f = fake();
    killProcessGroup(4242, f.options('win32'));
    expect(f.runs).toEqual([{ args: ['/PID', '4242', '/T', '/F'], command: 'taskkill' }]);
    expect(f.signals).toEqual([]);
  });

  it('on Windows, one `/T /F` ends it — there is no gentler first step to wait out', async () => {
    // alive before, gone after the first taskkill
    const f = fake([true, false]);
    await expect(terminate(4242, 1000, f.options('win32'))).resolves.toBe(true);
    expect(f.runs).toHaveLength(1);
  });

  it('on Windows, a survivor gets a second `/T /F` and an honest false', async () => {
    const f = fake([true]);
    await expect(terminate(4242, 200, f.options('win32'))).resolves.toBe(false);
    expect(f.runs).toHaveLength(2);
    expect(f.signals).toEqual([]);
  });

  it('on POSIX, a survivor is escalated from SIGTERM to SIGKILL on the group', async () => {
    const f = fake([true]);
    await expect(terminate(4242, 200, f.options('linux'))).resolves.toBe(false);
    expect(f.signals).toEqual([
      [-4242, 'SIGTERM'],
      [-4242, 'SIGKILL'],
    ]);
  });

  it('on POSIX, the group of an exited leader is still signalled, and waited for until it is empty', async () => {
    // leader gone throughout; the group answers once, then is empty
    const f = fake([false], [true, false]);
    await expect(terminate(4242, 1000, f.options('linux'))).resolves.toBe(true);
    expect(f.signals).toEqual([[-4242, 'SIGTERM']]);
  });

  it('on POSIX, a group that outlives SIGTERM without its leader still gets SIGKILL', async () => {
    const f = fake([false], [true]);
    await expect(terminate(4242, 200, f.options('linux'))).resolves.toBe(false);
    expect(f.signals).toEqual([
      [-4242, 'SIGTERM'],
      [-4242, 'SIGKILL'],
    ]);
  });

  it('on POSIX, nothing is sent when neither the leader nor its group is left', async () => {
    const f = fake([false], [false]);
    await expect(terminate(4242, 200, f.options('linux'))).resolves.toBe(true);
    expect(f.signals).toEqual([]);
  });
});

describe('unseenOwnerIsCaddy (doctor: an occupant of 80/443 lsof / ss cannot name)', () => {
  const probe = (owners: Array<[number, number]>, ownersUnavailable = false) => ({
    bound: new Set([80, 443, 2019]),
    owners: new Map(owners.map(([port, pid]) => [port, { command: 'caddy', pid }])),
    ownersUnavailable,
  });

  test("a non-dumpable Caddy: 443 and the admin port are equally unseen, so it is lt dev's Caddy", () => {
    expect(unseenOwnerIsCaddy(probe([]), 443, 2019)).toBe(true);
  });

  test('the admin port is seen, 80 is not: a root daemon (nginx) holds 80, not our Caddy', () => {
    expect(unseenOwnerIsCaddy(probe([[2019, 352]]), 80, 2019)).toBe(false);
  });

  test('no lsof / ss / netstat at all: nothing can be told apart, so no verdict', () => {
    expect(unseenOwnerIsCaddy(probe([], true), 443, 2019)).toBe(false);
  });
});
