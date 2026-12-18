/**
 * Shell shortcuts that `lt claude plugins` sets up from a plugin's `shortcuts.json`.
 *
 * The public marketplace takes pull requests from outside, and every alias lands in the
 * shell config of everyone who runs `lt claude plugins`. A plugin therefore never ships
 * shell text. It names a command or skill of its own, optionally a working directory below
 * the home directory and whether the Mac should stay awake, and the CLI builds the line
 * from those checked fields alone ({@link renderShortcutLine}):
 *
 * - `command` is exactly `/<this plugin>:<command or skill>`, and the target has to exist
 *   in the plugin as `commands/<name>.md` or as an invocable `skills/<name>/SKILL.md`.
 *   Every part is limited to `[A-Za-z0-9._-]`, so even a file named `$(…).md` cannot
 *   reach the line.
 * - `workdir` is `~/` plus `[A-Za-z0-9._/-]`, without `..`. The line uses `"$HOME/…"`.
 * - The description is printed by the CLI and never written to the shell config.
 *
 * Each plugin gets one managed block ({@link shortcutBlockHeader} to
 * {@link shortcutBlockFooter}). Only lines inside it belong to lt: a shortcut the plugin
 * no longer ships, or names in `formerShortcuts`, leaves the block. Nothing outside the
 * block is ever changed. A name that already means something (a program in PATH, a shell
 * builtin or keyword, an alias or function outside the block) is not set, see
 * {@link planShortcutSync}.
 */
import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';

import { safeJsonParse } from './json-utils';

/**
 * A validated shortcut
 */
export interface PluginShortcut {
  /** Name typed in the shell */
  alias: string;
  /** `/<plugin>:<command or skill>` */
  command: string;
  /** Shown in the CLI output only */
  description: string;
  /** Keep the Mac awake while Claude runs (caffeinate, macOS only) */
  keepAwake: boolean;
  /** `~/…`, or null to start in the current directory */
  workdir: null | string;
}

/**
 * What a plugin ships as `shortcuts.json`, as read from the marketplace clone:
 * - `parsed`: the file's JSON, not checked yet
 * - `absent`: the plugin has no `shortcuts.json` (any more), so its block is emptied
 * - `unreadable`: the file is not valid JSON, so the block stays as it is
 * - `unavailable`: the plugin directory was not found, so nothing is known and nothing changes
 */
export type PluginShortcutsSource =
  | { data: unknown; kind: 'parsed' }
  | { kind: 'absent' }
  | { kind: 'unavailable' }
  | { kind: 'unreadable'; reason: string };

/**
 * A shortcut that was not set because its name is already taken
 */
export interface ShortcutConflict {
  alias: string;
  /** 1-based line of the shell config that defines the name, if it is defined there */
  line?: number;
  /** What takes the name */
  reason: string;
}

/**
 * Input of {@link planShortcutSync}
 */
export interface ShortcutSyncInput {
  /** Current content of the shell config ('' if it does not exist) */
  content: string;
  /** Aliases earlier releases shipped (`formerShortcuts`), removed from the block */
  former: readonly string[];
  /** Why a name is taken outside the shell config (PATH, builtin), or null */
  isTaken: (alias: string) => null | string;
  /** The lines the plugin wants, rendered by {@link renderShortcutLine}, in file order */
  lines: ReadonlyArray<{ alias: string; line: string }>;
  pluginName: string;
}

/**
 * Result of {@link planShortcutSync}
 */
export interface ShortcutSyncPlan {
  added: string[];
  conflicts: ShortcutConflict[];
  /** Next content of the shell config */
  content: string;
  removed: string[];
  unchanged: string[];
  updated: string[];
}

/**
 * Result of {@link validatePluginShortcuts}
 */
export interface ShortcutValidation {
  /** Set when the file as a whole cannot be used; the block then stays as it is */
  error: null | string;
  formerShortcuts: string[];
  shortcuts: PluginShortcut[];
  /** One message per skipped entry */
  warnings: string[];
}

