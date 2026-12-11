# ADR-003: Configuration comes from lt.config files merged from parent directories, with CLI flags over command config over global defaults over prompts

**Date:** 2025-12-17 · **Status:** accepted · **Topic:** Configuration
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

Until 1.5.0 every value came from a flag or a prompt. 1.5.0 (2025-12-17, `b5135d0` "lt.config")
introduced project configuration files, so a team can fix defaults once per project or per
directory tree.

## Decision

- Files, in priority order: `lt.config.json` > `lt.config.yaml` > `lt.config` (format
  auto-detected). They are "searched from the current directory up to the root" and "merged
  hierarchically, with closer configs taking precedence" (`src/interfaces/lt-config.interface.ts`,
  header).
- Values resolve in this order (CLAUDE.md, "Config Priority (highest to lowest)"): "1. CLI
  parameters 2. Command config (`ltConfig?.commands?.category?.command?.option`) 3. Global
  defaults (`config.getGlobalDefault(ltConfig, 'option')`) 4. Interactive input or hardcoded
  defaults", implemented by `config.getValue({ cliValue, configValue, globalValue, defaultValue })`.
- A new option is added in four places together: `src/interfaces/lt-config.interface.ts`,
  `schemas/lt.config.schema.json`, `KNOWN_KEYS` in `src/commands/config/validate.ts`,
  `docs/lt.config.md` (CLAUDE.md, "Adding Config Options").

## Rationale

Not documented. [inferred] Per-project defaults (base branch, API mode, framework mode,
`noConfirm`) replace flags repeated on every run, and the JSON schema gives editor support
(CLAUDE.md: "schemas/ # JSON Schema for IDE support").

## Rejected alternatives

None documented.

## Consequences

- Because configuration is read from every parent directory, a cloned repository can supply
  values. They are treated as untrusted input: never interpolated into a shell
  ([ADR-025](025-external-programs-run-with-argument-lists-execargs.md)), a `--*-copy` source is
  resolved with `realpathSync` before copying (CLAUDE.md, "A scaffold must not inherit the
  template's agent memory"), and a prompt that guards a machine-global write is silenced only by an
  explicit CLI `--noConfirm` (CLAUDE.md, `lt dev vscode` row: "a repo-local `lt.config.json` must
  not silence a prompt guarding a machine-global write").
- `lt config validate` reports keys it does not know, which is how removed keys surface (the
  deployment keys dropped with
  [ADR-018](018-lt-deployment-create-targets-turboops-it-writes-turboops.md)).
- Missing one of the four files leaves an option the validator rejects or the docs do not name.

## Evidence

- `b5135d0` (2025-12-17) "1.5.0: lt.config".
- `src/interfaces/lt-config.interface.ts`, file header (formats, search, merge, priority).
- CLAUDE.md, "Config Priority (highest to lowest)", "Adding Config Options", "noConfirm Pattern",
  "Config File Priority".
- `docs/lt.config.md`; `schemas/lt.config.schema.json`.
