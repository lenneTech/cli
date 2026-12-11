# ADR-029: Vendor mode copies the framework release the project's starter or app pins, not the default branch; only an explicit ref overrides it

**Date:** 2026-10-27 · **Status:** accepted · **Topic:** Framework integration
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

The vendor conversion used to clone nest-server's GitHub default branch (`develop`) when no ref was
given, i.e. pushed but unpublished work. The core was then ahead of the starter after every
framework push; the first vendor project after a major paired a NestJS 12 core with the starter's
pins for 11, and "19 pins had to be raised by hand" (smoke test, 2026-10-24). On 2026-10-25 the
behaviour changed (CLAUDE.md: "the user's decision"), released in 1.52.0 (2026-10-27). The Nuxt
side followed in 1.58.3 (2026-11-07): it "cloned the default branch of nuxt-extensions when no ref
was given, so every project created between a merge and its release vendored unreleased work".

## Decision

- **nest-server:** without `--framework-upstream-branch`, the conversion vendors the
  `@lenne.tech/nest-server` version the cloned starter pins (`src/lib/vendor-upstream-ref.ts`). A
  pin without an upstream tag falls back to the default branch with a warning; an explicit ref
  never falls back.
- **nuxt-extensions:** the tag of the version the app pins (`pinnedNuxtExtensionsVersion`). CLAUDE.md:
  "an explicit ref wins, a pin without a tag is an error, never the default branch"; only a spec
  without any version vendors the default branch, with a warning.
- **ng-base:** `--frontend-framework-copy` (a local working tree) > `--upstream-branch` > the tag of
  the pinned version > the default branch.
- `convert-mode --to npm` writes the exact version back, not a range.
- Unreleased framework work is tested by passing the ref explicitly
  (`--framework-upstream-branch develop`, `LT_IT_FRAMEWORK_UPSTREAM_BRANCH` in the integration
  scripts), never by pinning a version in a test script.

## Rationale

- CLAUDE.md, "Merging the framework's dependencies must also RAISE the shared pins": the pinned
  version is "the combination the starter was released and tested with, and the version npm mode
  installs. Before, it was nest-server's GitHub default branch `develop`, i.e. pushed but unpublished
  work."
- nuxt-extensions (CLAUDE.md, frontend table): "never the default branch, which carries merged but
  unreleased work". Exact pin on the way back (commit `8ae3a3f`): "a MINOR release of the frameworks
  may carry a migration."

## Rejected alternatives

- **The framework's default branch as the default source**: vendored unreleased work and pins that
  did not match.
- **A version pinned in a test script**: `init-both-vendor` pinned `11.24.3` for half a year and
  paired an old core with the current starter (21 red tests nobody noticed, because the step was
  soft).

## Consequences

- Shared pins between project and core are still aligned after the merge (`alignFrameworkPins`:
  raise only, never lower, add or move), because an explicit ref can bring a newer core.
- Getting unreleased framework work into a project needs an explicit ref or a local copy.

## Evidence

- `44813cb` (2026-10-27) "1.52.0: …" ("Vendor mode: vendors the nest-server version the starter
  pins, raises the pins the project shares with the core").
- `8ae3a3f` (2026-11-07) "fix(frontend): Nuxt vendor mode clones the release tag the app pins,
  convert-mode --to npm pins exactly"; `1af61cd` (2026-11-07) "1.58.3: …".
- CLAUDE.md, "Merging the framework's dependencies must also RAISE the shared pins"; frontend table
  row "Vendor transform"; Angular table row "Vendor transform (both ways)".
- `src/lib/vendor-upstream-ref.ts`, `src/lib/align-framework-pins.ts`, `src/lib/ng-base-vendor.ts`.
