import { GluegunCommand } from 'gluegun';

import { ExtendedGluegunToolbox } from '../../interfaces/extended-gluegun-toolbox';
import { reloadCaddy, removeProjectBlock } from '../../lib/caddy';
import { buildIdentity } from '../../lib/dev-identity';
import { deriveDbName, resolveLayout } from '../../lib/dev-project';
import { collectDevPrunePlan, removeWorktreeStackRecords } from '../../lib/dev-prune';
import {
  describeSqlFailure,
  displaySqlUrl,
  dropSqlDatabases,
  listSqlDatabaseNames,
  localSqlSource,
  sqlDriverLabel,
  sqlRemovalTargets,
} from '../../lib/dev-sql';
import { loadRegistry, saveRegistry, withRegistryLock } from '../../lib/dev-state';
import { dropDatabases, gitMainRepoRoot, listDatabaseNames } from '../../lib/dev-ticket';
import { isNonInteractive } from '../../lib/workspace-integration';

/**
 * `lt dev prune [--dry-run] [--noConfirm]` — collect the leftovers that accumulate
 * around parallel ticket work:
 *
 *   1. ORPHANED TICKET DATABASES of this project: `<base>-<id>`(+`-test`/`-test-<n>`)
 *      whose ticket has neither a live worktree nor a live registry entry. The id
 *      set comes from this repo's own `feat/*` branches — never from name shapes,
 *      so sibling projects sharing a name prefix are safe. DBs recorded via
 *      `lt ticket stop --keep-db` are never touched.
 *   2. STALE SHARD TEST DATABASES (`<base>-test-<n>` from `lt dev test --shard`)
 *      when no test session is running — they are reset on every run anyway.
 *   3. ORPHANED SMOKE-TEST DATABASES (global): the `/lt-dev:fullstack:smoke-test`
 *      throwaway projects use the reserved `lt-smoke-test` slug; their DBs are
 *      ephemeral by convention. Leftovers (e.g. a blocked drop during the run's
 *      cleanup) would be REUSED by the next run's stack and leak state between
 *      test runs — swept here whenever no live smoke-test run is registered.
 *   4. STACKS OF DELETED WORKTREES of this project (DEV-4564): registry entries marked
 *      `worktree: true` whose folder is gone. Their databases are dropped first, then
 *      the entry and its Caddy block go; anything uncertain keeps the record.
 *   5. DEAD REGISTRY ENTRIES (all projects, worktree stacks excepted): path no longer
 *      exists → the entry and its reserved ports are reclaimed. Databases of dead MAIN
 *      projects are NEVER dropped (a deleted folder is not consent to destroy data).
 *
 * `lt dev up` runs the same collection automatically (opt out with --no-prune), so
 * restarting an environment always cleans up after its predecessors.
 */
