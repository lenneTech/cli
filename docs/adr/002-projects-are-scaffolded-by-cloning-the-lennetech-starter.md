# ADR-002: Projects are scaffolded by cloning the lenneTech starter repositories; the CLI bundles no project template

**Date:** 2019-09-29 · **Status:** accepted · **Topic:** Scaffolding
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

The first `lt server create` (2019-08) offered two sources: "Templates from local CLI (recommended
when offline)" and a `git clone` of `https://github.com/lenneTech/nest-server-starter.git`. On
2019-09-29 the local option was removed and the command clones the starter only. Every later
scaffolder follows the same shape: `lt fullstack init` (2023-07-03) clones `lt-monorepo` and adds
`projects/api` from nest-server-starter and `projects/app` from nuxt-base-starter or
ng-base-starter; `lt frontend nuxt` / `lt frontend angular` clone their starters. Since 1.6.2
(2025-12-22) `--copy` / `--link` take a local checkout instead of the clone, and `--branch`
(`--api-branch`, `--frontend-branch`) picks a branch.

## Decision

A new project starts as a clone of the matching lenneTech starter repository (nest-server-starter,
nuxt-base-starter, ng-base-starter, lt-monorepo), which the CLI then post-processes (name and
identity, API mode, vendor conversion, workspace normalisation). The CLI bundles no copy of a
starter: `src/templates/` holds generator templates and small overlays only (for example
`nest-server-starter/README.md.ejs`). A file a starter owns is not duplicated in the CLI either
(CLAUDE.md, "A deployed script runs in a tree without devDependencies": "The guard file is the
starter's, and the CLI ships NO copy of it.").

## Rationale

For the 2019 switch: not documented. [inferred] A clone gives every new project the starter's
current, separately released and tested state without a CLI release, and the starters stay usable
on their own.

For not duplicating starter files, CLAUDE.md, same section: "A second, nearly identical copy here
is exactly the drift this rule exists to prevent; `missingBuildGuardWarning` warns loudly if the
assumption ever stops holding".

## Rejected alternatives

- **Project templates bundled in the CLI** (the "Templates from local CLI" option): removed in
  `f2e3a1a`.
- **A bundled copy of a file another repository owns**: the check wrapper copy was dropped for the
  same reason ([ADR-036](036-lt-fullstack-update-installs-the-check-wrapper-from-the.md)).

## Consequences

- Scaffolding needs the starter repositories (network, or a local `--copy` / `--link`).
- A layout change in a starter can break the post-processing; it anchors on what the starter
  declares (manifests, markers, config files), and the integration scripts
  (`scripts/test-vendor-init.sh`, `test-frontend-vendor-init.sh`, `test-angular-init.sh`,
  `test-incremental-fullstack.sh`) run the real `lt fullstack init` against the real starters.
- Repository-only files of a starter are removed after the clone (agent notes,
  [ADR-034](034-a-scaffold-never-carries-a-template-s-claude-agent-memory.md); Angular's
  `ANGULAR_STARTER_REPO_ONLY` list).
- When a starter changes a pattern the CLI mirrors, the CLI follows (CLAUDE.md, "A generated test
  has to RUN": "When the starter changes its test pattern, the template follows").

## Evidence

- `9d0fc1f` (2019-08-13) "Init via gluegun": `src/commands/server/create.ts` with both options.
- `f2e3a1a` (2019-09-29) "Set standard prettier rules": removes the "Templates from local CLI"
  branch from `src/commands/server/create.ts`.
- `55bd4dc` (2023-07-03) "feat: Add fullstack init command".
- `2887295` (2025-12-22) "1.6.2: Add --copy and --link parameters for local template usage".
- `src/extensions/server.ts`: "Both npm and vendor mode clone nest-server-starter as the base."
- CLAUDE.md, "A deployed script runs in a tree without devDependencies".
