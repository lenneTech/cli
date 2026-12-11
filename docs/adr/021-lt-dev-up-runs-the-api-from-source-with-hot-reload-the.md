# ADR-021: lt dev up runs the API from source with hot reload; the compiled API runs only on the explicit --api-compiled opt-in

**Date:** 2026-07-19 · **Status:** accepted · **Topic:** Local development
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

`lt dev up` starts the API through its `start` script, which runs ts-node under nodemon. Under load
ts-node crashes while nodemon survives, so the recorded PID stays alive while nothing listens.
1.31.0 (2026-06-08) made `lt dev up` restart only a crashed half; 1.40.0 (2026-07-19) added an
explicit compiled mode (DEV-2525).

## Decision

- Default: the API runs from source with hot reload (CLAUDE.md, lifecycle item 4: "By default
  ts-node is kept (NOT `node dist`) so edits hot-reload immediately").
- `lt dev up --api-compiled` (also `--api-compiled=true`) builds, migrates through
  `applyPendingMigrations` with `NODE_ENV=local`, aborts on a failed migration, and starts
  `node dist/src/main.js`; it falls back to the source start when the build or the entry is
  missing (`src/lib/dev-api-launch.ts`).
- A healthy API is kept; switching modes needs `lt dev down` first.
- Recovery restarts: a component counts as running only when its PID is alive and its port is
  bound (`classifyComponentHealth`), and a crashed one is restarted, never switched to compiled.

## Rationale

CLAUDE.md, "`lt dev` liveness": "The *automatic* crash-heal must never silently switch to compiled
`node dist` to 'stabilise' — that breaks hot-reload; restart-on-crash (`lt dev up`) is the intended
remedy. The user-driven `--api-compiled` opt-in is the sanctioned exception: it trades hot reload
*knowingly*, on explicit request." Lifecycle item 4: compiled "for stability under browser load
(DEV-2525), knowingly trading hot reload".

## Rejected alternatives

- **Compiled API by default**: loses hot reload.
- **Automatic switch to compiled after a crash**: breaks hot reload silently.

## Consequences

- Every compiled start runs the migrations itself, because it bypasses the `start` script that
  chains them (CLAUDE.md, "Starting the compiled API skips what the `start` script chains").
- `lt dev test` runs its API compiled for the same stability reason
  ([ADR-013](013-lt-dev-test-runs-the-e2e-suite-against-an-isolated-second.md)).

## Evidence

- `f1c408e` (2026-06-08) "1.31.0: lt dev | self-healing dev stack — detects crashed ts-node and
  restarts only the down half …".
- `60ee9e1` (2026-07-19) "1.40.0: add opt-in --api-compiled flag to lt dev up for stable compiled
  API runs (DEV-2525)".
- CLAUDE.md, row "Compiled API launch (opt-in)", lifecycle item 4, "`lt dev` liveness: supervisor
  PID alive ≠ component serving".
- `src/lib/dev-api-launch.ts`, `src/lib/dev-state.ts#classifyComponentHealth`.
