# ADR-020: lt ticket stop drops the ticket's databases by default (--keep-db keeps them), and a derived database name is checked against its expected shape before any drop

**Date:** 2026-07-17 · **Status:** accepted · **Topic:** Local development
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

Every ticket environment ([ADR-014](014-lt-ticket-gives-each-ticket-its-own-git-worktree-with-its.md))
creates databases, and `lt ticket stop` used to keep them. 1.37.0 (2026-07-17) changed the default.

## Decision

- `lt ticket stop` stops the stack, removes the worktree (the branch stays) and drops the ticket's
  databases by default; `--keep-db` keeps them, read by presence
  ([ADR-019](019-a-flag-that-prevents-a-destructive-action-counts-by-its.md)).
- A database name is derived, never observed, so the result is checked before the drop:
  `isTicketScopedDb` and `planTicketDbDrop` refuse anything outside the expected shape, and
  `isReservedTicketId` refuses at `lt ticket start` the ids that would derive the project's own
  databases (`local`, `dev`, `test`, …).
- The fallible step runs before the irreversible one: the worktree is removed first, then the
  database is dropped.
- `dropDatabase` passes the name percent-encoded in the URI path and keeps `--eval` constant; the
  drops are not batched into a built `--eval`.
- SQL databases: only names the server lists are dropped, and never the configured database
  ([ADR-037](037-lt-dev-detects-a-sql-database-from-the-url-the-api-would.md)).

## Rationale

CLAUDE.md, "Derived names for destructive targets need a post-condition": after stop, "the env —
worktree AND registry entry — is gone afterwards, so they are orphans nothing references, lists, or
reuses; keeping them was how machines accumulated hundreds of dead DBs." And: "**Rule:** never let a
derivation aim an irreversible action."

## Rejected alternatives

- **Keeping ticket databases by default** (before 1.37.0).
- **Trusting a derived name**: project database `<x>-local` plus ticket id `local` derives back to
  the developer's main database, and a slug-keyed registry can map `<slug>-<id>` onto a different
  project.

## Consequences

- Data in a ticket database is gone after `lt ticket stop` unless `--keep-db` was given.
- `lt dev prune` and the `lt dev up` sweep clean up orphans under the same guards.
- The `dropDatabase` call shape is what keeps an arbitrary name un-injectable.

## Evidence

- `6d776c3` (2026-07-17) "1.37.0: Overhaul ticket teardown to clean up orphaned databases
  (drop-by-default + --keep-db, auto-prune on dev up) …".
- CLAUDE.md, "Derived names for destructive targets need a post-condition".
- `docs/commands.md`, "`lt ticket stop`"; `src/lib/dev-ticket.ts`, `src/lib/dev-prune.ts`.
