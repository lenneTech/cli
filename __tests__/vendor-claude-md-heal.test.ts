export {};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { filesystem } = require('gluegun');

import {
  BACKEND_VENDOR_MARKER,
  buildBackendVendorBlock,
  findDisplacedVendorNotices,
  findVendorRemovalRemnants,
  FRONTEND_VENDOR_MARKER,
  healVendorClaudeMd,
  ROOT_VENDOR_MARKER,
} from '../src/lib/vendor-claude-md';

describe('healVendorClaudeMd (workspace sync)', () => {
  let root: string;

  const read = (rel: string): string => filesystem.read(filesystem.path(root, rel)) || '';

  beforeEach(() => {
    root = filesystem.path('__tests__', `temp-vendor-heal-${Date.now()}-${Math.floor(Math.random() * 1e6)}`);
    filesystem.dir(filesystem.path(root, 'projects', 'api'));
    filesystem.dir(filesystem.path(root, 'projects', 'app'));
    filesystem.write(filesystem.path(root, 'CLAUDE.md'), '# Workspace\n\nMonorepo docs.\n');
    filesystem.write(filesystem.path(root, 'projects', 'api', 'CLAUDE.md'), '# API\n\nApi docs.\n');
    filesystem.write(filesystem.path(root, 'projects', 'app', 'CLAUDE.md'), '# App\n\nApp docs.\n');
  });

  afterEach(() => {
    filesystem.remove(root);
  });

  const state = (backendVendor: boolean, frontendVendor: boolean) => ({
    apiDir: filesystem.path(root, 'projects', 'api'),
    appDir: filesystem.path(root, 'projects', 'app'),
    backendVendor,
    frontendVendor,
    workspaceRoot: root,
  });

  it('writes all three notices when both halves are vendored', () => {
    const changed = healVendorClaudeMd(filesystem, state(true, true));
    expect(changed.length).toBe(3);

    expect(read('projects/api/CLAUDE.md')).toContain(BACKEND_VENDOR_MARKER);
    expect(read('projects/api/CLAUDE.md')).toContain('# API'); // original kept
    expect(read('projects/app/CLAUDE.md')).toContain(FRONTEND_VENDOR_MARKER);
    expect(read('projects/app/CLAUDE.md')).toContain('# App');

    const rootMd = read('CLAUDE.md');
    expect(rootMd).toContain(ROOT_VENDOR_MARKER);
    expect(rootMd).toContain('/lt-dev:backend:update-nest-server-core');
    expect(rootMd).toContain('/lt-dev:frontend:update-nuxt-extensions-core');
    expect(rootMd).toContain('# Workspace');
  });

  it('only touches the backend + root when frontend is npm', () => {
    const changed = healVendorClaudeMd(filesystem, state(true, false));
    expect(changed.length).toBe(2);

    expect(read('projects/api/CLAUDE.md')).toContain(BACKEND_VENDOR_MARKER);
    expect(read('projects/app/CLAUDE.md')).not.toContain(FRONTEND_VENDOR_MARKER);

    const rootMd = read('CLAUDE.md');
    expect(rootMd).toContain(ROOT_VENDOR_MARKER);
    expect(rootMd).toContain('/lt-dev:backend:update-nest-server-core');
    expect(rootMd).not.toContain('nuxt-extensions');
  });

  it('is idempotent — a second run changes nothing', () => {
    healVendorClaudeMd(filesystem, state(true, true));
    const changed = healVendorClaudeMd(filesystem, state(true, true));
    expect(changed).toEqual([]);
  });

  it('removes notices again when converting back to npm', () => {
    healVendorClaudeMd(filesystem, state(true, true));
    const changed = healVendorClaudeMd(filesystem, state(false, false));
    expect(changed.length).toBe(3);

    expect(read('projects/api/CLAUDE.md')).not.toContain(BACKEND_VENDOR_MARKER);
    expect(read('projects/app/CLAUDE.md')).not.toContain(FRONTEND_VENDOR_MARKER);
    expect(read('CLAUDE.md')).not.toContain(ROOT_VENDOR_MARKER);
    // Original content survives the round trip
    expect(read('CLAUDE.md')).toContain('# Workspace');
    expect(read('projects/api/CLAUDE.md')).toContain('# API');
  });

  it('heals a pre-existing vendor project that never had a root notice', () => {
    // Simulate an old project: subprojects already vendored, root untouched.
    filesystem.write(
      filesystem.path(root, 'projects', 'api', 'CLAUDE.md'),
      `${BACKEND_VENDOR_MARKER}\n\n# Vendor-Mode Notice\n\nold\n\n---\n# API\n`,
    );
    const changed = healVendorClaudeMd(filesystem, state(true, false));
    // api gets refreshed, root gets the (previously missing) notice
    expect(changed).toContain(filesystem.path(root, 'CLAUDE.md'));
    expect(read('CLAUDE.md')).toContain(ROOT_VENDOR_MARKER);
    expect(read('projects/api/CLAUDE.md')).toContain('/lt-dev:backend:update-nest-server-core');
  });

  it('prepends the notice to a starter CLAUDE.md that names the marker in prose, and keeps its text', () => {
    // nest-server-starter's CLAUDE.md since 2026-04; up to 1.60.2 `lt fullstack init` and `update`
    // replaced everything from this mention up to the next table's separator row.
    const starter = [
      '# nest-server-starter',
      '',
      '  vendor mode the CLI also prepends a `<!-- lt-vendor-marker -->`',
      '  block at the top of this CLAUDE.md at init time.',
      '',
      '### Vendor Modification Policy',
      '',
      '| File | Purpose |',
      '|------|---------|',
      '',
    ].join('\n');
    const apiMd = filesystem.path(root, 'projects', 'api', 'CLAUDE.md');
    filesystem.write(apiMd, starter);
    expect(healVendorClaudeMd(filesystem, state(true, false))).toContain(apiMd);
    expect(read('projects/api/CLAUDE.md')).toBe(buildBackendVendorBlock() + starter);
    expect(healVendorClaudeMd(filesystem, state(true, false))).toEqual([]);
    expect(findDisplacedVendorNotices(filesystem, state(true, false))).toEqual([]);
  });

  it('reports a CLAUDE.md an earlier CLI damaged, without editing it beyond the prepended notice', () => {
    const damaged = `# API\n\n  prepends a \`${buildBackendVendorBlock()}------|\n| a | b |\n`;
    const apiMd = filesystem.path(root, 'projects', 'api', 'CLAUDE.md');
    filesystem.write(apiMd, damaged);
    expect(findDisplacedVendorNotices(filesystem, state(true, false))).toEqual([apiMd]);
    healVendorClaudeMd(filesystem, state(true, false));
    expect(read('projects/api/CLAUDE.md')).toBe(buildBackendVendorBlock() + damaged);
    expect(findDisplacedVendorNotices(filesystem, state(true, false))).toEqual([apiMd]);
  });

  it('reports a CLAUDE.md an earlier CLI cut in npm mode, and leaves it as it is', () => {
    // The old removeVendorBlock took the prose mention for a block and deleted up to the `---` in
    // the table separator row, without putting a notice there (lt-radar, showroom).
    const damaged = '# API\n\n  vendor mode the CLI also prepends a `---|---------|\n| a | b |\n';
    const apiMd = filesystem.path(root, 'projects', 'api', 'CLAUDE.md');
    filesystem.write(apiMd, damaged);
    expect(findVendorRemovalRemnants(filesystem, state(false, false))).toEqual([apiMd]);
    expect(findDisplacedVendorNotices(filesystem, state(false, false))).toEqual([]);
    expect(healVendorClaudeMd(filesystem, state(false, false))).not.toContain(apiMd);
    expect(read('projects/api/CLAUDE.md')).toBe(damaged);
    // Converted to vendor mode later (lt-crm): the notice goes on top, the damage is still reported.
    healVendorClaudeMd(filesystem, state(true, false));
    expect(read('projects/api/CLAUDE.md')).toBe(buildBackendVendorBlock() + damaged);
    expect(findVendorRemovalRemnants(filesystem, state(true, false))).toEqual([apiMd]);
  });

  it('skips CLAUDE.md files that do not exist', () => {
    filesystem.remove(filesystem.path(root, 'projects', 'app', 'CLAUDE.md'));
    const changed = healVendorClaudeMd(filesystem, state(true, true));
    // app/CLAUDE.md absent → not in the changed list, no crash
    expect(changed).not.toContain(filesystem.path(root, 'projects', 'app', 'CLAUDE.md'));
    expect(read('projects/api/CLAUDE.md')).toContain(BACKEND_VENDOR_MARKER);
  });

  test('AGENTS.md gets the same notice, so files kept identical stay identical (ng-base-starter)', () => {
    const app = (name: string) => filesystem.path(root, 'projects', 'app', name);
    filesystem.write(app('AGENTS.md'), '# App\n\nApp docs.\n');
    const changed = healVendorClaudeMd(filesystem, { ...state(false, true), frontendKind: 'angular' });
    expect(changed).toEqual(expect.arrayContaining([app('CLAUDE.md'), app('AGENTS.md')]));
    expect(read('projects/app/AGENTS.md')).toContain(FRONTEND_VENDOR_MARKER);
    expect(read('projects/app/AGENTS.md')).toBe(read('projects/app/CLAUDE.md'));
  });

  test('a symlinked sub-project is not written through', () => {
    const outside = filesystem.path(`${root}-outside`);
    filesystem.write(filesystem.path(outside, 'CLAUDE.md'), '# Linked checkout\n');
    filesystem.remove(filesystem.path(root, 'projects', 'app'));
    filesystem.symlink(outside, filesystem.path(root, 'projects', 'app'));
    try {
      healVendorClaudeMd(filesystem, state(false, true));
      expect(filesystem.read(filesystem.path(outside, 'CLAUDE.md'))).toBe('# Linked checkout\n');
    } finally {
      filesystem.remove(outside);
    }
  });
});