/**
 * The fixed shortcuts of `lt claude shortcuts`. No plugin may take one of them.
 */
export const RESERVED_SHORTCUTS: readonly string[] = ['c', 'cc', 'cr', 'cf'];

/** One name segment of a plugin, command or skill */
const NAME_SEGMENT = '[A-Za-z0-9][A-Za-z0-9._-]*';

/** Name of a shortcut */
export const SHORTCUT_ALIAS_PATTERN = /^[a-z][a-z0-9-]{0,15}$/;

/** `command` of a shortcut: `/<plugin>:<name>`, or `/<plugin>:<dir>:<name>` for a nested command */
export const SHORTCUT_COMMAND_PATTERN = new RegExp(`^/(${NAME_SEGMENT}):(${NAME_SEGMENT}(?::${NAME_SEGMENT})*)$`);

/** `workdir` of a shortcut; `..` is refused separately */
export const SHORTCUT_WORKDIR_PATTERN = /^~\/[A-Za-z0-9._/-]{1,120}$/;

const PLUGIN_NAME_PATTERN = new RegExp(`^${NAME_SEGMENT}$`);

const MAX_COMMAND_LENGTH = 128;

/** An alias line as lt writes it */
const ALIAS_LINE = /^alias ([a-z][a-z0-9-]{0,15})='.*'$/;

/** Header of any plugin's block, to know where a block without end line stops */
const ANY_BLOCK_HEADER = /^# Claude Code plugin shortcuts \(.+\) - Added by lenne\.tech CLI$/;

/**
 * Builtins and reserved words of zsh and bash (both lists in one) that match
 * {@link SHORTCUT_ALIAS_PATTERN}. An alias with one of these names would change how the
 * shell itself works.
 */
const SHELL_BUILTINS = new Set([
  'alias',
  'autoload',
  'bg',
  'bind',
  'bindkey',
  'break',
  'builtin',
  'bye',
  'caller',
  'case',
  'cd',
  'chdir',
  'command',
  'compadd',
  'comparguments',
  'compcall',
  'compctl',
  'compdescribe',
  'compfiles',
  'compgen',
  'compgroups',
  'complete',
  'compopt',
  'compquote',
  'compset',
  'comptags',
  'comptry',
  'compvalues',
  'continue',
  'coproc',
  'declare',
  'dirs',
  'disable',
  'disown',
  'do',
  'done',
  'echo',
  'echotc',
  'echoti',
  'elif',
  'else',
  'emulate',
  'enable',
  'end',
  'esac',
  'eval',
  'exec',
  'exit',
  'export',
  'false',
  'fc',
  'fg',
  'fi',
  'float',
  'for',
  'foreach',
  'function',
  'functions',
  'getln',
  'getopts',
  'hash',
  'help',
  'history',
  'if',
  'in',
  'integer',
  'jobs',
  'kill',
  'let',
  'limit',
  'local',
  'log',
  'logout',
  'mapfile',
  'nocorrect',
  'noglob',
  'popd',
  'print',
  'printf',
  'pushd',
  'pushln',
  'pwd',
  'r',
  'read',
  'readarray',
  'readonly',
  'rehash',
  'repeat',
  'return',
  'sched',
  'select',
  'set',
  'setopt',
  'shift',
  'shopt',
  'source',
  'suspend',
  'test',
  'then',
  'time',
  'times',
  'trap',
  'true',
  'ttyctl',
  'type',
  'typeset',
  'ulimit',
  'umask',
  'unalias',
  'unfunction',
  'unhash',
  'unlimit',
  'unset',
  'unsetopt',
  'until',
  'vared',
  'wait',
  'whence',
  'where',
  'which',
  'while',
  'zcompile',
  'zformat',
  'zle',
  'zmodload',
  'zparseopts',
  'zregexparse',
  'zstyle',
]);

