# ADR-044: lt deployment create refuses an API on SQL; the TurboOps deployment runs MongoDB only

**Date:** 2026-11-30 · **Status:** accepted · **Topic:** Deployment
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

`lt dev` handles APIs on SQL since 1.54.0
([ADR-037](037-lt-dev-detects-a-sql-database-from-the-url-the-api-would.md)). The TurboOps
deployment `lt deployment create` sets up
([ADR-018](018-lt-deployment-create-targets-turboops-it-writes-turboops.md)) runs MongoDB, and its
checklist would have told a SQL project to set `NSC__MONGOOSE__URI`. 1.61.2 (2026-11-30).

## Decision

- CLAUDE.md: "**`lt deployment create` refuses an API on SQL** ([the maintainer's] decision,
  2026-11-30): the TurboOps deployment stays MongoDB only."
- `deployedSqlReason` reads `config.env.ts` only (`PROJECT_SQL_ENGINE`, or a SQL URL outside the
  `local` block); the shell and `.env` change local runs, not a deployment. The command exits 1
  before writing anything.

## Rationale

CLAUDE.md, same paragraph: "`docker stack` rejects Compose profiles, TurboOps sends only the compose
file (the starter's roles script cannot be mounted), and no existing project deploys the PostgreSQL
variant there. The MongoDB checklist would have told such a project to set `NSC__MONGOOSE__URI`,
which connects a MongoDB it does not use, while the API refuses to start without both SQL URLs and a
file store."

## Rejected alternatives

- **A SQL deployment through the TurboOps setup**: the compose-based deployment cannot create the
  owner and application roles.
- **Printing the MongoDB checklist for a SQL project**: misleading.

## Consequences

- An API on SQL needs a platform that provides both roles (`NSC__DATABASE__OWNER_URL`,
  `NSC__DATABASE__URL`) and a file store (`NSC__FILE__STORAGE` or `NSC__S3__BUCKET`)
  (`docs/commands.md`, "**MongoDB only.**").
- Supporting SQL here later is a change of this decision.

## Evidence

- `30294dd` (2026-11-30) "1.61.2: … lt deployment create refuses an API on SQL, …".
- CLAUDE.md, "A SQL database has to be created, not just named" (paragraph on
  `lt deployment create`); `docs/commands.md`, "`lt deployment create`".
- `src/commands/deployment/create.ts`.
