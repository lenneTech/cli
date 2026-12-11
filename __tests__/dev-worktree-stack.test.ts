import { execFileSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve as resolvePath, win32 } from 'path';

import type { ProjectsRegistry } from '../src/lib/dev-state';

import { deriveTestDbName, deriveTicketDbName } from '../src/lib/dev-project';
import {
  listLiveWorktreeIds,
  planRegistryPrune,
  planWorktreeStackSweep,
  removeWorktreeStackRecords,
} from '../src/lib/dev-prune';
import { loadRegistry } from '../src/lib/dev-state';
import { tearDownTestSession, worktreeRecordAfterTest } from '../src/lib/dev-test-session';
import {
  deriveWorktreeId,
  detectLinkedWorktree,
  isReservedTicketId,
  linkedWorktreeName,
  resolveDevIdentity,
  writeTicketMarker,
} from '../src/lib/dev-ticket';

/**
 * DEV-4564: a git worktree without a ticket marker (a Claude Code worktree under
 * `.claude/worktrees/<name>`, or one made by hand or by another tool) used to share
 * the main checkout's slug, registry entry, Caddy block and database. It now gets a
 * stack of its own (`<slug>-wt-<name>`), and `lt dev prune` cleans that stack up once
 * the worktree folder is gone.
 */

/** Canonical temp dir, so git's paths and ours compare equal (8.3 short names on Windows). */
function makeTempDir(prefix: string): string {
  return realpathSync.native(mkdtempSync(join(tmpdir(), prefix)));
}

/** git without the hook variables a parent process may have exported. */
const gitEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env: gitEnv, stdio: 'pipe' });

const layoutFor = (root: string) => ({
  apiDir: join(root, 'projects', 'api'),
  appDir: join(root, 'projects', 'app'),
  root,
  workspace: true,
});

describe('deriveWorktreeId', () => {
  test('the folder name, slugified, behind the wt- prefix', () => {
    expect(deriveWorktreeId('agent-a1b2c3')).toBe('wt-agent-a1b2c3');
    expect(deriveWorktreeId('Fix Login_Flow')).toBe('wt-fix-login-flow');
  });

  test('a long name is shortened and kept unique by a hash, at most 27 characters', () => {
    const a = deriveWorktreeId('bright-running-fox-with-a-very-long-name');
    const b = deriveWorktreeId('bright-running-fox-with-a-very-different-name');
    expect(a.length).toBeLessThanOrEqual(27);
    expect(b.length).toBeLessThanOrEqual(27);
    expect(a).toMatch(/^wt-bright-running-f-h[0-9a-f]{6}$/);
    expect(a).not.toBe(b);
    // stable: the same folder always maps onto the same stack and database
    expect(deriveWorktreeId('bright-running-fox-with-a-very-long-name')).toBe(a);
  });

  test('a name without a single usable character still gets an id', () => {
    expect(deriveWorktreeId('___')).toMatch(/^wt-h[0-9a-f]{6}$/);
  });

  // Review finding of 1.62.0: folder `login-test` derived `wt-login-test`, the test stack
  // (slug and database) of folder `login`; `lt dev test` in `login` then tore down, migrated,
  // seeded and tested `login-test`'s dev database. `-local` / `-dev` collide through the
  // test database, because deriveTestDbName strips them before appending `-test`.
  test('a name ending like a derived stack is hashed, so no worktree takes over another one', () => {
    const derivedEnding = /-(?:dev|local|test(?:-\d+)?)$/;
    for (const folder of ['login-test', 'login-test-2', 'login-local', 'login-dev', 'test', 'test-3', 'local', 'dev']) {
      const id = deriveWorktreeId(folder);
      expect(id, folder).toMatch(/^wt-(?:[a-z0-9-]+-)?h[0-9a-f]{6}$/);
      expect(id, folder).not.toMatch(derivedEnding);
    }
    const login = deriveWorktreeId('login');
    expect(login).toBe('wt-login');
    expect(deriveWorktreeId('login-test')).not.toBe(`${login}-test`);
    expect(deriveWorktreeId('login-test-2')).not.toBe(`${login}-test-2`);
    const testDb = (folder: string) => deriveTestDbName(deriveTicketDbName('acme-local', deriveWorktreeId(folder)));
    expect(testDb('login-local')).not.toBe(testDb('login'));
    expect(testDb('login-dev')).not.toBe(testDb('login'));
    // only a whole segment counts: these keep their readable id
    expect(deriveWorktreeId('latest')).toBe('wt-latest');
    expect(deriveWorktreeId('contest-2')).toBe('wt-contest-2');
  });

  test('the hash starts with a letter, so a long name never reads like a shard', () => {
    const id = deriveWorktreeId('feature-branch-for-the-test');
    expect(id).toMatch(/-h[0-9a-f]{6}$/);
    expect(id).not.toMatch(/-test-\d+$/);
  });
});

