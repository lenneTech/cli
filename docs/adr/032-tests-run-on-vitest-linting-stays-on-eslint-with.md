# ADR-032: Tests run on vitest; linting stays on ESLint with perfectionist and without eslint-plugin-import-x

**Date:** 2026-11-03 · **Status:** accepted · **Topic:** Tooling
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

Two advisories had no fix a consumer could use: GHSA-g3hv-75wg-m249 (minimatch, through
`eslint-plugin-import-x`) and GHSA-gcqx-w48m-w2h4 (deepmerge, through `jest-config`). Under the rule
"raise or remove, no allowlist" ([ADR-016](016-any-npm-audit-finding-blocks-npm-run-check-ci-and.md))
the tools went. 1.53.0 (2026-11-03).

## Decision

- Tests run on vitest 5 (`vitest.config.mts`); `npm run typecheck:tests` takes over the type check
  ts-jest did and runs in `build` before the tests.
- Linting stays on ESLint. `eslint.config.mjs` holds the rules of `@lenne.tech/eslint-config-ts`
  2.3.0 itself, minus import-x and the markdown, yml and jsonc plugins; `perfectionist` keeps the
  sorting rules. Formatting is prettier (`npm run format`).

## Rationale

- `vitest.config.mts`, header: "Replaced jest + ts-jest on 2026-11-03: jest-config depends on
  deepmerge, whose GHSA-gcqx-w48m-w2h4 has no patched release, and the audit gate fails on it."
- CLAUDE.md, "jest → vitest, and ESLint without import-x": "ESLint stays: `perfectionist` carries
  the sorting conventions this file relies on, and oxlint's JS-plugin support is alpha."
- `eslint.config.mjs`, header: import-x's "latest release imports `makeRe` from minimatch, which
  minimatch 11 removed, so it pinned the tree to a minimatch with GHSA-g3hv-75wg-m249".

## Rejected alternatives

- **jest with ts-jest**: unfixable advisory in `jest-config`.
- **oxlint instead of ESLint**: JS-plugin support was alpha, and the sorting conventions live in
  `perfectionist`.
- **`@lenne.tech/eslint-config-ts` as a dependency**: it brings `eslint-plugin-import-x`.

## Consequences

- vitest evaluates every import of a file before its first statement, so env set between imports
  comes too late ([ADR-033](033-tests-never-reach-the-developer-s-real-state-per-user-paths.md));
  a suite that needs a value before an import uses `await vi.hoisted(...)`.
- vitest 5 needs Node >= 22.12, hence Node 22 in CI.
- `perfectionist/sort-modules --fix` can move a function without its JSDoc; read the diff after a
  reordering fix.

## Evidence

- `d579610` (2026-11-03) "1.53.0: … npm audit clean again" ("Tests run on vitest 5 …; ESLint
  without eslint-plugin-import-x; CI on Node 22").
- `vitest.config.mts`, `eslint.config.mjs`, `tsconfig.test.json`, `package.json` scripts.
- CLAUDE.md, "jest → vitest, and ESLint without import-x", "ESLint Perfectionist Rules",
  "`perfectionist/sort-modules --fix` moves a function WITHOUT its JSDoc".
