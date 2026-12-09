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
 * the leader, so the signal guard lets a test signal the group; the child alone
 * it would refuse, which is why `cleanup` goes through the group.
 */
import { spawn } from 'child_process';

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
 * Start the group and wait until its leader is gone.
 * @param childCode - What the surviving member runs (`node -e`)
 */
export async function spawnOrphanedGroup(childCode = 'setInterval(() => {}, 1000)'): Promise<OrphanedGroup> {
  const script = [
    "const { spawn } = require('child_process');",
    `const child = spawn(process.execPath, ['-e', ${JSON.stringify(childCode)}], { stdio: 'ignore' });`,
    'process.stdout.write(String(child.pid));',
    'child.unref();',
  ].join('\n');
  const leader = spawn(process.execPath, ['-e', script], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
  const leaderPid = leader.pid as number;
  let out = '';
  leader.stdout?.on('data', (chunk) => (out += String(chunk)));
  // `close`, not `exit`: it fires only once stdout is drained, so the pid is complete.
  await new Promise((resolve) => leader.once('close', resolve));
  // The member needs a moment to install its handlers before a test signals it.
  await new Promise((resolve) => setTimeout(resolve, 200));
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
