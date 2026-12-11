# ADR-011: Releases are published to npm from GitHub Actions through OIDC trusted publishing, without a stored npm token

**Date:** 2026-05-20 · **Status:** accepted · **Topic:** Release
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

`@lenne.tech/cli` was published from GitHub Actions with an `NPM_TOKEN` secret. Commit `ae3db88`
(2026-05-20): "npm granular access tokens have a max expiry and the classic non-expiring
automation tokens are being deprecated, so the NPM_TOKEN secret silently broke publishing
overnight."

## Decision

- `.github/workflows/publish.yml` publishes with plain `npm publish` through npm Trusted Publishing
  (OIDC): `permissions: id-token: write`, a Trusted Publisher configured on npmjs.com for this
  repository and workflow file, npm >= 11.5.1. No npm token is stored.
- The workflow runs on a published GitHub release (`release: types: released`) and on
  `workflow_dispatch`, on Node 24, and installs with `npm ci`, runs the audit gate, the build and
  `check:start` before `npm publish`.

## Rationale

Commit `ae3db88`: "Switch to npm Trusted Publishing (OIDC): npm mints a short-lived,
workflow-scoped token at run time — nothing to expire or rotate." `workflow_dispatch` "so a release
can be re-published without recreating the GitHub Release."

Node 24 (commit `060bd1b` and the workflow comment): Node 22.22.2's toolcache npm "has a broken
module tree … Upgrading from a healthy npm 11.x base avoids that and guarantees OIDC support".

## Rejected alternatives

- **A long-lived `NPM_TOKEN` secret with the JS-DevTools/npm-publish action**: expired silently.

## Consequences

- Renaming `publish.yml` or moving the repository breaks publishing until the Trusted Publisher on
  npmjs.com is updated.
- A release is cut by publishing a GitHub release; the gates in the workflow
  ([ADR-016](016-any-npm-audit-finding-blocks-npm-run-check-ci-and.md)) run before every publish.

## Evidence

- `ae3db88` (2026-05-20) "ci: publish to npm via OIDC trusted publishing instead of NPM_TOKEN
  (#90)".
- `060bd1b` (2026-05-20) "ci: use Node 24 for publish — Node 22.22.2 toolcache npm is broken".
- `.github/workflows/publish.yml` (header comment, `permissions`, steps).
