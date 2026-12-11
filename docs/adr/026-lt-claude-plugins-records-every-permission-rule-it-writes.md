# ADR-026: lt claude plugins records every permission rule it writes in a ledger and removes the rules a plugin no longer ships; no plugin's former rules live in this repository

**Date:** 2026-10-19 · **Status:** accepted · **Topic:** Security
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

`lt claude plugins` copies each plugin's `permissions.json` into the user-wide Claude Code
`settings.json`. Until 1.50.6 it only appended. When the marketplace narrowed its rules (for example
a broad `Bash(curl:*)`), every existing install kept the broad ones, and any run of an older CLI put
them back: "a manual cleanup on 2026-10-18 was undone seven minutes later by exactly that." A
pre-release build also wrote rules with the plugin cache path, which allowed arbitrary code
execution. 1.51.0 (2026-10-19) changed the model.

## Decision

CLAUDE.md, "`lt claude plugins` writes GLOBAL permission rules, so it has to take them back too"
(logic in `src/lib/plugin-permissions.ts`, decision in the pure `planPermissionSync`):

- "Remove only what lt wrote." A ledger (`~/.lenneTech/claude-plugin-permissions.json`) records the
  rules per settings file and plugin; "A rule nobody recorded is the user's."
- Rules from before the ledger are named by each plugin in `formerPatterns` in its
  `permissions.json`, read from the marketplace clone, and applied once per rule (`formerApplied`).
  "**Never put such a list in this repo:** it is public".
- A rule the plugin still lists, or another plugin's ledger entry holds, is never removed. The sync
  runs for every plugin, also one that ships no rules.
- "**Never write a rule with `${CLAUDE_PLUGIN_ROOT}`, in any form.**" Both forms are
  `withdrawnRules`, removed on every run.

## Rationale

- Global allow rules apply before Claude Code's classifier in auto mode, so a stale broad rule is a
  standing permission.
- Public repository: "an internal plugin's former rules name internal hosts and addresses. The
  first draft hard-coded one and had to be reverted."
- Plugin-root rules: Claude Code does not expand the variable, and the resolved path form matched
  `../` traversal to any file, which "ran piped code without a prompt (measured 2026-10-18 for bash
  and node)".

## Rejected alternatives

- **Append-only rule sync** (until 1.50.6).
- **A list of former rules in this repository**: reverted, because the repository is public.
- **Rules on the plugin cache path, pinned to a version**: "Pinning the version is not enough while
  a plugin ships a trailing `scripts/*`".

## Consequences

- The order of CLI and marketplace releases does not matter for removals.
- A rule the user adds back by hand after a removal stays.
- `CLAUDE_CONFIG_DIR` counts for settings, cache and marketplace clones alike.

## Evidence

- `3763719` (2026-10-19) "1.51.0: lt claude plugins takes back permission rules a plugin no longer
  ships, …".
- `src/lib/plugin-permissions.ts`, `src/lib/plugin-utils.ts`, `src/lib/claude-cli.ts`.
- CLAUDE.md, "`lt claude plugins` writes GLOBAL permission rules, so it has to take them back too".
