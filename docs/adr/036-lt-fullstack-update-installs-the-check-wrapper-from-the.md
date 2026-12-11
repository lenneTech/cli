# ADR-036: lt fullstack update installs the check wrapper from the newest lt-monorepo release tag at run time; the CLI bundles no copy of it

**Date:** 2026-11-04 · **Status:** accepted · **Topic:** Project updates
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

Generated workspaces run `scripts/check.mjs`, a report-driven check runner that lt-monorepo owns.
The CLI first kept a hand-made copy, which "once lagged two releases behind and `update` DOWNGRADED
new projects with it". From 2026-09-15 it bundled a copy pinned to an lt-monorepo release
(`src/templates/check/` plus `lt-monorepo-pin.json`), so "every lt-monorepo release needed a CLI
release before `update` passed it on, and `init` (lt-monorepo main) and `update` (the pin) put
different versions into projects". 1.55.0 (2026-11-04) removed the copy.

## Decision

CLAUDE.md, "Templates":

- The check runner "is NOT a template here. lt-monorepo owns it, and nothing in this repo carries a
  copy." `lt fullstack init` gets it with the lt-monorepo clone; `lt fullstack update` "fetches the
  NEWEST lt-monorepo release tag at run time (`fetchCheckWrapperRelease`,
  `src/lib/check-wrapper-release.ts`) and installs it through `healCheckWrapper`"; `lt dev doctor`
  reports drift against the same release.
- "**A release TAG (`vX.Y.Z`, no prerelease), never main**".
- The fetch "fails CLOSED and the project keeps its wrapper" when the remote is unreachable, has no
  release tag, the marker on line 2 is not the tag's version, or the wrapper starts a sibling it does
  not import.
- The project's wrapper is replaced only when the release is newer or the project's wrapper is
  unmarked; a newer wrapper, an unknown marker or the same release with other content is kept. Only
  at a workspace root.
- `LT_CHECK_WRAPPER_SOURCE` replaces GitHub for a mirror or a test fixture.

## Rationale

The two failures quoted above. For the tag: "the marker only moves on a release, so main after
v3.17.2 still reads 3.17.2 with other content; a tag names exactly one." For keeping a tie:
"overwriting on a tie would turn back later fixes in a project created from main."

## Rejected alternatives

- **A hand-kept copy in the CLI**: lagged and downgraded projects.
- **A copy pinned to a release** (2026-09-15 to 2026-11-04): coupled every lt-monorepo release to a
  CLI release and gave `init` and `update` different versions.
- **lt-monorepo `main`**: its marker does not identify the content.

## Consequences

- `lt fullstack update` needs network access to lt-monorepo for this step and does nothing to the
  wrapper without it.
- The wrapper's content is tested in lt-monorepo; this repository tests fetching and installing it,
  and `__tests__/check-wrapper-release-e2e.manual.ts` installs the real newest release.
- The install ships the wrapper's whole import closure, all or nothing
  ([ADR-022](022-a-heal-that-overwrites-project-files-acts-only-on-a.md)).

## Evidence

- `cc683ca` (2026-09-15) "feat(check): never downgrade a project's check wrapper; pin the template
  to lt-monorepo (#99)".
- `5345c15` (2026-11-04) "1.55.0: lt fullstack update takes the check wrapper from the newest
  lt-monorepo release, …" ("src/templates/check/, its pin and npm run sync:check-template are
  removed").
- CLAUDE.md, "Templates" (check runner paragraph); `src/lib/check-wrapper-release.ts`,
  `src/lib/heal-check-wrapper.ts`.
