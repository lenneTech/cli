# ADR-009: lt dev runs every local stack behind Caddy on stable per-project .localhost HTTPS URLs, with opaque internal ports and its own database and environment

**Date:** 2026-05-10 · **Status:** accepted · **Topic:** Local development
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

lt projects started on fixed ports (API 3000, App 3001), so two projects could not run at the same
time without editing configuration. 1.21.0 (2026-05-10) registered projects in a central port
registry; the same day 1.22.0 introduced `lt dev`, "URL-first parallel project orchestration via
Caddy, deprecating lt local and lt ports".

## Decision

- CLAUDE.md, "Local dev orchestration (`lt dev`)": "**URL-first**: every project gets stable HTTPS
  URLs (`<slug>.localhost`, `api.<slug>.localhost`) served by Caddy, which proxies to opaque
  internal ports. Developers and Claude Code never see the internal ports."
- One Caddy site block per project (`# >>> lt-dev:<slug> >>>`), a central registry
  (`~/.lenneTech/projects.json`) and a per-project session (`<root>/.lt-dev/state.json`).
- `src/lib/dev-env.ts` is the single source of the injected environment: "**Always URLs, never bare
  ports.**" `NUXT_PUBLIC_API_PROXY=false`.
- Every stack is isolated from every other (CLAUDE.md, "Cross-wiring protection"): the API gets
  `APP_URL` so Better Auth trusts only its own App, the App gets `BASE_URL` so it talks only to its
  own API, the Mongo URI is namespaced per database, and session cookies are keyed per slug.
- External tools (Playwright, IDEs) read the same values from the `.lt-dev/.env` bridge.

## Rationale

- CLAUDE.md: "Run multiple lt projects in parallel without port collisions or cross-wiring."
- "`NUXT_PUBLIC_API_PROXY=false` because Caddy + cookie-domain make vite-proxy obsolete."

## Rejected alternatives

- **`lt local` and `lt ports`** (port registry, 1.21.0): deprecated by 1.22.0.
- **Fixed ports per project**: what `autoPatch` rewrites in `config.env.ts`, `nuxt.config.ts` and
  `playwright.config.ts`; left only as the fallback `pnpm run start`
  ([ADR-040](040-lt-dev-up-is-the-way-to-run-a-project-on-macos-linux-and.md)).

## Consequences

- Each machine needs Caddy and its local CA (`lt dev install`,
  [ADR-010](010-lt-dev-runs-caddy-as-its-own-per-user-service-launchagent.md)).
- The slug (`dev-identity.ts#projectSlug`) is the single identity behind URLs, database names,
  registry keys and ticket stacks.
- A new injected key has to reach every enumeration of it (CLAUDE.md lists six: the `dev-env.ts`
  header, the touchpoint row, the cross-wiring paragraph, the env bridge, the CLAUDE.md URL block,
  `docs/commands.md`).
- The internal ports are not an entry point
  ([ADR-027](027-lt-dev-stacks-answer-this-machine-only-every-caddy-site.md)).

## Evidence

- `f7d205e` (2026-05-10) "1.21.0: register projects in central port registry to run multiple lt
  projects without collisions".
- `e183b40` (2026-05-10) "1.22.0: Introduce lt dev: URL-first parallel project orchestration via
  Caddy, deprecating lt local and lt ports".
- CLAUDE.md, "Local dev orchestration (`lt dev`) — key touchpoints" (rows "ENV builder", "Caddy
  integration", "Registry + session state", "ENV bridge for external tools"), "Cross-wiring
  protection".
- `src/lib/dev-env.ts`, `src/lib/caddy.ts`, `src/lib/dev-state.ts`, `src/lib/dev-identity.ts`.
