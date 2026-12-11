# ADR-013: lt dev test runs the E2E suite against an isolated second stack with its own URLs, ports, database and build output, never against the dev stack

**Date:** 2026-06-06 · **Status:** accepted · **Topic:** Local development
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

Playwright suites of lt projects ran against whatever was running, usually the developer's own dev
stack and its data. 1.27.0 (2026-06-06) gave `lt dev test` a stack of its own, with optional
sharding.

## Decision

`lt dev test` (App mode, the default) boots a second stack next to the dev stack
(`bringUpTestSession`, `src/lib/dev-test-session.ts`), runs `pnpm run test:e2e` against it and
tears it down (`--keep` leaves it up, `lt dev test down` removes it):

- own URLs `<slug>-test.localhost` / `api.<slug>-test.localhost`, own port band from 4500, own Caddy
  block `lt-dev:<slug>-test`, own database `<…>-test`, own session file `state.test.json`, own env
  bridge `.lt-dev/.env.test`, own logs, own Nuxt build dir `.nuxt-test` and Nitro output
  `.output-test`;
- the API runs **compiled** (`node dist/src/main.js`), **migrated first** with the API's own
  environment, and seeded only by `seed:test`
  ([ADR-043](043-lt-dev-test-seeds-the-test-database-only-through-the-api-s.md));
- sharded runs pass no `--reporter`, so a project's release-gate reporters stay active;
- `--api` instead runs the API's own E2E suite, which is already database-isolated.

## Rationale

CLAUDE.md, "Test session" row: "Playwright never touches developer data, and the dev stack keeps
running while tests run." The API runs compiled "for ts-node stability across long suites" and is
migrated because "the test DB outlives every run" (DEV-3289). The `-test` database suffix "matches
the TestHelper guard pattern `(-local|-ci|-e2e|-test)$`". Separate build dirs because Nuxt locks
its build directory and "a shared `.nuxt` aborts the second command" (DEV-2715, DEV-2724).

## Rejected alternatives

- **E2E against the dev stack**: the state before 1.27.0.
- **Starting the compiled API without its migrations** (until 2026-09-21): the test database fell
  behind every migration (CLAUDE.md, "Starting the compiled API skips what the `start` script
  chains").
- **A CLI `--reporter` per shard**: replaced the project's reporter list and let a skipped spec pass
  (DEV-2676).

## Consequences

- The test database is never dropped by the CLI, so every run migrates it, and seed scripts must be
  repeatable.
- `NUXT_BUILD_DIR` / `NITRO_OUTPUT_DIR` are not framework-native: the project's `nuxt.config.ts`
  has to forward them (nuxt-base-starter does), otherwise the isolation is lost and the CLI falls
  back to `.output/`.
- A new build dir name has to be learned by `GENERATED_PATHS`, the project's `.gitignore` and the
  VS Code memory profile.
- The built Nitro server reads no `.env`, so values a project keeps there are injected into the
  spawn (CLAUDE.md, "The built Nitro server reads no `.env`").

## Evidence

- `86bc418` (2026-06-06) "1.27.0: isolated parallel test stack for `lt dev test` with optional
  sharding".
- `d9cedba` (2026-07-24) "1.41.3: keep project release-gate reporters under lt dev test --shard
  (DEV-2676)"; `c39b01d` (2026-07-31) "1.42.0: … isolate the test build dirs"; `148c1ff`
  (2026-09-21) "Migrate the lt dev test DB before the compiled API starts …".
- CLAUDE.md, rows "Test session (isolated parallel stack)" and "One-shot isolated test wrapper";
  lifecycle item 8; "Nuxt's lock is on the BUILD DIR"; "A CLI `--reporter` REPLACES
  playwright.config.ts's reporter list".
