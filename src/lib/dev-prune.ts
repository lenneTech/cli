/**
 * Garbage collection for `lt dev` / `lt ticket` leftovers.
 *
 * Two classes of orphans accumulate on a busy machine and nothing collected them:
 *
 *   1. TICKET DATABASES whose environment is gone. `lt ticket stop` is the only
 *      path that drops `<base>-<id>`(+`-test`/`-test-<n>`) — when a worktree is
 *      deleted manually, the ticket predates the drop feature, `--keep-db` was
 *      not intended, or mongosh/Mongo was unavailable at stop time, the DBs stay
 *      forever (observed: 19 orphaned per-ticket DBs for a single project).
 *
 *   2. REGISTRY ENTRIES whose `path` no longer exists. They hold reserved
 *      internal ports and slugs indefinitely; `lastUsedAt` is recorded but was
 *      never used for cleanup.
 *
 * Safety model (fail closed, like `lt ticket stop`):
 *   - Ticket ids are taken from THIS project's own `feat/*` branches — the one
 *     durable record of every ticket ever started here (branches are kept on
 *     stop). A name that merely LOOKS ticket-shaped is never enough: prefix
 *     collisions between sibling projects (`nest-server` vs `nest-server-starter`)
 *     make shape-based sweeps destructive.
 *   - An id is only orphaned when it has NO live worktree and NO live registry
 *     entry.
 *   - Every candidate must pass {@link isTicketScopedDb} — the same last gate
 *     `lt ticket stop` uses.
 *   - Databases recorded in any registry entry (dbName or keptDbs — the
 *     `lt ticket stop --keep-db` record) are NEVER touched.
 *   - Registry pruning removes ENTRIES only, never a `-local` dev database:
 *     a deleted folder is not consent to destroy data (the project may be
 *     re-cloned).
 */
import { execFileSync } from 'child_process';
import { existsSync, readdirSync } from 'fs';
import { basename, join } from 'path';

import type { ProjectsRegistry } from './dev-state';

import { deriveTestDbName } from './dev-project';
import { isVerifiablePath } from './dev-state';
import {
  deriveTicketId,
  deriveWorktreeId,
  isReservedTicketId,
  isTicketScopedDb,
  listWorktrees,
  WORKTREE_ID_PREFIX,
} from './dev-ticket';

/** Branch prefix `lt ticket start` creates worktrees on. */
const TICKET_BRANCH_PREFIX = 'feat/';

/**
 * Slug convention of the lt-dev fullstack smoke test (`/lt-dev:fullstack:smoke-test`).
 * Its throwaway projects are named `lt-smoke-test`, so every database under this
 * prefix is ephemeral BY CONVENTION — reserve the prefix for smoke-test runs and
 * never name a real project like this.
 */
export const SMOKE_TEST_DB_PREFIX = 'lt-smoke-test';

/** Everything `lt dev prune` (or the `lt dev up` auto-prune) would do — pure planning. */
export interface DevPrunePlan {
  /** Server listing used for observation, or null when unavailable. */
  observed: null | string[];
  /** Orphaned ticket databases of THIS project. */
  orphan: OrphanSweepPlan;
  /** Dead-path registry entries (all projects) — entries only, never databases. */
  registryPrune: string[];
  /** Stale sharded-test databases of THIS project. */
  shardTargets: string[];
  /** Orphaned smoke-test databases (global — the smoke-test slug is a reserved convention). */
  smokeTargets: string[];
  /** Stacks of worktrees of THIS project whose folder is gone. */
  worktreeStacks: WorktreeStackSweepPlan;
}

export interface OrphanSweepPlan {
  /** Ticket ids considered orphaned (no worktree, no live registry entry). */
  orphanIds: string[];
  /** Excluded although orphaned: recorded as kept (`lt ticket stop --keep-db`) or registry-referenced. */
  protected: string[];
  /** Databases to drop. */
  targets: string[];
}

/** What the worktree-stack sweep removes (see {@link planWorktreeStackSweep}). */
export interface WorktreeStackSweepPlan {
  /** Registry keys whose record goes once their databases are dropped. */
  keys: string[];
  /** Databases to drop. */
  targets: string[];
}

