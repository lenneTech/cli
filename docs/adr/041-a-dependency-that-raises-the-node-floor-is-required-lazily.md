# ADR-041: A dependency that raises the Node floor is required lazily inside the one command that needs it, so every other command keeps its Node range

**Date:** 2026-11-25 · **Status:** accepted · **Topic:** Dependencies
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

GHSA-6g4c-jm42-jc5r (`@asamuzakjp/css-color` <= 7.0.0 throws on a `color-mix()` nested three levels
deep) reached `lt tools crawl` through jsdom 29, and the crawler lost such pages. The fixed versions
(css-color 7.x, jsdom 30+) need Node `^22.22.2 || ^24.15.0 || >=26`, "while every other runtime
dependency still declares Node 20". gluegun loads every command module on every `lt` run. Fixed on
2026-11-25 with jsdom 31, released in 1.59.0.

## Decision

CLAUDE.md, "A dependency with a higher Node floor is loaded only by the command that needs it":
"**Rule:** a dependency that raises the Node floor goes behind a lazy `require` in the command that
uses it." The crawl command requires the crawler inside `run()`, after `crawlerSupportsNode`
(`src/lib/crawler-node-support.ts`, whose range a test pins to jsdom's `engines`), and exits 1 with
the required range on an older Node.

## Rationale

CLAUDE.md, same section: "An older Node then costs `lt tools crawl` alone, with a clear message."
Commit `058c086`: "every other command keeps its Node range."

## Rejected alternatives

- **Raising the Node floor of the whole CLI** for one command's dependency.
- **Staying on jsdom 29**: the advisory crashed page parsing.

## Consequences

- A dependency major that raises the floor for the whole CLI is held instead: cross-spawn stays on
  7.x because "8.0.0 needs Node >=22.13.0 (the CLI's runtime dependencies still run on Node 20)"
  (`package.json#//overrides`, key "gluegun > cross-spawn").
- `package.json` declares no `engines` field; the Node range is the one the runtime dependencies
  declare, so a raise has to be checked against them.
- The same lazy pattern keeps heavy modules out of every start (`jsonc-parser` in `lt dev vscode`).

## Evidence

- `058c086` (2026-11-25) "fix(crawl): jsdom 31, so a nested color-mix() cannot drop a page
  (GHSA-6g4c-jm42-jc5r)"; `f10d32f` (2026-11-25) "1.59.0: lt tools crawl keeps pages a nested
  color-mix() crashed and needs Node ^22.22.2 || ^24.15.0 || >=26; …".
- `src/lib/crawler-node-support.ts`, `src/commands/tools/crawl.ts`.
- CLAUDE.md, "A dependency with a higher Node floor is loaded only by the command that needs it";
  row "VS Code memory profile" (lazy `jsonc-parser`).
