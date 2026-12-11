/**
 * `lt dev down` stops what `lt dev up` started, including what an exited wrapper
 * left behind (DEV-3153).
 *
 * The pid in `.lt-dev/state.json` is the head of a tree (`pnpm dev` → `nuxt dev`).
 * The head can exit while the rest keeps the port. `down` asked only the head,
 * reported "already dead" and left the port taken for the next `lt dev up`.
 *
 * Runs the real command against a standalone App project in a temp dir. The
 * registry and Caddyfile point at temp files (vitest setup), so nothing outside
 * the test is touched.
 */
import type { GluegunCommand } from 'gluegun';

import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { filesystem } from 'gluegun';
import { tmpdir } from 'os';
import { join } from 'path';

import { saveSession } from '../src/lib/dev-state';
import { isAlive, OrphanedGroup, spawnOrphanedGroup } from './support/orphaned-group';

const itPosix = process.platform === 'win32' ? it.skip : it;

describe('lt dev down', () => {
  let root: string;
  const groups: OrphanedGroup[] = [];

  /** Run the command the way the gluegun menu would: no `process.exit`. */
  async function runDown(): Promise<{ success: string[]; warning: string[] }> {
    const { default: down } = (await import('../src/commands/dev/down')) as unknown as { default: GluegunCommand };
    const success: string[] = [];
    const warning: string[] = [];
    // `GluegunCommand.run` is typed as returning a value, but `down` is async: wait for it.
    await Promise.resolve(
      down.run({
        filesystem: Object.assign(Object.create(filesystem), { cwd: () => root }),
        parameters: { options: { fromGluegunMenu: true } },
        print: {
          colors: { dim: (s: string) => s },
          info: () => undefined,
          success: (s: string) => success.push(s),
          warning: (s: string) => warning.push(s),
        },
      } as never),
    );
    return { success, warning };
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'lt-dev-down-'));
    // A standalone Nuxt app is the smallest project `resolveLayout` accepts.
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'acme-down' }));
    writeFileSync(join(root, 'nuxt.config.ts'), 'export default defineNuxtConfig({});\n');
  });

  afterEach(() => {
    for (const group of groups.splice(0)) group.cleanup();
    rmSync(root, { force: true, recursive: true });
  });

  itPosix('stops what an exited wrapper left running instead of calling it already dead', async () => {
    const group = await spawnOrphanedGroup(undefined, root);
    groups.push(group);
    saveSession(root, { pids: { app: group.leaderPid }, startedAt: '2026-12-09T00:00:00Z' });

    const { success, warning } = await runDown();

    expect(isAlive(group.childPid)).toBe(false);
    expect(warning).toEqual([]);
    expect(success).toContain(
      `Stopped: app (pid ${group.leaderPid}, had exited; stopped the processes it left running)`,
    );
  });

  // A stale state.json (a reboot, a killed `lt`) names a pid that exited long ago. Its number
  // can by now be the id of an unrelated group whose leader exited too: a login shell's
  // leftover jobs, an app's helpers. That group runs outside this project and is no leftover.
  itPosix('leaves a group alone that runs outside the project under a recorded pid', async () => {
    const elsewhere = mkdtempSync(join(tmpdir(), 'lt-dev-down-foreign-'));
    try {
      const group = await spawnOrphanedGroup(undefined, elsewhere);
      groups.push(group);
      saveSession(root, { pids: { app: group.leaderPid }, startedAt: '2026-12-09T00:00:00Z' });

      const { success } = await runDown();

      expect(isAlive(group.childPid)).toBe(true);
      expect(success.join('\n')).toContain(`app (pid ${group.leaderPid}, already dead; its process group`);
    } finally {
      rmSync(elsewhere, { force: true, recursive: true });
    }
  });

  it('still reports a pid with nothing left as already dead', async () => {
    saveSession(root, { pids: { app: 4_000_050 }, startedAt: '2026-12-09T00:00:00Z' });

    const { success } = await runDown();

    expect(success).toContain('Stopped: app (pid 4000050, already dead)');
  });
});
