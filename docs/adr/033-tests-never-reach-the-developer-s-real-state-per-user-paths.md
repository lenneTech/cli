# ADR-033: Tests never reach the developer's real state: per-user paths and the Caddy admin address are redirected before any import, and git tests run in throwaway repositories

**Date:** 2026-11-03 · **Status:** accepted · **Topic:** Testing
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

Three incidents shaped this. 2026-09-15: `git-commands.test.ts` ran `lt git update` inside this
checkout and started a real rebase. 2026-11-03: the first full vitest run "wrote test fixtures into
the developer's real `~/.lenneTech/projects.json` and `~/.lenneTech/Caddyfile`", because env set
between imports came too late under ES module order. 2026-11-05 (DEV-4005): a red TDD run called the
real `reloadCaddy()` with the suite's temp Caddyfile, and "every `lt dev` stack on the machine lost
its route for ten minutes".

## Decision

- `__tests__/support/isolate-user-state.setup.ts` is the first setup file. Before any import it
  points every per-user path the CLI knows at a temp dir (registry, Caddyfile, session salt,
  `LT_CONFIG_DIR`, permission ledger, marketplace config, `CLAUDE_CONFIG_DIR`), the Caddy admin
  address at a dead port (`LT_DEV_CADDY_ADMIN=127.0.0.1:1`), the check-wrapper source at a path that
  does not exist, and the WSL host detection to `none`.
- `__tests__/test-isolation.test.ts` fails when a module resolves one of those paths outside temp.
- "A test that runs a mutating git command gets its own repository": `createFixture()` builds a bare
  origin plus clones in the OS tmpdir, with the hook git variables stripped.
- The integration scripts export `LT_DEV_REGISTRY_PATH` into their work dir.
- CLAUDE.md: "a new destructive integration (an admin API, a daemon, a database) gets its isolation
  in `isolate-user-state.setup.ts` BEFORE its first test, not after the first incident."

## Rationale

The incidents above. CLAUDE.md, "A red TDD run executes the real side effect your fake was meant to
replace": "A test that injects a fake for a destructive call is only safe once the code takes the
injection, so the environment has to make the real call harmless as well".

## Rejected alternatives

- **Setting env vars between imports in each suite**: too late under ES module order.
- **Relying on injected fakes alone**: a red run hits the real side effect.
- **Running git tests against the checkout they start from**: network dependence and real rebases.

## Consequences

- A new per-user file gets its override in the setup before its first test.
- Before the first run of a new suite that writes state, checksum the real files it could reach and
  compare afterwards.
- No test reaches the network for the check wrapper; the real release is covered by a manual suite.

## Evidence

- `610af12` (2026-09-15) "test(git): run git-commands against a throwaway clone, never this checkout
  (#100)".
- `d579610` (2026-11-03) "1.53.0: … Tests run on vitest 5 with every per-user state path redirected
  to a temp dir"; `9803406` (2026-11-05) (Caddy admin address in the test setup).
- `__tests__/support/isolate-user-state.setup.ts`, `__tests__/test-isolation.test.ts`,
  `vitest.config.mts` (`setupFiles`, "Isolation FIRST").
- CLAUDE.md, "jest → vitest, and ESLint without import-x", "A red TDD run executes the real side
  effect your fake was meant to replace", "`git-commands.test.ts` runs in a throwaway clone".
