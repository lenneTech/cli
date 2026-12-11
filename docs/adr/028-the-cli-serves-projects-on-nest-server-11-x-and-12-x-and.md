# ADR-028: The CLI serves projects on nest-server 11.x and 12.x and decides per project by what the framework root ships, never by assuming the newest version

**Date:** 2026-10-27 · **Status:** accepted · **Topic:** Framework integration
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

nest-server 12 changed what generated and vendored code has to look like: TypeScript 6, relative
specifiers with `.js`, an SWC migration loader instead of ts-node, an ES module package. Existing
projects stay on 11.x for a while. CLAUDE.md, "The CLI serves nest-server 11.x AND 12.x":
"[The maintainer's] requirement: every command keeps working for projects on nest-server 11.x and on
12.x." Released in 1.52.0 (2026-10-27).

## Decision

- "Never assume the newest framework; detect the feature in the project's framework root
  (`getFrameworkRootPath`: `node_modules/@lenne.tech/nest-server` in npm mode, `src/core` in vendor
  mode, which has no package version to read)."
- Each switch is decided by what the framework ships and tested on both majors, among them: the
  migration loader (`ts-compiler.js` keeps the core's SWC loader when its hook carries the marker,
  else ts-node), `GraphQLUpload` (framework export when `common/scalars/upload.scalar` exists),
  `withExplicitStrictForTs6` (only for TypeScript >= 6), the flatten-fix for both specifier forms,
  and the dev start loader.
- Generated relative imports stay extensionless while a project is CommonJS; `.js` only in
  projects with `"type": "module"`
  ([ADR-030](030-an-api-project-may-be-commonjs-or-es-modules-decided-by.md)).

## Rationale

The requirement quoted above. For extensionless imports, measured 2026-10-26: "`tsc` … accepts
`import … from './b.js'` for a `b.ts`, but ts-node 10.9.2 fails at runtime with
`Cannot find module './b.js'`", and nest-server-starter 11.x runs its dev server with ts-node, "so
an always-`.js` generator would break every 11.x project while `tsc` stays green."

## Rejected alternatives

- **Deciding by version number**: a vendored core has no package version to read.
- **Always writing `.js` specifiers**: breaks 11.x projects at run time.

## Consequences

- Every framework-dependent change needs a probe of the framework root and tests on both majors.
- When a vendor init fails to build, the core is type-checked under the project's tsconfig and both
  module variants before the conversion is suspected (CLAUDE.md, "A file the CLI writes into a
  TypeScript project must not inherit its tsconfig").

## Evidence

- `44813cb` (2026-10-27) "1.52.0: lt server convert-esm moves an API to ES modules, generators and
  vendoring support nest-server 11 and 12, …".
- CLAUDE.md, "The CLI serves nest-server 11.x AND 12.x — decide by what the framework ships", "A
  file the CLI writes into a TypeScript project must not inherit its tsconfig".
- `src/lib/framework-detection.ts` (`getFrameworkRootPath`), `src/lib/vendor-flatten.ts`,
  `src/lib/dev-start-loader.ts`, `src/lib/framework-loader-path.ts`.
