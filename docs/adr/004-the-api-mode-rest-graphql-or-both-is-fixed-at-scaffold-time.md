# ADR-004: The API mode (REST, GraphQL or Both) is fixed at scaffold time by stripping the starter's marked regions, and the result is verified

**Date:** 2026-02-09 · **Status:** accepted · **Topic:** Scaffolding
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

nest-server-starter carries both a REST and a GraphQL API. 1.7.0 (2026-02-09, `ad7b444`) let
`lt server create` and `lt fullstack init` choose at creation time (`--api-mode Rest|GraphQL|Both`,
config `apiMode`). In September 2026 the file selection matched nothing on Windows and a REST
project shipped with GraphQL still enabled, while every step had reported success; `113b278`
(2026-09-18) added checks on the result.

## Decision

- The starter marks mode-specific code with `// #region graphql` / `// #region rest` and lists it
  in `api-mode.manifest.json`. At scaffold time `ApiMode.processApiMode`
  (`src/extensions/api-mode.ts`) removes the regions of the mode not chosen (for `Both` only the
  markers), then removes the manifest and the `strip-markers` script. The generated project
  contains one API mode; there is no runtime switch left in it.
- The result is verified, not the steps: a REST conversion ends with `assertGraphQlDisabled`
  (inserts `graphQl: false` into every env block of `config.env.ts` and throws if one still lacks
  it), and every non-`Both` conversion with `assertNoMarkersRemain`.

## Rationale

For fixing the mode at scaffold time: not documented. [inferred] A project should contain only the
code of the API it exposes.

For the checks, CLAUDE.md, "Verify the OUTCOME of a conversion, not that a step ran":
"`CoreModule.forRoot` reads a missing switch as ENABLED, so 'absent' is the dangerous state, not a
neutral one", and "a step that quietly does nothing reports success exactly as loudly as one that
worked".

## Rejected alternatives

- **Trusting the conversion steps without checking the file** (until `113b278`): "the conversion
  reported success three times over while doing nothing: a REST project shipped with GraphQL
  enabled — it died at START time".

## Consequences

- The region markers and `api-mode.manifest.json` are a contract with nest-server-starter; a
  change there needs the CLI to follow.
- Switching the mode of an existing project is manual work.
- The API mode section of the project's `CLAUDE.md` is cut at the next H2 heading outside fenced
  code, never at a named section (CLAUDE.md, "A marker is a line, not a substring").

## Evidence

- `ad7b444` (2026-02-09) "1.7.0: Add API mode selection (Rest/GraphQL/Both) to server create and
  fullstack init commands".
- `113b278` (2026-09-18) "fix(api-mode): verify the REST conversion's outcome instead of trusting
  its steps (#103)".
- `src/extensions/api-mode.ts`, `processApiMode`, `assertGraphQlDisabled`,
  `assertNoMarkersRemain`; `src/lib/config-env-graphql.ts`.
- CLAUDE.md, "Verify the OUTCOME of a conversion, not that a step ran".
