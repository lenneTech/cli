# ADR-010: lt dev runs Caddy as its own per-user service (LaunchAgent, systemd user unit, or started on demand), never through brew services

**Date:** 2026-05-13 · **Status:** accepted · **Topic:** Local development
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

The first `lt dev` (1.22.0) ran Caddy through Homebrew's `brew services caddy`. CLAUDE.md: "its
plist hardcodes `--config /opt/homebrew/etc/Caddyfile` and crash-loops against our location, which
is the bug that originally blocked the first real `lt dev install`." 1.23.0 (2026-05-13) replaced
it with a service of its own.

## Decision

- `lt dev install` owns the daemon, with lt dev's own Caddyfile `~/.lenneTech/Caddyfile`:
  - macOS: per-user LaunchAgent `~/Library/LaunchAgents/tech.lenne.lt-dev-caddy.plist`
    (`launchctl bootstrap gui/<uid>`);
  - Linux with systemd: `~/.config/systemd/user/lt-dev-caddy.service` (`systemctl --user`);
  - Windows (since 2026-11-05) and Linux without systemd, such as WSL2's default and containers
    (since 2026-11-07): no service; Caddy is started on demand with `caddy run --config <ours>` by
    `lt dev install` and by the gate `ensureLtDevCaddy` before `lt dev up`, `lt dev test` and
    `lt dev tunnel`.
- `caddyLaunchMode()` (`src/lib/dev-service.ts`) chooses. "**never** rely on
  `brew services caddy`"; `lt dev doctor` checks lt dev's service, not Homebrew's.
- The LaunchAgent sets `HOME`, and the `caddy trust` instructions carry `-E HOME="$HOME"`.

## Rationale

- The crash loop quoted above (CLAUDE.md, "Caddy integration" row).
- `HOME`: "so caddy persists its CA under `~/Library/Application Support/Caddy/`, not the
  launchd-empty default" (CLAUDE.md, "Caddy service lifecycle" row).

## Rejected alternatives

- **`brew services caddy`**: hardcoded config path, crash loop.
- **A system-wide Caddy service** (Caddy's apt package enables one as root): it holds :2019 and :80
  at boot and the user unit restart-loops; `lt dev install` offers to disable it (CLAUDE.md,
  "systemd addresses a unit by its FILE name").

## Consequences

- Ports 80/443 as a normal user on Linux need `cap_net_bind_service` on the real Caddy binary;
  install offers `sudo setcap`, doctor fails without it.
- The systemd unit name is `SYSTEMD_UNIT_NAME` and the file name is derived from it; Linux paths are
  tested on every host by passing `platform`.
- A Caddy that lt dev did not start is never reloaded or stopped
  ([ADR-038](038-lt-dev-never-reloads-or-stops-a-caddy-it-did-not-start.md)).

## Evidence

- `07384d3` (2026-05-13) "1.23.0: replace brew services caddy with dedicated lt-dev service + add
  Cloudflare quick-tunnel command".
- `9803406` (2026-11-05) "feat(dev): start Caddy on Windows, and never touch a Caddy lt dev did not
  start"; `83553fe` (2026-11-07) "feat(dev): lt dev up is the way on macOS, Linux and WSL2".
- CLAUDE.md, rows "Caddy integration" and "Caddy service lifecycle"; "systemd addresses a unit by
  its FILE name — the Linux service had never worked".
- `src/lib/dev-service.ts`, `src/lib/dev-caddy-gate.ts`, `src/commands/dev/install.ts`.
