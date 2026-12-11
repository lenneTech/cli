# ADR-045: A git worktree without a ticket gets an lt dev stack of its own, named wt-<folder>, and lt dev prune removes it with its databases

**Date:** 2026-12-11 · **Status:** accepted · **Topic:** Local development
**Origin:** DEV-4564, decided by the maintainer on 2026-12-11

## Context

Claude Code keeps worktrees under `.claude/worktrees/<name>`, inside the checkout; other tools and
`git worktree add` put them elsewhere. Without a `.lt-dev/ticket` marker such a worktree resolved to
the main checkout's identity: same slug, registry entry, Caddy block and database. `lt dev up` there
either aborted (`detectSlugConflict`, main stack running) or took the main checkout's entry over and
wrote into the developer's dev database. The review of cli #129 (DEV-3153) found it; #129 only
stopped `lt dev test` from killing a stack kept in such a worktree (`nestedCheckout`).

## Decision

- `resolveDevIdentity` (`src/lib/dev-ticket.ts`) resolves, in this order: `--ticket`, the
  `.lt-dev/ticket` marker, a linked git worktree without marker, the plain identity. A linked
  worktree gets the id `wt-<folder>` (`deriveWorktreeId`: slugified; longer than 24 characters, or
  ending in `-test`, `-test-<n>`, `-local` or `-dev` → shortened plus `h` and a 6-digit hash) and
  runs through the ticket path: `<slug>-wt-<folder>.localhost`, database `<base>-wt-<folder>`, own
  registry entry and Caddy block. The endings are hashed because a test stack appends `-test`, a
  shard `-test-<n>`, and `deriveTestDbName` strips `-local` / `-dev`: folder `login-test` would
  otherwise be the test stack of folder `login`. The hash starts with a letter, so no id reads like
  a shard. A bare `wt` is reserved as a ticket id as well.
- Every linked worktree counts, not only `.claude/worktrees/`. Worktrees of a bare repository keep
  the plain identity (`linkedWorktreeName`).
- Nothing is written to mark such a worktree; git decides on every call (`detectLinkedWorktree`).
- `wt-` is reserved: `lt ticket start` refuses ticket ids that start with it (`isReservedTicketId`).
- `lt dev up` and `lt dev test` mark the stack's registry entry `worktree: true`; the test teardown
  leaves such a record behind when the worktree has none (`worktreeRecordAfterTest`), so a worktree
  that only ran `lt dev test` is found too. Once the folder is gone AND git no longer lists the
  worktree (`listLiveWorktreeIds`: `git worktree remove`, or `git worktree prune` after deleting the
  folder), `lt dev prune` and the `lt dev up` auto-prune drop the databases the entry's id scopes
  (`planWorktreeStackSweep`), and only then remove the entry and its Caddy block
  (`removeWorktreeStackRecords`). A missing folder alone is no proof: with a renamed main checkout
  or an unmounted volume the recorded path is gone while git still lists the worktree. Without a
  worktree listing nothing is swept. `planRegistryPrune` leaves these entries alone.

## Rationale

- Scope (maintainer's answer to F1 of DEV-4564): every linked worktree without a ticket marker,
  because sharing addresses and database is the same problem for every worktree, and none of them
  could run next to the main checkout before.
- Name (F2): the `wt-` prefix keeps worktree stacks apart from ticket stacks; a bare folder name
  could equal a ticket id (`2200`).
- Cleanup (F3): a worktree stack is throwaway; without the sweep every agent run would leave a
  database behind. The record goes only after its databases, because it is their only record:
  the orphan sweep finds ticket databases through `feat/*` branches, which a Claude worktree does
  not have.
- Marker wins: `lt ticket` worktrees are linked worktrees too and must keep their identity.
- Bare repositories: they have no main checkout; a suffix would move the developer's everyday
  checkout onto an empty database.

## Rejected alternatives

- **Only `.claude/worktrees/<name>`**: other worktrees would keep sharing the main checkout's stack.
- **The folder name without prefix**: collides with ticket ids.
- **Writing a `.lt-dev/ticket` marker into the worktree**: `lt ticket list` and `lt ticket stop`
  would then treat a Claude worktree as a ticket and could remove it.
- **Removing dead worktree entries like any dead entry, databases left alone**: every agent run
  would leave a database nobody can find again.
- **A shape-based sweep over `<base>-wt-*` database names**: a sibling project sharing the prefix
  would lose data; the sweep is record-based like the ticket sweep.

## Consequences

- A worktree stack starts with an empty database, like a ticket stack; a project on SQL gets its
  own SQL database for it.
- The `CLAUDE.md` URL block is not written in such a worktree, so its URLs never reach a commit.
- When anything about a dead stack is uncertain (no database listing, a failed or declined drop, a
  name a live entry or `keptDbs` protects, a registered sibling's base), its record stays for a
  later run.
- Worktree entries of another project are swept only from that project.

## Evidence

- DEV-4564, decisions comment and questions document of 2026-12-11 (F1–F3 answered by the
  maintainer).
- `src/lib/dev-ticket.ts` (`resolveDevIdentity`, `deriveWorktreeId`, `detectLinkedWorktree`,
  `linkedWorktreeName`, `isReservedTicketId`), `src/lib/dev-prune.ts` (`planWorktreeStackSweep`,
  `removeWorktreeStackRecords`, `planRegistryPrune`), `src/lib/dev-state.ts`
  (`ProjectsRegistryEntry.worktree`).
- `__tests__/dev-worktree-stack.test.ts`.
- Related: [ADR-014](014-lt-ticket-gives-each-ticket-its-own-git-worktree-with-its.md),
  [ADR-020](020-lt-ticket-stop-drops-the-ticket-s-databases-by-default-keep.md).