describe('isReservedTicketId — wt- belongs to worktree stacks', () => {
  test('a ticket id starting with wt- is refused, so it can never collide with a worktree stack', () => {
    expect(isReservedTicketId('wt-agent-a1b2')).toBe(true);
    expect(isReservedTicketId('WT-agent')).toBe(true);
    // a bare `wt` too: its test stack `<slug>-wt-test` reads like a worktree stack
    expect(isReservedTicketId('wt')).toBe(true);
    expect(isReservedTicketId(' WT ')).toBe(true);
    expect(isReservedTicketId('wtx')).toBe(false);
    expect(isReservedTicketId('2200')).toBe(false);
  });
});

describe('linkedWorktreeName', () => {
  test('the main checkout is not a linked worktree', () => {
    const dir = resolvePath('/work/acme/.git');
    expect(
      linkedWorktreeName({ commonDir: dir, gitDir: dir, mainIsBare: false, toplevel: resolvePath('/work/acme') }),
    ).toBeNull();
  });

  test('a linked worktree is named after its folder', () => {
    expect(
      linkedWorktreeName({
        commonDir: resolvePath('/work/acme/.git'),
        gitDir: resolvePath('/work/acme/.git/worktrees/agent-a1b2'),
        mainIsBare: false,
        toplevel: resolvePath('/work/acme/.claude/worktrees/agent-a1b2'),
      }),
    ).toBe('agent-a1b2');
  });

  // Bare repository + worktrees: there is no main checkout, every checkout is linked.
  // Treating them as worktree stacks would move the developer's own checkout onto a
  // new, empty database. Their identities stay what they were.
  test('worktrees of a bare repository keep the plain identity', () => {
    expect(
      linkedWorktreeName({
        commonDir: resolvePath('/work/acme.git'),
        gitDir: resolvePath('/work/acme.git/worktrees/main'),
        mainIsBare: true,
        toplevel: resolvePath('/work/main'),
      }),
    ).toBeNull();
  });

  // DEV-4564 acceptance criterion: detection and identity hold on Windows too. `path.win32`
  // stands in for the Windows host, so this runs on every CI runner.
  describe('on Windows', () => {
    test('git prints forward slashes, the folder name still comes through', () => {
      const name = linkedWorktreeName(
        {
          commonDir: 'C:/Users/dev/acme/.git',
          gitDir: 'C:/Users/dev/acme/.git/worktrees/agent-a1b2',
          mainIsBare: false,
          toplevel: 'C:/Users/dev/acme/.claude/worktrees/agent-a1b2',
        },
        win32,
      );
      expect(name).toBe('agent-a1b2');
      expect(deriveWorktreeId(name)).toBe('wt-agent-a1b2');
    });

    test('backslashes and a folder name with spaces', () => {
      const name = linkedWorktreeName(
        {
          commonDir: 'D:\\code\\acme\\.git',
          gitDir: 'D:\\code\\acme\\.git\\worktrees\\Fix Login',
          mainIsBare: false,
          toplevel: 'D:\\code\\acme\\.claude\\worktrees\\Fix Login',
        },
        win32,
      );
      expect(name).toBe('Fix Login');
      expect(deriveWorktreeId(name)).toBe('wt-fix-login');
    });

    test('the main checkout stays the main checkout when drive letter, case and separators differ', () => {
      expect(
        linkedWorktreeName(
          {
            commonDir: 'c:\\users\\dev\\acme\\.git',
            gitDir: 'C:/Users/Dev/Acme/.git',
            mainIsBare: false,
            toplevel: 'C:/Users/Dev/Acme',
          },
          win32,
        ),
      ).toBeNull();
    });

    test('a POSIX host keeps comparing case-sensitively', () => {
      expect(
        linkedWorktreeName({
          commonDir: resolvePath('/work/acme/.git'),
          gitDir: resolvePath('/work/Acme/.git'),
          mainIsBare: false,
          toplevel: resolvePath('/work/Acme'),
        }),
      ).toBe(process.platform === 'win32' ? null : 'Acme');
    });
  });
});

