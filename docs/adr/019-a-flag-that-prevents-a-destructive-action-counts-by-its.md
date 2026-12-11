# ADR-019: A flag that prevents a destructive action counts by its presence; only an explicit negation lets the action proceed

**Date:** 2026-07-17 · **Status:** accepted · **Topic:** CLI contract
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

gluegun parses argv with yargs-parser and declares no booleans, so a flag arrives as `true` only
when written bare: `--keep-db=true` is the string `'true'`, `--keep-db=1` the number `1`, and
`--keep-db 2200` takes the next positional as its value. `lt ticket stop --keep-db=true` evaluated
`'true' === true` to `false` "and **dropped the database the user explicitly asked to keep**.
Irreversibly." Fixed in 1.37.0 (2026-07-17).

## Decision

CLAUDE.md, "A flag that PREVENTS destruction must fail closed — `=== true` fails open":

- "A guard on a destructive action reads the flag's **presence** as intent; only an explicit
  negation (`--no-x`, `--x=false`) proceeds." (`dev-ticket.ts#keepDbFlag`)
- "A value-less flag can swallow the next positional. Surface it (`strayValue`) and recover it —
  never let it silently fall through to a marker/default and act on a *different* target than the
  user named."
- "Extract the decision into a **pure predicate** in `src/lib/` and test it against gluegun's own
  `parseParams`."
- A flag that ENABLES something (`--force`, `--dry-run`) may use `=== true || === 'true'`, because a
  parse quirk then fails closed.

## Rationale

CLAUDE.md, same section: "The idiom `options.x === true` is therefore only safe for flags that
**ENABLE** something … It is exactly backwards for a flag that **PREVENTS** something." and "A guard
buried in the gluegun `run()` closure is untestable, and this one was destroying data."

## Rejected alternatives

- **`options.x === true` for a flag that prevents an action**: dropped a database.

## Consequences

- Later preventing flags follow the rule: `--dry-run` of `lt dev vscode` (`isPreventingFlagSet`,
  "presence-as-intent … because it PREVENTS a write") and `--public` of the scaffolders ("reads
  presence as intent", a swallowed positional is an error).
- Each such flag needs its predicate and a contract test against `parseParams`.

## Evidence

- `6d776c3` (2026-07-17) "1.37.0: Overhaul ticket teardown to clean up orphaned databases
  (drop-by-default + --keep-db, …)".
- CLAUDE.md, "A flag that PREVENTS destruction must fail closed — `=== true` fails open"; row "VS
  Code memory profile"; "A scaffold must not inherit the template's agent memory".
- `src/lib/dev-ticket.ts` (`keepDbFlag`); `__tests__/dev-ticket.test.ts` (contract suite against
  `parseParams`).
