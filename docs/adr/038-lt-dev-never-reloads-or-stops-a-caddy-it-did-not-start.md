# ADR-038: lt dev never reloads or stops a Caddy it did not start; ownership is decided by the config that Caddy has loaded

**Date:** 2026-11-05 · **Status:** accepted · **Topic:** Local development
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

CLAUDE.md, "`lt dev` never touches a Caddy it did not start": "Someone who runs Caddy runs it for
something; a `caddy reload` REPLACES its whole config and silently takes its sites away." With Caddy
started on demand on Windows, `lt dev` needed to tell its own Caddy from a foreign one. Released on
2026-11-05 (`9803406`), replacing an earlier attempt.

## Decision

- `reloadCaddy` and `stopOwnCaddy` ask `detectCaddyOwner` first; a foreign Caddy is never reloaded
  or stopped, and the user gets `foreignCaddyLines` (the path of lt dev's Caddyfile, the reload
  command with the warning that it replaces everything, `lt dev install` once :2019 is free).
- Ownership is decided by what the Caddy has loaded (`GET /config/`), not by its process:
  - the global option `log lt-dev-owner { output discard }`, which every Caddyfile lt writes
    carries → ours;
  - no marker: ours only when replacing its config cannot take a site from anyone else (it serves
    nothing, or only hosts lt dev knows from its Caddyfile, the registry or the stacks of a known
    slug);
  - a host-less route, another app than http/tls/pki, an error status or non-JSON on :2019 →
    foreign.
- `lt dev install` installs no service while a foreign Caddy holds :2019; `lt dev doctor` reports it
  as FAIL.

## Rationale

The quote above. The marker is a named logger because "Caddy drops comments, so the
`# >>> lt-dev:` markers never reach the admin API, a named logger does (measured with caddy
v2.11.2: default logger unchanged)".

## Rejected alternatives

- **"Ours when the loaded config equals our Caddyfile"** (the replaced attempt): an own Caddy that
  kept old routes after a failed reload would have been refused for everyone.
- **Deciding by process**: on Windows a Caddy started by hand with lt dev's Caddyfile is lt dev's.

## Consequences

- A machine with another Caddy on :2019 cannot use `lt dev` until that one is moved; lt dev says so
  instead of taking it over.
- `__tests__/caddy-owner-e2e.manual.ts` checks the rules against a real Caddy's JSON.

## Evidence

- `9803406` (2026-11-05) "feat(dev): start Caddy on Windows, and never touch a Caddy lt dev did not
  start (AP-7) (#123)"; `30d4b31` (2026-11-05) "1.56.0: …".
- `src/lib/caddy.ts` (`detectCaddyOwner`, `reloadCaddy`, `stopOwnCaddy`, `migrateCaddyfile`),
  `src/lib/dev-caddy-gate.ts`.
- CLAUDE.md, "`lt dev` never touches a Caddy it did not start".