describe('detectLinkedWorktree (real git)', () => {
  let parent: string;
  let main: string;

  beforeEach(() => {
    parent = makeTempDir('lt-wt-detect-');
    main = join(parent, 'acme');
    mkdirSync(main);
    writeFileSync(join(main, 'README.md'), '# acme\n');
    git(main, 'init', '-q', '-b', 'dev');
    git(main, 'add', '-A');
    git(
      main,
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@test.com',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '-qm',
      'init',
    );
  });

  afterEach(() => rmSync(parent, { force: true, recursive: true }));

  test('main checkout → null', () => {
    expect(detectLinkedWorktree(main)).toBeNull();
  });

  test('a Claude Code worktree inside the checkout → its folder name', () => {
    const wt = join(main, '.claude', 'worktrees', 'agent-a1b2');
    git(main, 'worktree', 'add', '-q', '-b', 'worktree-agent-a1b2', wt);
    expect(detectLinkedWorktree(wt)).toBe('agent-a1b2');
  });

  test('a worktree next to the checkout → its folder name', () => {
    const wt = join(parent, 'acme-hotfix');
    git(main, 'worktree', 'add', '-q', '-b', 'hotfix', wt);
    expect(detectLinkedWorktree(wt)).toBe('acme-hotfix');
  });

  test('a directory outside any repository → null', () => {
    const plain = join(parent, 'plain');
    mkdirSync(plain);
    expect(detectLinkedWorktree(plain)).toBeNull();
  });

  // Review finding of 1.62.0: the prune read "the recorded folder is missing" as "the
  // worktree is deleted". Git keeps listing a worktree whose folder moved with a renamed
  // main checkout (or sits on an unmounted volume), so its stack must stay.
  describe('listLiveWorktreeIds', () => {
    test('lists linked worktrees by stack id, not the main checkout', () => {
      git(main, 'worktree', 'add', '-q', '-b', 'worktree-agent-a1b2', join(main, '.claude', 'worktrees', 'agent-a1b2'));
      expect(listLiveWorktreeIds(main)).toEqual(['wt-agent-a1b2']);
    });

    test('a worktree whose folder moved with the renamed main checkout is still live', () => {
      git(main, 'worktree', 'add', '-q', '-b', 'worktree-agent-a1b2', join(main, '.claude', 'worktrees', 'agent-a1b2'));
      const moved = join(parent, 'acme-renamed');
      renameSync(main, moved);
      expect(existsSync(join(main, '.claude', 'worktrees', 'agent-a1b2'))).toBe(false);
      expect(listLiveWorktreeIds(moved)).toEqual(['wt-agent-a1b2']);
    });

    test('git worktree remove takes it off the list', () => {
      const wt = join(main, '.claude', 'worktrees', 'agent-a1b2');
      git(main, 'worktree', 'add', '-q', '-b', 'worktree-agent-a1b2', wt);
      git(main, 'worktree', 'remove', wt);
      expect(listLiveWorktreeIds(main)).toEqual([]);
    });

    test('no git repository → null, so nothing is swept', () => {
      const plain = join(parent, 'plain');
      mkdirSync(plain);
      expect(listLiveWorktreeIds(plain)).toBeNull();
    });
  });
});

