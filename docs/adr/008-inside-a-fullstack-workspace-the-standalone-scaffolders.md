# ADR-008: Inside a fullstack workspace the standalone scaffolders refuse non-interactive callers and point to lt fullstack add-api / add-app; only --force overrides

**Date:** 2026-05-04 · **Status:** accepted · **Topic:** Scaffolding
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

1.20.0 (2026-05-04) added `lt fullstack add-api` and `lt fullstack add-app`, which complete a
workspace that has only one half. Run inside such a workspace, the standalone scaffolders
(`lt server create`, `lt frontend nuxt`, `lt frontend angular`) would instead create a separate
standalone project next to it, which an AI agent or a CI job would not notice.

## Decision

- Commit `4128ec2`: "Standalone scaffolders (`server create`, `frontend nuxt`, `frontend angular`)
  gain --dry-run, --force, and a workspace gate: refuse loudly when called non-interactively (TTY
  off OR --noConfirm) inside a workspace; suggest the matching add-* command".
- An interactive caller is asked. `--force` bypasses the gate; `--noConfirm --force` produces a
  side-by-side standalone tree silently.
- `lt fullstack init` in a workspace that already has one half delegates to `add-api` / `add-app`.
- One implementation for all three commands: the pure `shouldProceedAsStandalone` and the runner
  `runStandaloneWorkspaceGate` (`src/lib/workspace-integration.ts`); `isNonInteractive` is true for
  `--noConfirm` or a stdin that is not a TTY.

## Rationale

CLAUDE.md, "Incremental fullstack & workspace gate": the scaffolders "refuse non-interactive
callers (KI/CI default — fail loud)"; `isNonInteractive` "catches AI agents that don't pass
`--noConfirm`"; "AI agents should not pass `--force` unless the user explicitly asked for a
side-by-side standalone tree."

## Rejected alternatives

- **Proceeding silently as standalone inside a workspace**: kept only as the explicit
  `--noConfirm --force` override.

## Consequences

- Agents and scripts that scaffold into an existing workspace use the `add-*` commands.
- The gate exits 1 on refusal, so a caller's exit-code check sees it.

## Evidence

- `4128ec2` (2026-05-04) "feat: incremental fullstack workspace + KI-safe standalone gates
  (1.20.0)".
- `src/lib/workspace-integration.ts`: `shouldProceedAsStandalone`, `runStandaloneWorkspaceGate`,
  `isNonInteractive`, `detectWorkspaceLayout`.
- CLAUDE.md, "Incremental fullstack & workspace gate — key touchpoints", "Override mechanism for
  power users".
- `scripts/test-incremental-fullstack.sh`.
