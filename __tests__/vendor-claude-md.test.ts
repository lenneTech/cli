import {
  BACKEND_VENDOR_MARKER,
  buildBackendVendorBlock,
  buildFrontendVendorBlock,
  buildRootVendorBlock,
  FRONTEND_VENDOR_MARKER,
  hasDisplacedVendorBlock,
  hasVendorBlock,
  hasVendorRemovalRemnant,
  insertVendorBlockIfMissing,
  removeVendorBlock,
  ROOT_VENDOR_MARKER,
  upsertVendorBlock,
} from '../src/lib/vendor-claude-md';

describe('vendor-claude-md block builders', () => {
  it('backend block carries marker, update + contribute commands and npm-baseline hint', () => {
    const b = buildBackendVendorBlock();
    expect(b.startsWith(BACKEND_VENDOR_MARKER)).toBe(true);
    expect(b).toContain('/lt-dev:backend:update-nest-server-core');
    expect(b).toContain('/lt-dev:backend:contribute-nest-server-core');
    expect(b).toContain('/lt-dev:maintenance:maintain');
    expect(b).toContain('src/core/VENDOR.md');
    expect(b.trimEnd().endsWith('---')).toBe(true);
  });

  it('frontend block carries marker, update + contribute commands and npm-baseline hint', () => {
    const b = buildFrontendVendorBlock();
    expect(b.startsWith(FRONTEND_VENDOR_MARKER)).toBe(true);
    expect(b).toContain('/lt-dev:frontend:update-nuxt-extensions-core');
    expect(b).toContain('/lt-dev:frontend:contribute-nuxt-extensions-core');
    expect(b).toContain('/lt-dev:maintenance:maintain');
    expect(b).toContain('app/core/VENDOR.md');
    expect(b.trimEnd().endsWith('---')).toBe(true);
  });

  it('Angular blocks point at ng-base in src/core/, not at nuxt-extensions', () => {
    const app = buildFrontendVendorBlock('angular');
    expect(app.startsWith(FRONTEND_VENDOR_MARKER)).toBe(true);
    expect(app).toContain('src/core/VENDOR.md');
    expect(app).toContain('/lt-dev:frontend:update-ng-base-core');
    expect(app).toContain('/lt-dev:frontend:contribute-ng-base-core');
    expect(app).not.toContain('nuxt');
    const rootBlock = buildRootVendorBlock({ backend: true, frontend: true, frontendKind: 'angular' });
    expect(rootBlock).toContain('projects/app/src/core/');
    expect(rootBlock).toContain('/lt-dev:frontend:contribute-ng-base-core');
    expect(rootBlock).toContain('/lt-dev:frontend:update-ng-base-core');
    expect(rootBlock).not.toContain('nuxt-extensions');
    expect(rootBlock).toContain('/lt-dev:backend:update-nest-server-core');
  });

  it('root block includes both halves when both are vendored', () => {
    const b = buildRootVendorBlock({ backend: true, frontend: true });
    expect(b.startsWith(ROOT_VENDOR_MARKER)).toBe(true);
    expect(b).toContain('/lt-dev:backend:update-nest-server-core');
    expect(b).toContain('/lt-dev:frontend:update-nuxt-extensions-core');
    expect(b).toContain('/lt-dev:backend:contribute-nest-server-core');
    expect(b).toContain('/lt-dev:frontend:contribute-nuxt-extensions-core');
    expect(b).toContain('projects/api/src/core/');
    expect(b).toContain('projects/app/app/core/');
  });

  it('root block omits the frontend when only backend is vendored', () => {
    const b = buildRootVendorBlock({ backend: true, frontend: false });
    expect(b).toContain('/lt-dev:backend:update-nest-server-core');
    expect(b).not.toContain('nuxt-extensions');
    expect(b).not.toContain('projects/app');
  });

  it('root block omits the backend when only frontend is vendored', () => {
    const b = buildRootVendorBlock({ backend: false, frontend: true });
    expect(b).toContain('/lt-dev:frontend:update-nuxt-extensions-core');
    expect(b).not.toContain('nest-server');
    expect(b).not.toContain('projects/api');
  });
});

