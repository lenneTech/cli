# ADR-025: External programs run with argument lists (execArgs, spawnArgs), never with values interpolated into a shell string

**Date:** 2026-10-19 · **Status:** accepted · **Topic:** Security
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

gluegun's `system.run` hands its string to `child_process.exec`, i.e. a shell. Branch names, remote
URLs, project paths and commit messages were interpolated into such strings, coming from CLI flags
and from `lt.config.*` files. CLAUDE.md, "Never interpolate a value into `system.run`": "a remote
branch `feature/x;touch${IFS}PWNED` ran `touch` on `lt git get feature/x`. An audit found ~25 such
sites". 1.9.5 (2026-03-22) had hardened command execution once; 1.51.0 (2026-10-19) introduced
`execArgs`, and 1.51.1 to 1.51.3 closed the remaining sites.

## Decision

CLAUDE.md, same section:

- "Run programs with `execArgs(cmd, args, { cwd })` (`src/lib/exec-args.ts`, `execFile`, no
  shell). Keep `system.run` only for a CONSTANT command string, and pass a directory as `{ cwd }`,
  never as `cd ${dir} &&`." Use `--` before positional URLs and paths where git accepts it.
- A program that may be an npm `.cmd` shim runs through `spawnArgs` (cross-spawn); values from
  flags or config pass `hasCmdShimHazard` first.
- A ref passed to git goes through `safeRef` (no leading `-`, no whitespace, trimmed, stringified);
  a path segment through `isSafePathSegment`, an output path through `isPathInside`
  (`src/lib/safe-paths.ts`).
- Direct `child_process.exec` calls follow the same rule (the mongodb commands use `execFile` with
  argument lists, and a collection name reaches `--eval` as a JSON string literal).

## Rationale

CLAUDE.md, same section: values come "from CLI flags (an AI agent under a global `lt …` permission
rule supplies those) and from `lt.config.*` files, which are read from every parent directory, so a
cloned repository can supply them. Git allows `;`, `|`, `$` and backticks in ref names, so even a
name read back from git output is not safe". And: "`safeRef` does NOT make a value shell-safe …;
only the argument list does."

## Rejected alternatives

- **Validating or escaping values for a shell**: git accepts shell metacharacters in ref names, so
  no validator closes the class.
- **`shell: true`** for shims ([ADR-024](024-the-cli-and-the-scripts-it-generates-run-on-native-windows.md)).

## Consequences

- Shell strings that remain are deliberate: the scaffolders' `cd ${projectDir} && git init …`
  (`projectDir` is kebab-case, `[a-z0-9-]` only) and constant package-manager commands.
- Claiming the class closed requires the audit CLAUDE.md describes (every file importing
  `child_process`, every `exec`/`execSync`/`execAsync` with an interpolated or assembled command); a
  search for `run(` alone missed sites before.

## Evidence

- `e752eff` (2026-03-22) "1.9.5: Harden command execution against injection, …".
- `3763719` (2026-10-19) "1.51.0: … no shell for branch names, URLs and config values, …";
  `dda977a` (2026-10-19) "1.51.1: … branch-name regression tests run without a shell"; `f6e51c9`
  (2026-10-19) "1.51.3: lt mongodb collection-export and s3-restore pass URIs, names and backup
  folders to the database tools …".
- `src/lib/exec-args.ts`, `src/lib/safe-paths.ts`.
- CLAUDE.md, "Never interpolate a value into `system.run` — use `execArgs`".
