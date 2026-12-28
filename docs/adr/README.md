# Architecture Decision Records

An **ADR** (*Architecture Decision Record*) records one decision: what was open, what was chosen
and above all **why**, with evidence. Code shows what was built, never why it was not built
differently. That is the part that gets lost, and the part that keeps a later change from undoing
a decision by accident.

- **No ADR without evidence.** Every claim carries a source: a commit, `path:line`, a ticket, a
  measurement or a verbatim quote. A reason that is only inferred is marked `[inferred]`.
- **An ADR is superseded, never deleted or rewritten.** A changed decision gets a new ADR with
  `**Supersedes:**`; the old one keeps its text, and only its status becomes
  `superseded by ADR-NNN`.

**Before changing architecture, dependencies, the data model, API contracts, permissions or
infrastructure**, read the table below. A change that contradicts an accepted ADR needs an explicit
order to change it or the developer's explicit approval, and then a new ADR that supersedes the old
one.

This log is versioned with the code: no secrets, credentials or personal data.

## Adding an ADR

1. Take the next free number, open branches included; file name `NNN-short-slug.md` (lowercase,
   hyphens, ASCII). With the lt-dev plugin for Claude Code, `/lt-dev:adr` does this.
2. Header: `# ADR-NNN: One sentence that states the decision`, below it
   `**Date:** YYYY-MM-DD · **Status:** accepted · **Topic:** <topic>`, plus
   `**Supersedes:** [ADR-NNN](NNN-slug.md)` when it replaces one.
3. Sections: Context, Decision, Rationale, Rejected alternatives, Consequences, Evidence.
4. Add it to the table below.

**Not an ADR:** a bug fix without a choice, a measurement without consequence, an intermediate
state, or a feature that follows an existing decision.

## All ADRs