const PruneCommand: GluegunCommand = {
  description: 'Remove orphaned ticket databases, stale shard test DBs and dead registry entries',
  hidden: false,
  name: 'prune',
  run: async (toolbox: ExtendedGluegunToolbox) => {
    const {
      filesystem,
      parameters,
      print: { colors, error, info, success, warning },
      prompt: { confirm },
    } = toolbox;

    const dryRun = parameters.options.dryRun === true || parameters.options['dry-run'] === true;

    const layout = resolveLayout(filesystem.cwd(), filesystem);
    let mainRepoRoot = layout.root;
    try {
      mainRepoRoot = gitMainRepoRoot(layout.root);
    } catch {
      /* not a git repo — registry prune still works, ticket sweep will be empty */
    }
    const mainLayout = resolveLayout(mainRepoRoot, filesystem);
    const slug = buildIdentity(mainRepoRoot).slug;
    const projectDevDb = deriveDbName(mainLayout.apiDir, slug);

    // Always observe — the smoke-test sweep is GLOBAL (reserved prefix), so it
    // must work from any project, even one without an own API (e.g. the CLI
    // repo itself). mongosh against the local default URI needs no project
    // driver; the api dir merely improves the driver fallback when present.
    const observed = listDatabaseNames(undefined, [mainLayout.apiDir, mainRepoRoot].filter(Boolean));
    if (observed === null) {
      warning(
        'Could not list databases (mongosh missing, MongoDB unreachable, or mongosh slower than 10 s) — only the registry is pruned. Re-run to sweep the databases.',
      );
    }

    const plan = collectDevPrunePlan({
      loadRegistry,
      mainRepoRoot,
      observedDbNames: observed,
      projectDevDb,
      slug,
    });

    const dbTargets = [
      ...new Set([...plan.orphan.targets, ...plan.shardTargets, ...plan.smokeTargets, ...plan.worktreeStacks.targets]),
    ];

    // The same sweep on the project's own SQL server (PostgreSQL / MySQL / MariaDB). Same guards on
    // the names; `sqlRemovalTargets` additionally keeps the database the configuration names.
    const sqlSource = localSqlSource(mainLayout.apiDir, process.env);
    const sqlDriverPaths = [mainLayout.apiDir, mainRepoRoot];
    const sqlObserved = sqlSource ? listSqlDatabaseNames(sqlSource, sqlDriverPaths) : null;
    if (sqlSource && sqlObserved === null) {
      warning(
        `Could not list the SQL databases at ${displaySqlUrl(sqlSource.url).replace(/\/[^/]*$/, '')} — the SQL databases are not swept this time.`,
      );
    }
    const sqlPlan =
      sqlSource && sqlObserved
        ? collectDevPrunePlan({ loadRegistry, mainRepoRoot, observedDbNames: sqlObserved, projectDevDb, slug })
        : null;
    const sqlTargets =
      sqlSource && sqlPlan
        ? sqlRemovalTargets(sqlSource, [
            ...new Set([
              ...sqlPlan.orphan.targets,
              ...sqlPlan.shardTargets,
              ...sqlPlan.smokeTargets,
              ...sqlPlan.worktreeStacks.targets,
            ]),
          ]).targets
        : [];
    // Stacks of deleted worktrees (DEV-4564): their record goes only together with their
    // databases, so on a SQL project both listings have to vouch for it.
    const worktreeKeys = sqlSource
      ? sqlPlan
        ? plan.worktreeStacks.keys.filter((key) => sqlPlan.worktreeStacks.keys.includes(key))
        : []
      : plan.worktreeStacks.keys;
    const sqlLabel = sqlSource ? sqlDriverLabel(sqlSource.driver) : '';

    if (
      dbTargets.length === 0 &&
      sqlTargets.length === 0 &&
      plan.registryPrune.length === 0 &&
      worktreeKeys.length === 0
    ) {
      success(
        'Nothing to prune — no orphaned ticket DBs, no stale shard DBs, no smoke-test DBs, no dead registry entries.',
      );
      if (plan.orphan.protected.length > 0) {
        info(colors.dim(`  kept (registry keptDbs / referenced): ${plan.orphan.protected.join(', ')}`));
      }
      if (!parameters.options.fromGluegunMenu) process.exit();
      return 'dev prune: nothing to do';
    }

    if (plan.orphan.targets.length > 0) {
      info(colors.bold(`Orphaned ticket databases (tickets: ${plan.orphan.orphanIds.join(', ')}):`));
      plan.orphan.targets.forEach((db) => info(colors.dim(`  • ${db}`)));
    }
    if (plan.shardTargets.length > 0) {
      info(colors.bold('Stale shard test databases (no test session running):'));
      plan.shardTargets.forEach((db) => info(colors.dim(`  • ${db}`)));
    }
    if (plan.smokeTargets.length > 0) {
      info(colors.bold('Orphaned smoke-test databases (reserved lt-smoke-test prefix, no live run):'));
      plan.smokeTargets.forEach((db) => info(colors.dim(`  • ${db}`)));
    }
    if (sqlTargets.length > 0) {
      info(colors.bold(`${sqlLabel} databases (orphaned ticket, stale shard or smoke-test):`));
      sqlTargets.forEach((db) => info(colors.dim(`  • ${db}`)));
    }
    if (plan.orphan.protected.length > 0) {
      info(colors.dim(`Kept (recorded via --keep-db or still referenced): ${plan.orphan.protected.join(', ')}`));
    }
    if (worktreeKeys.length > 0) {
      info(colors.bold('Stacks of deleted worktrees (folder gone — databases, Caddy block and entry removed):'));
      worktreeKeys.forEach((key) => info(colors.dim(`  • ${key}`)));
      plan.worktreeStacks.targets.forEach((db) => info(colors.dim(`      db ${db}`)));
    }
    if (plan.registryPrune.length > 0) {
      info(colors.bold('Dead registry entries (path gone — entry + ports reclaimed, databases untouched):'));
      plan.registryPrune.forEach((key) => info(colors.dim(`  • ${key}`)));
    }

    if (dryRun) {
      info('');
      info(colors.dim('--dry-run → nothing was changed.'));
      if (!parameters.options.fromGluegunMenu) process.exit();
      return 'dev prune: dry run';
    }

    // Dropping databases is irreversible — confirm interactively (documented default
    // for non-interactive callers, mirroring `lt ticket stop`).
    let confirmedDbTargets = dbTargets;
    let confirmedSqlTargets = sqlTargets;
    if (dbTargets.length + sqlTargets.length > 0 && !isNonInteractive(parameters.options.noConfirm === true)) {
      info('');
      warning('  These databases will be DROPPED (irreversible):');
      dbTargets.forEach((db) => info(colors.dim(`    • ${db}${sqlTargets.length > 0 ? ' (MongoDB)' : ''}`)));
      sqlTargets.forEach((db) => info(colors.dim(`    • ${db} (${sqlLabel})`)));
      if (!(await confirm('Drop them?', true))) {
        info(colors.dim('  keeping the databases.'));
        confirmedDbTargets = [];
        confirmedSqlTargets = [];
      }
    }

    // A worktree stack's record goes only once its databases are provably gone: not when
    // the user kept them, not when a drop failed.
    let worktreeRecordsMayGo =
      confirmedDbTargets.length === dbTargets.length && confirmedSqlTargets.length === sqlTargets.length;
    if (confirmedDbTargets.length > 0) {
      const { dropped, reason } = dropDatabases(confirmedDbTargets, undefined, [mainLayout.apiDir, mainRepoRoot]);
      if (reason) worktreeRecordsMayGo = false;
      dropped.forEach((db) => info(colors.dim(`  dropped db ${db}`)));
      if (reason === 'no-mongosh') {
        warning('  mongosh is not installed — the databases were NOT dropped.');
      } else if (reason === 'unreachable') {
        warning('  MongoDB is not reachable — the databases were NOT dropped.');
      }
    }
    if (sqlSource && confirmedSqlTargets.length > 0) {
      const { dropped, failure } = dropSqlDatabases(sqlSource, confirmedSqlTargets, sqlDriverPaths);
      dropped.forEach((db) => info(colors.dim(`  dropped ${sqlLabel} db ${db}`)));
      if (failure) {
        worktreeRecordsMayGo = false;
        const where = { display: displaySqlUrl(sqlSource.url), driver: sqlSource.driver };
        warning(`  ${sqlLabel}: not every database was dropped — ${describeSqlFailure(failure, where)}`);
      }
    }

    if (worktreeKeys.length > 0 && worktreeRecordsMayGo) {
      try {
        const { blocksRemoved, removed } = await removeWorktreeStackRecords(worktreeKeys, {
          loadRegistry,
          removeBlock: removeProjectBlock,
          saveRegistry,
          withLock: withRegistryLock,
        });
        if (blocksRemoved > 0) {
          const reload = await reloadCaddy();
          if (!reload.ok && !reload.foreign) warning(`  Caddy reload failed: ${reload.stderr.split('\n')[0]}`);
        }
        if (removed.length > 0) {
          info(colors.dim(`  removed the stack of ${removed.length} deleted worktree(s): ${removed.join(', ')}`));
        }
      } catch (e) {
        error(`  registry update failed: ${(e as Error).message}`);
      }
    } else if (worktreeKeys.length > 0) {
      info(colors.dim('  kept the records of the deleted worktrees, so a later run can still drop their databases.'));
    }

    if (plan.registryPrune.length > 0) {
      try {
        // Locked read-modify-write: a parallel `lt dev up` may be registering a
        // project right now — pruning without the lock clobbers its fresh entry.
        const removed = await withRegistryLock(() => {
          const reg = loadRegistry();
          const gone: string[] = [];
          for (const key of plan.registryPrune) {
            if (reg.projects[key] && !filesystem.exists(reg.projects[key].path)) {
              delete reg.projects[key];
              gone.push(key);
            }
          }
          if (gone.length > 0) {
            saveRegistry(reg);
          }
          return gone;
        });
        if (removed.length > 0) {
          info(
            colors.dim(
              `  removed ${removed.length} dead registry entr${removed.length === 1 ? 'y' : 'ies'}: ${removed.join(', ')}`,
            ),
          );
        }
      } catch (e) {
        error(`  registry update failed: ${(e as Error).message}`);
      }
    }

    info('');
    success('Prune complete.');
    if (!parameters.options.fromGluegunMenu) process.exit();
    return 'dev prune: done';
  },
};

module.exports = PruneCommand;
