# ADR-023: A failing command sets exit code 1 through failRun (process.exitCode), never through process.exit()

**Date:** 2026-08-23 · **Status:** accepted · **Topic:** CLI contract
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

CLAUDE.md, "`lt fullstack init` used to exit 0 on EVERY error path": "A gluegun command that
`return`s leaves the process at exit code 0. Until 1.43.0 every failure in `fullstack/init.ts` —
clone failed, `pnpm install` aborted, invalid flag value, target dir exists — printed red and
reported SUCCESS to `$?`." 1.43.0 (2026-08-23) introduced `failRun`; 2026-09-21 fixed commands that
then never exited because a spinner kept the event loop alive.

## Decision

- Every early `return` on an error path calls `failRun(toolbox)` first (`src/lib/fail-run.ts`),
  which sets `process.exitCode = 1` unless the command runs from the gluegun menu
  (`!parameters.options.fromGluegunMenu`).
- "`process.exitCode`, never `process.exit()`" on the failure path. `bin/lt` has no terminal
  `process.exit()`, so the process ends when the event loop drains.
- Therefore a spinner is stopped on every path, an error path preferably with `spinner.fail(msg)`.
- `fullstack init`, `add-api` and `add-app` are covered together, because `init` delegates to the
  other two.

## Rationale

- CLAUDE.md, same section: "A CI job or agent checking the exit code saw a half-built workspace as a
  good scaffold." and "`process.exit()` … can truncate the spinner's own failure message."
- CLAUDE.md, "A spinner left running keeps the process alive": "The fix is never to switch
  `failRun` to `process.exit()` — that trades a hang for the truncated-output bug `failRun` exists
  to avoid."

## Rejected alternatives

- **Returning with exit code 0 after printing an error**: the state before 1.43.0.
- **`process.exit()` on error paths**: truncates the failure output.

## Consequences

- `__tests__/fullstack-init-exit-code.test.ts` walks every bare `return;` in the three scaffolders
  and asserts exit 1 for an existing target directory; `__tests__/spinner-lifetime.test.ts` checks
  that spinners stop on every path in those files (`findSpinnerLeaks`, an explicit file list,
  widened per file after triage).
- The menu path keeps its own exit handling, as the command template in CLAUDE.md ("Command
  Structure") shows.

## Evidence

- `aa57403` (2026-08-23) "1.43.0: exit non-zero when scaffolding fails, …".
- `ecb34af` (2026-09-21) "fix(init): stop the spinner on every path, so the command can actually
  exit (#111)"; `0b57d7d` (2026-09-21) "1.49.0: two commands that could finish and never return,
  …".
- CLAUDE.md, "`lt fullstack init` used to exit 0 on EVERY error path", "A spinner left running keeps
  the process alive — `process.exitCode` needs a draining loop".
- `src/lib/fail-run.ts`, `src/lib/spinner-lifetime.ts`.