/**
 * Whether a name is a builtin or reserved word of zsh or bash
 * @param name - Alias name
 * @returns true if an alias of that name would shadow the shell itself
 */
export function isShellBuiltin(name: string): boolean {
  return SHELL_BUILTINS.has(name);
}

/**
 * Decide what a run changes in the shell config for one plugin. Pure.
 *
 * Only the plugin's own block is rewritten, and only from the given lines: a listed alias
 * is added or its line replaced, an alias the plugin no longer lists (or names in
 * `former`) is removed, and a block left empty goes away together with the blank line
 * lt put before it. A name that is defined outside the block (as alias or function, in
 * any form) or taken outside the file (`isTaken`) is not set, and a line the block
 * already has for it is removed: what was there first wins, lt never shadows it.
 *
 * A block whose end line is missing (written by hand from the header alone) reaches up to
 * the last alias line directly after the header; the end line is added on the next write.
 * @param input - Current content, the plugin's lines and the outside checks
 * @returns The next content and what changed
 */
export function planShortcutSync(input: ShortcutSyncInput): ShortcutSyncPlan {
  const { lines: fileLines, trailingNewline } = splitLines(input.content);
  const block = findBlock(fileLines, input.pluginName);

  const blockEntries: Array<{ alias: string; line: string }> = [];
  if (block) {
    for (const line of fileLines.slice(block.start + 1, block.hasFooter ? block.end : block.end + 1)) {
      const match = ALIAS_LINE.exec(line);
      if (match && !blockEntries.some((entry) => entry.alias === match[1])) {
        blockEntries.push({ alias: match[1], line });
      }
    }
  }
  const outside = block
    ? fileLines.map((line, index) => (index >= block.start && index <= block.end ? '' : line))
    : fileLines;

  const conflicts: ShortcutConflict[] = [];
  const wanted = new Map<string, string>();
  for (const { alias, line } of input.lines) {
    if (wanted.has(alias)) {
      continue;
    }
    const definedAt = findOutsideDefinition(outside, alias);
    if (definedAt !== null) {
      conflicts.push({
        alias,
        line: definedAt + 1,
        reason: `defined outside the managed block, line ${definedAt + 1}`,
      });
      continue;
    }
    const taken = input.isTaken(alias);
    if (taken) {
      conflicts.push({ alias, reason: taken });
      continue;
    }
    wanted.set(alias, line);
  }
  // Every alias the plugin no longer ships leaves the block anyway; formerShortcuts states it
  // explicitly. A name the plugin still ships wins over the same name in the list.
  const former = new Set(input.former.filter((alias) => !wanted.has(alias)));

  const added: string[] = [];
  const removed: string[] = [];
  const unchanged: string[] = [];
  const updated: string[] = [];
  const next: string[] = [];
  for (const entry of blockEntries) {
    const line = wanted.get(entry.alias);
    if (line === undefined || former.has(entry.alias)) {
      removed.push(entry.alias);
      continue;
    }
    next.push(line);
    (line === entry.line ? unchanged : updated).push(entry.alias);
  }
  for (const [alias, line] of wanted) {
    if (!blockEntries.some((entry) => entry.alias === alias)) {
      next.push(line);
      added.push(alias);
    }
  }

  const blockLines =
    next.length > 0 ? [shortcutBlockHeader(input.pluginName), ...next, shortcutBlockFooter(input.pluginName)] : [];
  let result: string[];
  if (block) {
    // Drop the blank line lt put in front of the block when the block goes away.
    const start =
      blockLines.length === 0 && block.start > 0 && fileLines[block.start - 1] === '' ? block.start - 1 : block.start;
    result = [...fileLines.slice(0, start), ...blockLines, ...fileLines.slice(block.end + 1)];
  } else if (blockLines.length > 0) {
    const separator = fileLines.length > 0 && fileLines[fileLines.length - 1] !== '' ? [''] : [];
    result = [...fileLines, ...separator, ...blockLines];
  } else {
    result = fileLines;
  }

  return {
    added,
    conflicts,
    content: joinLines(result, trailingNewline || (!block && blockLines.length > 0)),
    removed,
    unchanged,
    updated,
  };
}

