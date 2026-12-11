/**
 * What `bringUpTestSession` leaves behind when a run ends early, and what it does about a
 * port an earlier run left taken (DEV-3153).
 *
 * The App build after the API start takes minutes. A Ctrl-C, a failed build or a late
 * abort in that window ends the run through the teardown, and the teardown finds the
 * stack by its session file alone. The file used to be written only after the App had
 * started, so the API of every such run kept running, held its port, and the next run
 * failed with "test internal port 4500 already in use". A leftover like that, from a run
 * before this fix or one killed outright, is stopped at the next start when it runs inside
 * this project; anything else on the port is left alone and named.
 *
 * The process layer and the Caddy reload are mocked so the bring-up runs without a
 * build or a daemon. The API it "starts" is a real detached process, because the point
 * is that the real teardown stops it.
 *
 * Kept apart from `dev-test-session.test.ts`, whose teardown tests must not see the
 * process layer mocked.
 */
import type { MockedFunction } from 'vitest';

import { spawn } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { reloadCaddy } from '../src/lib/caddy';
import { DevIdentity } from '../src/lib/dev-identity';
import { probePorts, runChildInherit, spawnDetached } from '../src/lib/dev-process';
import { DevProjectLayout } from '../src/lib/dev-project';
import { processStartTime, TEST_SESSION_FILE } from '../src/lib/dev-state';
import { bringUpTestSession, tearDownTestSession, TestSessionLogger } from '../src/lib/dev-test-session';
import { isAlive, spawnAdoptedLeader, spawnOrphanedGroup } from './support/orphaned-group';

vi.mock('../src/lib/dev-process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/dev-process')>()),
  probePorts: vi.fn(),
  runChildInherit: vi.fn(),
  spawnDetached: vi.fn(),
}));

vi.mock('../src/lib/caddy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/caddy')>()),
  reloadCaddy: vi.fn(),
}));

const probePortsMock = probePorts as MockedFunction<typeof probePorts>;
const reloadCaddyMock = reloadCaddy as MockedFunction<typeof reloadCaddy>;
const runChildInheritMock = runChildInherit as MockedFunction<typeof runChildInherit>;
const spawnDetachedMock = spawnDetached as MockedFunction<typeof spawnDetached>;

const itPosix = process.platform === 'win32' ? it.skip : it;

const silentLog: TestSessionLogger = { dim: (s) => s, info: () => undefined, warn: () => undefined };

