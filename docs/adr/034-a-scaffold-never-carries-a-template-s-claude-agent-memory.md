# ADR-034: A scaffold never carries a template's .claude/agent-memory; the new project keeps the template's ignore rule for it only when it is public (--public)

**Date:** 2026-11-03 · **Status:** accepted · **Topic:** Scaffolding
**Origin:** reconstructed 2026-12-11 from CLAUDE.md, docs, configs, code and git history

## Context

lt-monorepo, nest-server-starter and nuxt-base-starter versioned `.claude/agent-memory/`, so every
clone carried it into a new project, where `lt fullstack init`'s `git add .` "put notes about the
TEMPLATE repo into the customer's initial commit". The base repositories stopped versioning those
notes on 2026-11-01; older refs and local `--*-copy` checkouts still have them. 1.53.0 (2026-11-03).

## Decision

- `removeTemplateAgentMemory` (`src/lib/template-agent-memory.ts`) runs after every clone and copy
  in `TemplateHelper` and after the lt-monorepo clone. It walks the whole tree (skipping
  `node_modules` and `.git`), never follows a symlink and is never called on a `--*-link` target.
  `copyLocal` copies `realpathSync(source)`.
- `applyAgentNotesIgnorePolicy` (`src/lib/agent-notes-ignore.ts`) removes the template's
  `**/.claude/agent-memory` rule from the new project's `.gitignore` files unless the project is
  public: `--public` keeps it, an interactive run without the flag asks, a non-interactive run
  removes it. It runs in `lt fullstack init`, `add-api` / `add-app` (only the new sub-project) and
  `lt server create`, before the first commit.

## Rationale

CLAUDE.md, "A scaffold must not inherit the template's agent memory": "**The ignore rule itself is
the template's, not the project's** ([the maintainer's] decision, 2026-11-03). The base repos are
public, so their `.gitignore` carries `**/.claude/agent-memory`; a generated project is usually
private and decides for itself whether to share its notes."

## Rejected alternatives

- **Leaving the template's notes in the scaffold**: they describe the template, not the project.
- **Keeping the ignore rule in every generated project**: the rule belongs to public repositories.

## Consequences

- `--public` reads presence as intent, and a swallowed positional (`--public my-app`) is an error
  ([ADR-019](019-a-flag-that-prevents-a-destructive-action-counts-by-its.md)).
- This repository ignores `**/.claude/agent-memory` without a trailing slash, because a symlinked
  notes directory is a file to git.

## Evidence

- `d579610` (2026-11-03) "1.53.0: new projects drop the templates' agent notes and decide the ignore
  rule via --public, a symlinked --*-copy source keeps its .git, …".
- `src/lib/template-agent-memory.ts`, `src/lib/agent-notes-ignore.ts`; `.gitignore` (rule and
  comment).
- CLAUDE.md, "A scaffold must not inherit the template's agent memory".
