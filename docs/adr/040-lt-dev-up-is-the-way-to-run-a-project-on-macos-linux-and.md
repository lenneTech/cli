# ADR-040: lt dev up is the way to run a project on macOS, Linux and WSL2; pnpm run start is only the fallback

**Date:** 2026-11-07 · **Status:** accepted · **Topic:** Local development
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

CLI 1.57.1 named the classic `pnpm run start` as the way to run a project inside WSL, because
`lt dev up` met four hurdles there: no systemd, ports 80/443 as a user, the root CA, the loopback
guard behind WSL's NAT. On 2026-11-07 that was reversed.

## Decision

- CLAUDE.md, "`lt dev up` is the way on macOS, Linux and WSL2": "[The maintainer's] decision
  (2026-11-07): one experience on all three systems, `pnpm run start` only as the fallback when
  `lt dev up` fails."
- The CLAUDE.md URL block, the final hint of `lt fullstack init` and every Caddy-related `lt dev up`
  failure name the same fallback (`pnpm run start`: API on :3000, App on :3001, `dev-fallback.ts`).
- The CLI clears the hurdles itself: Caddy on demand without systemd, a `cap_net_bind_service` check
  with `sudo setcap` offered, the root CA imported into the current Windows user's store via
  `certutil.exe -user` (no admin), the Windows host allowed by the loopback guard in NAT mode.

## Rationale

The quote above: one experience on every system. Commit `83553fe`: "Reverses the 1.57.1 WSL
wording".

## Rejected alternatives

- **`pnpm run start` as the way in WSL** (1.57.1, marker `<!-- lt-dev:wsl -->`): regenerated away
  on the next run.

## Consequences

- WSL-specific behaviour that cannot be measured without a real WSL2 with a Windows browser is
  recorded as test points, not facts (CLAUDE.md lists them); measure there before changing it.
- Linux support depends on the systemd user unit and the capability check
  ([ADR-010](010-lt-dev-runs-caddy-as-its-own-per-user-service-launchagent.md)).

## Evidence

- `64abad3` (2026-11-07) "feat(dev): name the classic start in the URL block inside WSL" (1.57.1).
- `83553fe` (2026-11-07) "feat(dev): lt dev up is the way on macOS, Linux and WSL2, pnpm run start
  the fallback"; `0eb6a39` (2026-11-07) "1.58.0: …".
- CLAUDE.md, "`lt dev up` is the way on macOS, Linux and WSL2; the CLI clears WSL2's four hurdles
  itself"; `src/lib/dev-fallback.ts`, `src/lib/dev-wsl-ca.ts`, `src/lib/dev-privileged-ports.ts`.
