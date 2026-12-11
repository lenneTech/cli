# ADR-042: Generated projects and the Windows setup use the pnpm major lt-monorepo pins (pnpm 11); pnpm 12 is not adopted while Smart App Control blocks its native binaries

**Date:** 2026-11-26 · **Status:** accepted · **Topic:** Toolchain
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

lt-monorepo pins pnpm 11 in `packageManager`. On Windows, pnpm 12 "is a native binary that
downloads the pinned version as another native binary, which Smart App Control blocked (DEV-3320,
CodeIntegrity event 3033)". The Windows setup work was ported on 2026-11-25 from a separate branch
and released in 1.59.1 (2026-11-26).

## Decision

CLAUDE.md, "Windows setup and the pnpm major travel together":

- "`PNPM_MAJOR` (`src/lib/toolchain-preflight.ts`) is the pnpm major lt-monorepo pins in
  `packageManager`, and the script installs the same one; raise all three together."
- `scripts/windows/setup.ps1` sets up a Windows machine from zero, and `docs/windows.md` documents
  the same steps by hand; both change together.
- `lt fullstack init` names a missing git or pnpm before its first prompt; `lt doctor` checks pnpm
  and warns on Windows when it is not pnpm 11.

## Rationale

CLAUDE.md, same section: "pnpm 11 from npm runs in the signed `node.exe`", while pnpm 12's native
binaries were blocked.

## Rejected alternatives

- **pnpm 12 on Windows**: blocked by Smart App Control.

## Consequences

- Raising the pnpm major means changing lt-monorepo's pin, `PNPM_MAJOR` and the setup script in
  step, and checking Windows first.
- `__tests__/windows-setup-script.test.ts` pins the shared facts (winget ids, `core.autocrlf input`,
  pnpm 11, the quoted package name) and the script's constraints (ASCII only, no `exit`, PowerShell
  5.1 syntax).

## Evidence

- `83885b2` (2026-11-26) "1.59.1: … names a missing pnpm up front; lt doctor checks pnpm and the git
  identity; Windows setup script" ("warns on Windows when it is not pnpm 11 (pnpm 12 downloads native
  binaries Smart App Control blocks)").
- `src/lib/toolchain-preflight.ts`, `scripts/windows/setup.ps1`, `docs/windows.md`.
- CLAUDE.md, "Windows setup and the pnpm major travel together".
