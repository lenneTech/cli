/**
 * A pid in a session file names the process `lt dev` started only until that process ends.
 * After a reboot, or long enough after a crash, the OS hands the number to another process,
 * and `lt dev down` signalled whatever had it: a browser, an editor, and its whole process
 * group. The session now records each process's start time next to its pid, and a pid is
 * signalled only while the live process with that pid started at the recorded time.
 *
 * Covers `lt dev down` (the real command) and `tearDownTestSession` (`lt dev test`,
 * `lt dev test down`, and the test stack `lt dev down` also stops). The process layer is
 * mocked: which pids "run", when they "started", and every signal. Nothing real is read or
 * signalled. The OS reading itself is tested in `dev-state.test.ts`, the decision in
 * `dev-process.test.ts`, and `lt dev up` by its wiring below.
 */
import type { GluegunCommand } from 'gluegun';
import type { MockedFunction } from 'vitest';

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { filesystem } from 'gluegun';
import { tmpdir } from 'os';
import { join } from 'path';

import { DevIdentity } from '../src/lib/dev-identity';
import { groupRunsInside, isProcessTreeAlive, killProcessGroup, terminateProcessGroup } from '../src/lib/dev-process';
import { DevProjectLayout } from '../src/lib/dev-project';
import { isPidAlive, loadSession, processStartTime, saveSession, TEST_SESSION_FILE } from '../src/lib/dev-state';
import { tearDownTestSession, TestSessionLogger } from '../src/lib/dev-test-session';

vi.mock('../src/lib/dev-process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/dev-process')>()),
  groupRunsInside: vi.fn(),
  isProcessTreeAlive: vi.fn(),
  killProcessGroup: vi.fn(),
  terminateProcessGroup: vi.fn(),
}));

vi.mock('../src/lib/dev-state', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/dev-state')>()),
  isPidAlive: vi.fn(),
  processStartTime: vi.fn(),
}));

const groupRunsInsideMock = groupRunsInside as MockedFunction<typeof groupRunsInside>;
const isPidAliveMock = isPidAlive as MockedFunction<typeof isPidAlive>;
const isProcessTreeAliveMock = isProcessTreeAlive as MockedFunction<typeof isProcessTreeAlive>;
const killProcessGroupMock = killProcessGroup as MockedFunction<typeof killProcessGroup>;
const processStartTimeMock = processStartTime as MockedFunction<typeof processStartTime>;
const terminateProcessGroupMock = terminateProcessGroup as MockedFunction<typeof terminateProcessGroup>;

/** The pid a session recorded. Valid, and no real process is ever asked about it. */
const PID = 4_000_123;
/** When the process `lt dev` started under that pid began, as recorded. */
const RECORDED = 'Mon Dec 1 09:00:00 2026';
/** The start of a process that got the same pid later: a browser after the reboot. */
const LATER = 'Fri Dec 11 08:15:42 2026';

/**
 * A fake host: the pids that run and when each started (`undefined`: runs, but its start cannot
 * be read). A pid is "alive" and its tree too while it is listed; a signal ends it.
 * @param live - Running pids and their start times
 * @param group - Pids whose leader has exited while their process group still runs
 */
