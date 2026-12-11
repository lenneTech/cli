# ADR-024: The CLI and the scripts it generates run on native Windows: no POSIX shell syntax in package scripts, cross-env in generated scripts, binaries resolved without which

**Date:** 2026-09-15 · **Status:** accepted · **Topic:** Platform support
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

The CLI grew up on macOS and Linux. On native Windows, `npm i -g @lenne.tech/cli` failed because the
`postinstall` guard `2>/dev/null || true` is not valid under cmd.exe, which npm uses for scripts
there. 2026-09-15 brought "Native Windows support, milestone 1: portable install, Claude/Codex
lookup, LF checkout, Windows CI"; follow-ups made generated scripts portable (2026-09-18), ran
`lt dev` on native Windows (1.50.0, 2026-09-27) and added a setup script (1.59.1, 2026-11-26).

## Decision

- This repository's `package.json#scripts` contain no `2>/dev/null`, `|| true`, POSIX env prefixes
  or single quotes; a script that must never fail guards itself in code (`bin/postinstall.js`).
  Enforced by `__tests__/package-scripts-portable.test.ts`.
- Scripts the generators write into projects wrap env-carrying commands with `withCrossEnv`
  (`src/lib/cross-env.ts`), declare `cross-env` in `dependencies` (`ensureCrossEnvDependency`, only
  when the project lacks it) and use `|| exit 0`, never `|| true`. Enforced by
  `__tests__/generated-scripts-portable.test.ts`, which reads every `scripts[…] = …` from the AST.
- Binaries are found with `findExecutable` (`src/lib/platform.ts`, PATH plus PATHEXT), never with
  `which`; a tool that may be an npm `.cmd` shim runs through cross-spawn (`spawnCmdSync`,
  `spawnArgs`), never with `shell: true`.
- The CLI starts itself as `process.execPath` plus `bin/lt`, never `lt` from PATH.
- `.gitattributes` keeps text files LF (CRLF only for `*.cmd` / `*.bat`); a Windows CI job asserts
  an LF checkout and stays non-blocking until it is green.

## Rationale

- Why native Windows is supported: not documented in the repository. [inferred] Developers who work
  on Windows machines (a "Windows workshop branch" is named in `83885b2` and CLAUDE.md).
- `shell: true`: "would bring back shell interpretation of arguments" (CLAUDE.md, "Find binaries
  with `findExecutable`").
- `cross-env` in `dependencies`: "Production trees are installed without dev packages … and the
  scripts that run there — `start:prod`, `dp:prod` → `migrate:prod:up` — are the env-carrying
  ones." (CLAUDE.md, "The scripts the CLI WRITES into projects need the same cmd.exe rules").

## Rejected alternatives

- **Shell guards and POSIX env prefixes in scripts**: break under cmd.exe.
- **`shell: true` to run `.cmd` shims**: reintroduces shell interpretation.

## Consequences

- Known gaps are pinned rather than hidden: `migrate:create` stays a POSIX shell function (the guard
  allows exactly the two existing occurrences), `bash scripts/*.sh` entries are a separate gap, and
  the `lt dev` spawn sites are not all migrated to `findExecutable` yet.
- Platform, env and file probes are injectable, so the Windows branch is tested on every host.

## Evidence

- `d68341d` (2026-09-15) "Native Windows support, milestone 1: portable install, Claude/Codex
  lookup, LF checkout, Windows CI (#94)".
- `5a3a3af` (2026-09-18) "fix(windows): write cross-env into generated scripts instead of a POSIX
  env prefix (#102)"; `73a5ef4` (2026-09-27) "1.50.0: lt dev on native Windows, …"; `83885b2`
  (2026-11-26) "1.59.1: … Windows setup script".
- CLAUDE.md, "npm runs package.json scripts through cmd.exe on Windows", "The scripts the CLI
  WRITES into projects need the same cmd.exe rules", "Find binaries with `findExecutable`, spawn
  third-party tools with `spawnCmdSync`".
- `.gitattributes`; `.github/workflows/build.yml` (job `build-windows`); `docs/windows.md`.