describe('bringUpTestSession — a run that ends during the App build (DEV-3153)', () => {
  let root: string;
  let layout: DevProjectLayout;
  let identity: DevIdentity;
  const started: number[] = [];

  /** A real, detached stand-in for the API: leads its own group, like `spawnDetached` does. */
  const startFakeApi = () => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
    child.unref();
    started.push(child.pid as number);
    return { pid: child.pid as number, rotated: { rotated: false } };
  };

  const sessionFile = () => join(root, '.lt-dev', TEST_SESSION_FILE);
  const recordedPids = () => JSON.parse(readFileSync(sessionFile(), 'utf8')).pids as Record<string, number>;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'lt-dev-test-bringup-'));
    layout = { apiDir: join(root, 'projects', 'api'), appDir: join(root, 'projects', 'app'), root, workspace: true };
    mkdirSync(layout.apiDir!, { recursive: true });
    mkdirSync(layout.appDir!, { recursive: true });
    // No `dist/` entry: the API takes the `start` fallback, which needs no migration step.
    writeFileSync(join(layout.apiDir!, 'package.json'), JSON.stringify({ name: 'api', scripts: { build: 'tsc' } }));
    writeFileSync(
      join(layout.appDir!, 'package.json'),
      JSON.stringify({ name: 'app', scripts: { build: 'nuxt build' } }),
    );
    identity = {
      root,
      slug: 'acme-bringup',
      subdomains: {
        api: { hostname: 'api.acme-bringup.localhost', isPrimaryApp: false, subdir: 'projects/api' },
        app: { hostname: 'acme-bringup.localhost', isPrimaryApp: true, subdir: 'projects/app' },
      },
    };
    writeFileSync(process.env.LT_DEV_REGISTRY_PATH!, JSON.stringify({ projects: {}, version: 1 }));

    probePortsMock.mockReset();
    probePortsMock.mockResolvedValue({ bound: new Set(), owners: new Map(), ownersUnavailable: false });
    reloadCaddyMock.mockReset();
    reloadCaddyMock.mockResolvedValue({ exitCode: 0, ok: true, stderr: '', stdout: '' });
    runChildInheritMock.mockReset();
    spawnDetachedMock.mockReset();
    spawnDetachedMock.mockImplementation(startFakeApi);
  });

  afterEach(() => {
    for (const pid of started.splice(0)) {
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        /* already gone */
      }
    }
    rmSync(root, { force: true, recursive: true });
  });

  itPosix('records the API before the App build, so an interrupted run stops it', async () => {
    let duringBuild: Record<string, number> | undefined;
    runChildInheritMock.mockImplementation(async (_bin, _args, opts) => {
      if (opts.cwd !== layout.appDir) return 0;
      // The App build: what a Ctrl-C at this moment would find.
      duringBuild = existsSync(sessionFile()) ? recordedPids() : undefined;
      throw new Error('interrupted');
    });

    await expect(bringUpTestSession(layout, identity, silentLog)).rejects.toThrow('interrupted');

    const apiPid = started[0];
    expect(duringBuild).toEqual({ api: apiPid });

    // What `lt dev test` runs in its `finally` and its signal handler.
    await tearDownTestSession(layout, identity, silentLog, { silent: true });
    expect(isAlive(apiPid)).toBe(false);
  });

  // The start time is what lets a later teardown tell this API from a process that got its pid
  // after a reboot. Read off the real process, so the teardown below stops it on that proof.
  itPosix('records when the API started next to its pid, and the teardown stops it on that proof', async () => {
    runChildInheritMock.mockImplementation(async (_bin, _args, opts) => {
      if (opts.cwd === layout.appDir) throw new Error('interrupted');
      return 0;
    });

    await expect(bringUpTestSession(layout, identity, silentLog)).rejects.toThrow('interrupted');

    const apiPid = started[0];
    const { pidStarts } = JSON.parse(readFileSync(sessionFile(), 'utf8'));
    expect(pidStarts).toEqual({ api: expect.any(String) });
    expect(pidStarts.api).toBe(processStartTime(apiPid));

    await tearDownTestSession(layout, identity, silentLog, { silent: true });
    expect(isAlive(apiPid)).toBe(false);
  });

  itPosix('a late abort after the API start leaves the API findable too', async () => {
    // A sibling shard serves shard 1's build. The entry exists when the run starts and
    // vanishes before the App would start: the late `abort` branch.
    const entry = join(layout.appDir!, '.output-test', 'server', 'index.mjs');
    mkdirSync(join(entry, '..'), { recursive: true });
    writeFileSync(entry, '// built');
    spawnDetachedMock.mockImplementation(() => {
      rmSync(join(layout.appDir!, '.output-test'), { force: true, recursive: true });
      return startFakeApi();
    });
    runChildInheritMock.mockResolvedValue(0);

    await expect(bringUpTestSession(layout, identity, silentLog, { shardIndex: 2, skipBuild: true })).rejects.toThrow(
      /shard 2 reuses the App build of shard 1/,
    );

    const apiPid = started[0];
    const shardSession = join(root, '.lt-dev', 'state.test.2.json');
    expect(JSON.parse(readFileSync(shardSession, 'utf8')).pids).toEqual({ api: apiPid });

    await tearDownTestSession(layout, identity, silentLog, { shardIndex: 2, silent: true });
    expect(isAlive(apiPid)).toBe(false);
  });
});

