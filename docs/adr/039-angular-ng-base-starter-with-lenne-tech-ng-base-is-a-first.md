# ADR-039: Angular (ng-base-starter with @lenne.tech/ng-base) is a first-class alternative to Nuxt; vendored ng-base is reached through tsconfig paths, without rewriting imports

**Date:** 2026-11-06 · **Status:** accepted · **Topic:** Frontend
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

The CLI had an `lt frontend angular` command for the older Angular 14 ng-base-starter, whose deploy
URLs were baked into the bundle. ng-base-starter 22 renders server-side and `@lenne.tech/ng-base`
is the Angular counterpart of nuxt-extensions. CLAUDE.md: "Angular is a first-class alternative to
Nuxt (plan settled 2026-11-05/06 with the ng-base, ng-base-starter and lt-monorepo sessions)".
1.57.0 (2026-11-06) delivered it.

## Decision

- `lt fullstack init` / `add-app`, both convert-modes, `lt status`, `lt fullstack update`, `lt dev`
  and `lt deployment create` handle an Angular app as they handle a Nuxt one; detection by
  `nuxt.config.*` / `angular.json`, then the framework package (`src/lib/frontend-kind.ts`).
- Vendor mode copies ng-base into `projects/app/src/core/` and reaches it through tsconfig `paths`,
  "so **no import is rewritten** in either direction". The mapping "is DERIVED from the library's
  own declaration of its entry points, never assumed": from ng-base 22.2.0 its
  `projects/ng-base/package.json#exports`, written verbatim into `src/core/ng-base.exports.json`;
  up to 22.1.x every `ng-package.json`.
- npm mode with a local ng-base checkout uses an injected `file:` dependency on its build, never a
  link.
- The app reads its deploy URLs from `NG_*` at run time; `lt deployment create` only prints them
  and patches no environment file.

## Rationale

- No `package.json` in `src/core/`: Renovate, audits and Node's self-reference resolution "would
  read [it] as a package".
- Injected, not linked: "a linked dist resolves `@angular/core` from the ng-base checkout, two
  Angular copies run, SSR fails with NG0203."
- Runtime URLs (CLAUDE.md, "Angular reads its deploy URLs at runtime now"): ng-base-starter 22 reads
  `NG_*` "from the stage env at request time …, exactly like a Nuxt app reads `NUXT_*`, so the
  patcher was removed". The old patcher existed because "one image per branch could not be
  promoted".
- Why paths instead of rewritten imports: not documented beyond the derivation rule. [inferred] No
  conversion has to touch the app's own files in either direction.

## Rejected alternatives

- **Patching `environment.{prod,develop,test}.ts` per stage** (`src/lib/angular-environments.ts`,
  removed in 1.57.0).
- **Linking a local ng-base build** (`pnpm link`): two Angular copies.
- **A hard-coded entry-point mapping**: replaced by the library's own declaration.

## Consequences

- Legacy Angular 14 projects are out of scope; the CLI no longer touches their environment files.
- `NG_BASE_EXPORTS_FILE` is a contract with lt-dev's `ng-base-paths.mjs` and the core agents.
- An ng-base `VENDOR.md` must never name `@lenne.tech/nest-server`, or the app reads as a vendored
  API.
- The root `CLAUDE.md` / `README.md` frontend blocks are owned by lt-monorepo, whose test mirrors the
  marker regexes; both change together.

## Evidence

- `efb3344` (2026-11-06) "1.57.0: Angular (ng-base-starter + @lenne.tech/ng-base) becomes a full
  alternative to Nuxt"; `0ea4b1c` (2026-12-04) "1.61.3: Angular vendor mode reads the package layout
  of ng-base 22.2.0, …".
- `src/lib/frontend-kind.ts`, `src/lib/ng-base-vendor.ts`, `src/lib/frontend-claude-blocks.ts`.
- CLAUDE.md, "Angular frontend (ng-base-starter + `@lenne.tech/ng-base`) — key touchpoints",
  "Angular reads its deploy URLs at runtime now — no environment patching".