/**
 * Names of the skills a user can call as `/<plugin>:<skill>`: the directory has a SKILL.md
 * whose frontmatter does not set `user-invocable: false`
 * @param skillsDir - The plugin's `skills/` directory
 * @returns Skill directory names
 */
export function readInvocableSkills(skillsDir: string): string[] {
  if (!existsSync(skillsDir)) {
    return [];
  }
  try {
    return readdirSync(skillsDir, { withFileTypes: true })
      .filter((dirent) => dirent.isDirectory())
      .map((dirent) => dirent.name)
      .filter((name) => {
        const skillFile = join(skillsDir, name, 'SKILL.md');
        if (!existsSync(skillFile)) {
          return false;
        }
        try {
          const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(readFileSync(skillFile, 'utf-8'));
          return !frontmatter || !/^user-invocable:\s*false\s*$/m.test(frontmatter[1]);
        } catch {
          return false;
        }
      });
  } catch {
    return [];
  }
}

/**
 * Read `shortcuts.json` from a plugin directory
 * @param pluginDir - The plugin's directory in the marketplace clone
 * @returns What the plugin ships
 */
export function readPluginShortcutsSource(pluginDir: string): PluginShortcutsSource {
  if (!existsSync(pluginDir)) {
    return { kind: 'unavailable' };
  }
  const filePath = join(pluginDir, 'shortcuts.json');
  if (!existsSync(filePath)) {
    return { kind: 'absent' };
  }
  try {
    const data = safeJsonParse<unknown>(readFileSync(filePath, 'utf-8'));
    if (data === null) {
      return { kind: 'unreadable', reason: 'not valid JSON' };
    }
    return { data, kind: 'parsed' };
  } catch (err) {
    return { kind: 'unreadable', reason: (err as Error).message };
  }
}

/**
 * Build the alias line for a validated shortcut. The only place a line is made.
 *
 * `claude` is called by name inside the line, so a shell function or alias of that name
 * (a gateway wrapper, for example) still applies. That is why `caffeinate` runs beside it
 * instead of in front of it: `caffeinate -ims claude` would start the binary from PATH.
 * The subshell keeps the user's working directory and ends `caffeinate` with Claude.
 * @param shortcut - Shortcut from {@link validatePluginShortcuts}
 * @param platform - keepAwake applies on macOS only
 * @returns `alias <name>='…'`
 */
export function renderShortcutLine(shortcut: PluginShortcut, platform: NodeJS.Platform): string {
  const steps: string[] = [];
  if (shortcut.workdir) {
    steps.push(`cd "$HOME/${shortcut.workdir.slice(2)}" || exit 1`);
  }
  if (shortcut.keepAwake && platform === 'darwin') {
    steps.push('caffeinate -ims & _ka=$!', 'trap "kill $_ka 2>/dev/null" EXIT INT TERM');
  }
  const claude = `claude --dangerously-skip-permissions "${shortcut.command}"`;
  const body = steps.length > 0 ? `( ${[...steps, claude].join('; ')} )` : claude;
  return `alias ${shortcut.alias}='${body}'`;
}

/**
 * Last line of a plugin's block
 * @param pluginName - Name of the plugin
 * @returns The end line
 */
export function shortcutBlockFooter(pluginName: string): string {
  return `# End of Claude Code plugin shortcuts (${pluginName})`;
}

/**
 * First line of a plugin's block
 * @param pluginName - Name of the plugin
 * @returns The header line
 */
export function shortcutBlockHeader(pluginName: string): string {
  return `# Claude Code plugin shortcuts (${pluginName}) - Added by lenne.tech CLI`;
}

