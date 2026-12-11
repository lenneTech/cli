# ADR-001: The CLI is a gluegun application: every command is a gluegun command module, and multi-line generated output comes from EJS templates

**Date:** 2019-08-13 · **Status:** accepted · **Topic:** Framework
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, package.json and git history

## Context

The repository was generated with gluegun's project generator on 2019-08-13 and has been built on
it ever since. gluegun supplies the command loader, argument parsing, the toolbox (filesystem,
patching, prompts, `system.run`, spinners) and EJS rendering via `template.generate`.

## Decision

- The CLI is a gluegun application (`gluegun` 5.2.2 in `package.json#dependencies`). Every command
  is a gluegun command module under `src/commands/<category>/`, exported with
  `module.exports = …`. CLAUDE.md, "Command Structure": description at most 30 characters and
  starting with a verb, a single-letter alias where possible, and "Return: ALWAYS return
  descriptive string for tests".
- Multi-line output the CLI writes into files is rendered from EJS templates in `src/templates/`.
  CLAUDE.md, "Templates": "**IMPORTANT: Use EJS templates for multi-line output**, not string
  arrays."

## Rationale

Not documented. [inferred] gluegun bundles command discovery, a toolbox and EJS templating in one
dependency, which suits a code-generating CLI; templates keep generated files reviewable as files
rather than as string concatenations in code.

## Rejected alternatives

None documented.

## Consequences

gluegun's behaviour is the background of several later decisions:

- It parses argv with yargs-parser and declares no booleans, so `--flag=true` arrives as a string
  ([ADR-019](019-a-flag-that-prevents-a-destructive-action-counts-by-its.md)).
- It loads every command module on every `lt` run, so a heavy or Node-restricted dependency is
  required lazily ([ADR-041](041-a-dependency-that-raises-the-node-floor-is-required-lazily.md)).
- `module.exports = XCommand` replaces any bare `export const help`, so a command attaches its help
  with `Object.assign` ([ADR-015](015-every-subcommand-answers-help-json-with-the-stable.md)).
- `system.run` hands a string to a shell, so values never go into it
  ([ADR-025](025-external-programs-run-with-argument-lists-execargs.md)).
- `patching.update` passes a parsed object for `.json` files and a string otherwise.
- A spinner (`spin()`, ora with `discardStdin: true`) left running keeps the process alive
  ([ADR-023](023-a-failing-command-sets-exit-code-1-through-failrun-process.md)).
- gluegun 5.2.2 is the latest release and pins transitive dependencies (fs-jetpack, cross-spawn)
  that need npm overrides ([ADR-016](016-any-npm-audit-finding-blocks-npm-run-check-ci-and.md)).

## Evidence

- `9d0fc1f` (2019-08-13) "Init via gluegun"; `0b18305` (2019-09-30) "Update to gluegun 4.0.0".
- `package.json`: `"gluegun": "5.2.2"`.
- CLAUDE.md, "WHAT: Project Overview": "A TypeScript CLI built with
  [Gluegun](https://infinitered.github.io/gluegun/)"; "Critical Rules" → "Command Structure",
  "Templates".
- CLAUDE.md, "Gotchas & Learnings": "gluegun `patching.update` parses `.json` files", "A flag that
  PREVENTS destruction must fail closed", "A command's `help` export must ride on
  `module.exports =`", "A spinner left running keeps the process alive".
- `package.json#//overrides`, key "fs-jetpack > minimatch@<11.0.1": "gluegun@5.2.2 is the latest
  release and pins fs-jetpack 4.3.1."
