/**
 * Line-level reading of Markdown the CLI edits in place (CLAUDE.md, AGENTS.md).
 *
 * Templates and people write those files, and documentation quotes the very syntax the CLI looks
 * for: a heading, a marker or a `---` inside a fenced example is part of the example, not of the
 * document. Callers therefore match whole lines from `proseLines`, never substrings of the file
 * (see the CLAUDE.md Gotcha "A marker is a line, not a substring").
 */

/** One line of a file: `text` without its line ending, `end` past it. */
export interface MarkdownLine {
  end: number;
  start: number;
  text: string;
}

/** Split `content` into lines with their offsets; a `\r` before the `\n` is not part of `text`. */
export function linesOf(content: string): MarkdownLine[] {
  const lines: MarkdownLine[] = [];
  let start = 0;
  while (start < content.length) {
    const newline = content.indexOf('\n', start);
    const textEnd = newline === -1 ? content.length : newline;
    const end = newline === -1 ? content.length : newline + 1;
    lines.push({ end, start, text: content.slice(start, textEnd).replace(/\r$/, '') });
    start = end;
  }
  return lines;
}

/**
 * The lines of `content` outside fenced code blocks (``` or ~~~), where a heading, a marker or a
 * `---` is Markdown and not part of an example.
 */
export function proseLines(content: string): MarkdownLine[] {
  const result: MarkdownLine[] = [];
  let fence: null | string = null;
  for (const line of linesOf(content)) {
    const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line.text);
    if (fence !== null) {
      if (match && match[1][0] === fence[0] && match[1].length >= fence.length && match[2].trim() === '') {
        fence = null;
      }
      continue;
    }
    if (match) {
      fence = match[1];
      continue;
    }
    result.push(line);
  }
  return result;
}