/**
 * Check a parsed `shortcuts.json` against the plugin it came from. Invalid entries are
 * skipped with a warning; the valid ones are returned.
 * @param data - Parsed file content
 * @param target - Name, commands (`/name` or `/dir:name`) and invocable skills of the plugin
 * @returns Valid shortcuts, valid former aliases, warnings, or an error for the whole file
 */
export function validatePluginShortcuts(
  data: unknown,
  target: { commands: readonly string[]; invocableSkills: readonly string[]; pluginName: string },
): ShortcutValidation {
  const result: ShortcutValidation = { error: null, formerShortcuts: [], shortcuts: [], warnings: [] };
  const fail = (error: string): ShortcutValidation => ({ ...result, error });

  if (!PLUGIN_NAME_PATTERN.test(target.pluginName)) {
    return fail(`plugin name "${target.pluginName}" may only contain letters, digits, ".", "_" and "-"`);
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return fail('shortcuts.json is not a JSON object');
  }
  const file = data as Record<string, unknown>;
  if (file.shortcuts !== undefined && !Array.isArray(file.shortcuts)) {
    return fail('"shortcuts" is not a list');
  }
  if (file.formerShortcuts !== undefined && !Array.isArray(file.formerShortcuts)) {
    return fail('"formerShortcuts" is not a list');
  }

  for (const alias of (file.formerShortcuts as undefined | unknown[]) ?? []) {
    if (typeof alias === 'string' && SHORTCUT_ALIAS_PATTERN.test(alias)) {
      result.formerShortcuts.push(alias);
    } else {
      result.warnings.push(`formerShortcuts: ignored ${JSON.stringify(alias)}, not a shortcut name`);
    }
  }

  const commands = new Set(target.commands);
  const skills = new Set(target.invocableSkills);
  ((file.shortcuts as undefined | unknown[]) ?? []).forEach((entry, index) => {
    const problem = checkEntry(entry, target.pluginName, commands, skills);
    const label = describeEntry(entry, index);
    if (typeof problem === 'string') {
      result.warnings.push(`${label}: ${problem}`);
    } else if (result.shortcuts.some((existing) => existing.alias === problem.alias)) {
      result.warnings.push(`${label}: "${problem.alias}" is listed twice, the first entry counts`);
    } else {
      result.shortcuts.push(problem);
    }
  });

  return result;
}

/**
 * Check one entry of `shortcuts`
 * @param entry - Raw entry
 * @param pluginName - Name of the plugin the file came from
 * @param commands - The plugin's commands as `/name`
 * @param skills - The plugin's invocable skills
 * @returns The shortcut, or why it was skipped
 */
function checkEntry(
  entry: unknown,
  pluginName: string,
  commands: ReadonlySet<string>,
  skills: ReadonlySet<string>,
): PluginShortcut | string {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
    return 'not an object';
  }
  const { alias, command, description, keepAwake, workdir } = entry as Record<string, unknown>;

  if (typeof alias !== 'string' || !SHORTCUT_ALIAS_PATTERN.test(alias)) {
    return 'alias must be a lowercase letter followed by up to 15 lowercase letters, digits or "-"';
  }
  if (RESERVED_SHORTCUTS.includes(alias)) {
    return `"${alias}" is one of the fixed shortcuts of \`lt claude shortcuts\``;
  }

  if (typeof command !== 'string' || command.length > MAX_COMMAND_LENGTH) {
    return 'command must be "/<plugin>:<command or skill>"';
  }
  const match = SHORTCUT_COMMAND_PATTERN.exec(command);
  if (!match) {
    return 'command must be exactly "/<plugin>:<command or skill>", without any shell text';
  }
  if (match[1] !== pluginName) {
    return `command names plugin "${match[1]}", a plugin may only start its own commands ("/${pluginName}:…")`;
  }
  if (!commands.has(`/${match[2]}`) && !skills.has(match[2])) {
    return `"${match[2]}" is neither a command nor an invocable skill of ${pluginName}`;
  }

  if (
    workdir !== undefined &&
    (typeof workdir !== 'string' || !SHORTCUT_WORKDIR_PATTERN.test(workdir) || workdir.includes('..'))
  ) {
    return 'workdir must be "~/" followed by letters, digits, ".", "_", "-" and "/", without ".."';
  }
  if (keepAwake !== undefined && typeof keepAwake !== 'boolean') {
    return 'keepAwake must be true or false';
  }
  // The description is printed to the terminal; control characters could rewrite it.

  if (description !== undefined && (typeof description !== 'string' || /[\u0000-\u001f\u007f]/.test(description))) {
    return 'description must be text without control characters';
  }

  return {
    alias,
    command,
    description: (description as string | undefined) ?? '',
    keepAwake: keepAwake === true,
    workdir: (workdir as string | undefined) ?? null,
  };
}