/**
 * Collect the full prune plan for one project. Reads the registry and the Mongo
 * database listing; performs NO destructive action.
 */
export function collectDevPrunePlan(args: {
  loadRegistry: () => ProjectsRegistry;
  mainRepoRoot: string;
  observedDbNames: null | string[];
  projectDevDb: string;
  slug: string;
}): DevPrunePlan {
  const { loadRegistry, mainRepoRoot, observedDbNames, projectDevDb, slug } = args;
  const registry = loadRegistry();
  return {
    observed: observedDbNames,
    orphan: planOrphanTicketDbSweep({
      mainRepoRoot,
      observedDbNames,
      projectDevDb,
      registry,
      slug,
    }),
    registryPrune: planRegistryPrune(registry),
    shardTargets: planStaleShardDbSweep({
      observedDbNames,
      projectDevDb,
      projectRoot: mainRepoRoot,
    }),
    smokeTargets: planSmokeTestDbSweep({ observedDbNames, registry }),
    worktreeStacks: planWorktreeStackSweep({
      liveWorktreeIds: listLiveWorktreeIds(mainRepoRoot),
      observedDbNames,
      projectDevDb,
      registry,
      slug,
    }),
  };
}

/** Ticket ids that still have a live environment (worktree and/or live registry entry). */
export function listLiveTicketIds(mainRepoRoot: string, registry: ProjectsRegistry, slug: string): string[] {
  const live = new Set<string>();
  try {
    for (const wt of listWorktrees(mainRepoRoot)) {
      if (wt.ticket) live.add(wt.ticket);
      if (wt.branch?.startsWith(TICKET_BRANCH_PREFIX)) {
        live.add(deriveTicketId(wt.branch.slice(TICKET_BRANCH_PREFIX.length)));
      }
    }
  } catch {
    /* fail closed below: without worktree info we do not sweep at all */
    return [];
  }
  for (const [key, entry] of Object.entries(registry.projects)) {
    if (key.startsWith(`${slug}-`) && entry.path && existsSync(entry.path)) {
      live.add(key.slice(slug.length + 1));
    }
  }
  return [...live];
}

/**
 * Stack ids of the linked worktrees git still knows for this repository, or null when git
 * cannot be asked. Git keeps listing a worktree whose folder moved with a renamed main
 * checkout or sits on an unmounted volume (it marks it `prunable`), so such a worktree
 * counts as live; only `git worktree remove`, or `git worktree prune` after the folder was
 * deleted, takes it off the list. The main checkout is always listed first, so an empty
 * list means git failed.
 */
export function listLiveWorktreeIds(mainRepoRoot: string): null | string[] {
  const worktrees = listWorktrees(mainRepoRoot);
  if (worktrees.length === 0) return null;
  return worktrees.slice(1).map((wt) => deriveWorktreeId(basename(wt.path)));
}

/**
 * Ticket ids of every ticket EVER started in this repo, derived from its local
 * `feat/*` branches (kept by `lt ticket stop` on purpose). Best-effort: an
 * unreadable repo yields an empty list, which makes the sweep a no-op.
 */
