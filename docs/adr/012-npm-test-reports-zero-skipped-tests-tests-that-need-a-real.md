# ADR-012: npm test reports zero skipped tests; tests that need a real service or OS integration are *.manual.ts files outside the default run

**Date:** 2026-05-24 · **Status:** accepted · **Topic:** Testing
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

Some suites need a real external service or OS integration (a live database, a real `launchctl`
plus Caddy). They used `test.skip` conditions inside normal test files, so `npm test` reported
skipped tests, and one of them could act on the developer's live `lt dev` daemon. 2026-05-24
(`af947bf`) moved them out of the default run.

## Decision

- CLAUDE.md, "Manual (service/OS-dependent) tests: `*.manual.ts`": "`npm test` must report **zero
  skipped tests**."
- A test that needs a real service or OS integration lives in `__tests__/*.manual.ts`, which the
  default `include` (`__tests__/*.test.ts`, top level only, `vitest.config.mts`) never collects:
  "excluded, not skipped". It runs on demand with `npm run test:manual` or a dedicated script such
  as `npm run test:e2e:service`, and keeps an in-file guard so it skips itself safely where its
  service is missing.

## Rationale

CLAUDE.md, same section: "a conditional skip still shows up as 'skipped' and can be unsafe (e.g.
`dev-service-e2e` would `launchctl bootout` the user's live `lt dev` daemon via the shared label)."
Commit `af947bf`: "`npm test` now reports 368 passed, 0 skipped on every machine."

## Rejected alternatives

- **`test.skip` / conditional skips in `*.test.ts`**: visible as skipped, and unsafe on a
  developer's machine.

## Consequences

- A skipped test in `npm test` is a defect, not a state to tolerate.
- Manual suites need their own runs before changes in their area (for example
  `__tests__/check-wrapper-release-e2e.manual.ts`, `__tests__/caddy-owner-e2e.manual.ts`,
  `__tests__/dev-sql-e2e.manual.ts`).
- `vitest.manual.config.mts` spreads `base.test` instead of `mergeConfig`, which would concatenate
  `include` and collect every regular suite too (CLAUDE.md, "jest → vitest").

## Evidence

- `af947bf` (2026-05-24) "fix(fullstack): repair lt dev init rename, harden test suite, maintain
  deps" (moves `dev-service-e2e` and `database-commands` to `*.manual.ts`).
- `vitest.config.mts`, `include: ['__tests__/*.test.ts']` with its comment;
  `vitest.manual.config.mts`; `package.json` scripts `test:manual`, `test:e2e:service`.
- CLAUDE.md, "Manual (service/OS-dependent) tests: `*.manual.ts`".