/**
 * Label of an entry for a warning
 * @param entry - Raw entry
 * @param index - Position in the list
 * @returns `shortcut #n ("alias")`
 */
function describeEntry(entry: unknown, index: number): string {
  const alias = typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>).alias : undefined;
  const name = typeof alias === 'string' && SHORTCUT_ALIAS_PATTERN.test(alias) ? ` ("${alias}")` : '';
  return `shortcut #${index + 1}${name}`;
}

/**
 * Locate a plugin's block
 * @param lines - Lines of the shell config
 * @param pluginName - Name of the plugin
 * @returns Index of the header and of the last line of the block, or null
 */
function findBlock(
  lines: readonly string[],
  pluginName: string,
): null | { end: number; hasFooter: boolean; start: number } {
  const start = lines.findIndex((line) => line.trimEnd() === shortcutBlockHeader(pluginName));
  if (start === -1) {
    return null;
  }
  const footer = shortcutBlockFooter(pluginName);
  for (let index = start + 1; index < lines.length; index++) {
    if (lines[index].trimEnd() === footer) {
      return { end: index, hasFooter: true, start };
    }
    if (ANY_BLOCK_HEADER.test(lines[index])) {
      break;
    }
  }
  let end = start;
  while (end + 1 < lines.length && ALIAS_LINE.test(lines[end + 1])) {
    end++;
  }
  return { end, hasFooter: false, start };
}

/**
 * First line that defines `alias` as alias or function. Comments do not count.
 * @param lines - Lines outside the plugin's block (the block's own lines blanked)
 * @param alias - Name to look for
 * @returns Line index, or null
 */
function findOutsideDefinition(lines: readonly string[], alias: string): null | number {
  const name = alias.replace(/[-]/g, '\\-');
  const end = '(?![\\w-])';
  const patterns = [
    new RegExp(`^\\s*alias\\s+(?:-\\S+\\s+)*['"]?${name}['"]?\\s*=`),
    new RegExp(`^\\s*function\\s+${name}${end}`),
    new RegExp(`^\\s*${name}\\s*\\(\\s*\\)`),
  ];
  const index = lines.findIndex((line) => patterns.some((pattern) => pattern.test(line)));
  return index === -1 ? null : index;
}

/**
 * Join lines into file content
 * @param lines - Lines without line breaks
 * @param trailingNewline - Whether the content ends with a line break
 * @returns File content
 */
function joinLines(lines: readonly string[], trailingNewline: boolean): string {
  if (lines.length === 0) {
    return '';
  }
  return `${lines.join('\n')}${trailingNewline ? '\n' : ''}`;
}

/**
 * Split file content into lines
 * @param content - File content
 * @returns Lines and whether the content ended with a line break
 */
function splitLines(content: string): { lines: string[]; trailingNewline: boolean } {
  if (content === '') {
    return { lines: [], trailingNewline: false };
  }
  const trailingNewline = content.endsWith('\n');
  return { lines: (trailingNewline ? content.slice(0, -1) : content).split('\n'), trailingNewline };
}