describe('resolveDevIdentity — worktree stacks', () => {
  let root: string;
  beforeEach(() => {
    root = makeTempDir('lt-wt-resolve-');
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'acme' }));
    mkdirSync(join(root, 'projects', 'api'), { recursive: true });
    mkdirSync(join(root, 'projects', 'app'), { recursive: true });
  });
  afterEach(() => rmSync(root, { force: true, recursive: true }));

  const asWorktree = () => 'agent-a1b2';
  const asMainCheckout = () => null;

  test('a linked worktree without marker gets its own slug, URLs and database', () => {
    const res = resolveDevIdentity(layoutFor(root), undefined, asWorktree);
    expect(res.worktree).toBe(true);
    expect(res.ticket).toBe('wt-agent-a1b2');
    expect(res.identity.slug).toBe('acme-wt-agent-a1b2');
    expect(res.identity.subdomains.app.hostname).toBe('acme-wt-agent-a1b2.localhost');
    expect(res.identity.subdomains.api.hostname).toBe('api.acme-wt-agent-a1b2.localhost');
    expect(res.dbName).toBe('acme-wt-agent-a1b2');
  });

  test('the main checkout keeps the plain identity', () => {
    const res = resolveDevIdentity(layoutFor(root), undefined, asMainCheckout);
    expect(res.worktree).toBe(false);
    expect(res.ticket).toBeNull();
    expect(res.identity.slug).toBe('acme');
    expect(res.dbName).toBe('acme-local');
  });

  test('a ticket marker wins: lt ticket worktrees are linked worktrees too, and stay as they are', () => {
    writeTicketMarker(root, '2200');
    const res = resolveDevIdentity(layoutFor(root), undefined, asWorktree);
    expect(res.worktree).toBe(false);
    expect(res.ticket).toBe('2200');
    expect(res.identity.slug).toBe('acme-2200');
  });

  test('--ticket wins over the worktree detection', () => {
    const res = resolveDevIdentity(layoutFor(root), { ticket: 'DEV-2201' }, asWorktree);
    expect(res.worktree).toBe(false);
    expect(res.identity.slug).toBe('acme-2201');
  });

  test('the test stack of a worktree derives from its own database', () => {
    const res = resolveDevIdentity(layoutFor(root), undefined, asWorktree);
    expect(res.dbName.replace(/-(local|dev)$/i, '') + '-test').toBe('acme-wt-agent-a1b2-test');
  });
});

