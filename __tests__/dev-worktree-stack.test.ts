import { execFileSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve as resolvePath } from 'path';

import type { ProjectsRegistry } from '../src/lib/dev-state';

import { planRegistryPrune, planWorktreeStackSweep, removeWorktreeStackRecords } from '../src/lib/dev-prune';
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
    expect(a).toMatch(/^wt-bright-running-fo-[0-9a-f]{6}$/);
    expect(a).not.toBe(b);
    // stable: the same folder always maps onto the same stack and database
    expect(deriveWorktreeId('bright-running-fox-with-a-very-long-name')).toBe(a);
  });

  test('a name without a single usable character still gets an id', () => {
    expect(deriveWorktreeId('___')).toMatch(/^wt-[0-9a-f]{6}$/);
  });
});

describe('isReservedTicketId — wt- belongs to worktree stacks', () => {
  test('a ticket id starting with wt- is refused, so it can never collide with a worktree stack', () => {
    expect(isReservedTicketId('wt-agent-a1b2')).toBe(true);
    expect(isReservedTicketId('WT-agent')).toBe(true);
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
      observedDbNames: observed,
      projectDevDb: 'acme-local',
      registry: reg,
      slug: 'acme',
    });
    expect(plan).toEqual({ keys: [], targets: [] });
  });

  test('no database listing → keep the record, so a later run can still drop its databases', () => {
    const plan = planWorktreeStackSweep({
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
      observedDbNames: observed,
      projectDevDb: 'acme-local',
      registry: reg,
      slug: 'acme',
    });
    expect(plan).toEqual({ keys: [], targets: [] });
  });

  test("another project's worktree stack is not this project's to sweep", () => {
    const plan = planWorktreeStackSweep({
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
      observedDbNames: observed,
      projectDevDb: 'acme-local',
      registry: reg,
      slug: 'acme',
    });
    expect(plan.targets).not.toContain('acme-wt-gone-test');
    // a protected name leaves the record in place: nothing about this stack is certain any more
    expect(plan.keys).toEqual([]);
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
      observedDbNames: observed,
      projectDevDb: 'acme-local',
      registry: reg,
      slug: 'acme',
    });
    expect(plan.targets).toEqual([]);
    expect(plan.keys).toEqual([]);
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
