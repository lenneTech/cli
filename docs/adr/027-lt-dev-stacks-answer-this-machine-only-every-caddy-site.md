# ADR-027: lt dev stacks answer this machine only: every Caddy site aborts non-loopback clients and every component binds loopback, with no opt-out

**Date:** 2026-10-19 · **Status:** accepted · **Topic:** Security
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

`lt dev` stacks were reachable from the local network. 1.51.0 / 1.51.1 (2026-10-19) set a global
Caddy `default_bind 127.0.0.1 [::1]`, which on macOS broke every `lt dev` command: an unprivileged
process may bind a port below 1024 only on the wildcard address, so `127.0.0.1:443` failed with
`permission denied`, while `caddy validate` passed. 1.51.2 (same day) moved the restriction into the
site blocks. On 2026-11-19 a security review found the API's internal port reachable from the LAN;
1.58.8 (2026-11-25) binds it to loopback.

## Decision

- Every Caddy site block carries `@lt_remote not remote_ip 127.0.0.0/8 ::1` and
  `abort @lt_remote` (`renderProjectBlock`). `migrateCaddyfile` adds the guard to every managed
  block on every Caddyfile write. In WSL2 NAT networking the Windows host address is allowed as
  well, as exactly one address, and only when `wslinfo` reports `nat` outside a container.
- Every component `lt dev` starts binds loopback through a variable its framework reads:
  `HOST` / `NITRO_HOST` for both components, `BIND_ADDRESS` / `NSC__HOSTNAME` for the API, forced
  over any shell value.
- CLAUDE.md, "Caddy's loopback guard does not cover the internal ports": "There is deliberately no
  opt-out: the internal port is not an entry point, and `lt dev tunnel` is the way to show a stack
  to another device."

## Rationale

- CLAUDE.md, row "Caddy integration": "so stacks are not reachable from the LAN (the `lt dev test`
  seed admin's password is in this public repo)".
- Per site instead of per listener: "Restrict access per site, not per listener", because the global
  bind fails on macOS (measured as a plain user: Errno 13 for 127.0.0.1 and ::1, ok for 0.0.0.0 and
  ::).
- Internal ports: Nest "does not read `HOST`: it calls `listen(port, config.hostname)`", and the
  starter's `BIND_ADDRESS` unset means every address.

## Rejected alternatives

- **Global `default_bind 127.0.0.1 [::1]`** (1.51.0 / 1.51.1): Caddy cannot bind :443 on macOS.
- **An opt-out for LAN access**: `lt dev tunnel` covers showing a stack elsewhere.

## Consequences

- A listener change is verified by reloading a real Caddy, not by `caddy validate`, which never
  binds; `lt dev doctor` compares the loaded config with the file (`compareLoadedConfig`).
- When a new component or framework joins, measure what it binds and probe it through the machine's
  LAN address.

## Evidence

- `3763719` (2026-10-19) "1.51.0: … Caddy serves this machine only, …"; `99af544` (2026-10-19)
  "1.51.2: lt dev works on macOS again (Caddy binds port 443), every dev stack answers this machine
  only, …".
- `b207487` (2026-11-25) "fix(dev): bind the API's internal port to loopback"; `69b6fcc`
  (2026-11-25) "1.58.8: lt dev API binds loopback only …".
- CLAUDE.md, "`caddy validate` passing is not Caddy binding — macOS reserves low ports per
  address", "Caddy's loopback guard does not cover the internal ports", row "Caddy integration".
- `src/lib/caddy.ts`, `src/lib/dev-env.ts`, `src/lib/wsl.ts`.
