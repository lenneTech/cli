# ADR-022: A heal that overwrites project files acts only on a positively proven hazard, never writes through a symlink, and keeps a backup where git has no copy

**Date:** 2026-07-31 · **Status:** accepted · **Topic:** Project updates
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

What the CLI writes once into a generated project has no other update path, so
`lt fullstack update` heals it: the check wrapper, the vendor migration store and ts-compiler, the
vendor notice in `CLAUDE.md`, the oxlint config name and fix flags. The first
`healVendorMigrateStore` (1.42.0, 2026-07-31) replaced a production-safe store it did not
recognise, and the replacement emptied the project's migration ledger, so "the next `migrate:up`
re-ran every historical migration against the live database". Further holes (writes through a
planted symlink) were closed in 1.53.0 (2026-11-03).

## Decision

CLAUDE.md, "A destructive self-heal must prove the hazard, not fail to recognise a guard", "Rules
for any heal that overwrites project code", and "An asset installed into a project must ship its
whole import closure — and move atomically":

- "Prove the hazard positively … Everything conditional is the project's own solution.
  'Unrecognised' ≠ 'absent'."
- "Decide on the **AST**, not on regex-stripped text."
- Establish recoverability directly (`git ls-files --error-unmatch`): skip a tracked-but-dirty file,
  write a `.bak` when git has no copy, write via temp file and rename.
- "Never write through a symlink", for the target, the `.bak` and the temp file alike (opened with
  `wx`).
- An installed asset moves with its whole import closure, all or nothing.
- Content that is already lost is reported, not reconstructed (CLAUDE.md, "A marker is a line, not a
  substring").

## Rationale

The ledger incident quoted above; and "The trap is the detection direction. The first version asked
'can I SEE a guard?' and treated 'no' as proof that none exists". For the symlink rule: a dangling
`.bak` link read as absent, "so `copyFileSync` created the link's target anywhere on disk with the
project's content".

## Rejected alternatives

- **Overwriting whatever does not match a known safe shape**: destroyed a project's own solution.
- **Regex-stripped text as the basis**: a `/*` inside a literal erases the guard from the analysed
  text.
- **Refusing every untracked file**: would block the update permanently, because the CLI's own
  earlier output is untracked.

## Consequences

- A heal is conservative: it leaves an unknown variant alone and says so.
- Every diagnostic that knows an asset learns its full set (`lt dev doctor` compares the closure,
  not one file).

## Evidence

- `c39b01d` (2026-07-31) "1.42.0: add `lt dev vscode`, self-heal the vendor migration store, …".
- `d579610` (2026-11-03) "1.53.0: …" ("lt fullstack update writes no backup or temp file through a
  planted symlink").
- CLAUDE.md, sections quoted above.
- `src/lib/heal-vendor-migrate-store.ts` (`hasTopLevelTsCompilerRequire`, `writeAtomic`),
  `src/lib/heal-check-wrapper.ts`.
