import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

import { findApiModeCutSections, patchApiModeClaudeMd } from '../src/lib/claude-md-api-mode';

const STARTER_CLAUDE_MD = join(__dirname, '..', '..', 'nest-server-starter', 'CLAUDE.md');
const itStarterSibling = existsSync(STARTER_CLAUDE_MD) || process.env.LT_DRIFT_STRICT === '1' ? test : test.skip;

/** What the CLI did up to 1.61.0 (src/extensions/server.ts#patchClaudeMdApiMode). */
const oldPatch = (content: string, apiMode: 'GraphQL' | 'Rest'): string =>
  content
    .replace(/- \*\*API Mode:\*\* REST \(default\) or GraphQL or Both/, `- **API Mode:** ${apiMode}`)
    .replace(
      /## API Mode System[\s\S]*?(?=## Tooling|## Framework:|$)/,
      `## API Mode\n\nThis project uses **${apiMode}** mode (configured during \`lt fullstack init\` / \`lt server create\`).\n\n`,
    );

const h2Headings = (content: string): string[] =>
  content
    .split('\n')
    .filter((line) => /^## \S/.test(line))
    .map((line) => line.slice(3));

/**
 * nest-server-starter's CLAUDE.md since 2026-11-27, reduced to the shape that matters: the API mode
 * section with H3 subsections and a fenced example, then the two sections the old cut took with it,
 * one of them with `# ` lines in a fenced block.
 */
const STARTER = [
  '# nest-server-starter',
  '',
  '## Project Overview',
  '',
  '- **API Mode:** REST (default) or GraphQL or Both',
  '- Database switched by configuration (see "Database: MongoDB or PostgreSQL" below).',
  '',
  '## API Mode System',
  '',
  'This starter supports three API modes.',
  '',
  '### Region Markers',
  '',
  '```typescript',
  '// #region graphql',
  '## not a heading inside a fence',
  '// #endregion',
  '```',
  '',
  '### strip-markers Script',
  '',
  '`pnpm run strip-markers` removes all region markers.',
  '',
  '## Docker Production Build',
  '',
  '```bash',
  '# Standalone (this repo directly)',
  'docker build -t api .',
  '```',
  '',
  '## Database: MongoDB or PostgreSQL',
  '',
  'Set PROJECT_SQL_ENGINE to run on PostgreSQL.',
  '',
  '## Tooling',
  '',
  'oxlint, oxfmt, vitest.',
  '',
  '## Framework: @lenne.tech/nest-server',
  '',
  'Framework docs.',
  '',
].join('\n');

describe('patchApiModeClaudeMd', () => {
  test.each(['Rest', 'GraphQL'] as const)('%s: replaces only the API mode section, up to the next H2', (apiMode) => {
    const result = patchApiModeClaudeMd(STARTER, apiMode);
    expect(result).toContain(`- **API Mode:** ${apiMode}`);
    expect(result).toContain(`This project uses **${apiMode}** mode`);
    expect(result).not.toContain('## API Mode System');
    expect(result).not.toContain('### Region Markers');
    expect(result).not.toContain('## not a heading inside a fence');
    // Everything from "## Docker Production Build" on is byte-identical.
    const tail = STARTER.slice(STARTER.indexOf('## Docker Production Build'));
    expect(result.endsWith(tail)).toBe(true);
    expect(h2Headings(result)).toEqual([
      'Project Overview',
      'API Mode',
      'Docker Production Build',
      'Database: MongoDB or PostgreSQL',
      'Tooling',
      'Framework: @lenne.tech/nest-server',
    ]);
  });

  test('a "## " line inside a fenced block does not end the section', () => {
    const content = [
      '## API Mode System',
      '',
      '```md',
      '## Example',
      '```',
      'still the section',
      '',
      '## Tooling',
      '',
    ].join('\n');
    expect(patchApiModeClaudeMd(content, 'Rest')).toBe(
      '## API Mode\n\nThis project uses **Rest** mode (configured during `lt fullstack init` / `lt server create`).\n\n## Tooling\n',
    );
  });

  test('a quoted "## API Mode System" in a fenced block is not the section', () => {
    const content = ['# Doc', '', '```md', '## API Mode System', '```', '', '## Tooling', ''].join('\n');
    expect(patchApiModeClaudeMd(content, 'Rest')).toBe(content);
  });

  test('Both keeps the section and only names the mode', () => {
    const result = patchApiModeClaudeMd(STARTER, 'Both');
    expect(result).toBe(STARTER.replace('REST (default) or GraphQL or Both', 'Both'));
  });

  test('the section as the last one runs to the end of the file', () => {
    const result = patchApiModeClaudeMd('# P\n\n## API Mode System\n\nlast section\n', 'Rest');
    expect(result).toBe(
      '# P\n\n## API Mode\n\nThis project uses **Rest** mode (configured during `lt fullstack init` / `lt server create`).\n\n',
    );
  });

  test('keeps CRLF line endings of the untouched sections', () => {
    const crlf = STARTER.replace(/\n/g, '\r\n');
    const result = patchApiModeClaudeMd(crlf, 'Rest');
    expect(result).toContain('## Docker Production Build\r\n');
    expect(result).not.toContain('### Region Markers');
  });
});

describe('findApiModeCutSections', () => {
  test('names both sections the old cut removed, when the project shows it should have them', () => {
    const damaged = oldPatch(STARTER, 'Rest');
    expect(damaged).not.toContain('## Docker Production Build');
    expect(damaged).not.toContain('## Database: MongoDB or PostgreSQL');
    expect(findApiModeCutSections(damaged, true)).toEqual([
      'Docker Production Build',
      'Database: MongoDB or PostgreSQL',
    ]);
    // No Dockerfile: the project predates the starter's Docker section, or dropped it.
    expect(findApiModeCutSections(damaged, false)).toEqual(['Database: MongoDB or PostgreSQL']);
  });

  test('a project from before the database section misses only the Docker section', () => {
    const before = STARTER.replace(/## Database: MongoDB or PostgreSQL[\s\S]*?(?=## Tooling)/, '').replace(
      ' (see "Database: MongoDB or PostgreSQL" below)',
      '',
    );
    expect(findApiModeCutSections(oldPatch(before, 'GraphQL'), true)).toEqual(['Docker Production Build']);
  });

  test('reports nothing for a file this version patched, the template itself, or one restored by hand', () => {
    expect(findApiModeCutSections(patchApiModeClaudeMd(STARTER, 'Rest'), true)).toEqual([]);
    expect(findApiModeCutSections(STARTER, true)).toEqual([]);
    expect(findApiModeCutSections(patchApiModeClaudeMd(STARTER, 'Both'), true)).toEqual([]);
    const lost = STARTER.slice(STARTER.indexOf('## Docker Production Build'), STARTER.indexOf('## Tooling'));
    const restoredByHand = oldPatch(STARTER, 'Rest').replace('## Tooling', `${lost}## Tooling`);
    expect(findApiModeCutSections(restoredByHand, true)).toEqual([]);
  });

  test('reports nothing when the section after the note is not where the old cut stopped', () => {
    const damaged = oldPatch(STARTER, 'Rest').replace('## Tooling', '## Something else\n\ntext\n\n## Tooling');
    expect(findApiModeCutSections(damaged, true)).toEqual([]);
  });

  test('a project created before the starter had either section reports nothing', () => {
    const april = ['# nest-server-starter', '', '## API Mode System', '', 'markers', '', '## Tooling', ''].join('\n');
    expect(findApiModeCutSections(oldPatch(april, 'Rest'), false)).toEqual([]);
  });
});

describe('nest-server-starter CLAUDE.md (sibling checkout)', () => {
  // The contract with the real template: every section except "API Mode System" survives a REST or
  // GraphQL init, and the text the old cut left behind is recognised.
  itStarterSibling('REST and GraphQL keep every other section of the real starter CLAUDE.md', () => {
    const real = readFileSync(STARTER_CLAUDE_MD, 'utf8');
    expect(real).toContain('## API Mode System');
    const expected = h2Headings(real).map((heading) => (heading === 'API Mode System' ? 'API Mode' : heading));
    for (const apiMode of ['Rest', 'GraphQL'] as const) {
      const result = patchApiModeClaudeMd(real, apiMode);
      expect(h2Headings(result)).toEqual(expected);
      expect(findApiModeCutSections(result, true)).toEqual([]);
    }
    expect(findApiModeCutSections(oldPatch(real, 'Rest'), true)).toContain('Docker Production Build');
  });
});
