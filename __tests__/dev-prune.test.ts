import { execFileSync } from 'child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import type { ProjectsRegistry } from '../src/lib/dev-state';

import {
  listLiveTicketIds,
  listPastTicketIds,
  planOrphanTicketDbSweep,
  planRegistryPrune,
  planSmokeTestDbSweep,
  planStaleShardDbSweep,
} from '../src/lib/dev-prune';
import * as devPruneModule from '../src/lib/dev-prune';

/**
 * The prune plan decides IRREVERSIBLE database drops from derived data, so these
 * tests pin down the safety gates, not just the happy path. Each negative test
 * describes a way real data would be destroyed by a naive implementation.
 */
describe('dev-prune', () => {
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'pipe' });

  /** Minimal real repo: main branch + feat/* ticket branches (+ optional live worktree). */
  function makeRepo(): string {
    const repo = mkdtempSync(join(tmpdir(), 'lt-prune-repo-'));
    git(repo, 'init', '-q');
    git(repo, 'config', 'user.email', 'ci@lenne.tech');
    git(repo, 'config', 'user.name', 'CI');
    writeFileSync(join(repo, 'README.md'), 'x');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'init');
    return repo;
  }

  function emptyRegistry(): ProjectsRegistry {
    return { projects: {}, version: 1 };
  }

  let repo: string;
  const cleanups: string[] = [];

  beforeEach(() => {
    repo = makeRepo();
    cleanups.push(repo);
  });

  afterAll(() => {
    for (const dir of cleanups) {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  describe('listPastTicketIds', () => {
    test('derives ids from feat/* branches only (same deriveTicketId mapping as `lt ticket start`)', () => {
      git(repo, 'branch', 'feat/DEV-2381');
      git(repo, 'branch', 'feat/slot-2'); // `<word>-<digits>` → numeric tail, exactly like start
      git(repo, 'branch', 'release/1.0'); // not a ticket branch
      expect(listPastTicketIds(repo).sort()).toEqual(['2', '2381']);
    });

    test('non-repo → empty (sweep becomes a no-op)', () => {
      const dir = mkdtempSync(join(tmpdir(), 'lt-prune-nongit-'));
      cleanups.push(dir);
      expect(listPastTicketIds(dir)).toEqual([]);
    });
  });

  describe('planOrphanTicketDbSweep', () => {
    test('collects dev + test + SHARD dbs of an orphaned ticket', () => {
      git(repo, 'branch', 'feat/DEV-2381');
      const plan = planOrphanTicketDbSweep({
        mainRepoRoot: repo,
        observedDbNames: ['acme-2381', 'acme-2381-test', 'acme-2381-test-1', 'acme-2381-test-2', 'acme-local'],
        projectDevDb: 'acme-local',
        registry: emptyRegistry(),
        slug: 'acme',
      });
      expect(plan.targets.sort()).toEqual(['acme-2381', 'acme-2381-test', 'acme-2381-test-1', 'acme-2381-test-2']);
      expect(plan.targets).not.toContain('acme-local');
    });

    test('a LIVE worktree shields its ticket databases', () => {
      git(repo, 'branch', 'feat/DEV-2381');
      const wt = mkdtempSync(join(tmpdir(), 'lt-prune-wt-'));
      cleanups.push(wt);
      rmSync(wt, { force: true, recursive: true });
      git(repo, 'worktree', 'add', '-q', wt, 'feat/DEV-2381');
      const plan = planOrphanTicketDbSweep({
        mainRepoRoot: repo,
        observedDbNames: ['acme-2381', 'acme-2381-test'],
        projectDevDb: 'acme-local',
        registry: emptyRegistry(),
        slug: 'acme',
      });
      expect(plan.targets).toEqual([]);
    });

    test('a live registry entry shields its ticket databases', () => {
      git(repo, 'branch', 'feat/DEV-2381');
      const livePath = mkdtempSync(join(tmpdir(), 'lt-prune-live-'));
      cleanups.push(livePath);
      const registry = emptyRegistry();
      registry.projects['acme-2381'] = { internalPorts: {}, path: livePath, subdomains: {} };
      const plan = planOrphanTicketDbSweep({
        mainRepoRoot: repo,
        observedDbNames: ['acme-2381'],
        projectDevDb: 'acme-local',
        registry,
        slug: 'acme',
      });
      expect(plan.targets).toEqual([]);
    });

    test('`lt ticket stop --keep-db` records are never collected', () => {
      git(repo, 'branch', 'feat/DEV-2381');
      const registry = emptyRegistry();
      registry.projects['acme'] = {
        dbName: 'acme-local',
        internalPorts: {},
        keptDbs: ['acme-2381'],
        path: repo,
        subdomains: {},
      };
      const plan = planOrphanTicketDbSweep({
        mainRepoRoot: repo,
        observedDbNames: ['acme-2381', 'acme-2381-test'],
        projectDevDb: 'acme-local',
        registry,
        slug: 'acme',
      });
      expect(plan.targets).toEqual(['acme-2381-test']);
      expect(plan.protected).toContain('acme-2381');
    });

    test('SIBLING SHIELD: a registered project whose base extends ours is untouchable', () => {
      // Contrived worst case: our repo has a branch whose derived id makes the
      // sibling's ticket DB parse as ticket-scoped for US (`feat/starter-x2205`
      // → id `starter-x2205` → candidate `nest-server-starter-x2205`, which is
      // also ticket `x2205` of the sibling project `nest-server-starter`).
      git(repo, 'branch', 'feat/starter-x2205');
      const registry = emptyRegistry();
      registry.projects['nest-server-starter'] = {
        dbName: 'nest-server-starter-local',
        internalPorts: {},
        path: repo, // alive
        subdomains: {},
      };
      const plan = planOrphanTicketDbSweep({
        mainRepoRoot: repo,
        observedDbNames: ['nest-server-starter-x2205'],
        projectDevDb: 'nest-server-local',
        registry,
        slug: 'nest-server',
      });
      expect(plan.targets).toEqual([]);
      expect(plan.protected).toContain('nest-server-starter-x2205');
    });

    test('no observation → no drops (listing failure fails closed)', () => {
      git(repo, 'branch', 'feat/DEV-2381');
      const plan = planOrphanTicketDbSweep({
        mainRepoRoot: repo,
        observedDbNames: null,
        projectDevDb: 'acme-local',
        registry: emptyRegistry(),
        slug: 'acme',
      });
      expect(plan.targets).toEqual([]);
    });
  });

  describe('listLiveTicketIds', () => {
    test('worktree ticket ids are live', () => {
      git(repo, 'branch', 'feat/DEV-2381');
      const wt = mkdtempSync(join(tmpdir(), 'lt-prune-wt2-'));
      cleanups.push(wt);
      rmSync(wt, { force: true, recursive: true });
      git(repo, 'worktree', 'add', '-q', wt, 'feat/DEV-2381');
      expect(listLiveTicketIds(repo, emptyRegistry(), 'acme')).toContain('2381');
    });
  });

  describe('planStaleShardDbSweep', () => {
    test('collects only numeric shard suffixes of the project test DB', () => {
      const targets = planStaleShardDbSweep({
        observedDbNames: ['acme-test-1', 'acme-test-2', 'acme-test', 'acme-local', 'acme-test-x', 'acme-2381-test-1'],
        projectDevDb: 'acme-local',
        projectRoot: repo,
      });
      expect(targets.sort()).toEqual(['acme-test-1', 'acme-test-2']);
    });

    test('a live test session shields all shard DBs', () => {
      mkdirSync(join(repo, '.lt-dev'), { recursive: true });
      writeFileSync(join(repo, '.lt-dev', 'state.test.1.json'), '{}');
      const targets = planStaleShardDbSweep({
        observedDbNames: ['acme-test-1'],
        projectDevDb: 'acme-local',
        projectRoot: repo,
      });
      expect(targets).toEqual([]);
    });
  });

  describe('planRegistryPrune', () => {
    test('dead paths are pruned, live paths and their DBs stay', () => {
      const registry = emptyRegistry();
      registry.projects['alive'] = { internalPorts: {}, path: repo, subdomains: {} };
      registry.projects['gone'] = {
        dbName: 'gone-local',
        internalPorts: {},
        path: join(repo, 'does-not-exist'),
        subdomains: {},
      };
      expect(planRegistryPrune(registry)).toEqual(['gone']);
    });
  });

  describe('planSmokeTestDbSweep', () => {
    test('collects every DB under the reserved smoke-test prefix, nothing else', () => {
      const targets = planSmokeTestDbSweep({
        observedDbNames: [
          'lt-smoke-test-local',
          'lt-smoke-test-test',
          'lt-smoke-test-develop',
          'lt-smoke-test', // bare name counts too
          'lt-smoke-testing-local', // different slug — NOT ours (no dash boundary)
          'imo-local',
          'admin',
        ],
        registry: emptyRegistry(),
      });
      expect(targets.sort()).toEqual([
        'lt-smoke-test',
        'lt-smoke-test-develop',
        'lt-smoke-test-local',
        'lt-smoke-test-test',
      ]);
    });

    test('no server listing → no sweep (fail closed)', () => {
      expect(planSmokeTestDbSweep({ observedDbNames: null, registry: emptyRegistry() })).toEqual([]);
      expect(planSmokeTestDbSweep({ observedDbNames: [], registry: emptyRegistry() })).toEqual([]);
    });

    test('a LIVE smoke-test run (registry path exists) blocks the whole sweep', () => {
      const registry = emptyRegistry();
      registry.projects['lt-smoke-test'] = { dbName: 'lt-smoke-test-local', internalPorts: {}, path: repo, subdomains: {} };
      expect(
        planSmokeTestDbSweep({
          observedDbNames: ['lt-smoke-test-local', 'lt-smoke-test-test'],
          registry,
        }),
      ).toEqual([]);
    });

    test('a DEAD smoke-test registry entry does not protect its DBs (that is the leak being fixed)', () => {
      const registry = emptyRegistry();
      registry.projects['lt-smoke-test'] = {
        dbName: 'lt-smoke-test-local',
        internalPorts: {},
        path: join(repo, 'does-not-exist'),
        subdomains: {},
      };
      expect(
        planSmokeTestDbSweep({ observedDbNames: ['lt-smoke-test-local'], registry }).sort(),
      ).toEqual(['lt-smoke-test-local']);
    });

    test('keptDbs are honored even under the smoke prefix', () => {
      const registry = emptyRegistry();
      registry.projects['other'] = {
        internalPorts: {},
        keptDbs: ['lt-smoke-test-local'],
        path: join(repo, 'does-not-exist'),
        subdomains: {},
      };
      expect(
        planSmokeTestDbSweep({
          observedDbNames: ['lt-smoke-test-local', 'lt-smoke-test-test'],
          registry,
        }),
      ).toEqual(['lt-smoke-test-test']);
    });
  });
});

describe('registry entries with a relative path (written before the path was absolutised)', () => {
  const { planRegistryPrune } = devPruneModule;
  const nodeOs = require('os');
  const nodeFs = require('fs');
  const nodePath = require('path');

  const registry = (projects: Record<string, { dbName?: string; path: string }>) => ({
    projects: Object.fromEntries(
      Object.entries(projects).map(([slug, e]) => [
        slug,
        { dbName: e.dbName ?? `${slug}-local`, internalPorts: {}, path: e.path, subdomains: {} },
      ]),
    ),
    version: 1 as const,
  });

  it('does NOT declare a live project orphaned just because its path is relative', () => {
    // The consequence that actually hurts. `lt fullstack init` wrote
    // `path: "t-3"` — a bare segment — so `existsSync('t-3')` answers about the
    // cwd of whatever process happens to be running. From anywhere but the
    // parent directory that is false, the entry was pruned, and the project lost
    // its slug and its reserved internal ports to the next project that asked.
    //
    // Deliberately run from a directory where the relative name does NOT exist,
    // which is the situation that produced the bug.
    const elsewhere = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'lt-elsewhere-'));
    const previous = process.cwd();
    try {
      process.chdir(elsewhere);
      expect(planRegistryPrune(registry({ 't-3': { path: 't-3' } }))).toEqual([]);
    } finally {
      process.chdir(previous);
      nodeFs.rmSync(elsewhere, { force: true, recursive: true });
    }
  });

  it('still prunes an absolute path that is genuinely gone', () => {
    // The guard must not turn into "never prune anything".
    const gone = nodePath.join(nodeOs.tmpdir(), 'lt-definitely-not-here-xyz');
    expect(planRegistryPrune(registry({ dead: { path: gone } }))).toEqual(['dead']);
  });

  it('keeps pruning a live absolute entry out of the plan', () => {
    const live = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'lt-live-'));
    try {
      expect(planRegistryPrune(registry({ live: { path: live } }))).toEqual([]);
    } finally {
      nodeFs.rmSync(live, { force: true, recursive: true });
    }
  });
});