describe('planWorktreeStackSweep', () => {
  let base: string;
  beforeEach(() => {
    base = makeTempDir('lt-wt-sweep-');
  });
  afterEach(() => rmSync(base, { force: true, recursive: true }));

  const gone = () => join(base, 'acme', '.claude', 'worktrees', 'gone');

  function registry(): ProjectsRegistry {
    const live = join(base, 'acme');
    mkdirSync(live, { recursive: true });
    return {
      projects: {
        acme: { dbName: 'acme-local', internalPorts: {}, path: live, subdomains: { api: 'api.acme' } },
        'acme-wt-gone': {
          dbName: 'acme-wt-gone',
          internalPorts: {},
          path: gone(),
          subdomains: { api: 'api.acme-wt-gone' },
          worktree: true,
        },
      },
      version: 1,
    };
  }

  const observed = [
    'acme-local',
    'acme-test',
    'acme-2200',
    'acme-wt-gone',
    'acme-wt-gone-test',
    'acme-wt-gone-test-2',
    'acme-wt-other',
  ];

  test('a worktree stack whose folder is gone: its databases and its record', () => {
    const plan = planWorktreeStackSweep({
      liveWorktreeIds: [],
      observedDbNames: observed,
      projectDevDb: 'acme-local',
      registry: registry(),
      slug: 'acme',
    });
    expect(plan.keys).toEqual(['acme-wt-gone']);
    expect(plan.targets.sort()).toEqual(['acme-wt-gone', 'acme-wt-gone-test', 'acme-wt-gone-test-2']);
  });

  test('a live worktree stack is left alone', () => {
    const reg = registry();
    mkdirSync(gone(), { recursive: true });
    const plan = planWorktreeStackSweep({
      liveWorktreeIds: [],
      observedDbNames: observed,
      projectDevDb: 'acme-local',
      registry: reg,
      slug: 'acme',
    });
    expect(plan).toEqual({ keys: [], targets: [] });
  });

  test('no database listing → keep the record, so a later run can still drop its databases', () => {
    const plan = planWorktreeStackSweep({
      liveWorktreeIds: [],
      observedDbNames: null,
      projectDevDb: 'acme-local',
      registry: registry(),
      slug: 'acme',
    });
    expect(plan).toEqual({ keys: [], targets: [] });
  });

  test('an entry without the worktree flag is not a worktree stack, whatever its key says', () => {
    const reg = registry();
    delete reg.projects['acme-wt-gone'].worktree;
    const plan = planWorktreeStackSweep({
      liveWorktreeIds: [],
      observedDbNames: observed,
      projectDevDb: 'acme-local',
      registry: reg,
      slug: 'acme',
    });
    expect(plan).toEqual({ keys: [], targets: [] });
  });

  test("another project's worktree stack is not this project's to sweep", () => {
    const plan = planWorktreeStackSweep({
      liveWorktreeIds: [],
      observedDbNames: observed,
      projectDevDb: 'beta-local',
      registry: registry(),
      slug: 'beta',
    });
    expect(plan).toEqual({ keys: [], targets: [] });
  });

  test('a recorded database that is not scoped to the worktree keeps the whole record', () => {
    const reg = registry();
    reg.projects['acme-wt-gone'].dbName = 'acme-local';
    const plan = planWorktreeStackSweep({
      liveWorktreeIds: [],
      observedDbNames: observed,
      projectDevDb: 'acme-local',
      registry: reg,
      slug: 'acme',
    });
    expect(plan).toEqual({ keys: [], targets: [] });
  });

  test('kept databases and databases of a live entry are never dropped', () => {
    const reg = registry();
    reg.projects.acme.keptDbs = ['acme-wt-gone-test'];
    const plan = planWorktreeStackSweep({
      liveWorktreeIds: [],
      observedDbNames: observed,
      projectDevDb: 'acme-local',
      registry: reg,
      slug: 'acme',
    });
    expect(plan.targets).not.toContain('acme-wt-gone-test');
    // a protected name leaves the record in place: nothing about this stack is certain any more
    expect(plan.keys).toEqual([]);
  });

  // Review finding of 1.62.0: the two lines that protect a live entry's databases had no
  // test; removing them left the suite green while a live stack's database became a target.
  test('the database of a live entry is never dropped, even when a dead stack scopes its name', () => {
    const reg = registry();
    const livePath = join(base, 'acme', '.claude', 'worktrees', 'live');
    mkdirSync(livePath, { recursive: true });
    reg.projects['acme-wt-live'] = {
      dbName: 'acme-wt-gone-test',
      internalPorts: {},
      path: livePath,
      subdomains: { api: 'api.acme-wt-live' },
      worktree: true,
    };
    const plan = planWorktreeStackSweep({
      liveWorktreeIds: ['wt-live'],
      observedDbNames: observed,
      projectDevDb: 'acme-local',
      registry: reg,
      slug: 'acme',
    });
    expect(plan.targets).not.toContain('acme-wt-gone-test');
    expect(plan.keys).toEqual([]);
  });

  test('a worktree git still lists is left alone although its recorded folder is missing', () => {
    // the main checkout was renamed, or the worktree sits on an unmounted volume
    const plan = planWorktreeStackSweep({
      liveWorktreeIds: ['wt-gone'],
      observedDbNames: observed,
      projectDevDb: 'acme-local',
      registry: registry(),
      slug: 'acme',
    });
    expect(plan).toEqual({ keys: [], targets: [] });
  });

  test('the kept test stack of a worktree git still lists is left alone too', () => {
    const reg = registry();
    reg.projects['acme-wt-gone-test'] = {
      dbName: 'acme-wt-gone-test',
      internalPorts: { api: 4500, app: 4501 },
      path: gone(),
      subdomains: { api: 'api.acme-wt-gone-test' },
      worktree: true,
    };
    const plan = planWorktreeStackSweep({
      liveWorktreeIds: ['wt-gone'],
      observedDbNames: observed,
      projectDevDb: 'acme-local',
      registry: reg,
      slug: 'acme',
    });
    expect(plan).toEqual({ keys: [], targets: [] });
  });

  test('no worktree listing (git could not be asked) → nothing is swept', () => {
    const plan = planWorktreeStackSweep({
      liveWorktreeIds: null,
      observedDbNames: observed,
      projectDevDb: 'acme-local',
      registry: registry(),
      slug: 'acme',
    });
    expect(plan).toEqual({ keys: [], targets: [] });
  });

  // Review finding of 1.62.0: the test teardown deleted the only record of a worktree that
  // never ran `lt dev up`, so its test databases were never swept.
  test('a worktree that only ran lt dev test: the teardown keeps a record, the sweep finds its test databases', async () => {
    const wt = gone();
    mkdirSync(join(wt, 'projects', 'api'), { recursive: true });
    mkdirSync(join(wt, 'projects', 'app'), { recursive: true });
    writeFileSync(join(wt, 'package.json'), JSON.stringify({ name: 'acme' }));
    const layout = layoutFor(wt);
    const { identity } = resolveDevIdentity(layout, undefined, () => 'gone');
    const reg: ProjectsRegistry = {
      projects: {
        acme: { dbName: 'acme-local', internalPorts: {}, path: join(base, 'acme'), subdomains: {} },
        // what bringUpTestSession records for a worktree stack
        [`${identity.slug}-test`]: {
          dbName: 'acme-wt-gone-test',
          internalPorts: { api: 4500, app: 4501 },
          path: wt,
          subdomains: { api: `api.${identity.slug}-test.localhost` },
          worktree: true,
        },
      },
      version: 1,
    };
    // the isolated registry of this test run (isolate-user-state.setup.ts), restored afterwards
    const registryPath = process.env.LT_DEV_REGISTRY_PATH as string;
    expect(registryPath.startsWith(realpathSync.native(tmpdir())) || registryPath.startsWith(tmpdir())).toBe(true);
    const previous = existsSync(registryPath) ? readFileSync(registryPath, 'utf8') : null;
    writeFileSync(registryPath, JSON.stringify(reg));
    let after: ProjectsRegistry;
    try {
      await tearDownTestSession(layout, identity, { dim: (s) => s, info: () => {}, warn: () => {} }, { silent: true });
      after = loadRegistry();
    } finally {
      if (previous === null) rmSync(registryPath, { force: true });
      else writeFileSync(registryPath, previous);
    }
    expect(Object.keys(after.projects).sort()).toEqual(['acme', 'acme-wt-gone']);
    expect(after.projects['acme-wt-gone']).toMatchObject({ internalPorts: {}, path: wt, worktree: true });

    rmSync(wt, { force: true, recursive: true });
    const plan = planWorktreeStackSweep({
      liveWorktreeIds: [],
      observedDbNames: ['acme-local', 'acme-test', 'acme-wt-gone-test'],
      projectDevDb: 'acme-local',
      registry: after,
      slug: 'acme',
    });
    expect(plan).toEqual({ keys: ['acme-wt-gone'], targets: ['acme-wt-gone-test'] });
  });

  test('a registered sibling project whose database base extends ours shields its databases', () => {
    const reg = registry();
    const sibling = join(base, 'acme-wt-gone');
    mkdirSync(sibling, { recursive: true });
    reg.projects['acme-wt-gone-tool'] = {
      dbName: 'acme-wt-gone-local',
      internalPorts: {},
      path: sibling,
      subdomains: { api: 'api.acme-wt-gone-tool' },
    };
    const plan = planWorktreeStackSweep({
      liveWorktreeIds: [],
      observedDbNames: observed,
      projectDevDb: 'acme-local',
      registry: reg,
      slug: 'acme',
    });
    expect(plan.targets).toEqual([]);
    expect(plan.keys).toEqual([]);
  });
});

