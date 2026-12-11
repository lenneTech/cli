# ADR-037: lt dev detects a SQL database from the URL the API would use, never from a driver dependency, and gives each stack its own database on the local server

**Date:** 2026-11-04 · **Status:** accepted · **Topic:** Local development
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

`lt dev` gave every stack its own MongoDB database and nothing for an API on PostgreSQL, MySQL or
MariaDB (nest-server 12.1+): dev, test, shard and ticket stacks all ran against the one database the
configuration named. 1.54.0 (2026-11-04) added SQL support; 1.61.2 (2026-11-30) completed it for
nest-server-starter's PostgreSQL variant.

## Decision

- Detection reads the URL the API would use, in the API's own precedence: shell → the API's `.env` →
  the `database` literal in `config.env.ts`, read from the AST; plus the starter's
  `PROJECT_SQL_ENGINE` / `LOCAL_POSTGRES` contract. A `pg` or `mysql2` dependency is never a signal.
- Every stack gets its own database (`<base>-<id>` for tickets, `<base>-test(-<n>)` for tests),
  created on the local server as the owner role, with the application role granted; the base dev
  stack keeps the configured database.
- CLAUDE.md: "**One local PostgreSQL server per machine, one database per stack**
  ([the maintainer's] decision, 2026-11-30), as with the local mongod on 27017".
- Local servers only, judged by the host the driver connects to. A remote URL keeps `lt dev up` on
  the configured database with a warning and makes `lt dev test` refuse.
- The configured database is never removed; names longer than 63 characters are refused; an API on
  SQL alone gets no `NSC__MONGOOSE__URI`; the SQL URLs stay out of the `.lt-dev/.env` bridge.

## Rationale

- Dependency is not a signal (CLAUDE.md, "A SQL database has to be created, not just named"): a
  project can depend on `pg` for something else and run nest-server on MongoDB; "exporting
  `NSC__DATABASE__URL` there would move its framework models onto SQL."
- "Unlike MongoDB, a SQL server does not create a database on first use", so `lt dev` creates it.
- Local only: "an E2E suite against the developer's data is what the test stack exists to prevent."
- No SQL URLs in the bridge: "they carry the project's passwords, and no external runner needs them
  yet."

## Rejected alternatives

- **Detecting SQL from a driver dependency**.
- **Judging locality by the URL authority alone**: `pg` lets `?host=` / `?hostaddr=` or `PGHOST`
  override it; the first version would have dropped databases on a team server.

## Consequences

- A ticket worktree has no `.env`, so the main checkout's API `.env` is read
  (`mainCheckoutApiDir`).
- A non-base stack without an owner URL is reported (`sqlProblem`), because nest-server creates no
  tables from `database.url` alone.
- Every place that prints a database shows the SQL URL; the registry stores credential-free
  `dbUrls`.

## Evidence

- `03e0d71` (2026-11-04) "1.54.0: lt dev gives projects on PostgreSQL, MySQL and MariaDB their own
  database per stack".
- `30294dd` (2026-11-30) "1.61.2: …" (starter database names in `docker-compose.yml`).
- `src/lib/dev-sql.ts`, `src/templates/dev-sql/runner.cjs`, `src/lib/starter-db-names.ts`;
  `__tests__/dev-sql-e2e.manual.ts`.
- CLAUDE.md, "A SQL database has to be created, not just named, and `pg` in the dependencies is not
  SQL"; row "SQL databases (nest-server 12.1+)".