function host(live: Record<number, string | undefined>, group: number[] = []): void {
  const running = new Map(Object.entries(live).map(([pid, start]) => [Number(pid), start]));
  const groups = new Set(group);
  const end = (pid: number) => {
    running.delete(pid);
    groups.delete(pid);
  };
  isPidAliveMock.mockImplementation((pid) => running.has(pid));
  processStartTimeMock.mockImplementation((pid) => running.get(pid));
  isProcessTreeAliveMock.mockImplementation((pid) => running.has(pid) || groups.has(pid));
  groupRunsInsideMock.mockResolvedValue(true);
  killProcessGroupMock.mockImplementation((pid) => {
    end(pid);
    return true;
  });
  terminateProcessGroupMock.mockImplementation(async (pid) => {
    end(pid);
    return true;
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('lt dev down — a recorded pid is signalled only while it names the process lt dev started', () => {
  let root: string;

  /** Run the command the way the gluegun menu would: no `process.exit`. */
  async function runDown(): Promise<{ info: string[]; success: string[]; warning: string[] }> {
    const { default: down } = (await import('../src/commands/dev/down')) as unknown as { default: GluegunCommand };
    const info: string[] = [];
    const success: string[] = [];
    const warning: string[] = [];
    await Promise.resolve(
      down.run({
        filesystem: Object.assign(Object.create(filesystem), { cwd: () => root }),
        parameters: { options: { fromGluegunMenu: true } },
        print: {
          colors: { dim: (s: string) => s },
          info: (s: string) => info.push(s),
          success: (s: string) => success.push(s),
          warning: (s: string) => warning.push(s),
        },
      } as never),
    );
    return { info, success, warning };
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'lt-dev-pid-reuse-down-'));
    // A standalone Nuxt app is the smallest project `resolveLayout` accepts.
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'acme-pid-reuse' }));
    writeFileSync(join(root, 'nuxt.config.ts'), 'export default defineNuxtConfig({});\n');
  });

  afterEach(() => {
    rmSync(root, { force: true, recursive: true });
  });

  it('leaves a process alone that got the recorded pid later, drops the entry and names the pid', async () => {
    saveSession(root, { pids: { app: PID }, pidStarts: { app: RECORDED }, startedAt: '2026-12-01T09:00:00Z' });
    host({ [PID]: LATER });

    const { success } = await runDown();

    expect(killProcessGroupMock).not.toHaveBeenCalled();
    expect(groupRunsInsideMock).not.toHaveBeenCalled();
    expect(success).toContain(
      `Stopped: app (pid ${PID}, already dead; its pid now belongs to another process, left running)`,
    );
    expect(loadSession(root)).toBeNull();
  });

  it('stops the process as before when its start time matches the record', async () => {
    saveSession(root, { pids: { app: PID }, pidStarts: { app: RECORDED }, startedAt: '2026-12-01T09:00:00Z' });
    host({ [PID]: RECORDED });

    const { success, warning } = await runDown();

    expect(killProcessGroupMock).toHaveBeenCalledWith(PID);
    expect(warning).toEqual([]);
    expect(success).toContain(`Stopped: app (pid ${PID})`);
    expect(loadSession(root)).toBeNull();
  });

  it('does not signal a live pid whose start time cannot be read', async () => {
    saveSession(root, { pids: { app: PID }, pidStarts: { app: RECORDED }, startedAt: '2026-12-01T09:00:00Z' });
    host({ [PID]: undefined });

    const { success } = await runDown();

    expect(killProcessGroupMock).not.toHaveBeenCalled();
    expect(success).toContain(
      `Stopped: app (pid ${PID}, cannot be confirmed as the process lt dev started, left running)`,
    );
    expect(loadSession(root)).toBeNull();
  });

  // `null`: the start could not be read when the pid was recorded. Its word alone proves nothing.
  it('does not signal a live pid whose start could not be read when it was recorded', async () => {
    saveSession(root, { pids: { app: PID }, pidStarts: { app: null }, startedAt: '2026-12-01T09:00:00Z' });
    host({ [PID]: RECORDED });

    await runDown();

    expect(killProcessGroupMock).not.toHaveBeenCalled();
    expect(loadSession(root)).toBeNull();
  });

  // A session written before this change has no start times. Refusing those would leave every
  // dev server started before the upgrade running with nothing that stops it.
  it('keeps the checks from before for an entry without a start time', async () => {
    saveSession(root, { pids: { app: PID }, startedAt: '2026-12-01T09:00:00Z' });
    host({ [PID]: LATER });

    const { success } = await runDown();

    expect(processStartTimeMock).not.toHaveBeenCalled();
    expect(killProcessGroupMock).toHaveBeenCalledWith(PID);
    expect(success).toContain(`Stopped: app (pid ${PID})`);
  });

  // DEV-3153 stays: the `pnpm dev` wrapper exited, the server it started holds the port.
  it('still stops the group an exited wrapper left running, after the group check', async () => {
    saveSession(root, { pids: { app: PID }, pidStarts: { app: RECORDED }, startedAt: '2026-12-01T09:00:00Z' });
    host({}, [PID]);

    const { success } = await runDown();

    expect(groupRunsInsideMock).toHaveBeenCalledWith(PID, root);
    expect(killProcessGroupMock).toHaveBeenCalledWith(PID);
    expect(success).toContain(`Stopped: app (pid ${PID}, had exited; stopped the processes it left running)`);
  });

  it('checks each pid on its own: a reused one is left, the other is stopped', async () => {
    const api = PID + 1;
    saveSession(root, {
      pids: { api, app: PID },
      pidStarts: { api: RECORDED, app: RECORDED },
      startedAt: '2026-12-01T09:00:00Z',
    });
    host({ [api]: RECORDED, [PID]: LATER });

    const { success } = await runDown();

    expect(killProcessGroupMock.mock.calls).toEqual([[api]]);
    expect(success.join('\n')).toContain(`app (pid ${PID}, already dead; its pid now belongs to another process`);
    expect(success.join('\n')).toContain(`api (pid ${api})`);
  });
});