<!-- adr-index:start -->
| No | Date | Decision | Status |
|---|---|---|---|
| [001](001-the-cli-is-a-gluegun-application-every-command-is-a-gluegun.md) | 2019-08-13 | The CLI is a gluegun application: every command is a gluegun command module, and multi-line generated output comes from EJS templates | accepted |
| [002](002-projects-are-scaffolded-by-cloning-the-lennetech-starter.md) | 2019-09-29 | Projects are scaffolded by cloning the lenneTech starter repositories; the CLI bundles no project template | accepted |
| [003](003-configuration-comes-from-lt-config-files-merged-from-parent.md) | 2025-12-17 | Configuration comes from lt.config files merged from parent directories, with CLI flags over command config over global defaults over prompts | accepted |
| [004](004-the-api-mode-rest-graphql-or-both-is-fixed-at-scaffold-time.md) | 2026-02-09 | The API mode (REST, GraphQL or Both) is fixed at scaffold time by stripping the starter's marked regions, and the result is verified | accepted |
| [005](005-backend-projects-consume-nest-server-either-as-an-npm.md) | 2026-04-11 | Backend projects consume nest-server either as an npm package or vendored into src/core/; framework paths and import specifiers are always derived, never hard-coded | accepted |
| [006](006-the-vendored-framework-core-is-a-comprehension-aid-not-a.md) | 2026-04-18 | The vendored framework core is a comprehension aid, not a fork: the CLI never generates project code into src/core/ or app/core/ | accepted |
| [007](007-a-fullstack-workspace-keeps-its-pnpm-settings-at-the-root.md) | 2026-04-18 | A fullstack workspace keeps its pnpm settings at the root: sub-project settings are hoisted, conflicts are reported, and an allowBuilds deny wins | accepted |
| [008](008-inside-a-fullstack-workspace-the-standalone-scaffolders.md) | 2026-05-04 | Inside a fullstack workspace the standalone scaffolders refuse non-interactive callers and point to lt fullstack add-api / add-app; only --force overrides | accepted |
| [009](009-lt-dev-runs-every-local-stack-behind-caddy-on-stable-slug.md) | 2026-05-10 | lt dev runs every local stack behind Caddy on stable per-project .localhost HTTPS URLs, with opaque internal ports and its own database and environment | accepted |
| [010](010-lt-dev-runs-caddy-as-its-own-per-user-service-launchagent.md) | 2026-05-13 | lt dev runs Caddy as its own per-user service (LaunchAgent, systemd user unit, or started on demand), never through brew services | accepted |
| [011](011-releases-are-published-to-npm-from-github-actions-through.md) | 2026-05-20 | Releases are published to npm from GitHub Actions through OIDC trusted publishing, without a stored npm token | accepted |
| [012](012-npm-test-reports-zero-skipped-tests-tests-that-need-a-real.md) | 2026-05-24 | npm test reports zero skipped tests; tests that need a real service or OS integration are *.manual.ts files outside the default run | accepted |
| [013](013-lt-dev-test-runs-the-e2e-suite-against-an-isolated-second.md) | 2026-06-06 | lt dev test runs the E2E suite against an isolated second stack with its own URLs, ports, database and build output, never against the dev stack | accepted |
| [014](014-lt-ticket-gives-each-ticket-its-own-git-worktree-with-its.md) | 2026-06-06 | lt ticket gives each ticket its own git worktree with its own URLs, ports and database, named after the base project's slug | accepted |
| [015](015-every-subcommand-answers-help-json-with-the-stable.md) | 2026-06-08 | Every subcommand answers --help-json with the stable HelpJsonShape contract, so AI agents can discover its options | accepted |
| [016](016-any-npm-audit-finding-blocks-npm-run-check-ci-and.md) | 2026-06-16 | Any npm audit finding blocks npm run check, CI and publishing; a vulnerable dependency is raised or removed, never allowlisted | accepted |
| [017](017-lt-fullstack-init-defaults-to-vendor-mode.md) | 2026-06-29 | lt fullstack init vendors backend and frontend by default and add-app vendors the frontend; add-api and the standalone scaffolders default to npm mode | accepted |
| [018](018-lt-deployment-create-targets-turboops-it-writes-turboops.md) | 2026-07-12 | lt deployment create targets TurboOps: it writes .turboops.json and a setup checklist and generates no Docker Swarm or pipeline files | accepted |
| [019](019-a-flag-that-prevents-a-destructive-action-counts-by-its.md) | 2026-07-17 | A flag that prevents a destructive action counts by its presence; only an explicit negation lets the action proceed | accepted |
| [020](020-lt-ticket-stop-drops-the-ticket-s-databases-by-default-keep.md) | 2026-07-17 | lt ticket stop drops the ticket's databases by default (--keep-db keeps them), and a derived database name is checked against its expected shape before any drop | accepted |
| [021](021-lt-dev-up-runs-the-api-from-source-with-hot-reload-the.md) | 2026-07-19 | lt dev up runs the API from source with hot reload; the compiled API runs only on the explicit --api-compiled opt-in | accepted |
| [022](022-a-heal-that-overwrites-project-files-acts-only-on-a.md) | 2026-07-31 | A heal that overwrites project files acts only on a positively proven hazard, never writes through a symlink, and keeps a backup where git has no copy | accepted |
| [023](023-a-failing-command-sets-exit-code-1-through-failrun-process.md) | 2026-08-23 | A failing command sets exit code 1 through failRun (process.exitCode), never through process.exit() | accepted |
| [024](024-the-cli-and-the-scripts-it-generates-run-on-native-windows.md) | 2026-09-15 | The CLI and the scripts it generates run on native Windows: no POSIX shell syntax in package scripts, cross-env in generated scripts, binaries resolved without which | accepted |
| [025](025-external-programs-run-with-argument-lists-execargs.md) | 2026-10-19 | External programs run with argument lists (execArgs, spawnArgs), never with values interpolated into a shell string | accepted |
| [026](026-lt-claude-plugins-records-every-permission-rule-it-writes.md) | 2026-10-19 | lt claude plugins records every permission rule it writes in a ledger and removes the rules a plugin no longer ships; no plugin's former rules live in this repository | accepted |
| [027](027-lt-dev-stacks-answer-this-machine-only-every-caddy-site.md) | 2026-10-19 | lt dev stacks answer this machine only: every Caddy site aborts non-loopback clients and every component binds loopback, with no opt-out | accepted |
| [028](028-the-cli-serves-projects-on-nest-server-11-x-and-12-x-and.md) | 2026-10-27 | The CLI serves projects on nest-server 11.x and 12.x and decides per project by what the framework root ships, never by assuming the newest version | accepted |
| [029](029-vendor-mode-copies-the-framework-release-the-project-s.md) | 2026-10-27 | Vendor mode copies the framework release the project's starter or app pins, not the default branch; only an explicit ref overrides it | accepted |
| [030](030-an-api-project-may-be-commonjs-or-es-modules-decided-by.md) | 2026-10-27 | An API project may be CommonJS or ES modules, decided by package.json#type; lt server convert-esm uses exact ts-morph rewrites and reports what it cannot rewrite | accepted |
| [031](031-the-repository-ships-no-git-hooks-ci-runs-lint-tests.md) | 2026-10-27 | The repository ships no git hooks; CI runs lint, tests, compile and the CLI start on every push, with the audit gate as a job of its own | accepted |
| [032](032-tests-run-on-vitest-linting-stays-on-eslint-with.md) | 2026-11-03 | Tests run on vitest; linting stays on ESLint with perfectionist and without eslint-plugin-import-x | accepted |
| [033](033-tests-never-reach-the-developer-s-real-state-per-user-paths.md) | 2026-11-03 | Tests never reach the developer's real state: per-user paths and the Caddy admin address are redirected before any import, and git tests run in throwaway repositories | accepted |
| [034](034-a-scaffold-never-carries-a-template-s-claude-agent-memory.md) | 2026-11-03 | A scaffold never carries a template's .claude/agent-memory; the new project keeps the template's ignore rule for it only when it is public (--public) | accepted |
| [035](035-typescript-stays-on-6-x-as-a-runtime-dependency-because.md) | 2026-11-04 | TypeScript stays on 6.x as a runtime dependency, because TypeScript 7 drops the compiler API the CLI uses at run time | accepted |
| [036](036-lt-fullstack-update-installs-the-check-wrapper-from-the.md) | 2026-11-04 | lt fullstack update installs the check wrapper from the newest lt-monorepo release tag at run time; the CLI bundles no copy of it | accepted |
| [037](037-lt-dev-detects-a-sql-database-from-the-url-the-api-would.md) | 2026-11-04 | lt dev detects a SQL database from the URL the API would use, never from a driver dependency, and gives each stack its own database on the local server | accepted |
| [038](038-lt-dev-never-reloads-or-stops-a-caddy-it-did-not-start.md) | 2026-11-05 | lt dev never reloads or stops a Caddy it did not start; ownership is decided by the config that Caddy has loaded | accepted |
| [039](039-angular-ng-base-starter-with-lenne-tech-ng-base-is-a-first.md) | 2026-11-06 | Angular (ng-base-starter with @lenne.tech/ng-base) is a first-class alternative to Nuxt; vendored ng-base is reached through tsconfig paths, without rewriting imports | accepted |
| [040](040-lt-dev-up-is-the-way-to-run-a-project-on-macos-linux-and.md) | 2026-11-07 | lt dev up is the way to run a project on macOS, Linux and WSL2; pnpm run start is only the fallback | accepted |
| [041](041-a-dependency-that-raises-the-node-floor-is-required-lazily.md) | 2026-11-25 | A dependency that raises the Node floor is required lazily inside the one command that needs it, so every other command keeps its Node range | accepted |
| [042](042-generated-projects-and-the-windows-setup-use-the-pnpm-major.md) | 2026-11-26 | Generated projects and the Windows setup use the pnpm major lt-monorepo pins (pnpm 11); pnpm 12 is not adopted while Smart App Control blocks its native binaries | accepted |
| [043](043-lt-dev-test-seeds-the-test-database-only-through-the-api-s.md) | 2026-11-30 | lt dev test seeds the test database only through the API's seed:test script, never through a plain seed script | accepted |
| [044](044-lt-deployment-create-refuses-an-api-on-sql-the-turboops.md) | 2026-11-30 | lt deployment create refuses an API on SQL; the TurboOps deployment runs MongoDB only | accepted |
| [045](045-a-git-worktree-without-a-ticket-gets-an-lt-dev-stack-of-its.md) | 2026-12-11 | A git worktree without a ticket gets an lt dev stack of its own, named wt-<folder>, and lt dev prune removes it with its databases | accepted |
| [046](046-lt-claude-plugins-builds-plugin-shell-shortcuts-from-checked.md) | 2026-12-18 | lt claude plugins builds a plugin's shell shortcuts from checked fields into a managed block per plugin, and never shadows a name that already exists | accepted |
| [047](047-lt-dev-test-fails-a-run-in-which-no-test-passed-counting.md) | 2026-12-28 | lt dev test fails a run in which no test passed, counting through a reporter appended with PW_TEST_REPORTER | accepted |
<!-- adr-index:end -->
