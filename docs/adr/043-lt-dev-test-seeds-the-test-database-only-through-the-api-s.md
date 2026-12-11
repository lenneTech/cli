# ADR-043: lt dev test seeds the test database only through the API's seed:test script, never through a plain seed script

**Date:** 2026-11-30 · **Status:** accepted · **Topic:** Local development
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

`lt dev test` migrated its test database before the API started
([ADR-013](013-lt-dev-test-runs-the-e2e-suite-against-an-isolated-second.md)) but did not seed it.
In one project the CI ran `migrate:up` and `pnpm run seed`, and locally every spec with a login hung
on "User not found" (DEV-4429). 1.61.2 (2026-11-30).

## Decision

- After `migrate:up` the test stack runs the API's `seed:test` script with the test API's own
  environment (the test database), before the API starts (`applyTestSeed`).
- Opt-in by that name: a plain `seed` script never runs. CLAUDE.md, row "Test session": "opt-in by
  that name, never a plain `seed`, [the maintainer's] decision 2026-11-30, DEV-4429".
- A failing seed aborts the run like a failing migration. Without a compiled build the CLI migrates
  and seeds before it falls back to the `start` script.

## Rationale

CLAUDE.md, "Starting the compiled API skips what the `start` script chains": "Only that name: `seed`
scripts follow no common contract ([one project's] goes through the REST API, which is not up at
that point), so a project declares the one that is safe and repeatable on the test DB."

## Rejected alternatives

- **Running the project's plain `seed` script**: no common contract; it can need the running API.

## Consequences

- A project that needs seeded test data declares `seed:test`, and that script has to be repeatable,
  because the test database outlives every run.

## Evidence

- `30294dd` (2026-11-30) "1.61.2: lt dev test seeds the test database with the API's seed:test
  script, …".
- CLAUDE.md, row "Test session (isolated parallel stack)", "Starting the compiled API skips what the
  `start` script chains".
- `src/lib/dev-test-session.ts` (`applyTestSeed`).