describe('worktreeRecordAfterTest', () => {
  const testEntry = {
    dbName: 'acme-wt-agent-test-2',
    internalPorts: { api: 4502, app: 4503 },
    path: '/work/acme/.claude/worktrees/agent',
    subdomains: { api: 'api.acme-wt-agent-test-2.localhost' },
    worktree: true as const,
  };
  const now = new Date('2026-12-11T12:00:00Z');

  test('a worktree test stack leaves a record without ports, routes or database name', () => {
    expect(worktreeRecordAfterTest(testEntry, undefined, now)).toEqual({
      internalPorts: {},
      lastUsedAt: '2026-12-11T12:00:00.000Z',
      path: '/work/acme/.claude/worktrees/agent',
      subdomains: {},
      worktree: true,
    });
  });

  test('nothing when the worktree has its own record already, or when it is no worktree stack', () => {
    expect(
      worktreeRecordAfterTest(testEntry, { internalPorts: {}, path: testEntry.path, subdomains: {} }, now),
    ).toBeNull();
    const { worktree: _worktree, ...plain } = testEntry;
    expect(worktreeRecordAfterTest(plain, undefined, now)).toBeNull();
  });
});

describe('planRegistryPrune — worktree stacks wait for their own sweep', () => {
  test('a dead worktree stack is not dropped as a plain dead entry (its databases would lose their record)', () => {
    const reg: ProjectsRegistry = {
      projects: {
        'acme-wt-gone': {
          dbName: 'acme-wt-gone',
          internalPorts: {},
          path: resolvePath('/nonexistent/acme/.claude/worktrees/gone'),
          subdomains: {},
          worktree: true,
        },
        dead: { internalPorts: {}, path: resolvePath('/nonexistent/dead'), subdomains: {} },
      },
      version: 1,
    };
    expect(planRegistryPrune(reg)).toEqual(['dead']);
  });
});

