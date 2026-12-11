# ADR-015: Every subcommand answers --help-json with the stable HelpJsonShape contract, so AI agents can discover its options

**Date:** 2026-06-08 · **Status:** accepted · **Topic:** CLI contract
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

AI agents run `lt` commands and need to know a command's options without starting it. gluegun's
help is human-readable text. 1.29.0 (2026-06-07) made `--help` safe on every subcommand; 1.30.0
(2026-06-08) added "global --help-json with stable HelpJsonShape contract for AI agents".

## Decision

- A global interceptor (`installHelpInterceptor`, `src/cli.ts` → `src/lib/command-help.ts`)
  handles `--help` / `-h` and `--help-json` before `run()`, "so the command never executes when
  set".
- CLAUDE.md, "Running lt CLI Commands (AI Agent Usage)": `--help-json` returns "the same help as a
  single JSON document on stdout. Stable contract (`HelpJsonShape` in `src/lib/command-help.ts`);
  always includes `command`, `description`, `options`, `globalFlags` and a `richHelp` boolean."
- A command makes its payload rich by exporting `help: CommandHelp` attached as
  `module.exports = Object.assign(XCommand, { help })`; without it agents still get the global flags
  and gluegun's metadata.

## Rationale

CLAUDE.md, same section: "Use this when an AI agent needs to discover a command's surface
programmatically." Agents are told to "prefer explicit parameters over interactive prompts".

## Rejected alternatives

None documented.

## Consequences

- `HelpJsonShape` is a public contract: removing or renaming a field breaks agents and plugins that
  read it.
- A bare `export const help` is invisible, because `module.exports = XCommand` replaces the exports
  object (CLAUDE.md, "A command's `help` export must ride on `module.exports =`").
- The declared options are also the allow-list of commands that refuse unknown flags
  (`findUnknownOptions`, CLAUDE.md, "A command that changes a project refuses flags it does not
  know"), so a command has to declare every flag it reads.

## Evidence

- `4f49c54` (2026-06-07) "1.29.0: safe `--help` on every subcommand …"; `97e3d27` (2026-06-08)
  "1.30.0: add global --help-json with stable HelpJsonShape contract for AI agents".
- `src/lib/command-help.ts` (`HelpJsonShape`, `loadCommandHelp`), `src/lib/unknown-options.ts`.
- CLAUDE.md, "Running lt CLI Commands (AI Agent Usage)"; `__tests__/unknown-options.test.ts`.