describe('tearDownTestSession — the same proof before a test stack pid is signalled', () => {
  let root: string;
  let layout: DevProjectLayout;
  let identity: DevIdentity;
  const lines: string[] = [];
  const log: TestSessionLogger = { dim: (s) => s, info: (s) => lines.push(s), warn: (s) => lines.push(s) };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'lt-dev-pid-reuse-test-'));
    writeFileSync(process.env.LT_DEV_REGISTRY_PATH!, JSON.stringify({ projects: {}, version: 1 }));
    layout = { apiDir: join(root, 'projects', 'api'), appDir: join(root, 'projects', 'app'), root, workspace: true };
    identity = {
      root,
      slug: 'acme-pid-reuse',
      subdomains: {
        api: { hostname: 'api.acme-pid-reuse.localhost', isPrimaryApp: false, subdir: 'projects/api' },
        app: { hostname: 'acme-pid-reuse.localhost', isPrimaryApp: true, subdir: 'projects/app' },
      },
    };
    lines.length = 0;
  });

  afterEach(() => {
    rmSync(root, { force: true, recursive: true });
  });

  const record = (pidStarts?: { api?: null | string }) =>
    saveSession(root, { pids: { api: PID }, pidStarts, startedAt: '2026-12-01T09:00:00Z' }, TEST_SESSION_FILE);

  it('leaves a process alone that got the recorded pid later, drops the entry and names the pid', async () => {
    record({ api: RECORDED });
    host({ [PID]: LATER });

    const { stopped } = await tearDownTestSession(layout, identity, log);

    expect(terminateProcessGroupMock).not.toHaveBeenCalled();
    expect(stopped).toContain(`api (pid ${PID}, already dead; its pid now belongs to another process, left running)`);
    expect(loadSession(root, TEST_SESSION_FILE)).toBeNull();
  });

  // The bring-up of every `lt dev test` starts with a silent teardown of a leftover session:
  // the one place a stale test session from before a reboot is found. Said even there.
  it('names the pid it left running even in a silent teardown', async () => {
    record({ api: RECORDED });
    host({ [PID]: LATER });

    await tearDownTestSession(layout, identity, log, { silent: true });

    expect(terminateProcessGroupMock).not.toHaveBeenCalled();
    expect(lines.join('\n')).toContain(`api (pid ${PID}, already dead; its pid now belongs to another process`);
  });

  it('stops the process as before when its start time matches the record', async () => {
    record({ api: RECORDED });
    host({ [PID]: RECORDED });

    const { stopped } = await tearDownTestSession(layout, identity, log, { silent: true });

    expect(terminateProcessGroupMock).toHaveBeenCalledWith(PID);
    expect(stopped).toContain(`api (pid ${PID})`);
  });

  it('does not signal a live pid whose start time cannot be read', async () => {
    record({ api: RECORDED });
    host({ [PID]: undefined });

    const { stopped } = await tearDownTestSession(layout, identity, log, { silent: true });

    expect(terminateProcessGroupMock).not.toHaveBeenCalled();
    expect(stopped).toContain(`api (pid ${PID}, cannot be confirmed as the process lt dev started, left running)`);
    expect(loadSession(root, TEST_SESSION_FILE)).toBeNull();
  });

  it('keeps the checks from before for an entry without a start time', async () => {
    record();
    host({ [PID]: LATER });

    await tearDownTestSession(layout, identity, log, { silent: true });

    expect(processStartTimeMock).not.toHaveBeenCalled();
    expect(terminateProcessGroupMock).toHaveBeenCalledWith(PID);
  });
});

// `lt dev up` runs Caddy, the registry lock, migrations and two servers, so its wiring is read
// from the source, as `dev-log-tail.test.ts` does for its start check. The decision it relies on
// is `dropStalePids`, tested in `dev-process.test.ts`.
describe('lt dev up — wiring of the start-time proof', () => {
  const source = readFileSync(join(__dirname, '..', 'src', 'commands', 'dev', 'up.ts'), 'utf8');

  // Without it a reused pid read as a crashed component (alive, port free), and the restart
  // stopped its group through `terminateProcessGroup`.
  it('drops a stale pid from the loaded session before anything decides on it', () => {
    expect(source).toMatch(/dropStalePids\(loadSession\(layout\.root\)/);
    expect(source.indexOf('dropStalePids(')).toBeLessThan(source.indexOf('classifyComponentHealth({'));
    expect(source).not.toMatch(/const existingSession = loadSession\(/);
  });

  it('records the start time of every process it starts, and keeps the record of one it keeps', () => {
    expect(source).toMatch(/pids\.api = apiResult\.pid;\s*pidStarts\.api = startTimeToRecord\(apiResult\.pid\);/);
    expect(source).toMatch(/pids\.app = appResult\.pid;\s*pidStarts\.app = startTimeToRecord\(appResult\.pid\);/);
    expect(source).toMatch(/pidStarts\.api = existingSession\?\.pidStarts\?\.api;/);
    expect(source).toMatch(/pidStarts\.app = existingSession\?\.pidStarts\?\.app;/);
    expect(source).toMatch(/saveSession\(layout\.root, \{ pids, pidStarts, startedAt \}\)/);
  });
});
