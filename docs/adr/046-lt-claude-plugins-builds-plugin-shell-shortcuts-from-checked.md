# ADR-046: lt claude plugins builds a plugin's shell shortcuts from checked fields into a managed block per plugin, and never shadows a name that already exists

**Date:** 2026-12-18 · **Status:** accepted · **Topic:** Security

## Context

Plugins want shell shortcuts that start Claude Code with one of their commands, for example a
long-running loop in a fixed repository that keeps the Mac awake. `lt claude plugins` already
copies each plugin's `permissions.json` into the user settings (ADR-026); shortcuts would go into
the shell config of everyone who runs it.

The public marketplace takes pull requests from outside. If `shortcuts.json` could carry shell
text, one merged pull request would put arbitrary code into the `.zshrc` of the whole team, run on
the next shortcut call or, with a crafted quote, on the next shell start.

Two details of the line itself were measured on 2026-12-18 in zsh and bash
(`__tests__/plugin-shortcuts.test.ts`, "a generated shortcut in a real shell"):

- `caffeinate -ims claude …` starts the `claude` binary from PATH, so a shell function or alias
  `claude` (a gateway wrapper is one) is bypassed and the session silently runs on another account.
- A `cd` in the alias itself leaves the user's terminal in the working directory.

## Decision

- `shortcuts.json` (next to `permissions.json`) lists entries with `alias`, `command`,
  `description` and optionally `workdir` and `keepAwake`. The CLI checks every field and skips an
  invalid entry with a warning (`src/lib/plugin-shortcuts.ts`, `validatePluginShortcuts`):
  - `alias` matches `^[a-z][a-z0-9-]{0,15}$` and is not one of `c`, `cc`, `cr`, `cf`.
  - `command` is exactly `/<this plugin>:<name>`, every part limited to `[A-Za-z0-9._-]`, and
    `<name>` exists in the plugin as a command or as an invocable skill.
  - `workdir` matches `^~/[A-Za-z0-9._/-]{1,120}$` and contains no `..`.
  - `keepAwake` is a boolean; `description` is text without control characters.
- The CLI builds the line from these fields alone (`renderShortcutLine`). `claude` is called by
  name inside a subshell; `cd "$HOME/…" || exit 1` and, on macOS, `caffeinate -ims` started beside
  it and killed by an `EXIT INT TERM` trap. No `~` and no description reach the shell config.
- Each plugin has one managed block between
  `# Claude Code plugin shortcuts (<plugin>) - Added by lenne.tech CLI` and
  `# End of Claude Code plugin shortcuts (<plugin>)`. Only lines inside it are lt's: a missing
  shortcut is added, a changed one replaced, one the plugin no longer ships or names in
  `formerShortcuts` removed, an empty block deleted (`planShortcutSync`).
- A name that already means something is not set and only reported: a program in PATH, a builtin or
  keyword of zsh or bash, an alias or function of that name outside the block (also in another
  plugin's block). A line the block already has for such a name is removed.
- The sync runs for every plugin, also one without `shortcuts.json` (any more). An unreadable file
  or a plugin directory that cannot be found leaves the block as it is.
- The test setup points the shell config at a temp file (`LT_SHELL_CONFIG`, ADR-033).

## Rationale

- Free shell text from a marketplace that accepts outside contributions is code execution on every
  team machine. A fixed line with checked placeholders cannot carry any.
- Checking the command against the plugin's own files keeps a plugin from starting another plugin's
  command or a name it does not ship.
- A block per plugin gives lt a clear owner for every line, without a ledger: what is between the
  markers is lt's, everything else is the user's.
- An alias that shadows an existing program, builtin or definition changes what the user's shell
  does without telling them. An alias followed by a function of the same name stops zsh from
  reading the rest of the config: `defining function based on alias`, then `parse error near ()`
  (measured 2026-12-18 with zsh 5.9, also for the subshell form).

## Rejected alternatives

- **A free `command` string, checked against a deny list** (first draft of the task): a deny list
  of shell characters is never complete, and the alias body is re-parsed by the shell.
- **`caffeinate -ims claude …`**: bypasses a `claude` function or alias (see Context).
- **A block without an end marker**: an alias the user appends with `echo … >> ~/.zshrc` would land
  directly below the block and be removed as "no longer shipped". The header-only form is still
  read, up to the last alias line, and gets the end marker on the next write.
- **Asking an interactive shell (`zsh -ic 'whence -w …'`)**: loads the user's whole config on every
  run; PATH, a builtin list and the config file answer the question without it.

## Consequences

- Aliases defined by sourced files or frameworks (for example oh-my-zsh plugins) are not seen; only
  PATH, the builtin list and the shell config lt writes to are checked.
- A shortcut takes no arguments: the subshell form ends with `)`.
- A plugin that drops `shortcuts.json` loses its block on the next run.

## Evidence

- `src/lib/plugin-shortcuts.ts`, `src/lib/plugin-utils.ts` (`setupShortcuts`),
  `src/commands/claude/plugins.ts` (step 4), `schemas/shortcuts.schema.json`.
- `__tests__/plugin-shortcuts.test.ts`, including the real-shell tests in zsh and bash with a
  `claude` function and a fake `caffeinate` in PATH.
- `docs/commands.md`, "Shell shortcuts" under `lt claude plugins`.