export function listPastTicketIds(mainRepoRoot: string): string[] {
  let branches: string[];
  try {
    branches = execFileSync(
      'git',
      ['-C', mainRepoRoot, 'branch', '--list', `${TICKET_BRANCH_PREFIX}*`, '--format=%(refname:short)'],
      { stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 },
    )
      .toString()
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
  const ids = branches.map((branch) => deriveTicketId(branch.slice(TICKET_BRANCH_PREFIX.length)));
  return [...new Set(ids)].filter((id) => id && !isReservedTicketId(id));
}

/**
 * Plan the orphan-ticket-database sweep for ONE project. Pure — no side effects.
 *
 * `observedDbNames` must come from an actual server listing; null (listing
 * failed) yields an empty plan. Observation selects candidates, the safety
 * gates decide.
 */
export function planOrphanTicketDbSweep(args: {
  mainRepoRoot: string;
  observedDbNames: null | string[];
  projectDevDb: string;
  registry: ProjectsRegistry;
  slug: string;
}): OrphanSweepPlan {
  const { mainRepoRoot, observedDbNames, projectDevDb, registry, slug } = args;
  if (!observedDbNames || observedDbNames.length === 0) {
    return { orphanIds: [], protected: [], targets: [] };
  }

  const pastIds = listPastTicketIds(mainRepoRoot);
  if (pastIds.length === 0) {
    return { orphanIds: [], protected: [], targets: [] };
  }
  const liveIds = new Set(listLiveTicketIds(mainRepoRoot, registry, slug));
  const orphanIds = pastIds.filter((id) => !liveIds.has(id));

  // Never touch anything a registry entry still references or explicitly kept.
  const protectedNames = new Set<string>();
  for (const entry of Object.values(registry.projects)) {
    if (entry.dbName) {
      protectedNames.add(entry.dbName);
      protectedNames.add(deriveTestDbName(entry.dbName));
    }
    for (const kept of entry.keptDbs ?? []) {
      protectedNames.add(kept);
    }
  }

  // Sibling shield: when another REGISTERED project's DB base extends ours
  // (`nest-server` vs `nest-server-starter`), every name under the longer base
  // belongs to the sibling — even if one of OUR branch-derived ids happens to
  // make it parse as ticket-scoped for us (branch `feat/starter-2205` +
  // sibling DB `nest-server-starter-2205`). The longer base wins, always.
  const base = projectDevDb.replace(/-(local|dev)$/i, '');
  const siblingBases = Object.values(registry.projects)
    .map((entry) => entry.dbName?.replace(/-(local|dev)$/i, ''))
    .filter((b): b is string => Boolean(b) && b !== base && b.startsWith(`${base}-`));

  const targets: string[] = [];
  const shielded: string[] = [];
  for (const id of orphanIds) {
    for (const name of observedDbNames) {
      if (!isTicketScopedDb(name, id, projectDevDb)) continue;
      if (protectedNames.has(name) || siblingBases.some((sb) => name === sb || name.startsWith(`${sb}-`))) {
        shielded.push(name);
      } else {
        targets.push(name);
      }
    }
  }
  return {
    orphanIds: orphanIds.filter((id) => targets.some((t) => isTicketScopedDb(t, id, projectDevDb))),
    protected: shielded,
    targets: [...new Set(targets)],
  };
}

/**
 * Registry entries whose recorded path no longer exists. Their slug + reserved
 * internal ports are reclaimed by deleting the ENTRY; their databases are left
 * alone here (ticket DBs are handled by the orphan sweep; `-local` dev DBs are
 * never auto-dropped).
 */
export function planRegistryPrune(registry: ProjectsRegistry): string[] {
  return (
    Object.entries(registry.projects)
      // A worktree stack's entry is the only record of the databases it created. It goes
      // together with them, in its own project's worktree sweep (planWorktreeStackSweep).
      .filter(([, entry]) => entry.worktree !== true)
      // A relative stored path is not evidence of anything: `existsSync` resolves
      // it against the current process's cwd, so a perfectly live project reads as
      // gone from any other directory — and pruning it reclaims its slug and its
      // reserved internal ports for the next project that asks. "Cannot verify" is
      // not "absent"; these are left alone until a registry write from inside the
      // project replaces the path with an absolute one.
      .filter(([, entry]) => isVerifiablePath(entry.path) && !existsSync(entry.path))
      .map(([key]) => key)
  );
}

/**
 * Orphaned smoke-test databases. The `/lt-dev:fullstack:smoke-test` command
 * scaffolds throwaway projects under the reserved {@link SMOKE_TEST_DB_PREFIX}
 * slug; their databases (`lt-smoke-test-local`, `lt-smoke-test-test`, ticket
 * variants, …) are ephemeral by convention. When the run's cleanup could not
 * drop them (e.g. a blocking policy hook) they linger and — worse — get
 * REUSED by the next run's stack, leaking state between test runs (observed:
 * a previous run's user made a fresh sign-up probe fail with
 * "Email already registered").
 *
 * Fail-closed gates, in line with the rest of this module:
 *   - No server listing → empty plan.
 *   - A LIVE registry entry under the prefix (path exists ⇒ a smoke test is
 *     running right now) → empty plan; never pull the DB out from under an
 *     active run.
 *   - Names recorded as kept (`keptDbs`) or referenced by any live entry's
 *     `dbName` are never touched.
 */
export function planSmokeTestDbSweep(args: { observedDbNames: null | string[]; registry: ProjectsRegistry }): string[] {
  const { observedDbNames, registry } = args;
  if (!observedDbNames || observedDbNames.length === 0) return [];

  const entries = Object.entries(registry.projects);
  const smokeRunLive = entries.some(
    ([key, entry]) =>
      (key === SMOKE_TEST_DB_PREFIX || key.startsWith(`${SMOKE_TEST_DB_PREFIX}-`)) &&
      entry.path &&
      (!isVerifiablePath(entry.path) || existsSync(entry.path)),
  );
  if (smokeRunLive) return [];

  const protectedNames = new Set<string>();
  for (const [, entry] of entries) {
    // `!isVerifiablePath` → we cannot prove the checkout is gone, so the database
    // keeps its protection. Erring the other way would expose a live project's DB
    // to the orphan sweep on the strength of a path we know we cannot read.
    if (entry.dbName && entry.path && (!isVerifiablePath(entry.path) || existsSync(entry.path))) {
      protectedNames.add(entry.dbName);
      protectedNames.add(deriveTestDbName(entry.dbName));
    }
    for (const kept of entry.keptDbs ?? []) {
      protectedNames.add(kept);
    }
  }

  return observedDbNames.filter(
    (name) =>
      (name === SMOKE_TEST_DB_PREFIX || name.startsWith(`${SMOKE_TEST_DB_PREFIX}-`)) && !protectedNames.has(name),
  );
}

/**
 * Stale sharded-test databases of the project itself (`<base>-test-<n>` from
 * `lt dev test --shard`). They are ephemeral by definition — every shard run
 * resets its DB on boot — so with no test session alive they are pure leftovers.
 * The UNSHARDED `<base>-test` DB is kept: it is the project's steady-state test
 * database (dev DB + test DB is the intended per-project footprint).
 */
export function planStaleShardDbSweep(args: {
  observedDbNames: null | string[];
  projectDevDb: string;
  /** Project root — checked for live `state.test*.json` sessions. */
  projectRoot: string;
}): string[] {
  const { observedDbNames, projectDevDb, projectRoot } = args;
  if (!observedDbNames) return [];
  try {
    const sessionDir = join(projectRoot, '.lt-dev');
    if (existsSync(sessionDir) && readdirSync(sessionDir).some((f) => /^state\.test.*\.json$/.test(f))) {
      // A test session (or shard) is live — its DBs are in use.
      return [];
    }
  } catch {
    return [];
  }
  const shardPattern = new RegExp(`^${escapeRegExp(`${deriveTestDbName(projectDevDb)}-`)}\\d+$`);
  return observedDbNames.filter((name) => shardPattern.test(name));
}

/**
 * Plan the sweep of the stacks of THIS project's worktrees whose folder is gone
 * (DEV-4564). Pure — no side effects.
 *
 * Record-based, never shape-based: a candidate is a registry entry that `lt dev up` /
 * `lt dev test` marked `worktree: true`, keyed `<slug>-wt-…`, whose path provably no
 * longer exists AND whose worktree git no longer lists (`liveWorktreeIds`). A missing
 * folder alone is no proof: after the main checkout was renamed, or with the worktree on
 * an unmounted volume, the recorded path is gone while the worktree is not. Its databases
 * are the observed names {@link isTicketScopedDb} ties to that id (dev, `-test`,
 * `-test-<n>`).
 *
 * Fail closed, per entry: when anything about a stack is uncertain (no database listing,
 * no worktree listing, a recorded database that is not scoped to the id, a name a live
 * entry or a `keptDbs` record protects, a name under a registered sibling's database
 * base), the whole entry stays, so its record is still there for a later run.
 */
export function planWorktreeStackSweep(args: {
  liveWorktreeIds: null | string[];
  observedDbNames: null | string[];
  projectDevDb: string;
  registry: ProjectsRegistry;
  slug: string;
}): WorktreeStackSweepPlan {
  const { liveWorktreeIds, observedDbNames, projectDevDb, registry, slug } = args;
  const empty: WorktreeStackSweepPlan = { keys: [], targets: [] };
  if (!observedDbNames || !liveWorktreeIds) return empty;
  const live = new Set(liveWorktreeIds);
  // A kept test stack (`lt dev test --keep`) is keyed `<slug>-wt-<folder>-test[-<n>]`; it
  // belongs to the worktree `wt-<folder>`. Worktree ids never end that way themselves
  // (`deriveWorktreeId` hashes such names), so stripping the suffix is unambiguous.
  const worktreeOf = (id: string): string => id.replace(/-test(?:-\d+)?$/, '');

  const entries = Object.entries(registry.projects);
  const dead = entries.filter(
    ([key, entry]) =>
      entry.worktree === true &&
      key.startsWith(`${slug}-${WORKTREE_ID_PREFIX}`) &&
      !live.has(worktreeOf(key.slice(slug.length + 1))) &&
      isVerifiablePath(entry.path) &&
      !existsSync(entry.path),
  );
  if (dead.length === 0) return empty;
  const deadKeys = new Set(dead.map(([key]) => key));

  const protectedNames = new Set<string>();
  for (const [key, entry] of entries) {
    for (const kept of entry.keptDbs ?? []) protectedNames.add(kept);
    if (deadKeys.has(key) || !entry.dbName) continue;
    protectedNames.add(entry.dbName);
    protectedNames.add(deriveTestDbName(entry.dbName));
  }
  // Same sibling shield as the orphan sweep: a registered project whose database base
  // extends ours owns every name under that base. Worktree stacks of our own are not
  // siblings (a live one is protected above by its dbName).
  const base = projectDevDb.replace(/-(local|dev)$/i, '');
  const siblingBases = entries
    .filter(([key, entry]) => !deadKeys.has(key) && entry.worktree !== true)
    .map(([, entry]) => entry.dbName?.replace(/-(local|dev)$/i, ''))
    .filter((b): b is string => Boolean(b) && b !== base && b.startsWith(`${base}-`));

  const keys: string[] = [];
  const targets: string[] = [];
  for (const [key, entry] of dead) {
    const id = key.slice(slug.length + 1);
    if (entry.dbName && !isTicketScopedDb(entry.dbName, id, projectDevDb)) continue;
    const names = observedDbNames.filter((name) => isTicketScopedDb(name, id, projectDevDb));
    const uncertain = names.some(
      (name) => protectedNames.has(name) || siblingBases.some((sb) => name === sb || name.startsWith(`${sb}-`)),
    );
    if (uncertain) continue;
    keys.push(key);
    targets.push(...names);
  }
  return { keys, targets: [...new Set(targets)] };
}

/**
 * Remove the records of worktree stacks once their databases are gone: the registry
 * entry, under the registry lock, and the stack's Caddy block. Re-checks each entry
 * inside the lock: a folder that exists again (the worktree was re-created) keeps it.
 * The caller reloads Caddy when `blocksRemoved` is above zero.
 */
export async function removeWorktreeStackRecords(
  keys: string[],
  deps: {
    loadRegistry: () => ProjectsRegistry;
    removeBlock: (slug: string) => boolean;
    saveRegistry: (registry: ProjectsRegistry) => void;
    withLock: <T>(fn: () => Promise<T> | T) => Promise<T>;
  },
): Promise<{ blocksRemoved: number; removed: string[] }> {
  if (keys.length === 0) return { blocksRemoved: 0, removed: [] };
  const removed = await deps.withLock(() => {
    const registry = deps.loadRegistry();
    const gone: string[] = [];
    for (const key of keys) {
      const entry = registry.projects[key];
      if (entry?.worktree === true && isVerifiablePath(entry.path) && !existsSync(entry.path)) {
        delete registry.projects[key];
        gone.push(key);
      }
    }
    if (gone.length > 0) deps.saveRegistry(registry);
    return gone;
  });
  let blocksRemoved = 0;
  for (const key of removed) {
    if (deps.removeBlock(key)) blocksRemoved += 1;
  }
  return { blocksRemoved, removed };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
