# ADR-005: Backend projects consume nest-server either as an npm package or vendored into src/core/; framework paths and import specifiers are always derived, never hard-coded

**Date:** 2026-04-11 · **Status:** accepted · **Topic:** Framework integration
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

Until April 2026 API projects consumed `@lenne.tech/nest-server` from npm only. A pilot project
copied the framework's `core/` into its own source tree instead. 1.10.0 (2026-04-11) made the CLI
support this "vendor mode" next to the classic npm mode; 1.11.0 (2026-04-12) added the frontend
counterpart for `@lenne.tech/nuxt-extensions`.

## Decision

- **npm mode:** the framework is an npm dependency; generated code imports
  `'@lenne.tech/nest-server'`.
- **vendor mode:** the framework's `core/` is copied into `projects/api/src/core/` (frontend:
  `projects/app/app/core/`) as project code, without the framework dependency; local patches are
  logged in `VENDOR.md`; generated code imports a relative path to the core.
- Every code path that generates or reads framework source is mode-aware (CLAUDE.md, "Vendor vs
  npm mode — key touchpoints"); detection lives in `src/lib/framework-detection.ts`
  (`isVendoredProject` reads `VENDOR.md`).
- CLAUDE.md, "Golden rule": "Never hard-code `'@lenne.tech/nest-server'` as a specifier in
  generated code or `node_modules/@lenne.tech/nest-server/` as a path in command logic. Always
  derive the specifier via `getFrameworkImportSpecifier(projectDir, sourceFilePath)` and the root
  path via `getFrameworkRootPath(projectDir)`."
- Both directions are supported: `lt server|frontend|fullstack convert-mode --to vendor|npm`.

## Rationale

`docs/LT-ECOSYSTEM-GUIDE.md`, "Decision Matrix" [documented]:

- vendor mode: "Claude Code should **understand** the framework code (better context
  comprehension)", "Local patches to the framework are required", "Upstream contributions should
  emerge from real development", "Framework changes immediately testable without npm release
  cycle"; the price: "Requires occasional merge conflict handling during sync", "Longer test import
  phase (TypeScript source)".
- npm mode: "Fast updates via `pnpm update`", "Simpler CI/CD", "Smaller memory footprint in the
  repo".

## Rejected alternatives

- **npm mode only** (the state before 1.10.0): kept as an equal option rather than replaced.

## Consequences

- Every new generator or command that touches framework code needs both paths; the touchpoint
  tables in CLAUDE.md are the checklist.
- Before a release, `npm run test:vendor-init` (4 scenarios) and `npm run test:frontend-vendor-init`
  must pass (CLAUDE.md, "Regression safety").
- A vendored project updates its core through the lt-dev agents
  (`/lt-dev:backend:update-nest-server-core`, `/lt-dev:frontend:update-nuxt-extensions-core`), not
  through `pnpm update`.
- Because `isVendoredProject` reads `VENDOR.md`, no other vendored library's `VENDOR.md` may name
  `@lenne.tech/nest-server` (CLAUDE.md, Angular table).
- What may change inside the vendored core:
  [ADR-006](006-the-vendored-framework-core-is-a-comprehension-aid-not-a.md); which release is
  vendored: [ADR-029](029-vendor-mode-copies-the-framework-release-the-project-s.md).

## Evidence

- `c95a8fd` (2026-04-11) "feat(cli): support vendored nest-server projects alongside npm mode";
  `32584c3` (2026-04-11) "1.10.0: add vendor-mode for nest-server projects with full tooling, UX,
  docs and integration tests"; `5383576` (2026-04-12) "1.11.0: Vendor handling".
- `src/lib/framework-detection.ts`, `src/lib/frontend-framework-detection.ts`.
- CLAUDE.md, "Vendor vs npm mode — key touchpoints", "… frontend key touchpoints", "Golden rule".
- `docs/LT-ECOSYSTEM-GUIDE.md`, "Decision Matrix"; `docs/VENDOR-MODE-WORKFLOW.md`.
