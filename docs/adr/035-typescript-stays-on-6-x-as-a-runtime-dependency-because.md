# ADR-035: TypeScript stays on 6.x as a runtime dependency, because TypeScript 7 drops the compiler API the CLI uses at run time

**Date:** 2026-11-04 · **Status:** accepted · **Topic:** Dependencies
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

TypeScript is a runtime dependency of the CLI, not only a build tool: the conversions use ts-morph,
and several modules call the compiler API directly (`src/extensions/server.ts`,
`src/lib/module-specifiers.ts`, `src/lib/spinner-lifetime.ts`, `src/lib/server-test-imports.ts`,
`src/lib/heal-vendor-migrate-store.ts`). TypeScript 7 no longer exports that API. 1.54.0
(2026-11-04) recorded the hold, and later maintenance releases repeated it.

## Decision

- `typescript` stays on 6.x in `dependencies` (6.0.3 today); dependency updates hold it.
- `ts-node` is a devDependency: only the development entry point uses it.

## Rationale

- `03e0d71` (2026-11-04): "typescript stays on 6: 7 no longer exports the compiler API the CLI
  uses."
- `83885b2` (2026-11-26): "TypeScript stays on 6.x: 7.0 drops the compiler API the CLI uses at
  runtime."
- `03e0d71`: "ts-node moved to devDependencies (only the development entry point uses it)."

## Rejected alternatives

- **TypeScript 7**: no compiler API for the AST-based detection and conversions.

## Consequences

- An automated or routine dependency raise must not move `typescript` to 7; revisit when TypeScript
  7 (or ts-morph) offers what the CLI uses.
- The TypeScript version of a generated project is independent of this pin; the files the CLI writes
  are checked against the project's own compiler (TypeScript 5 and 6,
  [ADR-028](028-the-cli-serves-projects-on-nest-server-11-x-and-12-x-and.md)).

## Evidence

- `03e0d71` (2026-11-04) "1.54.0: lt dev gives projects on PostgreSQL, MySQL and MariaDB their own
  database per stack" (body: dependencies).
- `ac5a7b6` (2026-11-12) and `ebe063b` (2026-11-11) "chore(deps): patch and minor updates;
  typescript and jsdom held"; `83885b2` (2026-11-26) "1.59.1: …" (body: deps).
- `package.json`: `"typescript": "6.0.3"`, `"ts-morph": "28.0.0"`, `ts-node` in `devDependencies`.
