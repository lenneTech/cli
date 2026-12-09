/**
 * What `bringUpTestSession` leaves behind when a run ends early (DEV-3153).
 *
 * The App build after the API start takes minutes. A Ctrl-C, a failed build or a late
 * abort in that window ends the run through the teardown, and the teardown finds the
 * stack by its session file alone. The file used to be written only after the App had
 * started, so the API of every such run kept running, held its port, and the next run
 * failed with "test internal port 4500 already in use".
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
import { TEST_SESSION_FILE } from '../src/lib/dev-state';
import { bringUpTestSession, tearDownTestSession, TestSessionLogger } from '../src/lib/dev-test-session';
import { isAlive } from './support/orphaned-group';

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