describe('removeWorktreeStackRecords', () => {
  let base: string;
  beforeEach(() => {
    base = makeTempDir('lt-wt-remove-');
  });
  afterEach(() => rmSync(base, { force: true, recursive: true }));

  test('removes entry and Caddy block of a stack whose folder is still gone', async () => {
    let saved: ProjectsRegistry | undefined;
    const reg: ProjectsRegistry = {
      projects: {
        'acme-wt-gone': { internalPorts: {}, path: join(base, 'gone'), subdomains: {}, worktree: true },
        'acme-wt-back': { internalPorts: {}, path: base, subdomains: {}, worktree: true },
      },
      version: 1,
    };
    const blocks: string[] = [];
    const result = await removeWorktreeStackRecords(['acme-wt-gone', 'acme-wt-back'], {
      loadRegistry: () => reg,
      removeBlock: (slug) => {
        blocks.push(slug);
        return true;
      },
      saveRegistry: (r) => {
        saved = r;
      },
      withLock: (fn) => Promise.resolve(fn()),
    });
    // the folder of acme-wt-back exists again (re-created), so its record stays
    expect(result).toEqual({ blocksRemoved: 1, removed: ['acme-wt-gone'] });
    expect(blocks).toEqual(['acme-wt-gone']);
    expect(saved?.projects['acme-wt-gone']).toBeUndefined();
    expect(saved?.projects['acme-wt-back']).toBeDefined();
    expect(existsSync(base)).toBe(true);
  });
});
