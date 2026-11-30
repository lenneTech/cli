/**
 * The "API Mode System" section of nest-server-starter's CLAUDE.md in a project created in REST or
 * GraphQL mode (`lt fullstack init`, `lt server create`).
 *
 * The section explains the region markers the CLI strips, so a REST or GraphQL project gets a short
 * note in its place. Up to 1.61.0 the cut ran from the heading to the next "## Tooling" or
 * "## Framework:", which was the next section only until nest-server-starter 11.25.0 (2026-04-17).
 * From then on it also removed "## Docker Production Build", and from 2026-11-27
 * "## Database: MongoDB or PostgreSQL". The section now ends at the next H2 heading outside fenced
 * code, whatever that heading is called.
 */
import { MarkdownLine, proseLines } from './markdown-lines';

export type ApiMode = 'Both' | 'GraphQL' | 'Rest';

/** A section an earlier CLI cut from a REST or GraphQL project's CLAUDE.md. */
interface CutSection {
  /**
   * True when the project shows it should have the section, so that a project created before the
   * starter had it is not reported.
   */
  expected: (project: { content: string; hasDockerfile: boolean }) => boolean;
  heading: string;
}

/** The starter's sections between "## API Mode System" and "## Tooling" since 11.25.0, in starter order. */
const CUT_SECTIONS: CutSection[] = [
  { expected: ({ hasDockerfile }) => hasDockerfile, heading: 'Docker Production Build' },
  // "## Project Overview" points at it: `(see "Database: MongoDB or PostgreSQL" below)`.
  {
    expected: ({ content }) => content.includes('"Database: MongoDB or PostgreSQL"'),
    heading: 'Database: MongoDB or PostgreSQL',
  },
];

/** First line of the note that replaces the section; it marks a file the CLI patched. */
const NOTE_START = /^This project uses \*\*(?:GraphQL|Rest)\*\* mode \(configured during /;

/** The starter's generic line in "## Project Overview". */
const PLACEHOLDER = /- \*\*API Mode:\*\* REST \(default\) or GraphQL or Both/;

/**
 * The sections an earlier CLI cut from a CLAUDE.md it patched for REST or GraphQL: the file carries
 * the CLI's API mode note, the section after the note is "## Tooling", "## Framework:" or none (where
 * the old cut stopped), the heading is missing, and the project shows it should have it. Empty for
 * every other file, a file patched by this version included.
 */
export function findApiModeCutSections(content: string, hasDockerfile: boolean): string[] {
  const lines = proseLines(content);
  const note = lines.findIndex((line) => NOTE_START.test(line.text));
  if (note === -1) {
    return [];
  }
  const next = lines.slice(note + 1).find(isH2);
  if (next && !/^## (?:Tooling|Framework:)/.test(next.text)) {
    return [];
  }
  const present = new Set(lines.filter(isH2).map((line) => line.text.slice(3).trim()));
  return CUT_SECTIONS.filter(
    (section) => !present.has(section.heading) && section.expected({ content, hasDockerfile }),
  ).map((section) => section.heading);
}

/**
 * Write the project's API mode into a CLAUDE.md cloned from nest-server-starter: the generic line in
 * "## Project Overview" names the mode, and outside "Both" the "## API Mode System" section, which
 * explains the markers the CLI has already stripped, becomes a short note. The section ends at the
 * next H2 heading; every other section stays as it is.
 */
export function patchApiModeClaudeMd(content: string, apiMode: ApiMode): string {
  const patched = content.replace(PLACEHOLDER, `- **API Mode:** ${apiMode}`);
  if (apiMode === 'Both') {
    return patched;
  }
  const headings = proseLines(patched).filter(isH2);
  const at = headings.findIndex((line) => line.text.trimEnd() === '## API Mode System');
  if (at === -1) {
    return patched;
  }
  const end = at + 1 < headings.length ? headings[at + 1].start : patched.length;
  return patched.slice(0, headings[at].start) + apiModeNote(apiMode) + patched.slice(end);
}

function apiModeNote(apiMode: ApiMode): string {
  return `## API Mode\n\nThis project uses **${apiMode}** mode (configured during \`lt fullstack init\` / \`lt server create\`).\n\n`;
}

/** An H2 heading (`## Title`), not an H3 or deeper. */
function isH2(line: MarkdownLine): boolean {
  return /^## \S/.test(line.text);
}
