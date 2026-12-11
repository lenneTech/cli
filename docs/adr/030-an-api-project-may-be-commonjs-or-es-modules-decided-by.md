# ADR-030: An API project may be CommonJS or ES modules, decided by package.json#type; lt server convert-esm uses exact ts-morph rewrites and reports what it cannot rewrite

**Date:** 2026-10-27 · **Status:** accepted · **Topic:** Framework integration
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

CLAUDE.md, "ES modules: `lt server convert-esm`, ESM-aware generators and vendoring": "nest-server
12.0.0 is an ES module package, and nest-server-starter switches to ESM after the 12.0.0 publish
(the user's decisions). CommonJS projects keep working through `require(esm)`." Released in 1.52.0
(2026-10-27).

## Decision

- "The CLI therefore serves both formats, decided per project by `package.json#type`"
  (`src/lib/esm-generated-files.ts#isEsmProject`).
- `lt server convert-esm` applies the migration guide's steps through single ts-morph / jsonc
  transforms, each with its own suite, exact rewrites only. What has no exact rewrite is reported
  with `file:line` and exit 1: decorated declarations in import cycles (`esm-import-cycles`) and
  named imports Node cannot see in a CommonJS package (`esm-cjs-named-imports`, which asks Node
  instead of guessing). `esm-verify` ends every run with a build, a start of the built server,
  `migrate:list` and a dev start. All steps are idempotent.
- Generators add `.js` to relative imports only in ESM projects (`finishGeneratedImports`).
- Files the CLI owns in a vendored project (migration store, `ts-compiler.js`) are replaced or
  removed only when they are byte-exact lt templates (`isLtVendorFile`); a project's own store is
  left alone and reported.

## Rationale

CLAUDE.md, same section: "Exact rewrites only (the user chose 'own ts-morph logic' over ts2esm).
What has no exact rewrite is REPORTED with file:line and exit 1 (the user's decision)". The measured
case behind the named-import check: "`import { Connection } from 'mongoose'` in the starter's
`file.service.ts`, invisible to every test, fatal at start."

## Rejected alternatives

- **ts2esm** instead of the CLI's own ts-morph transforms.
- **Guessing which names a CommonJS package exports**.
- **Replacing every store that contains `require('./ts-compiler')`**: the review found 20 real
  vendored stores with that line, 4 with their own URI logic, which the replacement would have
  broken.

## Consequences

- Every generator and every vendor step works in both formats
  ([ADR-028](028-the-cli-serves-projects-on-nest-server-11-x-and-12-x-and.md)).
- In an ESM vendor project the migration store loads its helper through `createRequire`, because the
  migrate CLI loads the store with `require()`.

## Evidence

- `44813cb` (2026-10-27) "1.52.0: lt server convert-esm moves an API to ES modules, …";
  `8a82104` (2026-10-27) "1.52.1: lt server convert-esm works on Windows, …".
- `src/commands/server/convert-esm.ts`, `src/lib/esm-convert.ts`, `src/lib/esm-*.ts`,
  `src/lib/esm-generated-files.ts`.
- CLAUDE.md, "ES modules: `lt server convert-esm`, ESM-aware generators and vendoring".
