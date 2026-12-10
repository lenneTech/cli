/**
 * A process group whose leader has exited while one member keeps running.
 *
 * That is the shape `lt dev` meets when a detached wrapper ends before what it
 * started: a `pnpm dev` that exits while its `nuxt dev` keeps the port. The
 * recorded pid is dead, the port is still taken, and every check that asks only
 * the recorded pid reports "already dead" (DEV-3153).
 *
 * The leader is detached, so it leads its own group, exactly like a component
 * `spawnDetached` starts. It starts one child WITHOUT `detached` (the child stays
 * in the leader's group), prints the child's pid and exits. This worker spawned
 * the leader, so the signal guard lets a test signal the group. The child is named
 * to the guard too (`trustIndirectChild`): reclaiming a port stops the process that
 * holds it, not its group.
 */
import { spawn, spawnSync } from 'child_process';

import { trustIndirectChild } from './signal-guard';

export interface OrphanedGroup {
  /** Pid of the member that outlived its leader. */
  childPid: number;
  /** SIGKILL whatever is left of the group. Safe to call more than once. */
  cleanup: () => void;
  /** Pid of the exited leader, which is also the group id. */
  leaderPid: number;
}

/** True while `pid` exists. EPERM counts as alive: the process is there, just not ours. */
export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === 'EPERM';
  }
}

/**
 * A detached process whose starter has exited, so init adopted it: the shape of a server
 * `lt dev test` spawned directly (`node dist/src/main.js`) once the run that started it is
 * gone. It leads its own group, like every component `spawnDetached` starts.
 *
 * `parentPid` is what the platform reports afterwards: 1 on macOS and in most CI
 * containers, a subreaper's pid in a Linux session that has one (`systemd --user`).
 * @param cwd - The directory it runs in
 */
export async function spawnAdoptedLeader(
  cwd: string,
): Promise<{ cleanup: () => void; parentPid: number; pid: number }> {
  const script = [
    "const { spawn } = require('child_process');",
    "const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });",
    'process.stdout.write(String(child.pid));',
    'child.unref();',
  ].join('\n');
  const starter = spawn(process.execPath, ['-e', script], { cwd, stdio: ['ignore', 'pipe', 'ignore'] });
  let out = '';
  starter.stdout?.on('data', (chunk) => (out += String(chunk)));
  await new Promise((resolve) => starter.once('close', resolve));
  await new Promise((resolve) => setTimeout(resolve, 200));
  const pid = Number(out);
  trustIndirectChild(pid);
  const ppid = spawnSync('ps', ['-o', 'ppid=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim();
  return {
    cleanup: () => {
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        /* already gone */
      }
    },
    parentPid: Number(ppid),
    pid,
  };
}

/**
 * Start the group and wait until its leader is gone.
 * @param childCode - What the surviving member runs (`node -e`)
 * @param cwd - The directory the group runs in (default: this process's)
 */
export async function spawnOrphanedGroup(
  childCode = 'setInterval(() => {}, 1000)',
  cwd?: string,
): Promise<OrphanedGroup> {
  const script = [
    "const { spawn } = require('child_process');",
    `const child = spawn(process.execPath, ['-e', ${JSON.stringify(childCode)}], { stdio: 'ignore' });`,
    'process.stdout.write(String(child.pid));',
    'child.unref();',
  ].join('\n');
  const leader = spawn(process.execPath, ['-e', script], { cwd, detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
  const leaderPid = leader.pid as number;
  let out = '';
  leader.stdout?.on('data', (chunk) => (out += String(chunk)));
  // `close`, not `exit`: it fires only once stdout is drained, so the pid is complete.
  await new Promise((resolve) => leader.once('close', resolve));
  // The member needs a moment to install its handlers before a test signals it.
  await new Promise((resolve) => setTimeout(resolve, 200));
  trustIndirectChild(Number(out));
  return {
    childPid: Number(out),
    cleanup: () => {
      try {
        process.kill(-leaderPid, 'SIGKILL');
      } catch {
        /* the group is already gone */
      }
    },
    leaderPid,
  };
}
