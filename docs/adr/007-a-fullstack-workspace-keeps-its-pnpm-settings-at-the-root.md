# ADR-007: A fullstack workspace keeps its pnpm settings at the root: sub-project settings are hoisted, conflicts are reported, and an allowBuilds deny wins

**Date:** 2026-04-18 · **Status:** accepted · **Topic:** Monorepo layout
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

A fullstack workspace joins nest-server-starter and nuxt-base-starter (or ng-base-starter), and each
starter carries pnpm settings: `overrides`, `allowBuilds`, `auditConfig`, `peerDependencyRules`,
`patchedDependencies`, `minimumReleaseAge*`. 1.12.0 (2026-04-18) began hoisting them to the
workspace root. 1.33.0 (2026-06-23) moved the destination to the root `pnpm-workspace.yaml`,
"since pnpm 11 silently ignores package.json#pnpm". 1.45.0 (2026-09-01) started reporting
conflicts the merge would otherwise decide silently.

## Decision

- `finalizeWorkspaceRoot` (`src/lib/workspace-integration.ts`), called by `lt fullstack init`,
  `add-api` and `add-app`, hoists the pnpm settings and the `packageManager` pin to the workspace
  root, drops nested lockfiles and guarantees a root `.dockerignore`.
- `hoistWorkspacePnpmConfig` (`src/lib/hoist-workspace-pnpm-config.ts`) merges every field listed in
  `WORKSPACE_SCOPED_PNPM_FIELDS` by its merge class (flat object, array union, nested-array union)
  and then removes the sub-project's settings-only file. Comments above entries are carried along.
- Disagreements on object fields (`overrides`, `allowBuilds`, `patchedDependencies`) come back as
  `{ conflicts }`, which callers "MUST surface via `reportWorkspaceConflicts`". For `allowBuilds` a
  deny wins (`applyDenyWins`).

## Rationale

- 1.33.0 commit subject: "since pnpm 11 silently ignores package.json#pnpm". [inferred] Settings
  left in a sub-project of a pnpm workspace do not apply.
- Conflicts (CLAUDE.md, "Hoisting is destructive, so conflict detection only sees ONE run"): "the
  merge is last-writer-wins by iteration order, so without this the generated workspace carries one
  value with no record that the other existed."
- Deny wins: `allowBuilds` "decides which packages may run a postinstall script, so last-writer-wins
  would resolve a disagreement in favour of EXECUTING code another sub-project refused."

## Rejected alternatives

- **Silent last-writer-wins merge** (before 1.45.0): replaced by conflict reports and deny-wins.

## Consequences

- Hoisting deletes the source file, so a field missing from `WORKSPACE_SCOPED_PNPM_FIELDS` is
  destroyed, not ignored (`auditConfig`, `peerDependencyRules` and `patchedDependencies` each broke
  generated projects that way). CLAUDE.md: "When adding a pnpm workspace setting anywhere in the
  stack, add it here too and pick the right merge class".
- Hoisting `auditConfig` widens its effect from one package to the whole workspace;
  `annotateAuditConfig` says so in the YAML.
- Patches move to `<root>/patches/` (`relocatePatches`), because pnpm resolves them from the root.
- A `pnpm-workspace.yaml` without `packages:` is a settings file, not a workspace marker (CLAUDE.md,
  "A `pnpm-workspace.yaml` is NOT a workspace marker by itself").

## Evidence

- `3bd0521` (2026-04-18) "1.12.0: … workspace pnpm hoist …".
- `d010e0e` (2026-06-23) "1.33.0: … fix pnpm-11 workspace config hoisting — destination is now
  pnpm-workspace.yaml incl. minimumReleaseAgeExclude/allowBuilds, since pnpm 11 silently ignores
  package.json#pnpm".
- `ea51fa3` (2026-09-01) "1.45.0: report the workspace pnpm conflicts the merge would otherwise
  decide silently, and keep a denied build …".
- CLAUDE.md, "Hoisting a settings-only `pnpm-workspace.yaml` DELETES it", "Hoisting is
  destructive, so conflict detection only sees ONE run", key touchpoints row "Workspace-root
  normalisation".