describe('bringUpTestSession — a test port an earlier run left taken (DEV-3153)', () => {
  let root: string;
  let layout: DevProjectLayout;
  let identity: DevIdentity;
  const started: number[] = [];
  const cleanups: Array<() => void> = [];

  /** A real detached process standing in for what holds the port, started in `cwd`. */
  const startHolder = (cwd: string) => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      cwd,
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
    started.push(child.pid as number);
    return child.pid as number;
  };

  /** The first probe (inside the registry lock) finds `pid` on the API port 4500; later ones find it free. */
  const portHeldBy = (pid: number) =>
    probePortsMock.mockResolvedValueOnce({
      bound: new Set([4500]),
      owners: new Map([[4500, { command: 'node', pid }]]),
      ownersUnavailable: false,
    });

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'lt-dev-test-reclaim-'));
    layout = { apiDir: join(root, 'projects', 'api'), appDir: join(root, 'projects', 'app'), root, workspace: true };
    mkdirSync(layout.apiDir!, { recursive: true });
    mkdirSync(layout.appDir!, { recursive: true });
    writeFileSync(join(layout.apiDir!, 'package.json'), JSON.stringify({ name: 'api', scripts: { build: 'tsc' } }));
    writeFileSync(
      join(layout.appDir!, 'package.json'),
      JSON.stringify({ name: 'app', scripts: { build: 'nuxt build' } }),
    );
    identity = {
      root,
      slug: 'acme-reclaim',
      subdomains: {
        api: { hostname: 'api.acme-reclaim.localhost', isPrimaryApp: false, subdir: 'projects/api' },
        app: { hostname: 'acme-reclaim.localhost', isPrimaryApp: true, subdir: 'projects/app' },
      },
    };
    writeFileSync(process.env.LT_DEV_REGISTRY_PATH!, JSON.stringify({ projects: {}, version: 1 }));

    probePortsMock.mockReset();
    probePortsMock.mockResolvedValue({ bound: new Set(), owners: new Map(), ownersUnavailable: false });
    reloadCaddyMock.mockReset();
    reloadCaddyMock.mockResolvedValue({ exitCode: 0, ok: true, stderr: '', stdout: '' });
    // The bring-up is followed only up to the App build; what matters happened before it.
    runChildInheritMock.mockReset();
    runChildInheritMock.mockImplementation(async (_bin, _args, opts) => {
      if (opts.cwd === layout.appDir) throw new Error('stop after the API start');
      return 0;
    });
    spawnDetachedMock.mockReset();
    spawnDetachedMock.mockImplementation(() => ({ pid: startHolder(root), rotated: { rotated: false } }));
  });

  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
    for (const pid of started.splice(0)) {
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        /* already gone */
      }
    }
    rmSync(root, { force: true, recursive: true });
  });

  // The ticket's shape: the `pnpm dev` wrapper exited, the server it started kept the port.
  itPosix('stops a leftover that runs in this project and starts the stack', async () => {
    const group = await spawnOrphanedGroup(undefined, layout.appDir!);
    cleanups.push(group.cleanup);
    const leftover = group.childPid;
    portHeldBy(leftover);
    const warnings: string[] = [];

    await expect(bringUpTestSession(layout, identity, { ...silentLog, warn: (m) => warnings.push(m) })).rejects.toThrow(
      'stop after the API start',
    );

    expect(isAlive(leftover)).toBe(false);
    expect(spawnDetachedMock).toHaveBeenCalled();
    expect(warnings.join('\n')).toMatch(new RegExp(`port 4500 was still held by node \\(pid ${leftover}\\)`));
  });

  // The other shape: a server spawned directly (`node dist/src/main.js`), whose `lt dev test`
  // run ended without stopping it. It leads its own group and init adopted it.
  itPosix('stops a leftover that init adopted when its run ended', async (ctx) => {
    const adopted = await spawnAdoptedLeader(layout.apiDir!);
    cleanups.push(adopted.cleanup);
    // A Linux session with a subreaper adopts it there instead; that reads as "started".
    if (adopted.parentPid !== 1) ctx.skip();
    portHeldBy(adopted.pid);

    await expect(bringUpTestSession(layout, identity, silentLog)).rejects.toThrow('stop after the API start');

    expect(isAlive(adopted.pid)).toBe(false);
    expect(spawnDetachedMock).toHaveBeenCalled();
  });

  // A server someone started by hand in the project (a terminal, an editor, an agent's shell)
  // runs there just like a leftover does, but whatever started it is still alive. It is no
  // leftover, and stopping it would end someone's running work.
  itPosix('leaves a process inside the project alone while whatever started it still runs', async () => {
    const started = startHolder(layout.apiDir!);
    portHeldBy(started);

    await expect(bringUpTestSession(layout, identity, silentLog)).rejects.toThrow(
      new RegExp(
        `test internal port 4500 already in use by node \\(pid ${started}\\), whose starter .*\\(pid ${process.pid}\\) still runs`,
      ),
    );

    expect(isAlive(started)).toBe(true);
    expect(spawnDetachedMock).not.toHaveBeenCalled();
  });

  // A Claude Code worktree lives INSIDE the main checkout (`.claude/worktrees/<name>`) and,
  // with the same package name, gets the same test slug. A stack kept there with
  // `lt dev test --keep` runs inside this project's directory and init adopted it, but it is
  // another checkout's deliberately kept stack, not a leftover of this one.
  itPosix('leaves a kept stack of a checkout nested in the project alone', async (ctx) => {
    const nested = join(root, '.claude', 'worktrees', 'feat');
    mkdirSync(join(nested, 'projects', 'api'), { recursive: true });
    writeFileSync(join(nested, '.git'), 'gitdir: /somewhere/.git/worktrees/feat\n');
    const kept = await spawnAdoptedLeader(join(nested, 'projects', 'api'));
    cleanups.push(kept.cleanup);
    if (kept.parentPid !== 1) ctx.skip();
    portHeldBy(kept.pid);

    await expect(bringUpTestSession(layout, identity, silentLog)).rejects.toThrow(
      new RegExp(`already in use by node \\(pid ${kept.pid}\\), which runs in another checkout`),
    );

    expect(isAlive(kept.pid)).toBe(true);
    expect(spawnDetachedMock).not.toHaveBeenCalled();
  });

  itPosix('leaves a process that runs elsewhere alone and refuses, naming it', async () => {
    const elsewhere = mkdtempSync(join(tmpdir(), 'lt-dev-test-foreign-'));
    try {
      const foreign = startHolder(elsewhere);
      portHeldBy(foreign);

      await expect(bringUpTestSession(layout, identity, silentLog)).rejects.toThrow(
        new RegExp(
          `test internal port 4500 already in use by node \\(pid ${foreign}\\), which runs outside this project`,
        ),
      );

      expect(isAlive(foreign)).toBe(true);
      expect(spawnDetachedMock).not.toHaveBeenCalled();
    } finally {
      rmSync(elsewhere, { force: true, recursive: true });
    }
  });

  it('refuses when the owner cannot be named, as before', async () => {
    probePortsMock.mockResolvedValueOnce({ bound: new Set([4500]), owners: new Map(), ownersUnavailable: true });

    await expect(bringUpTestSession(layout, identity, silentLog)).rejects.toThrow(
      'test internal port 4500 already in use by an unidentified process.',
    );
    expect(spawnDetachedMock).not.toHaveBeenCalled();
  });
});
