# ADR-006: The vendored framework core is a comprehension aid, not a fork: the CLI never generates project code into src/core/ or app/core/

**Date:** 2026-04-18 · **Status:** accepted · **Topic:** Framework integration
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

With vendor mode ([ADR-005](005-backend-projects-consume-nest-server-either-as-an-npm.md)) the
framework core became editable project source, and nothing stopped project code from landing in
it. 1.12.0 (2026-04-18) wrote the separation down and enforced it in the generators and in init.

## Decision

CLAUDE.md, "Vendor Modification Policy (for CLI-generated content)":

- "The vendored core (`projects/api/src/core/` or `projects/app/app/core/`) exists as a
  **comprehension aid** for Claude Code, not as a fork."
- "**Never** generate project-specific code (modules, objects, tests) into `src/core/` or
  `app/core/`." The core changes only "for generally-useful reasons (bugfixes, security fixes,
  broad enhancements)", which flow back upstream via `/lt-dev:backend:contribute-nest-server-core`
  or `/lt-dev:frontend:contribute-nuxt-extensions-core`.
- Generators (`server module`, `server object`, `server test`, `server add-property`) emit into
  project code outside the core and import from the framework through
  `getFrameworkImportSpecifier`.
- "**project code extends, inherits from, or overrides core — it never patches core in place for
  project-specific needs.**"
- The framework's e-mail templates go to `<project>/src/templates/`, deliberately outside
  `src/core/`: "Never move these under `src/core/templates/`."

The policy is also written into every vendored project (vendor notice in its `CLAUDE.md`,
`VENDOR.md`).

## Rationale

- `docs/VENDOR-MODE-WORKFLOW.md`, "Vendor Modification Policy": "The copy exists so Claude Code
  (and humans) can read framework internals directly — it is **not** an invitation to embed
  project-specific behavior in the framework tree."
- E-mail templates (CLAUDE.md, key touchpoints table): "the runtime resolver in
  `src/core/modules/better-auth/core-better-auth-email-verification.service.ts` uses
  `__dirname + '../../../templates'` and must match the relative layout of npm mode. Also keeps
  project-specific E-Mail customization outside the vendored framework tree."
- [inferred] A core free of project code stays mergeable with upstream releases.

## Rejected alternatives

- **The vendored core as a project fork**: `docs/VENDOR-MODE-WORKFLOW.md` lists what "Belongs in
  project code instead": "Customer-specific business rules", "Project tenant IDs, enums, branding".

## Consequences

- A new `lt server` subcommand copies the `importFor` pattern of the existing generators (CLAUDE.md,
  "When adding a new `lt server` subcommand").
- `scripts/test-vendor-init.sh` asserts the policy text and the template location (`src/templates/`
  present, `src/core/templates/` absent).
- A vendor notice cut from a project's `CLAUDE.md` is reported by `lt fullstack update` (CLAUDE.md,
  "A marker is a line, not a substring").

## Evidence

- `3bd0521` (2026-04-18) "1.12.0: enforce vendor modification policy and harden init (templates
  outside core, …)".
- CLAUDE.md, "Vendor Modification Policy (for CLI-generated content)"; key touchpoints row "Vendor
  E-Mail templates".
- `docs/VENDOR-MODE-WORKFLOW.md`, "Vendor Modification Policy".
- `src/lib/vendor-claude-md.ts` (vendor notice in the project's CLAUDE.md).
