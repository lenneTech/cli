# ADR-014: lt ticket gives each ticket its own git worktree with its own URLs, ports and database, named after the base project's slug

**Date:** 2026-06-06 · **Status:** accepted · **Topic:** Local development
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

Working on several tickets at once, by developers or by agents, meant sharing one checkout, one
branch, one set of ports and one database. 1.28.0 (2026-06-06) added `lt ticket`: "fully isolated
parallel dev environments per ticket (worktree + own URLs/ports/DB)".

## Decision

- `lt ticket start <name>` creates a git worktree and a branch (`feat/<name>` by default) and boots
  an isolated `lt dev` stack for it (`docs/commands.md`, "`lt ticket start`": "Create a ticket
  environment: worktree + branch + isolated stack.").
- The ticket's identity is `<slug>-<id>`, derived from the base project's slug, which
  `projectSlug` resolves through the main git worktree, so a linked worktree never double-suffixes
  (CLAUDE.md, "`projectSlug` ignores unmodified template names + is worktree-aware"). The ticket
  database is `<base>-<id>`; ids that would derive the project's own databases (`local`, `dev`,
  `test`, …) are refused.
- The base ref is resolved, never assumed: an explicit `--base`, else `origin/dev` →
  `origin/develop` → the remote HEAD → `origin/main` → `origin/master` → the same names as local
  branches; without a match the command asks, and a non-interactive caller gets an error pointing
  at `--base`.
- Ticket URLs reach Claude through the lt-dev plugin hook and the `.lt-dev/ticket` marker, never
  through the committed `CLAUDE.md`.
- `lt ticket stop` removes the worktree and keeps the branch; what happens to the databases is
  [ADR-020](020-lt-ticket-stop-drops-the-ticket-s-databases-by-default-keep.md).

## Rationale

- Commit subject of 1.28.0, quoted above. [inferred] Parallel work on one machine without sharing a
  branch, a port or data.
- Base ref (CLAUDE.md, "The base branch is not called `dev` everywhere"): a hard-coded `origin/dev`
  "died with `fatal: invalid reference: origin/dev` in every repo that names its integration branch
  differently".
- CLAUDE.md, "`lt dev up` self-heals legacy ports": "the committed CLAUDE.md must not carry
  per-ticket URLs".

## Rejected alternatives

- **A hard-coded `origin/dev` base** (until 1.36.0, 2026-07-13).

## Consequences

- A worktree has no `.env` (git checks out no ignored file), so values a project keeps there are
  read from the main checkout where needed
  ([ADR-037](037-lt-dev-detects-a-sql-database-from-the-url-the-api-would.md)).
- Config files `lt dev` patches in a worktree are uncommitted changes; `lt ticket stop` discards
  them only when they are a pristine lt-dev patch of `HEAD`, never on top of developer edits.

## Evidence

- `8827a89` (2026-06-06) "1.28.0: lt ticket — fully isolated parallel dev environments per ticket
  (worktree + own URLs/ports/DB)".
- `554b54d` (2026-07-13) "1.36.0: make `lt ticket start` work in repos whose integration branch is
  develop/main …"; `6a17413` (2026-06-16) "1.32.0: lt dev/ticket: auto-establish all prerequisites
  …".
- `src/lib/dev-ticket.ts` (`resolveBaseRef`, `isReservedTicketId`), `src/lib/dev-identity.ts`
  (`projectSlug`, `buildTicketIdentity`).
- `docs/commands.md`, "`lt ticket start`", "`lt ticket stop`".