describe('vendor-claude-md insert / upsert / remove', () => {
  const original = '# My Project\n\nSome project-specific docs.\n';

  it('hasVendorBlock detects the marker', () => {
    expect(hasVendorBlock(original, BACKEND_VENDOR_MARKER)).toBe(false);
    const withBlock = insertVendorBlockIfMissing(original, BACKEND_VENDOR_MARKER, buildBackendVendorBlock());
    expect(hasVendorBlock(withBlock, BACKEND_VENDOR_MARKER)).toBe(true);
  });

  it('insertVendorBlockIfMissing prepends only once', () => {
    const block = buildBackendVendorBlock();
    const once = insertVendorBlockIfMissing(original, BACKEND_VENDOR_MARKER, block);
    expect(once.startsWith(BACKEND_VENDOR_MARKER)).toBe(true);
    expect(once).toContain('# My Project');
    // Second call must be a no-op (does not stack a second block)
    const twice = insertVendorBlockIfMissing(once, BACKEND_VENDOR_MARKER, block);
    expect(twice).toBe(once);
    expect(twice.match(/lt-vendor-marker -->/g)?.length).toBe(1);
  });

  it('upsertVendorBlock inserts when missing and is idempotent', () => {
    const block = buildBackendVendorBlock();
    const inserted = upsertVendorBlock(original, BACKEND_VENDOR_MARKER, block);
    expect(inserted.startsWith(BACKEND_VENDOR_MARKER)).toBe(true);
    expect(inserted).toContain('# My Project');
    const again = upsertVendorBlock(inserted, BACKEND_VENDOR_MARKER, block);
    expect(again).toBe(inserted);
  });

  it('upsertVendorBlock heals a stale/drifted block while preserving the rest', () => {
    const stale = [
      BACKEND_VENDOR_MARKER,
      '',
      '# Old outdated notice',
      '',
      'this mentions nothing useful',
      '',
      '---',
      '# My Project',
      '',
      'Some project-specific docs.',
      '',
    ].join('\n');
    const healed = upsertVendorBlock(stale, BACKEND_VENDOR_MARKER, buildBackendVendorBlock());
    expect(healed).not.toContain('Old outdated notice');
    expect(healed).toContain('/lt-dev:backend:update-nest-server-core');
    expect(healed).toContain('# My Project');
    // Exactly one marker after healing
    expect(healed.match(/lt-vendor-marker -->/g)?.length).toBe(1);
  });

  it('removeVendorBlock restores the original content (insert → remove round trip)', () => {
    const withBlock = insertVendorBlockIfMissing(original, BACKEND_VENDOR_MARKER, buildBackendVendorBlock());
    const removed = removeVendorBlock(withBlock, BACKEND_VENDOR_MARKER);
    expect(removed).toBe(original);
  });

  it('removeVendorBlock is a no-op when the marker is absent', () => {
    expect(removeVendorBlock(original, BACKEND_VENDOR_MARKER)).toBe(original);
  });

  // nest-server-starter's CLAUDE.md names the backend marker in prose (since 2026-04), followed by a
  // section and a Markdown table. Up to 1.60.2 `includes(marker)` read that mention as an existing
  // block, so the notice was never prepended, and the block regex ended at the first `---` it met:
  // the table's separator row. Every heal replaced the text in between with the notice.
  const starterLike = [
    '# nest-server-starter',
    '',
    '- **vendor mode:** after cloning this starter, the lt CLI runs `convertCloneToVendored()`. In',
    '  vendor mode the CLI also prepends a `<!-- lt-vendor-marker -->`',
    '  block at the top of this CLAUDE.md at init time.',
    '',
    '### Vendor Modification Policy',
    '',
    'Only edit `src/core/` when the change is generally useful.',
    '',
    '### Framework source files',
    '',
    '| File        | Purpose |',
    '|-------------|---------|',
    '| `CLAUDE.md` | Rules   |',
    '',
  ].join('\n');

  it('a marker mentioned in prose is not a block: upsert prepends and keeps every byte of the file', () => {
    const block = buildBackendVendorBlock();
    expect(hasVendorBlock(starterLike, BACKEND_VENDOR_MARKER)).toBe(false);
    expect(upsertVendorBlock(starterLike, BACKEND_VENDOR_MARKER, block)).toBe(block + starterLike);
    expect(insertVendorBlockIfMissing(starterLike, BACKEND_VENDOR_MARKER, block)).toBe(block + starterLike);
    expect(removeVendorBlock(starterLike, BACKEND_VENDOR_MARKER)).toBe(starterLike);
  });

  it('a prepended block in front of the prose mention is found, healed and removed without touching the rest', () => {
    const block = buildBackendVendorBlock();
    const withBlock = block + starterLike;
    expect(hasVendorBlock(withBlock, BACKEND_VENDOR_MARKER)).toBe(true);
    expect(upsertVendorBlock(withBlock, BACKEND_VENDOR_MARKER, block)).toBe(withBlock);
    expect(removeVendorBlock(withBlock, BACKEND_VENDOR_MARKER)).toBe(starterLike);
    const stale = withBlock.replace('# Vendor-Mode Notice', '# Old notice');
    expect(upsertVendorBlock(stale, BACKEND_VENDOR_MARKER, block)).toBe(withBlock);
  });

  it('a marker inside a fenced code block is documentation, not a block', () => {
    const documented = ['# Docs', '', '```md', BACKEND_VENDOR_MARKER, '', '---', '```', '', 'Rest.', ''].join('\n');
    const block = buildBackendVendorBlock();
    expect(hasVendorBlock(documented, BACKEND_VENDOR_MARKER)).toBe(false);
    expect(upsertVendorBlock(documented, BACKEND_VENDOR_MARKER, block)).toBe(block + documented);
    expect(removeVendorBlock(documented, BACKEND_VENDOR_MARKER)).toBe(documented);
  });

  it('a block without its closing rule is left alone instead of being replaced up to some later `---`', () => {
    const unclosed = `${BACKEND_VENDOR_MARKER}\n\n# Vendor-Mode Notice\n\nhand-edited, rule deleted\n\n| a | b |\n|---|---|\n`;
    expect(upsertVendorBlock(unclosed, BACKEND_VENDOR_MARKER, buildBackendVendorBlock())).toBe(unclosed);
    expect(removeVendorBlock(unclosed, BACKEND_VENDOR_MARKER)).toBe(unclosed);
  });

  it('handles CRLF files', () => {
    const crlf = `${buildBackendVendorBlock()}# My Project\n`.replace(/\n/g, '\r\n');
    expect(hasVendorBlock(crlf, BACKEND_VENDOR_MARKER)).toBe(true);
    expect(removeVendorBlock(crlf, BACKEND_VENDOR_MARKER)).toBe('# My Project\r\n');
  });

  it('recognises the notice an earlier CLI wrote into the prose mention, and nothing else', () => {
    // The shape 1.29.0–1.60.2 produced: prose up to the marker, the notice, then the rest of the
    // table separator row the old regex stopped in.
    const damaged = starterLike.replace(/<!-- lt-vendor-marker -->[\s\S]*?---/, `${buildBackendVendorBlock()}`);
    expect(damaged).not.toContain('### Vendor Modification Policy');
    expect(hasDisplacedVendorBlock(damaged, BACKEND_VENDOR_MARKER)).toBe(true);
    expect(hasDisplacedVendorBlock(starterLike, BACKEND_VENDOR_MARKER)).toBe(false);
    expect(hasDisplacedVendorBlock(`${buildBackendVendorBlock()}${starterLike}`, BACKEND_VENDOR_MARKER)).toBe(false);
    // After the fix a heal prepends the notice; the damaged spot is still reported.
    const healed = upsertVendorBlock(damaged, BACKEND_VENDOR_MARKER, buildBackendVendorBlock());
    expect(healed.startsWith(BACKEND_VENDOR_MARKER)).toBe(true);
    expect(hasDisplacedVendorBlock(healed, BACKEND_VENDOR_MARKER)).toBe(true);
  });

  it('recognises the text an earlier CLI deleted in npm mode, and nothing else', () => {
    // The shape 1.29.0–1.60.2 left in npm mode: the old removeVendorBlock deleted from the prose
    // mention to the first `---` (inside the table separator row) and put nothing there.
    const damaged = starterLike.replace(/<!-- lt-vendor-marker -->[\s\S]*?---\s*\n?/, '');
    expect(damaged).not.toContain('### Vendor Modification Policy');
    expect(damaged).toContain('prepends a `----------|---------|');
    expect(hasVendorRemovalRemnant(damaged)).toBe(true);
    expect(hasDisplacedVendorBlock(damaged, BACKEND_VENDOR_MARKER)).toBe(false);
    expect(hasVendorRemovalRemnant(starterLike)).toBe(false);
    expect(hasVendorRemovalRemnant(buildBackendVendorBlock() + starterLike)).toBe(false);
    // A separator row quoted in inline code or in a fence is no remnant.
    expect(hasVendorRemovalRemnant('A separator row looks like `|---|---|`\n')).toBe(false);
    expect(hasVendorRemovalRemnant('```\nprepends a `---|---|\n```\n')).toBe(false);
    // A notice prepended later (conversion to vendor mode) leaves the damage in place: still reported.
    const converted = upsertVendorBlock(damaged, BACKEND_VENDOR_MARKER, buildBackendVendorBlock());
    expect(hasVendorRemovalRemnant(converted)).toBe(true);
  });

  it('markers for backend / frontend / root are distinct', () => {
    const all = new Set([BACKEND_VENDOR_MARKER, FRONTEND_VENDOR_MARKER, ROOT_VENDOR_MARKER]);
    expect(all.size).toBe(3);
    // Backend marker must not be a substring of the frontend marker handling:
    // removing the frontend block must not touch a backend block and vice versa.
    const both = buildFrontendVendorBlock() + buildBackendVendorBlock() + 'tail\n';
    const onlyBackendLeft = removeVendorBlock(both, FRONTEND_VENDOR_MARKER);
    expect(onlyBackendLeft).toContain(BACKEND_VENDOR_MARKER);
    expect(onlyBackendLeft).not.toContain(FRONTEND_VENDOR_MARKER);
  });
});
