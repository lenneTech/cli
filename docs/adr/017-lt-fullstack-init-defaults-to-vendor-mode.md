# ADR-017: lt fullstack init vendors backend and frontend by default and add-app vendors the frontend; add-api and the standalone scaffolders default to npm mode

**Date:** 2026-06-29 · **Status:** accepted · **Topic:** Framework integration
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

Vendor mode started as a pilot option next to npm mode
([ADR-005](005-backend-projects-consume-nest-server-either-as-an-npm.md)). 1.34.0 (2026-06-29) made
it the default of `lt fullstack init`. 1.57.0 (2026-11-06) gave `init` and `add-app` one rule for
the frontend mode: "add-app now defaults to vendor too, also for Nuxt (--frontend-framework-mode
npm keeps npm)".

## Decision

- `lt fullstack init`: backend and frontend default to vendor mode. With `--noConfirm` and no flag
  or config the backend is vendored; the interactive prompt preselects vendor.
- Frontend mode for `init` and `add-app` (`src/lib/frontend-mode-resolution.ts`):
  `--frontend-framework-mode` > `--framework-mode` > `commands.fullstack.frontendFrameworkMode` >
  `commands.fullstack.frameworkMode` > `vendor`, the same for Nuxt and Angular.
- `lt fullstack add-api` and the standalone scaffolders (`lt server create`, `lt frontend angular`)
  default to npm mode (CLAUDE.md, Angular table: "Standalone `lt frontend angular` defaults to npm,
  like `lt server create`"; `commands.server.create.frameworkMode` "Default: `"npm"`").
- `--framework-mode npm` / `--frontend-framework-mode npm` or the config keys choose npm anywhere.

## Rationale

`src/interfaces/lt-config.interface.ts` and `src/commands/fullstack/init.ts`: "Default is 'vendor'
— the lt CLI integrates the framework core directly (clones the starter, vendors core into
src/core/), which is the recommended setup". The reasons for vendor mode itself are those of
ADR-005. For the frontend rule (`frontend-mode-resolution.ts`): "so the default does not depend on
which of the two created the app (it used to: vendor in init, npm in add-app)".

Why `add-api` and the standalone scaffolders keep npm: not documented. [inferred] A standalone
project or an API added to an existing workspace follows the conservative classic setup.

## Rejected alternatives

- **npm as the default for new fullstack projects** (before 1.34.0).
- **Different frontend defaults in `init` and `add-app`** (before 1.57.0).

## Consequences

- Every vendor-mode defect reaches every new fullstack project, which is why the vendor
  integration scripts gate each release.
- `add-api` (backend npm by default) and `add-app` (frontend vendor by default) differ; whether the
  backend default of `add-api` is deliberate is not documented and should be confirmed before it is
  changed.

## Evidence

- `2dfa071` (2026-06-29) "1.34.0: add `lt codex` plugin/shortcuts setup, default fullstack init to
  vendor mode, …".
- `efb3344` (2026-11-06) "1.57.0: Angular … becomes a full alternative to Nuxt" (one frontend-mode
  rule for init and add-app).
- `src/commands/fullstack/init.ts` (framework mode resolution, comment "Default is 'vendor'"),
  `src/commands/fullstack/add-api.ts` (`noConfirm` → `npm`, prompt preselects npm),
  `src/lib/frontend-mode-resolution.ts`, `src/interfaces/lt-config.interface.ts`
  (`commands.fullstack.frameworkMode`, `commands.server.create.frameworkMode`).
- CLAUDE.md, Angular table row "Mode default".
