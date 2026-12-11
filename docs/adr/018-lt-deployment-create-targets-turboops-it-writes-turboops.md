# ADR-018: lt deployment create targets TurboOps: it writes .turboops.json and a setup checklist and generates no Docker Swarm or pipeline files

**Date:** 2026-07-12 · **Status:** accepted · **Topic:** Deployment
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

Until 1.35.0 `lt deployment create` generated Docker Swarm deployment files and CI configuration,
driven by the config keys `commands.deployment.gitHub`, `gitLab`, `prodRunner` and `testRunner`.
1.35.0 (2026-07-12) switched to TurboOps.

## Decision

- `lt deployment create` writes the TurboOps deployment config `.turboops.json` in the workspace
  root (merged with an existing one, so hand-added keys survive) and prints the one-time TurboOps
  setup checklist: project, stages, CI/CD variables, DNS, stage environment variables.
- It generates nothing else: the Dockerfiles, `docker-compose.yml` and the CI pipeline ship with the
  lt-monorepo template.
- Both frontends read their URLs from the stage environment at run time (`NUXT_*`, `NG_*`), so
  nothing is patched into the project.
- The checklist spells the MongoDB host out per stage as `<project>-<stage>_mongo`, never the bare
  service name `mongo`.
- The old config keys were removed; `lt config validate` reports them as unknown.

## Rationale

- `docs/commands.md`, "`lt deployment create`": the deployment files "already ship with the
  lt-monorepo template, so nothing else is generated"; runtime URLs mean "nothing is patched into
  the project and one image per branch serves every stage".
- Stack-prefixed host: "TurboOps deploys every stack onto a shared overlay network, where the bare
  service name is an alias that *every* stack's `mongo` answers to. The connection then lands on a
  foreign project's database" (DEV-2140).
- Why TurboOps replaced the Swarm generator: not documented beyond the release subject.

## Rejected alternatives

- **The Docker Swarm generator** with its `gitHub` / `gitLab` / `prodRunner` / `testRunner` keys:
  removed in 1.35.0.
- **Patching an Angular app's `environment.*.ts` per stage**: removed in 1.57.0
  ([ADR-039](039-angular-ng-base-starter-with-lenne-tech-ng-base-is-a-first.md)).

## Consequences

- Deployment files are maintained in lt-monorepo, not here.
- The deployment runs MongoDB only, and an API on SQL is refused
  ([ADR-044](044-lt-deployment-create-refuses-an-api-on-sql-the-turboops.md)).
- On the shared overlay network the database credentials are the actual boundary: "The prefix fixes
  **which** database you reach, not **who** may reach it."

## Evidence

- `7101623` (2026-07-12) "1.35.0: Switch deployment from Docker-Swarm generation to TurboOps config
  and drop the gitHub/gitLab/prodRunner/testRunner keys, …".
- `docs/commands.md`, "`lt deployment create`" (incl. "Upgrading from the Docker-Swarm generator"
  and "Database host: always stack-prefixed, never bare `mongo`").
- `src/commands/deployment/create.ts`, `src/lib/turboops-config.ts`.
- CLAUDE.md, "A bare Docker service name is a Swarm alias — never use it as a DB host".
