# ADR-016: Any npm audit finding blocks npm run check, CI and publishing; a vulnerable dependency is raised or removed, never allowlisted

**Date:** 2026-06-16 · **Status:** accepted · **Topic:** Security
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

`npm run check` used to be a bare `npm install && … && build` chain that ran no audit. 1.32.0
(2026-06-16) replaced it with `scripts/check.sh`, whose first step is a vulnerability gate. In
November 2026 two dev-only advisories (minimatch through `eslint-plugin-import-x`, deepmerge through
`jest-config`) had no fix a consumer could use, and the maintainer decided how such cases are
handled. Since 1.52.0 (2026-10-27) CI and the publish workflow run the same gate.

## Decision

- `npm run check` starts with `npm audit --audit-level=low`; any finding stops the pipeline. The
  explicit local bypass is `npm run check --force`.
- CI runs the gate as a job of its own ("Vulnerability gate" in `.github/workflows/build.yml`), and
  `publish.yml` runs it before `npm publish`.
- A vulnerable dependency is raised (directly, or by a scoped npm `overrides` entry whose reason
  and removal condition go into `//overrides`) or removed. There is no allowlist.
- An override is done only when both npm generations accept the lockfile:
  `npx -y npm@10.9.2 ci --dry-run --ignore-scripts` and `npm ci --dry-run --ignore-scripts`.
- Advisories published only in a package's own repository, not yet in the global advisory
  database, are tracked as well (`//overrides` names several).

## Rationale

- `scripts/check.sh`, header: "if `npm audit` reports any vulnerability (>= low), `check` STOPS
  instead of silently building on top of vulnerable dependencies."
- CLAUDE.md, "jest → vitest, and ESLint without import-x": the advisories "had no fix the consumer
  could use, so the tools went instead ([the maintainer's] decision: raise or remove, no allowlist)".
- CLAUDE.md, "`npm run check` has a vulnerability gate": a global override plus a scoped downgrade
  "passed lint and all tests under npm 11.6 and failed `npm ci` under npm 10 (CI's Node 20)".

## Rejected alternatives

- **An audit allowlist** for advisories without a usable fix.
- **A global override key plus a scoped downgrade**: rejected by npm 10.

## Consequences

- A tool that pulls in an unfixable advisory leaves: jest and `eslint-plugin-import-x`
  ([ADR-032](032-tests-run-on-vitest-linting-stays-on-eslint-with.md)), `rimraf` as a direct
  dependency.
- Each override is checked against its consumer's actual call site, and carries the condition under
  which it is dropped.
- A newly published advisory can turn CI red without any change in this repository.

## Evidence

- `6a17413` (2026-06-16) "1.32.0: …" (adds `scripts/check.sh`); `d579610` (2026-11-03) "1.53.0: …
  npm audit clean again"; `44813cb` (2026-10-27) "1.52.0: … CI runs what check runs".
- `scripts/check.sh`; `package.json#overrides` and `#//overrides`; `.github/workflows/build.yml`
  (job `audit`), `.github/workflows/publish.yml`.
- CLAUDE.md, "`npm run check` has a vulnerability gate; vulns are pinned via `overrides`", "jest →
  vitest, and ESLint without import-x".
