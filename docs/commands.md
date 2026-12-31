---
title: "Command Reference"
description: "All lt commands with their options and examples."
---

This document provides a comprehensive reference for all `lt` CLI commands. For configuration file options, see [lt.config.md](./lt.config.md).

## Related Documentation

- **[LT-ECOSYSTEM-GUIDE](./LT-ECOSYSTEM-GUIDE.md)** — Complete reference for `lt` CLI **and** the `lt-dev` Claude-Code Plugin including architecture, vendor-mode workflows, agents, and skills
- **[VENDOR-MODE-WORKFLOW](./VENDOR-MODE-WORKFLOW.md)** — Step-by-step guide for converting a project from npm mode to vendor mode, updating it, and optional rollback
- **[lt.config.md](./lt.config.md)** — Configuration file reference

## Table of Contents

- [Global Flags](#global-flags)
- [CLI Commands](#cli-commands)
- [Server Commands](#server-commands)
- [Local Development Commands](#local-development-commands)
- [Ticket Commands](#ticket-commands)
- [Ports Commands](#ports-commands)
- [Git Commands](#git-commands)
- [Fullstack Commands](#fullstack-commands)
- [Deployment Commands](#deployment-commands)
- [NPM Commands](#npm-commands)
- [Frontend Commands](#frontend-commands)
- [Config Commands](#config-commands)
- [Utility Commands](#utility-commands)
- [Database Commands](#database-commands)
- [Directus Commands](#directus-commands)
- [TypeScript Commands](#typescript-commands)
- [Claude Commands](#claude-commands)
- [Components](#components)
- [Template Commands](#template-commands)
- [Other Commands](#other-commands)

---

## Global Flags

These flags work on **every** `lt` subcommand. They are intercepted before the command's `run()` fires, so the command is never executed when one of them is set.

| Flag | Description |
|--------|-------------|
| `--help`, `-h` | Print human-readable help (usage, aliases, options, examples). |
| `--help-json` | Print the same help as a single JSON document on stdout. Stable contract — see shape below. Intended for AI agents and tooling that want to discover a command's surface programmatically. |
| `--noConfirm` | Skip interactive confirmations (where supported by the command). |

**`--help-json` payload shape** (`HelpJsonShape` in [src/lib/command-help.ts](https://github.com/lenneTech/cli/blob/main/src/lib/command-help.ts)):

```jsonc
{
  "aliases": ["c"],
  "command": "lt server create",
  "configuration": "commands.server.create.*",
  "description": "Create new server",
  "examples": ["server create --name Foo --noConfirm"],
  "features": ["..."],
  "globalFlags": [
    { "flag": "--help",      "type": "boolean", "description": "..." },
    { "flag": "-h",          "type": "boolean", "description": "..." },
    { "flag": "--help-json", "type": "boolean", "description": "..." }
  ],
  "name": "create",
  "options": [
    { "flag": "--name", "type": "string", "required": true, "description": "Server name" }
  ],
  "richHelp": true
}
```

- `richHelp: true` means the command exported a typed `CommandHelp` — `options`, `features`, `examples` and `configuration` are authoritative.
- `richHelp: false` means only gluegun metadata was available — `options` is the empty array, but `globalFlags` is still guaranteed.

---

## CLI Commands

### `lt cli rename`

Renames the current CLI project.

**Usage:**
```bash
lt cli rename <new-name>
```

---

## Server Commands

### `lt server create`

Creates a new standalone NestJS server project in a sibling directory. For an in-workspace API, prefer [`lt fullstack add-api`](#lt-fullstack-add-api).

**Usage:**
```bash
lt server create [name] [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--name <name>` | Server name (preferred over the positional argument) |
| `--description <text>` | Project description |
| `--author <name>` | Author name |
| `--api-mode <Rest\|GraphQL\|Both>` | API mode (ignored with `--next`) |
| `--framework-mode <npm\|vendor>` | Framework consumption mode (ignored with `--next`) |
| `--framework-upstream-branch <ref>` | Upstream `nest-server` branch/tag/commit to vendor (only with `--framework-mode vendor`). Default: the `@lenne.tech/nest-server` version the starter pins, the same version npm mode installs; the default branch only when that tag does not exist (with a warning) |
| `--branch <branch>` / `-b` | Branch of nest-server-starter to use as template |
| `--copy <path>` / `-c` | Copy from local template directory instead of cloning |
| `--link <path>` | Symlink to local template directory (fastest, changes affect original) |
| `--git` | Initialize git repository |
| `--next` | **Experimental:** clone [`nest-base`](https://github.com/lenneTech/nest-base) (Bun + Prisma 7 + Postgres + Better-Auth) instead of `nest-server-starter`. Skips API-mode / vendor-mode / install / lt.config.json processing. |
| `--dry-run` | Print the resolved plan and exit without making any changes |
| `--force` | Override the workspace-detection abort under `--noConfirm` |
| `--public` | Public project: keep the starter's rule that keeps agent notes out of git (see `lt fullstack init`) |
| `--noConfirm` | Skip confirmation prompts |

**Workspace-awareness:** When run inside a directory that already looks like a fullstack workspace (contains `pnpm-workspace.yaml` or `projects/`), the command behaves differently per mode:

- **interactive** → asks for confirmation before creating a stray standalone clone
- **`--noConfirm` without `--force`** → **refuses** with exit code 1 and points the caller to `lt fullstack add-api`. This is the default behaviour for AI agents and CI scripts: fail loud rather than produce a stray clone that pnpm-workspace.yaml does not pick up.
- **`--noConfirm --force`** → proceeds and logs a hint so the override is visible in CI logs.

**CLAUDE.md Patching:** If the project contains a `CLAUDE.md`, the generic API mode description is replaced with the selected mode. In single-mode projects (`Rest` or `GraphQL`), the "API Mode System" documentation section is condensed to a brief note. Skipped when `--next` is used.

**Configuration:** `commands.server.create.*`, `defaults.author`, `defaults.noConfirm`

---

### `lt server module`

Creates a new server module with model, service, controller/resolver.

**Usage:**
```bash
lt server module [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--name <name>` | Module name |
| `--controller <type>` | Controller type: `Rest`, `GraphQL`, `Both`, `auto` |
| `--noConfirm` | Skip confirmation prompts |
| `--skipLint` | Skip lint fix after creation |

**Configuration:** `commands.server.module.*`, `defaults.controller`, `defaults.skipLint`, `defaults.noConfirm`

**ES module projects:** in a project with `"type": "module"`, all four generators (`module`, `object`, `addProp`, `test`) give the relative imports they write or touch their emitted extension (`./x.js`, `../../../core/index.js`), including the import added to `server.module.ts`. A CommonJS project keeps extensionless imports, because nest-server 11 projects start under ts-node, which cannot resolve `./x.js`.

**Enum properties:** the enum itself is yours to write, by convention in `src/server/common/enums/<kebab-case>.enum.ts`. `module`, `object` and `addProp` import it into every file they write that uses it, when the project declares `export enum <Name>` anywhere under `src/` (outside `src/core/`). When it does not exist yet, they print where to create it, and the generated files do not compile until it does.

---

### `lt server object`

Creates a new embedded object (sub-document).

**Usage:**
```bash
lt server object [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--name <name>` | Object name |
| `--skipLint` | Skip lint fix after creation |

**Configuration:** `commands.server.object.skipLint`, `defaults.skipLint`

---

### `lt server permissions`

Scans all server modules and generates a permissions report showing roles, restrictions, and security gaps.

**Usage:**
```bash
lt server permissions [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--path <dir>` | Path to NestJS project (default: auto-detect) |
| `--output <file>` | Output file, relative to the project or absolute inside it; a path outside the project is refused (default: `permissions.<format>`) |
| `--format <md\|json\|html>` | Output format (default: `html` for TTY, `json` for CI) |
| `--open` / `--no-open` | Open report in browser (default: `true` for TTY) |
| `--console` | Print summary to console |
| `--fail-on-warnings` | Exit code 1 on warnings (for CI/CD) |
| `--noConfirm` | Skip confirmation prompts |

**Configuration:** `commands.server.permissions.*`, `defaults.noConfirm`

---

### `lt server addProp`

Adds a property to an existing module or object.

**Usage:**
```bash
lt server addProp [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--type <type>` | Target type: `Module` or `Object` |
| `--element <name>` | Target element name |
| `--skipLint` | Skip lint fix after creation |

**Configuration:** `commands.server.addProp.skipLint`, `defaults.skipLint`

---

### `lt server create-secret`

Creates a random secret key.

**Usage:**
```bash
lt server create-secret
```

---

### `lt server set-secrets`

Sets secrets in environment files.

**Usage:**
```bash
lt server set-secrets [options]
```

---

### `lt server test`

Creates an e2e test file `tests/<name>.e2e-spec.ts` in the API project. Run it from inside `src/`.

**Usage:**
```bash
lt server test <name>
```

The generated test follows nest-server-starter's `tests/project.e2e-spec.ts`: it signs test users up and in through Better Auth (`/iam/sign-up/email`, `/iam/sign-in/email`) with the `TestHelper`, makes the first one an admin, and deletes them from the database at the end. It needs no GraphQL, so it also runs in REST projects. The framework import follows the project's mode (`@lenne.tech/nest-server` or the vendored `src/core`). A project whose `server.module.ts` does not export `imports` gets `imports: [ServerModule]` instead of `[...imports, ServerModule]`.

---

### `lt server convert-mode`

Convert an existing API (NestJS) project between npm mode and vendor mode for `@lenne.tech/nest-server`.

**Usage:**
```bash
lt server convert-mode --to <vendor|npm> [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--to <mode>` | Target mode: `vendor` or `npm` (required) |
| `--upstream-branch <ref>` | Upstream branch/tag to vendor from (only with `--to vendor`) |
| `--version <version>` | nest-server version to install (only with `--to npm`, default: from VENDOR.md baseline) |
| `--dry-run` | Show the resolved plan without making any changes |
| `--noConfirm` | Skip confirmation prompt |

**Behavior:**

- **npm → vendor:**
  - Clones `@lenne.tech/nest-server` from GitHub at the specified tag (default: currently installed version)
  - Copies `src/core/`, `src/index.ts`, `src/core.module.ts`, `src/test/`, `src/types/`, and `LICENSE` to `<api-root>/src/core/`; places upstream `src/templates/` at `<api-root>/src/templates/` (outside `core/` so the runtime E-Mail template resolver works)
  - Applies flatten-fix on `index.ts`, `core.module.ts`, `test.helper.ts`, `core-persistence-model.interface.ts`
  - Rewrites all consumer imports from `'@lenne.tech/nest-server'` to relative paths
  - Merges upstream dependencies dynamically into `package.json`, and raises every pin the project already shares with the vendored core to the core's version when that is newer (never lowered; a framework `devDependency` never raises a runtime pin such as better-auth). If that takes TypeScript to 6 and `tsconfig.json` sets no `strict`, it adds `"strict": false`
  - Rewrites `migrate:*` scripts to use local `bin/migrate.js` with `ts-compiler.js` bootstrap
  - With a nest-server 12.8.7+ core: copies `bin/check-unified-field-types.js` (the `@UnifiedField` type check) and points the starter's `check:unified-field-types` script at it (`node ./bin/check-unified-field-types.js`); `check:raw`, `check:fix` and `check:naf` keep calling the script by name. With an older core, the script and its calls are removed
  - With a nest-server 12+ core (it ships `src/core/modules/migrate/helpers/ts-compiler.cjs`): moves the dev start (`nodemon.json`, `nodemon-debug.json`) and every script that runs sources through ts-node (`start:nodemon`, `docs:ci`) to `node -r ./src/core/modules/migrate/helpers/ts-compiler.js`. A 12 core imports `./x.js`, which ts-node cannot resolve. A ts-node option that `node` has no equivalent for is left alone and listed as a warning. An older core keeps ts-node
  - Adds `check:vendor-freshness` script
  - Creates `src/core/VENDOR.md` with baseline version + commit SHA
  - Prepends a vendor-mode notice block to `CLAUDE.md`

- **vendor → npm:**
  - Extracts baseline version from `src/core/VENDOR.md` (warns if local patches exist)
  - Rewrites consumer imports back to `@lenne.tech/nest-server`
  - Deletes `src/core/`
  - Restores `@lenne.tech/nest-server` dependency in `package.json`
  - Restores `migrate:*` scripts to `node_modules/.bin/` paths, and `check:unified-field-types` to the package bin `nest-check-unified-field-types`
  - Removes vendor artifacts (`bin/`, `migrations-utils/ts-compiler.js`, `migration-guides/`) and `CLAUDE.md` marker

**Examples:**
```bash
# Convert existing npm project to vendor mode at a specific version
cd projects/api
lt server convert-mode --to vendor --upstream-branch 11.24.3 --noConfirm

# Preview what the conversion would do
lt server convert-mode --to vendor --dry-run

# Convert vendored project back to npm with a specific version
lt server convert-mode --to npm --version 11.24.3 --noConfirm
```

**Note:** nest-server tags have **no** `v` prefix — use e.g. `11.24.3`, not `v11.24.3`.

For mode-aware update workflows after conversion, use:
- `/lt-dev:backend:update-nest-server-core` (vendor mode)
- `/lt-dev:backend:update-nest-server` (npm mode)
- `/lt-dev:fullstack:update-all` (coordinated backend + frontend)

---

### `lt server convert-esm`

Convert a nest-server 12 API project from CommonJS to ES modules (`"type": "module"`), npm or vendor mode. These are the steps of the nest-server migration guide 11.43.x → 12.0.x, §17. Run it in the API project or in a workspace root with `projects/api`.

**Usage:**
```bash
lt server convert-esm [--dry-run] [--noConfirm] [--force] [--skip-verify]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--dry-run` | List the file-level changes and findings without writing anything |
| `--noConfirm` | Skip the confirmation prompt |
| `--force` | Convert although the git working tree has uncommitted changes |
| `--skip-verify` | Skip the closing build, server start, `migrate:list` and dev start |

**What it rewrites** (exact rewrites only):
- `package.json`: `"type": "module"`. ts-node scripts (`start:nodemon`, `docs:ci`) and `nodemon*.json` run through the framework loader (`node -r …/helpers/ts-compiler.js`), without `-r tsconfig-paths/register`. In vendor mode the migrate scripts use the core loader directly. lt's own `migrations-utils/ts-compiler.js` is removed and lt's own migration store is replaced by its ES module form, both only when the file is exactly what lt wrote. A project's own store or bootstrap is never overwritten; it is reported instead.
- `tsconfig*.json`: `module` / `moduleResolution: nodenext`, plus `isolatedModules` in the root config. Comments and formatting stay.
- TypeScript in `src/`, `tests/`, `migrations/`, `migrations-utils/`, `scripts/` and the project root (never the vendored `src/core/`):
  - relative imports, re-exports, `import()` and `import('…')` types get `.js` or `/index.js`;
  - `import x = require()` becomes a default import, and JSON imports get `with { type: 'json' }`;
  - `__dirname` / `__filename` become `import.meta.dirname` / `import.meta.filename`.
- Types in decorated signatures that are not classes move to `import type` (TS1272). Classes that drive dependency injection stay value imports.
- `migrations-utils/*.js` become ES modules (`export default createMigrationStore(…)`); a lazy `require` stays synchronous through `createRequire`.
- vitest configs get `resolve.extensions` with `.js` first, so graphql loads once.

**What it reports** (file and line, exit code 1 until fixed):
- Named imports Node cannot see in a CommonJS package, e.g. `import { Connection } from 'mongoose'`. The command asks Node itself, by importing every package once. For a type the fix is `import type`, for a value the default import.
- Decorated declarations typed with a class from the same import cycle. ESM throws `Cannot access 'X' before initialization` at start-up; type them as `WrapperType<X>`.
- Leftover `require()`, `module.exports`, unresolved relative imports, `compilerOptions.paths`.

**Verification:** builds the project, starts the BUILT server (`/health-check`), runs `migrate:list` and starts the dev server. Both traps above pass the test suite, so only a real start shows them. Run the command again after fixing the findings: on an ESM project it re-applies the exact rewrites (idempotent) and checks again, without the clean-tree requirement. The verification runs on macOS and Linux; on Windows the command converts and reports as everywhere, then says which four checks to run by hand.

Requires nest-server 12+: in npm mode the installed package, in vendor mode a core with `modules/migrate/helpers/package.json`.

The reported checks type-check the whole project in memory. A project of about 1,300 TypeScript files takes some 70 seconds and peaks at 3.1 GB, within Node's default heap of about 4.5 GB. For a considerably larger project, raise the heap: `NODE_OPTIONS=--max-old-space-size=8192 lt server convert-esm`.

---

## Local Development Commands

Run multiple lt projects in parallel without port collisions or cross-wiring.
**URL-first**: every project gets stable HTTPS URLs (`<slug>.localhost`,
`api.<slug>.localhost`) served by Caddy. Internal ports are opaque and
auto-allocated. Cross-project state (database, storage, cookies) is
namespaced by slug so projects cannot accidentally interfere.

### `lt dev`

Open the local-orchestration submenu.

**Usage:**
```bash
lt dev
```

**Alias:** `lt d`

---

### `lt dev install`

One-time per-machine setup. Idempotent — re-run anytime to diagnose what's missing. Owns the full Caddy lifecycle via a dedicated LaunchAgent (macOS) / systemd-user unit (Linux) — **does not** use `brew services caddy`, whose hardcoded `/opt/homebrew/etc/Caddyfile` path would crash-loop against our `~/.lenneTech/Caddyfile`. On **Windows**, and on **Linux without systemd** (WSL2 unless `/etc/wsl.conf` has `[boot]` `systemd=true`, most containers), there is no service: `lt dev install` starts Caddy in the background (`caddy run --config ~/.lenneTech/Caddyfile`, log in `~/.lenneTech/caddy.log`), and `lt dev up`, `lt dev test` and `lt dev tunnel` start it again when it is not running, e.g. after a reboot. In WSL, `lt dev install` names the two `/etc/wsl.conf` lines and `wsl --shutdown` for anyone who wants a service instead.

**`lt dev up` is the way to run a project on macOS, Linux and Windows, WSL2 included.** When it fails, it prints the fallback: `pnpm run start` at the project root runs the API on `http://localhost:3000` and the App on `http://localhost:3001`. The CLAUDE.md URL block and the final hint of `lt fullstack init` name the same fallback.

**A Caddy that `lt dev` did not start is never touched.** When port 2019 (the Caddy admin API) is held by another Caddy, `lt dev install`, `up`, `test` and `tunnel` stop with the path of lt dev's Caddyfile and the commands to act on it; `lt dev doctor` reports it as a FAIL. A Caddy counts as lt dev's when its loaded config carries lt dev's marker or serves only hosts lt dev knows, so one started by hand with `~/.lenneTech/Caddyfile` is used as it is.

**Usage:**
```bash
lt dev install
lt dev install --skip-init   # do NOT auto-run `lt dev init` afterwards
```

**Alias:** `lt d i`

**Auto-chaining:** when run from inside an lt-dev-capable project that is not yet initialized, `lt dev install` runs `lt dev init` for that project **afterwards**. Pass `--skip-init` to opt out. This is one hop deep and never recurses — `install` calls the init *helper*, not the init command.

**What it does:**
1. Verifies `caddy` is on PATH (suggests `brew install caddy` / `winget install CaddyServer.Caddy` if missing).
2. Creates `~/.lenneTech/Caddyfile` stub if absent.
3. Stops with a diagnosis when a Caddy lt dev did not start holds port 2019.
4. Detects a conflicting `brew services caddy` registration and asks you to stop it.
5. Writes + bootstraps a dedicated service (Windows: starts Caddy instead, then points at `caddy trust`):
   - **macOS:** `~/Library/LaunchAgents/tech.lenne.lt-dev-caddy.plist` via `launchctl bootstrap gui/<uid>`.
   - **Linux:** `~/.config/systemd/user/lt-dev-caddy.service` via `systemctl --user enable --now lt-dev-caddy.service`; a changed unit is restarted so it applies at once.
6. Waits up to 8s for Caddy's admin endpoint (`http://127.0.0.1:2019/config/`) to respond.
7. Validates the Caddyfile.
8. Reminds you to run the CA trust command **with HOME preserved** (macOS/Linux):
   ```bash
   sudo -E HOME="$HOME" caddy trust
   ```
   Without `-E HOME="$HOME"`, sudo switches HOME to `/var/root` and caddy cannot find its user-scoped CA — this was the bug that blocked the very first install attempt.
9. **Linux:** checks that Caddy may bind ports 80 and 443 as your user. Linux allows ports below 1024 only with the `cap_net_bind_service` capability on the binary. No usual install sets it on the file: Caddy's Debian/Ubuntu package grants it only to its own system service, a binary from GitHub or Homebrew has none, and an update of the binary drops one set by hand. Without it, `lt dev install` prints `sudo setcap cap_net_bind_service=+ep <caddy>` (on the real file, not the PATH symlink) and, when you are at the terminal, offers to run it, then restarts lt dev's Caddy: a running process keeps the capabilities it started with. After a `setcap` by hand, the next `lt dev install` restarts it too, and `lt dev doctor` reports a running Caddy that started without it.
10. **Linux with Caddy's apt package:** the package enables its own system service `caddy.service`, which starts at boot as root on ports 2019 and 80, before lt dev's Caddy. `lt dev install` reports it and offers `sudo systemctl disable --now caddy`; `lt dev up` and `lt dev doctor` name it as the cause of a foreign Caddy.
11. **WSL2:** the browser runs on Windows and needs Caddy's root CA in the Windows store. `lt dev install` checks it (`certutil.exe -user -store Root <thumbprint>`) and offers to import it into the current Windows user's trusted roots (`certutil.exe -user -addstore Root …`, no admin rights; Windows asks once); without a terminal it prints that command. Firefox keeps its own store.

**WSL2 networking:** WSL2's default NAT networking forwards a Windows `localhost` connection into WSL, possibly from the Windows host's address on the virtual switch. Every lt site block lets loopback in and aborts everything else (LAN protection), so in WSL NAT networking it also lets that one address in: the VM's default gateway, read once per `lt` run, because it changes with every WSL restart. Only when `wslinfo --networking-mode` reports `nat`, and never inside a container (a Docker container on a WSL2 kernel would otherwise allow the Docker bridge, which forwards published ports from the LAN). Mirrored networking needs nothing extra. `LT_DEV_WSL_HOST_ADDRESS=<ip>` sets the address by hand when the detection is wrong, `LT_DEV_WSL_HOST_ADDRESS=none` turns it off; `lt dev doctor` shows the address in use.

**Logs:** `~/.lenneTech/caddy.log`, `~/.lenneTech/caddy.err.log`.

---

### `lt dev uninstall`

Symmetric counterpart to `lt dev install`. Removes the LaunchAgent / systemd-user unit and stops the Caddy daemon. On Windows it stops lt dev's own Caddy and leaves a Caddy it did not start running. Does **not** remove the caddy binary itself.

**Usage:**
```bash
lt dev uninstall              # interactive: asks whether to purge Caddyfile + logs
lt dev uninstall --purge      # also remove ~/.lenneTech/Caddyfile + caddy logs
lt dev uninstall --noConfirm  # skip the purge prompt (keep files)
```

**Alias:** `lt d un`

**What it does NOT touch:**
- the `caddy` binary (use `brew uninstall caddy` if you want to remove the tool too)
- per-project state under `<project>/.lt-dev/` (use `lt dev down`)
- the trusted CA in the system keychain (use `sudo -E HOME="$HOME" caddy untrust` if desired)

---

### `lt dev init`

Initialize an existing project for `lt dev` and apply idempotent env-aware patches. Safe to run multiple times; safe to run after `lt fullstack init`.

**Usage:**
```bash
lt dev init
lt dev init --skip-install   # do NOT auto-run `lt dev install` first
```

**Alias:** `lt d init`, `lt d migrate`, `lt d m` (`migrate` is the former name, kept for backwards compatibility)

**Auto-chaining:** if the machine has not been prepared yet (no `lt dev install` has run), `lt dev init` runs the install step **first**, then initializes the project. Pass `--skip-install` to opt out. This is one hop deep and never recurses — `init` calls the install *helper*, not the install command.

**What it does:**
1. Detects the workspace layout (monorepo `projects/api`+`projects/app`, or standalone).
2. Builds the project identity (slug from `package.json` "name", subdomains).
3. Patches legacy hardcoded ports in `config.env.ts` (`port: 3000`), `nuxt.config.ts` (`port: 3001`, vite proxy target), `playwright.config.ts` (`baseURL`/`host`/`url`) to env-overridable form. Defaults preserved, idempotent.
4. Persists the entry to `~/.lenneTech/projects.json` (override path via `LT_DEV_REGISTRY_PATH`).
5. Adds `.lt-dev/` to the project's `.gitignore`.
6. Injects (or refreshes) a "Local Development (lt dev)" URL block into the `CLAUDE.md` and `AGENTS.md` files at the workspace root and inside each subproject — bracketed by HTML comment markers. Both files get the same block, so files kept identical stay identical; a symlinked file, or one whose real path leaves the project, is skipped. The vendor-mode notices that `lt fullstack init`, `add-app`, `update` and `convert-mode` write go into both files the same way.


---

### `lt dev up`

Start API + App behind Caddy. Allocates internal ports (4000+), spawns processes detached, persists PIDs to `<root>/.lt-dev/state.json`.

`lt dev up` reports "Started" only once every freshly started component listens on its internal port, so it returns after the boot, not before it. When a component dies during its start (for example in `migrate:up`), or is still running without listening after 60 seconds (the grace window `lt dev status` uses too), the command exits 1 and prints the last lines of `.lt-dev/api.log` or `.lt-dev/app.log`. A component that was already running is kept and not waited for.

A running stack answers only requests from this machine: every site block in `~/.lenneTech/Caddyfile` aborts connections from other addresses (`@lt_remote not remote_ip 127.0.0.0/8 ::1` + `abort @lt_remote`). Caddy itself still listens on all interfaces, because macOS lets an unprivileged process bind ports below 1024 only on the wildcard address. `lt dev up` rewrites the project's block, also when the stack is already running, and removes the `default_bind 127.0.0.1 [::1]` that CLI 1.51.0/1.51.1 wrote: with it, Caddy could not bind port 443 on macOS and every reload failed. If Caddy did not even start because of that line (after a reboot, for example), `lt dev up`, `lt dev test` and `lt dev tunnel` repair the file first and wait for the service to restart Caddy.

**Worktrees:** in a git worktree without a ticket marker (a Claude Code worktree under `.claude/worktrees/<name>`, or one made with `git worktree add`), the stack runs as `<slug>-wt-<folder>`: own URLs (`<slug>-wt-<folder>.localhost`), own registry entry and Caddy block, own database (`<base>-wt-<folder>`, empty at the start), so it runs next to the main checkout instead of sharing its stack. Folder names longer than 24 characters, and names ending in `-test`, `-test-<n>`, `-local` or `-dev` (endings the test stacks use), are shortened and get a short hash. `lt ticket start` refuses ticket ids `wt` and `wt-…`. The main checkout, `lt ticket` worktrees (the marker wins) and worktrees of a bare repository keep their identity. `lt dev down`, `lt dev status` and `lt dev test` resolve the same identity; the CLAUDE.md URL block is not written in such a worktree, so its URLs never reach a commit.

**Usage:**
```bash
lt dev up
```

**Alias:** `lt d u`

**Flags:**
- `--api-compiled` — run the API **compiled** (`node dist/src/main.js`) instead of ts-node. Trades hot reload for stability: under sustained browser / dev-SSR load the ts-node API process intermittently dies without a stacktrace (DEV-2525); the compiled `node` process does not. Opt-in — omit it for the default ts-node hot-reload start. Details:
  - Builds the API first, then applies pending migrations (`migrate:up`) for parity with the default `migrate:up && start:local`; a failed migration aborts the start rather than booting against a half-migrated DB.
  - Auto-falls-back to the ts-node `start` if the build fails or produces no `dist` entry, so you never end up with a dead API.
  - Only takes effect when the API actually (re)starts. A healthy running API is kept as-is — run `lt dev down` first to switch a live ts-node API to compiled.
  - Accepted spellings: `--api-compiled` or `--api-compiled=true`.

**Environment variables injected:**
| Variable | Consumer | Example value |
|----------|----------|---------------|
| `PORT` | Nest (api) / Nuxt (app) | auto-allocated 4000+, skipping the ports `fetch` refuses (4045, 4190) |
| `HOST`, `NITRO_HOST` | Nuxt / Nitro bind address (both components; Nest ignores them) | `127.0.0.1` |
| `BIND_ADDRESS`, `NSC__HOSTNAME` | Nest bind address (API only): the starter maps `BIND_ADDRESS` onto `hostname`, `NSC__HOSTNAME` sets it in every nest-server project. Without them Nest listens on every address and the internal port is reachable from the LAN | `127.0.0.1` |
| `BASE_URL` / `NSC__BASE_URL` | nest-server canonical API URL | `https://api.crm.localhost` |
| `APP_URL` / `NSC__APP_URL` | nest-server frontend origin (CORS, BetterAuth) | `https://crm.localhost` |
| `NUXT_API_URL` | Nuxt vite-proxy target for `/api`, `/iam`, … | `https://api.crm.localhost` |
| `NUXT_PUBLIC_API_URL` | Nuxt `useRuntimeConfig().public.apiUrl` | `https://api.crm.localhost` |
| `NUXT_PUBLIC_SITE_URL` | Nuxt `useRuntimeConfig().public.siteUrl` + Playwright | `https://crm.localhost` |
| `NUXT_PUBLIC_API_PROXY` | always `false` — Caddy + cookie-domain make it obsolete | `false` |
| `NG_API_URL`, `NG_PUBLIC_API_URL`, `NG_PUBLIC_SITE_URL`, `NG_PUBLIC_API_PROXY` | the same values for an Angular app (ng-base-starter reads `NG_*`); set for every app, whatever its framework | as their `NUXT_*` counterparts |
| `NG_PUBLIC_STORAGE_PREFIX` | namespaces localStorage of an Angular app (ng-base's `LtStorageService`). A Nuxt app gets no prefix: nothing in the Nuxt stack reads `NUXT_PUBLIC_STORAGE_PREFIX`, and browser storage is per origin anyway | `crm` |
| `NUXT_SESSION_PASSWORD` | Nuxt/h3 `useSession` — only projects that added h3 sessions or `nuxt-auth-utils` read it; the Better-Auth default stack ignores it | `a1b2…` (32 hex chars) |
| `NSC__MONGOOSE__URI` | nest-server Mongoose URI — not for an API on SQL alone (see below) | `mongodb://127.0.0.1/crm-local` |
| `NSC__DATABASE__URL` | nest-server `database.url` (API only, projects on PostgreSQL / MySQL / MariaDB) | the project's URL, database replaced: `postgres://crm_app:…@127.0.0.1:5432/crm-2314` |
| `NSC__DATABASE__OWNER_URL` | nest-server `database.ownerUrl` (API only, when the project configures an owner) | `postgres://crm_owner:…@127.0.0.1:5432/crm-2314` |
| `NSC__DATABASE__SQL_ENGINE` | nest-server `database.sqlEngine` (API only), when only the shell or the API's `.env` names the engine: a ticket worktree has no `.env`, and nest-server would fall back to `typeorm` | `kysely` |
| `DATABASE_URL` | Postgres convenience URL for projects outside nest-server (nest-base); nest-server never reads it. Not set for a project on PostgreSQL / MySQL / MariaDB, where it would name a database that does not exist | `postgresql://crm-local:crm-local@localhost:5432/crm-local` |

**Projects on PostgreSQL / MySQL / MariaDB (nest-server 12.1+).** `lt dev` recognises one by the
SQL URL the API itself would use, in the API's own order: `NSC__DATABASE__URL` /
`NSC__DATABASE__OWNER_URL` exported in the shell, then in the API's `.env`, then a `database` URL
in `src/config.env.ts` (comments do not count, so the starter's commented-out example does not
either). nest-server-starter's PostgreSQL variant has no URL literal: once `PROJECT_SQL_ENGINE` is
set in `src/config.env.ts` (or `NSC__DATABASE__SQL_ENGINE` in the shell or `.env`), `lt dev` builds
both URLs from `LOCAL_POSTGRES` and the `dbName` of the `local` block, as the starter's
`localDatabase()` does, unless the environment names a URL. A `pg` or `mysql2` dependency alone is not a sign: an API may use them for something
else. Each stack then gets its own database on the same server: same scheme, credentials, host and
options, only the database name changes.

- The base dev stack keeps the database its configuration names, so your data stays where it is.
  Ticket stacks get `<base>-<id>`, `lt dev test` gets `<base>-test` (`-test-<n>` per shard).
- One local PostgreSQL server serves every project on the machine, like the local MongoDB: the
  `postgres` service of nest-server-starter's `docker-compose.yml` (Compose project `lt-postgres`,
  127.0.0.1:5433). `lt dev` never starts it. From a second project, start it with
  `docker compose --profile postgres up -d --no-recreate`: a plain `up` recreates the container and
  restarts the server under every running stack. Its first start creates the databases in
  `POSTGRES_APP_DATABASES`, which `lt fullstack init` and `lt server create` name after the project
  together with `dbName`; `lt dev up` creates every other one.
- A ticket worktree has no `.env` of its own (git does not check out ignored files). Without one,
  `lt dev` reads the URL from the main checkout's API `.env`; a `.env` in the worktree wins.
- A missing database is created before the API starts, as the owner role (so it owns it), and the
  application role gets access: `CONNECT` on PostgreSQL, row privileges on MySQL / MariaDB. The
  owner therefore needs `CREATEDB` (PostgreSQL) or `CREATE` plus `GRANT OPTION` on the stack
  databases (MySQL / MariaDB, e.g. `GRANT ALL PRIVILEGES ON \`crm%\`.* TO … WITH GRANT OPTION`).
  The error names the missing privilege.
- A stack database of its own needs an owner URL (`NSC__DATABASE__OWNER_URL` / `database.ownerUrl`).
  Without one nest-server creates no table, so a new database would stay empty and stop the API's
  boot. Then only the base dev stack runs on SQL (on the configured database); `lt dev test`
  refuses, and a ticket stack shares the configured database with a warning.
- `lt dev` uses the API's own `pg` / `mysql2` package. It creates and drops databases only on a
  server on this machine (`localhost`, `127.x`, `::1`, a socket), judged by the host the driver
  connects to: on PostgreSQL also a `host` / `hostaddr` in the URL's query, and `PGHOST` when the
  URL names no host. A URL pointing elsewhere is reported: `lt dev up` then runs on the configured database, shared by every stack, and
  `lt dev test` refuses to run, because an E2E suite must not touch your data.
- An API on SQL alone (no `mongoose` configuration, no `NSC__MONGOOSE__URI`) gets no
  `NSC__MONGOOSE__URI`. The variable would make `mongoose` explicit, and nest-server would open a
  MongoDB connection the project never configured.
- `lt ticket stop`, `lt dev prune` and the sweep in `lt dev up` remove the SQL databases with the
  same guards as the MongoDB ones. The database the configuration names is never removed.

`NUXT_SESSION_PASSWORD` exists because `lt dev test` serves the **built** Nitro server, which
reads no `.env` — so a project that keeps its password there watched every login answer 500
(`H3Error: Empty password`). Resolution order: a value exported in the shell, then the app's own
`.env`, then a fallback derived as `HMAC-SHA256(machine salt, 'lt-dev:session:<slug>')` truncated
to 32 hex chars. `lt dev` only fills the gap — it never replaces a value the project chose.

The salt lives at `~/.lenneTech/dev-session-salt` (created once, mode 0600; override the path with
`LT_DEV_SESSION_SALT_PATH`). It is what makes the value unguessable: the slug itself is public —
it is the app's hostname, an Angular app ships it to every browser as `NG_PUBLIC_STORAGE_PREFIX`,
and `lt dev tunnel` can put that app on a public URL — so an unsalted derivation would hand any visitor the key that seals
the stack's session cookies. Keying on the slug also means the dev stack, the `lt dev test` stack
and each `--shard` stack get **different** passwords, so one stack's cookies never validate
against another's.

**Override the binary** for both spawns via `LT_PNPM_BIN` (e.g. `LT_PNPM_BIN=/usr/local/bin/pnpm lt dev up`).

**Pre-flight guards (exit code 1 each):**
- Caddy not installed (`lt dev install` first)
- Caddy daemon not running (run `lt dev install` — it bootstraps the lt-dev service)
- A FRESHLY allocated internal port is already in use by a foreign process

**Health-aware (re)start (idempotent):** `lt dev up` is safe to re-run. It probes
the actual internal ports — not just the recorded supervisor PID — so it can tell
a still-serving component from a *crashed* one (the supervisor / nodemon survives a
ts-node crash and the recorded PID stays alive while nothing listens on the port).
Behaviour:
- **All present components truly serving** → no-op, exits 0 with "already running".
- **Still booting** (PID alive, port not bound yet, within the 60 s startup grace
  window) → KEPT, not restarted. Re-running `lt dev up` while the API is still
  booting must not kill and restart the still-booting component.
- **Some serving, some down** → restarts ONLY the down (`crashed`/`dead`)
  component(s); a running or still-booting one keeps its PID untouched.
- Before respawning a crashed component it terminates that supervisor's whole
  process group (so its idle `nodemon` doesn't leak / stack a second one) and
  reclaims any orphaned listener still squatting the reused port. A recorded PID
  whose process started at another time than recorded is no supervisor of this
  stack: it is dropped and left running, and the component counts as `dead`.

This is the fix for the "`status` says api running but no data loads" case: a
crashed ts-node dev API is healed by simply re-running `lt dev up`. The **automatic**
heal keeps ts-node (it does not silently switch to compiled `node dist`, so code
edits still hot-reload); pass the explicit `--api-compiled` flag (see **Flags** above)
when you deliberately want to trade hot reload for compiled stability.

**Logs:** `<root>/.lt-dev/api.log`, `<root>/.lt-dev/app.log` (append-mode).

---

### `lt dev down`

Stop processes started by `lt dev up` and remove the project's Caddy block.

**Usage:**
```bash
lt dev down
```

**Alias:** `lt d d`

Sends `SIGTERM` to the detached process group (negative PID) so descendants — Vite, the Nest watcher, etc. — receive the signal too. PID values from `state.json` are validated before signaling. The recorded PID is a wrapper (`pnpm dev`), and it can exit before the server it started: when that PID is gone but its process group still runs, the group is stopped all the same and reported as `had exited; stopped the processes it left running`, never as `already dead`. That holds only while every process of the group runs inside the project: a `state.json` that outlived its processes (a reboot, a killed `lt`) can name a PID whose number now belongs to an unrelated group, which is left running and reported. The same holds for a PID that runs: `lt dev up` and `lt dev test` record when each process started, and a PID whose process started at another time (the OS hands numbers on after a reboot or a crash), or whose start cannot be read, is never signalled; it is dropped from `state.json` and reported as `already dead; its pid now belongs to another process, left running`. A `state.json` written by an older CLI has no start times and keeps the checks above, as does every session on Windows, where the start time is not read. Best-effort: removes the project's Caddy block and reloads even if no session was active.

---

### `lt dev prune`

Remove the leftovers that accumulate around parallel ticket work.

**Usage:**
```bash
lt dev prune             # interactive (confirms DB drops, default yes)
lt dev prune --dry-run   # show the plan, change nothing
lt dev prune --noConfirm # documented default without a prompt
```

Collects four classes of orphans:

1. **Orphaned ticket databases** of the current project — `<base>-<id>` (+`-test`, `-test-<n>`) whose ticket has neither a live worktree nor a live registry entry. Ticket ids come from this repo's own `feat/*` branches (the durable record `lt ticket stop` keeps), never from name shapes — so sibling projects sharing a name prefix are safe. Databases recorded via `lt ticket stop --keep-db` are never touched.
2. **Stale shard test databases** (`<base>-test-<n>` from `lt dev test --shard`) when no test session is running.
3. **Stacks of deleted worktrees** of the current project — the registry entries `lt dev up` / `lt dev test` marked as worktree stacks (`<slug>-wt-<folder>`) whose folder is gone and which git no longer lists (`git worktree remove`, or `git worktree prune` after deleting the folder by hand; a worktree whose folder only moved with the main checkout or sits on an unmounted volume stays). Their databases (`<base>-wt-<folder>`, `-test`, `-test-<n>`) are dropped first; only then do the entry and its Caddy block go. Anything uncertain (no database listing, a drop that failed, a name a kept or live record protects) keeps the record for a later run.
4. **Dead registry entries** (any project, worktree stacks excepted) — the recorded path no longer exists, so the entry and its reserved internal ports are reclaimed. Databases of dead MAIN projects are never dropped (a deleted folder is not consent to destroy data).

`lt dev up` runs the same collection automatically after a successful start (opt out with `--no-prune`), so restarting an environment always cleans up after its predecessors. Database access uses `mongosh` when available and falls back to the project's own `mongodb` driver otherwise — a machine without mongosh no longer silently skips every drop.

A project on PostgreSQL / MySQL / MariaDB gets the same sweep on its own SQL server (local servers only, through the API's `pg` / `mysql2`). Classes 1 to 3 apply there under the same guards, and the database the API's configuration names is never removed.

---

### `lt dev status`

Show what is registered + running.

**Usage:**
```bash
lt dev status         # current project
lt dev status --all   # every project in the registry
```

**Alias:** `lt d s`

The current-project view shows subdomains → upstream ports, db URI, per-component
health, and live `lsof` state. **Health is honest:** a component is reported
`running` only when its supervisor PID is alive AND its internal port is actually
bound. A component that is PID-alive but not yet bound is `starting (booting — port
not bound yet)` during the first 60 s after `lt dev up` (the slow API boot: swc
compile + Mongo + Better Auth + migrations) — booting, not down, so no restart is
suggested. Once that grace window elapses with the port still free, a supervisor
that survived a ts-node crash (PID alive, port free) is shown as `crashed
(supervisor up, port not listening)` instead of the old misleading `running`, with
a hint to run `lt dev up` to restart just that one.

The `--all` view lists every project with a single indicator:
- `●` (green) — all present components serving
- `◐` (cyan) — `starting` (booting within the startup grace window — give it a moment)
- `◐` (yellow) — `degraded` (some up, some down) or `crashed` (supervisor up, port free)
- `○` (dim) — stopped

A single `lsof` snapshot covers every registered port, so `--all` stays fast.

---

### `lt dev tunnel`

Expose a running `lt dev up` project to the public internet via a Cloudflare Quick Tunnel. Foreground command — runs until Ctrl-C.

**Usage:**
```bash
lt dev tunnel              # tunnel the App
lt dev tunnel --api        # tunnel the API instead
```

**Alias:** `lt d tun`

**What it does:**
1. Checks `cloudflared` is on PATH (suggests `brew install cloudflared` otherwise).
2. Confirms the Caddy daemon is up (`lt dev install` must have run).
3. Spawns `cloudflared tunnel --url https://<slug>.localhost --http-host-header <slug>.localhost --no-tls-verify`. The host-header rewrite is required — without it Caddy would not match the project block for the random `*.trycloudflare.com` hostname.
4. Waits for cloudflared to publish the public URL (usually 5-10s) and prints it prominently.

**Caveats (also printed at runtime):**
- Auth cookies on the localhost domain are NOT valid on the `*.trycloudflare.com` URL — users log in again on the tunnel URL.
- Better-Auth's `trustedOrigins` won't include the random tunnel URL — login flows that validate the origin reject the request unless the URL is added explicitly to the API config.
- Default tunnels expose ONLY the App. For full external usage (e.g. external client calling the API), start a second `lt dev tunnel --api` in another shell — the API will be reachable on its own `*.trycloudflare.com` URL.

**Not yet supported (intentional scope limit):**
- Named tunnels with a persistent URL (`cloudflared tunnel create`)
- Multi-host tunneling in one process
- Background/detached mode

---

### `lt dev doctor`

Diagnose Caddy / CA / DNS / port issues. Exit code 0 = all green, 1 = at least one FAIL.

**Usage:**
```bash
lt dev doctor
```

**Alias:** `lt d doc`

**Checks:**
1. `caddy` on PATH
2. Caddy daemon running (admin endpoint `:2019` reachable)
3. Caddyfile validates
4. Caddyfile is free of the `default_bind 127.0.0.1 [::1]` that CLI 1.51.0/1.51.1 wrote (macOS refuses that bind; any `lt dev up` removes it)
5. Caddy serves the current Caddyfile: the config loaded in the daemon (`GET :2019/config/`) matches `caddy adapt` of the file. A failed reload, such as a bind error, leaves Caddy on its old routes while checks 2, 3 and 6 stay green, because `caddy validate` never binds. Read-only, doctor never reloads.
6. Ports 80 + 443 free or held by Caddy
7. `*.localhost` resolves to `127.0.0.1` (RFC 6761)
8. **Linux:** Caddy may bind ports 80 and 443 (`cap_net_bind_service`); FAIL with the `setcap` command otherwise
9. **WSL2:** Windows trusts Caddy's root CA (the browser runs on Windows; FAIL points at `lt dev install`), and which Windows host address lt dev's sites accept in NAT networking
10. Registry status

---

### `lt dev vscode`

Apply a verified low-memory profile to VS Code's **user** settings. Targets the per-workspace TypeScript servers, which dominate memory once several monorepos are open at once: every workspace root spawns its own semantic TS server, so eight monorepos with an `api` and an `app` root each add up to 16 of them.

**Usage:**
```bash
lt dev vscode              # preview, then apply after confirmation
lt dev vscode --dry-run    # show the diff, write nothing
lt dev vscode --explain    # print the profile with reasons + the keys left out on purpose
lt dev vscode --revert     # remove the profile keys again
lt dev vscode --variant cursor   # limit to one: code | insiders | cursor | vscodium
lt dev vscode --noConfirm  # skip the confirmation prompt
```

**Alias:** `lt d vsc`

**Profile:**

| Key | Value | Why |
|---|---|---|
| `typescript.tsserver.maxTsServerMemory` | 2048 | Per-server heap ceiling; the default is 3072 and multiplies across every open root |
| `typescript.preferences.includePackageJsonAutoImports` | `off` | Auto-import stops scanning every package.json — the largest monorepo win |
| `typescript.disableAutomaticTypeAcquisition` | `true` | Skips the `@types` download/scan pass |
| `files.watcherExclude` | node_modules, dist, `.nuxt*`, `.output*`, .git internals | Keeps the file watcher off generated trees |
| `search.exclude` | node_modules, dist, `.nuxt*`, `.output*` | Keeps full-text search from indexing them |

The globs are `.nuxt*` / `.output*`, not the bare names: a glob segment matches whole path segments, so `**/.nuxt/**` would leave the sibling build dirs (`.nuxt-check` from the check chain, `.nuxt-test` / `.output-test` from `lt dev test`) watched and indexed — and a `.output-test` tree is 37-294 MB.

**Safety:** JSONC-aware via `jsonc-parser`, so comments and formatting in a hand-maintained `settings.json` survive. Refuses to write into a file it cannot parse or a symlink, backs up to `settings.json.bak` (the **first** backup is kept, so a later run — including `--revert` — cannot overwrite the record of the pre-tuning state), and merges the object-valued exclude maps so hand-added entries are kept. Re-running is a true no-op.

**`--revert`** subtracts only the entries this profile contributed, so a hand-maintained exclusion is never removed along with them. For the scalar keys it deletes the key, restoring VS Code's own default — an explicit value that preceded the tuning is not restored; that is what the `.bak` is for.

**Detects:** VS Code, VS Code Insiders, Cursor, VSCodium — every variant whose user settings file exists.

**After applying**, restart VS Code (or run *Developer: Reload Window*) — the TypeScript servers read these settings at startup, so nothing changes until they do.

Run `--explain` to see three commonly recommended keys the profile deliberately omits, each with the manifest check or measurement that ruled it out.

---

### `lt dev test`

One-shot E2E wrapper: brings up an isolated test stack next to the `lt dev up` session (own URLs `<slug>-test.localhost` / `api.<slug>-test.localhost`, own ports, own Caddy block, own database `<…>-test`), runs `test:e2e` against it, and tears the stack down afterwards. The dev session is never touched.

**Usage:**
```bash
lt dev test                      # App E2E against the isolated stack, auto teardown
lt dev test --keep               # leave the test stack up afterwards
lt dev test down                 # tear a leftover test stack down
lt dev test --api                # API E2E (projects/api) — no stack, no Caddy
lt dev test --debug              # PWDEBUG=1 + HEADED=1
lt dev test --shard [N|auto]     # split across N isolated stacks (bare --shard = 2)
lt dev test -- --ui spec.ts      # everything after `--` is forwarded to playwright
```

**Alias:** `lt d t`

**Behaviour (App mode):**
1. Pre-flight: Caddy installed + daemon running, and `playwright.config.ts` env-aware (otherwise abort; `--force` overrides). Then the test ports are reserved. A port that a process still listens on is freed only when that process is a leftover: it runs inside this project (its working directory, and not in another checkout nested in it, such as a worktree under `.claude/worktrees/`), and whatever started it is gone (the leader of its process group has exited, or was adopted by init and runs inside the project as well). That is what an earlier run leaves behind when it was killed outright; the run logs it. A process whose starter still runs (a server started by hand in a terminal, an editor or an agent's shell), one in the process group of an app launched from the Dock, and any process outside the project are left alone, and the run aborts, naming it. On Windows the run always aborts there.
2. Builds the API and applies pending migrations to the test DB (`migrate:up`, with the API's own env, so it hits the same DB). A failed migration aborts the run; a project without a `migrate:up` script starts unmigrated. When the API has a `seed:test` script, it runs next, with the same env (a plain `seed` script never runs: those follow no common contract, one goes through the REST API, which is not up yet). It has to be repeatable, since the test DB outlives every run, and a failed seed aborts the run too. Then starts the compiled API. Without a build output it falls back to the project's `start` script, which migrates by itself; with a `seed:test` script the CLI migrates and seeds first. From here on the session file names the API, so a run that ends in the App build below (Ctrl-C, a failed build) still stops it.
3. Builds the App (`nuxt build`) and serves the Nitro output. With `--shard`, shard 1 builds and the other shards serve the same build. A shard that finds no built entry aborts instead of starting `nuxt dev`, which would rewrite the build directory shard 1 serves from.
4. Waits for both to answer and aborts if either never does, so the suite never runs against a dead stack.
5. Runs `test:e2e [forwarded args]` in the App with the `.lt-dev/.env.test` bridge loaded and the test build dirs set (`NG_OUTPUT_DIR` / `NITRO_OUTPUT_DIR` = `.output-test`, `NUXT_BUILD_DIR` = `.nuxt-test`), so a spec that starts the built server itself finds this run's build. Before that it installs the Chromium build the App's Playwright needs (`playwright install chromium`). On Linux the browser also needs system libraries no download brings (Ubuntu Server, WSL). `lt dev test` runs `ldd` on the installed Chromium binaries, because Playwright's own check misses the Chrome for Testing folders, and when a library is missing it says which and names the one command that installs them: `sudo env "PATH=$PATH" pnpm exec playwright install-deps chromium`.
6. Tears the stack down (processes, Caddy block, env bridge, session file) unless `--keep` is set. A component whose recorded process already exited is stopped through its process group, so a server its `pnpm` wrapper left behind does not keep the port; a group that no longer runs inside the project is left alone, as in `lt dev down`, and so is a recorded process whose start time differs from the recorded one.
7. Reports the result. A run fails when the runner exits non-zero, and also when no test passed: Playwright exits 0 when every test was skipped (a spec that expects ports 3000/3001 skips itself here, because the test stack runs on the URLs in `.lt-dev/.env.test`). The counts come from a small reporter the CLI adds next to the project's own through Playwright's `PW_TEST_REPORTER` variable, so the project's reporters, a no-skips gate included, keep running; a CLI `--reporter` would replace them. The result line names the counts (`Tests passed: 47 passed, 2 skipped.`). `--list` and an empty selection that Playwright accepts (`--pass-with-no-tests`, `--only-changed` with nothing changed, `--test-list`) stay green. When no counts arrive (Playwright before 1.40, a `PW_TEST_REPORTER` your shell already sets, a `test:e2e` script that is not Playwright), the exit code decides alone, and the run says so. With `--shard` the counts of all shards are added up.

The test DB outlives the run: the CLI never drops it. That is why step 2 migrates it: without the migration the DB drifts behind every environment that does migrate. A project whose Playwright global-setup resets the DB gets it passed as `MONGO_URI`.

**When to use this vs. `pnpm run test:e2e` directly:**
- Use **`lt dev test`** for TDD loops, ad-hoc reproduction, or when you want a single-command "isolated stack + run + teardown" flow.
- Use **direct `pnpm run test:e2e`** (or VS Code Playwright Extension, IDE test runners) for everyday work — the auto-injected `playwright.config.ts` bridge loads the `.lt-dev/.env` automatically, so the env is correct without the wrapper.

---

### ENV bridge for external test runners

`lt dev up` writes a `<root>/.lt-dev/.env` file with the following keys:

| Key | Source |
|-----|--------|
| `BASE_URL`, `APP_URL`, `NSC__BASE_URL`, `NSC__APP_URL` | Identity → `https://api.<slug>.localhost` / `https://<slug>.localhost` |
| `NUXT_API_URL`, `NUXT_PUBLIC_API_URL`, `NUXT_PUBLIC_SITE_URL` | Same URLs for Nuxt |
| `NUXT_PUBLIC_API_PROXY` | Always `false` under `lt dev` |
| `NG_API_URL`, `NG_PUBLIC_API_URL`, `NG_PUBLIC_SITE_URL`, `NG_PUBLIC_API_PROXY` | The same values for an Angular app |
| `NG_PUBLIC_STORAGE_PREFIX` | Project slug (Angular apps; no Nuxt counterpart) |
| `NUXT_SESSION_PASSWORD` | The app process's h3 session password — lets a suite tell a stack that can log in from one that 500s on every login, and seal its own cookie to skip the login form |
| `NSC__MONGOOSE__URI`, `DATABASE_URL` | Project-namespaced DB URI (when `dbName` known) |
| `LT_DEV_ACTIVE`, `LT_DEV_DB_NAME` | Marker keys for consumers |
| `NODE_EXTRA_CA_CERTS` | Path to Caddy's root CA cert (auto-detected) |

Because `NUXT_SESSION_PASSWORD` is a session-sealing key, the bridge file is written with mode
`0600` (and chmod'ed on every rewrite, since a file created by an older `lt` would otherwise keep
its `0644`). It is gitignored via `.lt-dev/`. Treat it as credential-bearing when deciding what
else may be written there.

Additionally, `lt dev test` exports two build-directory keys into the app process it
spawns. They are **not** written to the bridge file — they scope one run, not the
project:

| Key | Value | Why |
|-----|-------|-----|
| `NUXT_BUILD_DIR` | `.nuxt-test` | Nuxt holds its lock on the build dir (`acquireLock(nuxt.options.buildDir)`). Sharing `.nuxt` with a parked `nuxt dev` did not interleave writes — it made the test build **abort** with "Another Nuxt dev is already running", so the app never came up and every spec failed on a missing selector. That reads like broken specs while being pure infrastructure. |
| `NITRO_OUTPUT_DIR` | `.output-test` | A separate axis: `buildDir` and Nitro's `output.dir` are unrelated knobs. `lt dev test` serves the production bundle, so it rebuilds on every run and used to overwrite the `.output` a local `pnpm run build` was using. |

**The project must forward both**, or the isolation silently degrades to the shared
directories. `nuxt-base-starter` ≥ 2.16.0 does this out of the box:

```ts
// nuxt.config.ts
buildDir: process.env.NUXT_BUILD_DIR || '.nuxt',
nitro: { output: { dir: process.env.NITRO_OUTPUT_DIR || '.output' } },
```

**Neither key is framework-native**, despite the prefixes — verified against
`@nuxt/schema`, `nitropack` and `c12`: none of them reads `NUXT_BUILD_DIR` or
`NITRO_OUTPUT_DIR`. Both levers are opened by the project's own `nuxt.config.ts`,
which is why the two-line snippet above is required rather than optional. (Singling
one of them out as "not a framework feature" reads as if the other one were, and a
reader acting on that forwards only half — leaving exactly the collision this
section exists to prevent.) For projects that have not adopted it, the CLI keeps a
`.output/server/index.mjs` fallback when locating the built server.

A project that ignores both keys still works; it just loses the isolation, so a
`lt dev test` run and a parked `nuxt dev` collide again.

`lt dev init` injects a tiny `// >>> lt-dev:bridge v2 >>>` block at the top of `playwright.config.ts` that loads this file at config-load time — making Playwright (CLI, IDE, VS Code extension) automatically use the `lt dev` URLs and trust the local CA, without inheriting the parent shell.

`lt dev down` removes the bridge file so subsequent runs without `lt dev up` fall back cleanly to the classic `localhost:3000`/`localhost:3001` defaults.

---

## Ticket Commands

One fully isolated dev environment per ticket: a git worktree on its own branch, its own
`lt dev` stack, its own URLs (`<slug>-<id>.localhost`), its own ports, and its own database
(`<base>-<id>`). Several tickets run side by side without colliding.

### `lt ticket start`

Create a ticket environment: worktree + branch + isolated stack.

**Usage:**
```bash
lt ticket start DEV-2200
lt ticket start login-fix --as lf
lt ticket start DEV-2200 --base origin/develop --no-up
```

**Parameters:**

| Parameter | Description | Default |
|-----------|-------------|---------|
| `<name>` | Ticket id (`DEV-2200` → id `2200`) or free feature name (slugified) | — |
| `--as` | Explicit short id, overriding the derived one | derived from name |
| `--base` | Base ref for the new branch | probes `origin/dev` → `develop` → remote HEAD → `main` → `master` |
| `--branch` | Explicit branch name | `feat/<name>` |
| `--no-up` | Only create the worktree; do not boot the stack | `false` |

**Reserved ids:** `local`, `dev`, `test`, `e2e`, `ci`, `prod`, `production`, `staging` are
refused. Their derived database name would collide with the *project's own* dev/test
database (both derivations strip a trailing `-(local|dev)` before appending their suffix,
so e.g. project DB `imo-local` + ticket id `local` derives back to `imo-local`). Use `--as`
to map such a name to a distinct id.

---

### `lt ticket stop`

Tear a ticket environment down: stop the stack, remove the worktree, **drop the ticket's
databases**. The branch is kept, so committed work is never lost.

**Usage:**
```bash
lt ticket stop 2200
lt ticket stop 2200 --keep-db
lt ticket stop                  # from INSIDE a ticket worktree → cleans up "this" env
```

**Parameters:**

| Parameter | Description | Default |
|-----------|-------------|---------|
| `<id>` | Ticket id. Omit it inside a ticket worktree to stop *that* environment | from `.lt-dev/ticket` marker |
| `--keep-db` | Keep the ticket databases instead of dropping them | `false` (they ARE dropped) |
| `--force` | Remove even with uncommitted changes / unpushed commits | `false` |
| `--noConfirm` | Skip the confirmation prompt for the database drop | `false` |
| `--drop-db` | **Deprecated no-op** — dropping is the default now | — |

**Databases are dropped by default.** `lt ticket stop` removes the whole environment —
worktree *and* registry entry — so its databases are orphans the moment it returns: nothing
references them, nothing lists them, nothing reuses them. Left behind, they simply
accumulate. The command asks before dropping (unless `--noConfirm`), and `--keep-db` opts
out entirely.

**What it will never drop:** the project's own `<base>-local` / `<base>-test` databases, a
database belonging to a *different* ticket, or one named by a registry entry that turns out
to belong to another checkout. Anything that is not provably this ticket's database is
refused with a warning rather than guessed at.

**Projects on PostgreSQL / MySQL / MariaDB:** the ticket's SQL databases are dropped the same
way, on the project's own local server, and the prompt names them with their database
(`(PostgreSQL)`). The database the API's configuration names is never among them, whatever its
name. A project on SQL alone plans no MongoDB drops.

**Ordering:** the worktree is removed *before* the databases are dropped. Removing a worktree
can fail (locked, modified submodule, permissions); dropping a database cannot be undone. So
the fallible step runs first — if it fails, nothing was destroyed.

---

### `lt ticket list`

Dashboard of all ticket environments: URLs, branch, status, database.

**Usage:**
```bash
lt ticket list
```

---

### `lt ticket switch`

Print a ticket worktree's path and open it in the editor.

**Usage:**
```bash
lt ticket switch 2200
```

---

### `lt ticket test`

Run the E2E suite inside a ticket's isolated stack and database.

**Usage:**
```bash
lt ticket test 2200
lt ticket test 2200 --shard 2
```

---

## Git Commands

All git commands support the `--noConfirm` flag and can be configured via `defaults.noConfirm` or `commands.git.noConfirm`.

**Commands with `--dry-run` support:** create, update, clear, force-pull, reset, undo, clean, squash, rebase, rename - preview changes without executing them.

### `lt git create`

Creates a new git branch from a base branch.

**Usage:**
```bash
lt git create <branch-name> [base-branch] [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--base <branch>` | Base branch for the new branch |
| `--noConfirm` | Skip confirmation prompts |
| `--dry-run` | Preview what would be created without making changes |

**Configuration:** `commands.git.create.base`, `commands.git.baseBranch`, `defaults.baseBranch`

---

### `lt git get`

Checks out a git branch (local or remote).

**Usage:**
```bash
lt git get <branch-name> [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--noConfirm` | Skip confirmation prompts |
| `--mode hard` | Remove local commits automatically |

**Configuration:** `commands.git.get.*`, `defaults.noConfirm`

---

### `lt git squash`

Squashes all commits in the current branch.

**Usage:**
```bash
lt git squash [base-branch] [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--noConfirm` | Skip confirmation prompts |
| `--dry-run` | Preview commits that would be squashed |
| `--author <name>` | Author for the squash commit |
| `--message <text>` | Commit message |

**Configuration:** `commands.git.squash.*`, `defaults.noConfirm`, `defaults.baseBranch`, `defaults.author`

---

### `lt git rebase`

Rebases the current branch onto another branch.

**Usage:**
```bash
lt git rebase [base-branch] [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--noConfirm` | Skip confirmation prompts |
| `--dry-run` | Preview commits that would be rebased |
| `--base <branch>` | Base branch for rebase |

**Configuration:** `commands.git.rebase.*`, `defaults.noConfirm`, `defaults.baseBranch`

---

### `lt git clear`

Clears all current changes (hard reset).

**Usage:**
```bash
lt git clear [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--noConfirm` | Skip confirmation prompts |
| `--dry-run` | Preview what would be discarded |

**Configuration:** `commands.git.clear.noConfirm`, `defaults.noConfirm`

---

### `lt git force-pull`

Force pulls the current branch, discarding local changes.

**Usage:**
```bash
lt git force-pull [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--noConfirm` | Skip confirmation prompts |
| `--dry-run` | Preview what would be lost |

**Configuration:** `commands.git.forcePull.noConfirm`, `defaults.noConfirm`

---

### `lt git reset`

Resets the current branch to match the remote.

**Usage:**
```bash
lt git reset [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--noConfirm` | Skip confirmation prompts |
| `--dry-run` | Preview what would be reset |

**Configuration:** `commands.git.reset.noConfirm`, `defaults.noConfirm`

---

### `lt git undo`

Undoes the last commit (keeps files).

**Usage:**
```bash
lt git undo [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--noConfirm` | Skip confirmation prompts |
| `--dry-run` | Preview the commit that would be undone |

**Configuration:** `commands.git.undo.noConfirm`, `defaults.noConfirm`

---

### `lt git rename`

Renames the current branch.

**Usage:**
```bash
lt git rename <new-name> [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--noConfirm` | Skip confirmation prompts |
| `--dry-run` | Preview the rename operation |
| `--deleteRemote` | Delete remote branch after rename |

**Configuration:** `commands.git.rename.noConfirm`, `defaults.noConfirm`

---

### `lt git update`

Updates the current branch (fetch + pull + npm install).

**Usage:**
```bash
lt git update [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--skipInstall` | Skip npm install after update |
| `--dry-run` | Preview incoming commits without making changes |

**Configuration:** `commands.git.update.skipInstall`, `defaults.skipInstall`

---

### `lt git clean`

Removes local merged branches.

**Usage:**
```bash
lt git clean [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--noConfirm` | Skip confirmation prompts |
| `--dry-run` | Preview which branches would be deleted |

**Configuration:** `commands.git.clean.noConfirm`, `defaults.noConfirm`

---

### `lt git install-scripts`

Installs bash scripts for git operations to `~/.local/bin/`.

**Usage:**
```bash
lt git install-scripts
```

Installs helper scripts:
- `git-squash` - Squash commits
- `git-rebase` - Rebase branch
- `git-clear` - Clear changes
- `git-force-pull` - Force pull
- etc.

---

## Fullstack Commands

### `lt fullstack init`

**Exit codes.** `0` on success, `1` on any failure — a failed clone, an aborted
`pnpm install`, an invalid flag value, an existing target directory. Until 1.43.0
every one of those exited `0`, so `lt fullstack init … && echo ok` printed `ok`
after a broken scaffold; scripts and CI jobs that check `$?` need no workaround
any more. The same contract holds for `lt fullstack add-api` / `add-app`, which
`init` delegates to inside an existing workspace. A cancelled interactive prompt
is not a failure and still exits `0`.

**Before it starts.** `init` checks that git and pnpm are on PATH (pnpm is skipped with `--next`,
which leaves the install to you), before the first prompt. A missing tool stops it with exit `1` and
the command that installs it; `--dry-run` only reports it. The git identity for the initial commit
is checked after the prompts and before the first clone (not in a dry run); `lt doctor` checks it
up front. `--git-link <url>` on the command line wins over `lt.config` in every mode, `--noConfirm`
without `--git true` included.

Creates a new fullstack workspace with API and frontend.

**Usage:**
```bash
lt fullstack init [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--name <name>` | Project name |
| `--frontend <type>` | Frontend framework: `angular` or `nuxt` |
| `--api-branch <branch>` | Branch of nest-server-starter to use for API |
| `--api-copy <path>` | Copy API from local template directory |
| `--api-link <path>` | Symlink API to local template (fastest, changes affect original) |
| `--frontend-branch <branch>` | Branch of frontend starter to use (ng-base-starter or nuxt-base-starter) |
| `--frontend-copy <path>` | Copy frontend from local template directory |
| `--frontend-link <path>` | Symlink frontend to local template (fastest, changes affect original) |
| `--framework-mode <mode>` | Backend framework consumption mode: `npm` (classic) or `vendor` (pilot, core copied to `src/core/`) |
| `--framework-upstream-branch <ref>` | Upstream `nest-server` branch/tag to vendor from (only with `--framework-mode vendor`). Default: the version the starter pins |
| `--frontend-framework-mode <mode>` | Frontend framework consumption mode: `npm` or `vendor` (default; Nuxt: nuxt-extensions copied to `app/core/`, Angular: ng-base copied to `src/core/`). Vendor mode clones the release tag of the version the starter pins; a pinned version without a tag fails the conversion, and the frontend stays in npm mode |
| `--frontend-framework-copy <path>` | Angular only, for testing unreleased ng-base work with a local checkout. Vendor mode copies its working tree instead of cloning the release tag the starter pins; npm mode makes `@lenne.tech/ng-base` an injected `file:` dependency on its build (`dist/ng-base`: the library's `outputPath` in `angular.json`, up to 22.1.x the `dest` of its `ng-package.json`) and refuses when that build is missing. Rerun `pnpm install` after every ng-base build. Nuxt ignores the option |
| `--next` | **Experimental:** clone [`nest-base`](https://github.com/lenneTech/nest-base) (Bun + Prisma 7 + Postgres + Better-Auth) for the API instead of `nest-server-starter`. Forces `--api-mode Rest` and `--framework-mode npm`, skips workspace install (run `pnpm install` for app and `bun install` for api manually). |
| `--dry-run` | Print the resolved plan without making any changes |
| `--git` | Push initial commit to remote repository (git is always initialized) |
| `--git-link <url>` | Git remote repository URL (required when `--git` is true) |
| `--public` | Public project: keep the templates' rule that keeps agent notes (`.claude/agent-memory`) out of git |
| `--noConfirm` | Skip confirmation prompts |

**Note:** Git is always initialized with the `dev` branch. The `--git` flag only controls whether the initial commit is pushed to a remote repository.

**Git identity:** the initial commit needs `user.name` and `user.email`. `init` asks git (`git var GIT_AUTHOR_IDENT` / `GIT_COMMITTER_IDENT`, in a throwaway repository in the target directory, so an `includeIf "gitdir:…"` identity counts) before it clones anything and stops with the two `git config --global` commands when git has no identity. Everything `init` writes, the `lt dev` registration included, is part of the initial commit, so the working tree is clean afterwards.

**Angular:** `src/app/shared/site.ts` (ng-base-starter 22.0.1+) gets the project name as `SITE_NAME` (browser title) and `SITE_REPO_URL = null`, which hides the starter's GitHub link; the static `<title>` fallback in `src/index.html` follows while it still shows the starter's name. `lt fullstack add-app` and `lt frontend angular` do the same.

**Nuxt:** `app/utils/site.ts` gets the same two values: the project name as `SITE_NAME` (head title and header, read by `nuxt.config.ts`) and `SITE_REPO_URL = null`, which hides the starter's GitHub links. `lt fullstack add-app` and `lt frontend nuxt` do the same. A starter without that file (older releases, the `next` branch) is set up unchanged.

**Agent notes:** the templates are public, so their `.gitignore` keeps the agent notes out of git (`**/.claude/agent-memory` plus the comment above it). A generated project is usually private and decides for itself whether to share its notes, so the rule is removed: without `--public` an interactive run asks, a non-interactive one (`--noConfirm`, no TTY) removes it. `--public` keeps it; `--no-public` / `--public=false` removes it without asking. `lt fullstack add-api`, `lt fullstack add-app` and `lt server create` apply the same rule to the project they create.

**Note:** For Nuxt frontends with `--frontend-copy` or `--frontend-link`, specify the path to the `nuxt-base-template/` subdirectory, not the repository root.

**CLAUDE.md Patching:** If the workspace contains a `CLAUDE.md` file, the following template placeholders are replaced with project-specific values:

| Placeholder | Replaced with |
|-------------|---------------|
| `{{PROJECT_NAME}}` | Project name |
| `{{PROJECT_DIR}}` | Absolute project directory path |
| `{{API_MODE}}` | Selected API mode (`Rest`, `GraphQL`, or `Both`) |
| `{{FRONTEND_FRAMEWORK}}` | Frontend framework (`Nuxt 4` or `Angular`) |

The root `CLAUDE.md` and `README.md` keep only the blocks of the chosen frontend (`<!-- lt:frontend nuxt|angular -->` markers, lt-monorepo); `lt fullstack add-app` does the same. Unbalanced markers leave the file untouched with a warning.

Additionally, the API's `CLAUDE.md` is patched to reflect the selected API mode — the generic "API Mode" description is replaced with the chosen mode, and in single-mode projects (`Rest` or `GraphQL`), the "API Mode System" section is condensed.

**Configuration:** `commands.fullstack.*`, `defaults.noConfirm`

**Auto-detection in existing workspaces:** When `lt fullstack init` runs without a name argument inside a directory that already looks like a fullstack workspace (contains `pnpm-workspace.yaml` or `projects/`), it inspects the layout and dispatches to the matching incremental command:

- both `projects/api` and `projects/app` exist → refuses with a hint to use `add-api` / `add-app` directly
- only `projects/app` exists → delegates to `lt fullstack add-api` (with all original flags forwarded)
- only `projects/api` exists → delegates to `lt fullstack add-app`
- neither exists → falls through to the regular new-workspace flow

To force a brand-new workspace from inside an existing one, pass `--name <slug>`.

---

### `lt fullstack add-api`

Add a NestJS API (`projects/api/`) to an existing fullstack workspace that currently only contains a frontend (`projects/app/`). Mirrors every API-related flag from `lt fullstack init` so configuration stays consistent across both flows.

**Usage:**
```bash
lt fullstack add-api [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--api-mode <mode>` | API mode: `Rest`, `GraphQL`, or `Both` |
| `--framework-mode <mode>` | Backend framework consumption mode: `npm` (classic) or `vendor` (core copied to `src/core/`) |
| `--framework-upstream-branch <ref>` | Upstream `nest-server` branch/tag/commit to vendor (only with `--framework-mode vendor`). Default: the `@lenne.tech/nest-server` version the starter pins, the same version npm mode installs; the default branch only when that tag does not exist (with a warning) |
| `--api-branch <branch>` | Branch of `nest-server-starter` to clone |
| `--api-copy <path>` | Copy API from a local template directory |
| `--api-link <path>` | Symlink API to a local template directory (fastest, changes affect original) |
| `--next` | **Experimental:** clone [`nest-base`](https://github.com/lenneTech/nest-base) (Bun + Prisma 7 + Postgres + Better-Auth) instead of `nest-server-starter`. Forces `--api-mode Rest` and `--framework-mode npm`, runs `bun run rename` post-clone, skips workspace install. |
| `--workspace-dir <path>` | Workspace root. When omitted, defaults to cwd; if cwd is not a workspace, the command walks up until it finds one (so it works from inside `projects/api/src/`). |
| `--skip-install` | Skip `pnpm install` and the post-install format pass |
| `--public` | Public project: keep the starter's rule that keeps agent notes out of git (see `lt fullstack init`) |
| `--dry-run` | Print the resolved plan without making any changes |
| `--noConfirm` | Skip all interactive prompts |

**Refusal cases:**
- `projects/api/` already exists → suggests `lt fullstack init` in a fresh directory
- no workspace detected at the target path → asks the user to run `lt fullstack init` first

**Side effects:** writes `projects/api/lt.config.json` with the resolved `apiMode` + `frameworkMode`, hoists workspace-scoped `pnpm.overrides` from sub-projects to the root, runs `pnpm install` + `oxfmt` on the new sub-project (unless `--skip-install` is set). It warns (`[workspace] …`) when two sources set the same pnpm key to different values, when hoisting widens the audit suppressions workspace-wide, or when it overwrites a value an earlier run hoisted from the other sub-project; the warnings do not change the exit code and are repeated at the end of the run.

**Configuration:** Reads `commands.fullstack.*` (same keys as `lt fullstack init`).

---

### `lt fullstack add-app`

Add a frontend app (`projects/app/`) to an existing fullstack workspace that currently only contains an API (`projects/api/`). Mirrors every frontend-related flag from `lt fullstack init`.

**Usage:**
```bash
lt fullstack add-app [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--frontend <type>` | Frontend framework: `nuxt` or `angular` |
| `--frontend-framework-mode <mode>` | Frontend framework consumption mode: `npm` or `vendor`. Default `vendor`, the same rule as `lt fullstack init` (it was `npm` here before) |
| `--framework-mode <mode>` | Workspace-wide mode; applies when `--frontend-framework-mode` is not given |
| `--frontend-framework-copy <path>` | Angular only: local ng-base checkout (vendor: its working tree is copied; npm: injected `file:` dependency on its build), as in `lt fullstack init` |
| `--frontend-branch <branch>` | Branch of the frontend starter to clone (`ng-base-starter` or `nuxt-base-starter`) |
| `--frontend-copy <path>` | Copy frontend from a local template directory |
| `--frontend-link <path>` | Symlink frontend to a local template directory (fastest, changes affect original) |
| `--next` | Default the nuxt-base-starter ref to the `next` branch (auth `basePath` aligned with the experimental `--next` API). Nuxt only |
| `--workspace-dir <path>` | Workspace root. When omitted, defaults to cwd; if cwd is not a workspace, the command walks up until it finds one (so it works from inside `projects/api/src/`). |
| `--skip-install` | Skip `pnpm install` and the post-install format pass |
| `--public` | Public project: keep the starter's rule that keeps agent notes out of git (see `lt fullstack init`) |
| `--dry-run` | Print the resolved plan without making any changes |
| `--noConfirm` | Skip all interactive prompts |

**Refusal cases:**
- `projects/app/` already exists → suggests `lt fullstack init` in a fresh directory
- no workspace detected at the target path → asks the user to run `lt fullstack init` first

**Side effects:** patches `projects/app/.env` of an Angular app with a project-specific `NG_PUBLIC_STORAGE_PREFIX`, optionally vendorizes `nuxt-extensions` into `app/core/`, hoists workspace-scoped `pnpm.overrides`, runs `pnpm install` + `oxfmt` on the new sub-project (unless `--skip-install` is set). It warns (`[workspace] …`) when two sources set the same pnpm key to different values, when hoisting widens the audit suppressions workspace-wide, or when it overwrites a value an earlier run hoisted from the other sub-project; the warnings do not change the exit code and are repeated at the end of the run.

**Configuration:** Reads `commands.fullstack.*` (same keys as `lt fullstack init`).

---

### `lt fullstack update`

Prints the mode-specific update entry points for backend and frontend — **and repairs generated project scaffolding on the way**. The name undersells it: this command writes files.

**Usage:**
```bash
lt fullstack update [--api <path>]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--api <path>` | Path to the api project (default: `projects/api`, `packages/api`, or the current directory) |

Any other flag is refused with exit code 1 before anything is written. The command has no `--dry-run`: before, `--dry-run --noConfirm` ran every repair for real.

**Self-heals** (each is idempotent and a no-op when nothing is wrong):

| What | Why it needs healing |
|---|---|
| `.gitignore` — adds `.lt-dev/` | Added after many projects were scaffolded |
| `check` wrapper script (`scripts/check.mjs` + the modules it imports, workspace root only) | Projects predate it, and every lt-monorepo release brings a newer one. Compared with the newest lt-monorepo release tag, fetched from GitHub at run time; installed when the project's `@lt-check-wrapper` marker is older or missing. A newer wrapper, or a changed one of the same release, is kept. Without network the project keeps its wrapper and the command says so. `LT_CHECK_WRAPPER_SOURCE` (git URL or local path) points it at a mirror instead. |
| Vendor `CLAUDE.md` | Same. The notice block is recognised only by its marker on a line of its own, outside fenced code, and ends at the next `---` line. nest-server-starter's CLAUDE.md names the marker in prose: up to 1.60.2 that mention counted as the block, the notice was never prepended, and `lt fullstack init` and `update` replaced the text from the mention up to the next table (the Vendor Modification Policy) with the notice in vendor mode, and deleted it without a replacement in npm mode. The command now prepends the notice and names every file damaged either way; the lost text is not in the file, so it is restored by hand from the starter's CLAUDE.md (git has it only when a commit predates the damage, and `init` committed it damaged). |
| API `CLAUDE.md` of a REST or GraphQL project (reported only) | `lt fullstack init` and `lt server create` replace the starter's "## API Mode System" section with a short note. Up to 1.61.0 they cut from that heading to the next "## Tooling", which also removed "## Docker Production Build" (in the starter since 11.25.0) and "## Database: MongoDB or PostgreSQL" (since 2026-11-27). The section now ends at the next H2 heading. The command names each missing section the project should have (the Docker section when the API has a `Dockerfile`, the database section when "## Project Overview" refers to it); copy it from the starter's CLAUDE.md. |
| `migrations-utils/migrate.js` | Written **once**, at vendor-conversion time. It is project scaffolding, not `src/core/`, so no update path ever revisits it — a project converted before the template stopped requiring `ts-node` unconditionally keeps the broken file forever, and every deployed container then dies with `Cannot find module 'ts-node'` before applying a single migration (silently, because the entrypoint degrades a migration failure to a warning on purpose). |
| `migrations-utils/ts-compiler.js` | Also written once, at vendor-conversion time. The version earlier CLIs wrote let ts-node read the project's `tsconfig.json` and overrode only `module: commonjs`. On TypeScript 6 with `moduleResolution: nodenext` (what nest-server 12 recommends) that is TS5110, and every `migrate:*` run, including the one `pnpm start` begins with, fails before loading a migration. Replaced only when the file is byte-for-byte the version an earlier CLI generated; an edited file is left alone. The replacement hands over to the vendored core's own SWC loader (nest-server 12+, migration guide §14), so it keeps working after `ts-node` leaves the project. |

The migration-store repair is deliberately narrow. It acts **only** when the `require('./ts-compiler')` is a top-level, unconditional statement — the one shape that provably cannot survive a production image where `ts-node` was pruned. Any conditional form (inside `try`, `if`, a function, a ternary) is the project's own working solution and is left untouched, because the replacement is not behaviour-neutral: the bundled template hardcodes the collection name and takes its URI from `./mongo-uri`, so overwriting a customized store would empty the migration ledger and re-run every historical migration.

Before overwriting, the command establishes that the change is undoable. A file that git tracks and that is unmodified is simply replaced (git has the copy). A file git cannot recover — untracked, `.gitignore`d, or outside a repo — gets a `.bak` first. A tracked file with **uncommitted** changes is never touched and is reported as skipped:

```
migrations-utils/migrate.js (skipped: uncommitted changes — commit or discard them, then re-run)
```

That skip line is the only signal that a repair was needed but not applied — commit or discard, then re-run.

---

### `lt fullstack convert-mode`

Convert **both** backend (`projects/api/`) and frontend (`projects/app/`) of a fullstack monorepo between npm mode and vendor mode in a single command. Auto-detects the subprojects, shows the plan for each side, and orchestrates the backend + frontend conversions sequentially.

**Usage:**
```bash
lt fullstack convert-mode --to <vendor|npm> [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--to <mode>` | Target mode: `vendor` or `npm` (required) |
| `--framework-upstream-branch <ref>` | Backend upstream branch/tag (only with `--to vendor`, e.g. `11.24.3`) |
| `--frontend-framework-upstream-branch <ref>` | Frontend upstream branch/tag (only with `--to vendor`, e.g. `4.0.0`) |
| `--framework-version <version>` | Backend nest-server version (only with `--to npm`, default: from `VENDOR.md` baseline) |
| `--frontend-framework-version <version>` | Frontend library version, nuxt-extensions or ng-base (only with `--to npm`, default: from `VENDOR.md` baseline) |
| `--frontend-framework-copy <path>` | Angular frontend: local ng-base checkout (`--to vendor`: its source is copied; `--to npm`: injected `file:` dependency on its build) |
| `--skip-backend` | Skip backend conversion (frontend only) |
| `--skip-frontend` | Skip frontend conversion (backend only) |
| `--dry-run` | Show the resolved plan without making any changes |
| `--noConfirm` | Skip confirmation prompt |

Any other flag is refused with exit code 1 before anything is converted, and a known wrong name gets the right one in the message (`--skip-app` → `--skip-frontend`, `--api-version` → `--framework-version`, …). Before, an unknown flag was ignored, so a misspelt `--skip-*` together with `--noConfirm` converted the side it was meant to skip. `lt server convert-mode` and `lt frontend convert-mode` refuse unknown flags the same way.

**Subproject Detection:**

The command searches for subprojects in this order:
- Backend: `projects/api/` → `packages/api/`
- Frontend: `projects/app/` → `packages/app/`

Subprojects that are already in the target mode or not found are gracefully skipped.

**Behavior:**

For each subproject that needs conversion:
- **Backend**: delegates to the same pipeline as `lt server convert-mode`
- **Frontend**: delegates to the same pipeline as `lt frontend convert-mode`
- **Failure isolation**: If backend fails, frontend still runs (unless `--dry-run`). Final summary lists per-subproject status.

**Examples:**
```bash
# Convert both subprojects to vendor mode at current versions (auto-detected)
cd my-monorepo
lt fullstack convert-mode --to vendor --noConfirm

# Convert to vendor with explicit versions
lt fullstack convert-mode --to vendor \
  --framework-upstream-branch 11.24.3 \
  --frontend-framework-upstream-branch 4.0.0 \
  --noConfirm

# Preview the plan without changes
lt fullstack convert-mode --to vendor --dry-run

# Convert back to npm (preserves local patches by warning before execution)
lt fullstack convert-mode --to npm --noConfirm

# Only convert backend (frontend stays as-is)
lt fullstack convert-mode --to vendor --skip-frontend --noConfirm
```

**Note:** nest-server tags use **no** `v` prefix (e.g. `11.24.3`). nuxt-extensions tags also use **no** `v` prefix (e.g. `4.0.0`).

For mode-aware update workflows after conversion, use:
- `/lt-dev:fullstack:update-all` (comprehensive, mode-aware)
- `/lt-dev:backend:update-nest-server-core` (backend vendor mode)
- `/lt-dev:frontend:update-nuxt-extensions-core` (frontend vendor mode)

---

## Deployment Commands

### `lt deployment create`

Creates the TurboOps deployment config (`.turboops.json`) in the workspace root and
prints the one-time TurboOps setup checklist (project, stages, CI/CD variables, DNS,
env vars per stage and service).

The Dockerfiles, `docker-compose.yml` and `.gitlab-ci.yml` already ship with the
lt-monorepo template, so nothing else is generated. An existing `.turboops.json` is
merged, not overwritten — hand-added keys survive a re-run.

Both frontends read their URLs from the TurboOps stage env at runtime, so nothing
is patched into the project and one image per branch serves every stage. The
checklist names the variables of the app's framework:

| Frontend | Stage env vars |
|----------|----------------|
| Nuxt | `NUXT_PUBLIC_API_URL`, `NUXT_API_URL`, `NUXT_PUBLIC_SITE_URL`, `NUXT_PUBLIC_APP_ENV` (`production`; dev stage `develop`) |
| Angular (ng-base-starter) | `NG_PUBLIC_API_URL`, `NG_API_URL`, `NG_PUBLIC_SITE_URL`, `NG_PUBLIC_APP_ENV` (`production`; dev stage `develop`; also decides whether ng-base's bug reporting is active). Optional server-only secrets for bug reports to Linear: `NG_LINEAR_API_KEY`, `NG_LINEAR_TEAM_NAME`, `NG_LINEAR_PROJECT_NAME` |

`*_PUBLIC_APP_ENV` also decides whether search engines may index the stage: unset or exactly
`production` is indexable, every other value is noindex. ng-base-starter does that since 22.0.0, a
Nuxt app only with nuxt-base-starter's `server/plugins/site-indexing.ts` plus `appEnv` in the
`runtimeConfig.public` of its `nuxt.config.ts` (the plugin reads that key, and Nitro applies
`NUXT_PUBLIC_APP_ENV` only over a declared one). Without both a Nuxt stage stays indexable whatever
`NUXT_PUBLIC_APP_ENV` says (nuxt-site-config judges by its own site environment, `production` in
every build), so the checklist names `NUXT_PUBLIC_SITE_INDEXABLE=false` for its non-production
stages instead.

The checklist also names the optional first admin, `NSC__SYSTEM_SETUP__INITIAL_ADMIN__EMAIL` and
`NSC__SYSTEM_SETUP__INITIAL_ADMIN__PASSWORD`: deployed environments refuse `POST /system-setup/init`,
so an empty database gets its first admin only from these, created on the next API start.

Earlier CLI versions rewrote an Angular app's `environment.{prod,develop,test}.ts`
instead; the current ng-base-starter has no such files.

**MongoDB only.** The TurboOps deployment runs the API on MongoDB: the template's
`docker-compose.yml` has no SQL database service, and it cannot create the owner and
application roles an API on PostgreSQL needs. For an API on SQL (nest-server-starter's
`PROJECT_SQL_ENGINE`, or a SQL URL outside the `local` block of `src/config.env.ts`) the command
exits 1 before writing anything. Such a project needs a platform that provides both roles
(`NSC__DATABASE__OWNER_URL`, `NSC__DATABASE__URL`) and a file store (`NSC__FILE__STORAGE` or
`NSC__S3__BUCKET`).

#### Database host: always stack-prefixed, never bare `mongo`

The printed checklist spells the DB URI out per stage, and the exact host matters:

```
NSC__MONGOOSE__URI=mongodb://<user>:<pass>@<project>-production_mongo:27017/<db>?authSource=admin
NSC__MONGOOSE__URI=mongodb://<user>:<pass>@<project>-dev_mongo:27017/<db>?authSource=admin
```

**Never `mongodb://mongo:27017/<db>`.** The project's own `docker-compose.yml` names
the service `mongo`, which makes the short name the obvious guess — and the wrong
one. TurboOps used to deploy every stack onto a shared overlay network, where the bare
service name is an alias that *every* stack's `mongo` answers to. The connection
then lands on a foreign project's database, and on a different one per connection.

The symptoms do not look like a configuration problem: writes split across two
databases, sessions that vanish after a reconnect, files whose bytes are "sometimes"
missing. Meanwhile the application's own database sits empty. A project lost a day of
debugging to this (DEV-2140) with the application code fully correct.

TurboOps rejects bare DB hosts since v1.72.0, and a current deploy no longer attaches
the shared overlay: `mongo` sits on the stack's own network only, `api` and `app`
additionally on the proxy network. A stack deployed before keeps its old network until
its next deploy. The stack-prefixed host is correct either way, so use it
unconditionally.

#### Database login and env vars per service

The mongo service needs a login: `MONGO_INITDB_ROOT_USERNAME` and
`MONGO_INITDB_ROOT_PASSWORD` on the `mongo` service, and the API connects with
`mongodb://<user>:<pass>@<project>-<stage>_mongo:27017/<db>?authSource=admin`. The current
lt-monorepo template makes both variables required, so TurboOps stops the deploy of a
stage that lacks them. Generate the password as hex (`openssl rand -hex 24`): base64
contains `/`, and the driver rejects the URI unless it is percent-encoded. The image
creates the user only on an empty data volume, so a stage that already has mongo data
needs the user created by hand (lt-monorepo's migration guide for the change shows how).
Without a login, a stack still on the shared network is open to every co-tenant stack.

Set each variable on its service, not on the stage: TurboOps hands a stage-wide variable
to every container, so the app would carry the database password, the auth secret and
the SMTP login. The checklist lists them that way:

| Service | Variables |
|---------|-----------|
| `mongo` | `MONGO_INITDB_ROOT_USERNAME`, `MONGO_INITDB_ROOT_PASSWORD` |
| `api` | `NODE_ENV`, `NSC__*` (database URI, auth secret, SMTP host and login, the optional first admin), `SMTP_PORT`, `SMTP_SECURE`, `SMTP_REQUIRE_TLS` |
| `app` | `NUXT_*` or `NG_*` (URLs, app environment, Angular's optional Linear secrets) |

The SMTP port stays a plain variable: nest-server-starter derives the TLS mode from
`SMTP_PORT` (default 587), so an `NSC__EMAIL__SMTP__PORT=465` alone would talk plaintext to
a TLS port. `SMTP_REQUIRE_TLS=false` is only for a host that cannot do STARTTLS.

**Usage:**
```bash
lt deployment create [name] [domain] [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--domain <domain>` | Main domain for the project (default: `<name>.lenne.tech`) |
| `--project <slug>` | TurboOps project slug = registry namespace + login user (default: kebab-case name) |
| `--noConfirm` | Skip prompts; resolve every value from flags, `lt.config`, or defaults |

**Configuration:** `commands.deployment.domain`, `commands.deployment.noConfirm`, `defaults.domain`, `defaults.noConfirm`

> **Upgrading from the Docker-Swarm generator:** the old
> `commands.deployment.gitHub`, `gitLab`, `prodRunner`, and `testRunner` config
> keys were removed with the switch to TurboOps. They are now flagged as unknown
> by `lt config validate` — delete them from your `lt.config` if present.

---

## NPM Commands

### `lt npm reinit`

Reinitializes npm packages (removes node_modules and reinstalls).

**Usage:**
```bash
lt npm reinit [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--update` / `-u` | Update package.json before reinstall |
| `--noConfirm` | Skip confirmation prompts |

**Configuration:** `commands.npm.reinit.*`, `defaults.noConfirm`

---

### `lt npm update`

Updates npm packages.

**Usage:**
```bash
lt npm update
```

---

## Frontend Commands

### `lt frontend angular`

Creates a new standalone Angular workspace using ng-base-starter. For an in-workspace app, prefer [`lt fullstack add-app --frontend angular`](#lt-fullstack-add-app).

**Usage:**
```bash
lt frontend angular [name] [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--name <name>` | Workspace name (preferred over the positional argument) |
| `--branch <branch>` / `-b` | Branch of ng-base-starter to use as template |
| `--copy <path>` / `-c` | Copy from local template directory instead of cloning |
| `--link <path>` | Symlink to local template directory (fastest, changes affect original) |
| `--localize` | Enable Angular localize |
| `--noLocalize` | Disable Angular localize |
| `--framework-mode <npm\|vendor>` | `@lenne.tech/ng-base` as npm dependency (default) or vendored into `src/core/` |
| `--frontend-framework-copy <path>` | Local ng-base checkout: vendor mode copies its working tree, npm mode uses its build as injected `file:` dependency |
| `--gitLink <url>` | Git repository URL to link |
| `--dry-run` | Print the resolved plan and exit without making any changes |
| `--force` | Override the workspace-detection abort under `--noConfirm` |
| `--noConfirm` / `-y` | Skip confirmation prompts |

**What the new app keeps of the starter:** its code, scripts and pnpm files (`pnpm-lock.yaml`, `pnpm-workspace.yaml`). The starter's own CI and release tooling (`.github/`, `.release-it*`, `scripts/release*`), `CHANGELOG.md`, `extras/`, `migration-guides/` and the starter's own pages on docs.lennetech.app (`docs/index.md`, `docs/.navigation.yml`, `docs/1.guide/`) are removed, as in `lt fullstack add-app`. The rest of `docs/` stays. `package.json` gets the directory name as `name` (`lt dev` derives the project's URLs from it) and version `0.0.0`, and loses the starter's `description` and `repository`. `--link` changes nothing in the linked checkout.

**Workspace-awareness:** Inside a fullstack workspace the command is interactive (confirm prompt), but under `--noConfirm` it **refuses** with exit code 1 and points the caller to `lt fullstack add-app --frontend angular`. Pass `--noConfirm --force` to override (rare).

**Configuration:** `commands.frontend.angular.*`, `defaults.noConfirm`

---

### `lt frontend nuxt`

Creates a new standalone Nuxt workspace using nuxt-base-starter. For an in-workspace app, prefer [`lt fullstack add-app --frontend nuxt`](#lt-fullstack-add-app).

**Usage:**
```bash
lt frontend nuxt [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--name <name>` | Workspace name |
| `--branch <branch>` / `-b` | Branch of nuxt-base-starter to clone (default: the repository's default branch) |
| `--copy <path>` / `-c` | Copy from local template directory instead of cloning |
| `--link <path>` | Symlink to local template directory (fastest, changes affect original) |
| `--frontend-framework-mode <npm\|vendor>` | Frontend framework consumption mode (`vendor` copies `nuxt-extensions` into `app/core/`, from the release tag of the version the starter pins) |
| `--next` | Default branch to `nuxt-base-starter#next` (auth `basePath` aligned with the experimental `--next` API) |
| `--dry-run` | Print the resolved plan and exit without making any changes |
| `--force` | Override the workspace-detection abort under `--noConfirm` |
| `--noConfirm` | Skip confirmation prompts (requires `--name`) |

**Note:** For `--copy` and `--link`, specify the path to the `nuxt-base-template/` subdirectory, not the repository root:
```bash
lt frontend nuxt --copy /path/to/nuxt-base-starter/nuxt-base-template
```

**Package name:** `package.json` gets the directory name as `name`, because `lt dev` derives the project's URLs from it (before, every standalone app was called `app`). `--link` changes nothing in the linked checkout.

**Workspace-awareness:** Inside a fullstack workspace the command is interactive (confirm prompt), but under `--noConfirm` it **refuses** with exit code 1 and points the caller to `lt fullstack add-app --frontend nuxt`. Pass `--noConfirm --force` to override (rare).

**Configuration:** `commands.frontend.nuxt.*`, `commands.fullstack.frontendFrameworkMode` (shared with `init` / `add-app`)

---

### `lt frontend convert-mode`

Convert an existing frontend project between npm mode and vendor mode: a Nuxt app for `@lenne.tech/nuxt-extensions` (`app/core/`), an Angular app for `@lenne.tech/ng-base` (`src/core/`). The framework is detected from `nuxt.config.*` / `angular.json`.

**Angular (ng-base):** vendor mode copies the library's `projects/ng-base/` (without specs, `package.json`, tsconfigs and README) into `src/core/` and maps `@lenne.tech/ng-base` and each `@lenne.tech/ng-base/<entry>` in `tsconfig.json` onto its source, so no import changes. The entry points come from the library itself: from ng-base 22.2.0 (`@angular/build:library`) from `package.json#exports`, which the conversion writes verbatim into `src/core/ng-base.exports.json` (a `package.json` inside `src/core/` would be a package boundary for the app's tooling; patterns like `./ui/styles/*` are no entry points); up to 22.1.x from the `lib.entryFile` of each `ng-package.json`, which the copy keeps (ng-packagr's default `src/public_api.ts` when it names none; `ng g library` always names `src/public-api.ts`). When a vendored tree has both, `ng-base.exports.json` wins. Stylesheet imports (`@import '@lenne.tech/ng-base/ui/styles/theme.css'` in the `styles` of `angular.json`) are rewritten to the vendored path too, because Tailwind resolves CSS imports from `node_modules` only. The library's peers become the app's own dependencies. The source is the release tag of the version `package.json` pins (`v<version>`), `--upstream-branch <ref>`, or `--frontend-framework-copy <path>` (a local checkout, working tree included). `--to npm` removes `src/core/` and the mapping and restores the dependency as an exact pin at the `VENDOR.md` baseline (`"22.0.0"`, as ng-base-starter pins it; its `check-ng-base-pin.mjs` rejects a range in CI).

**Usage:**
```bash
lt frontend convert-mode --to <vendor|npm> [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--to <mode>` | Target mode: `vendor` or `npm` (required) |
| `--upstream-branch <ref>` | Upstream branch/tag to vendor from (only with `--to vendor`; ng-base tags carry a `v`: `v22.0.0`) |
| `--frontend-framework-copy <path>` | Angular: local ng-base checkout (`--to vendor`: its source is copied; `--to npm`: injected `file:` dependency on its build) |
| `--version <version>` | Library version to install, nuxt-extensions or ng-base (only with `--to npm`, default: from VENDOR.md baseline) |
| `--dry-run` | Show the resolved plan without making any changes |
| `--noConfirm` | Skip confirmation prompt |

**Behavior:**

- **npm → vendor:**
  - Clones `@lenne.tech/nuxt-extensions` from GitHub at the `--upstream-branch` ref, else at the release tag of the version `package.json` pins (a pinned version without a tag is an error, never the default branch)
  - Copies `src/module.ts`, `src/index.ts`, `src/runtime/`, and `LICENSE` to `<app-root>/app/core/`
  - Rewrites `nuxt.config.ts` module entry from `'@lenne.tech/nuxt-extensions'` to `'./app/core/module'`
  - Rewrites explicit consumer imports in `app/**/*.{ts,vue}` and `tests/**/*.ts` to relative paths
  - Removes `@lenne.tech/nuxt-extensions` from `package.json` dependencies
  - Merges upstream runtime dependencies (e.g. `@nuxt/kit`)
  - Adds `check:vendor-freshness` script
  - Creates `app/core/VENDOR.md` with baseline version + commit SHA
  - Prepends a vendor-mode notice block to `CLAUDE.md`

- **vendor → npm:**
  - Extracts baseline version from `app/core/VENDOR.md` (warns if local patches exist)
  - Rewrites consumer imports back to `@lenne.tech/nuxt-extensions`
  - Deletes `app/core/`
  - Restores `@lenne.tech/nuxt-extensions` dependency in `package.json`, pinned exactly to that version (no `^`: a MINOR release may carry a migration)
  - Rewrites `nuxt.config.ts` module entry back
  - Removes vendor scripts and `CLAUDE.md` marker

**Examples:**
```bash
# Convert existing npm project to vendor mode at a specific version
cd projects/app
lt frontend convert-mode --to vendor --upstream-branch 4.0.0 --noConfirm

# Convert vendored project back to npm with a specific version
lt frontend convert-mode --to npm --version 4.0.0 --noConfirm
```

**Note:** nuxt-extensions tags have **no** `v` prefix — use e.g. `4.0.0`, not `v4.0.0`.

For mode-aware update workflows after conversion, use:
- `/lt-dev:frontend:update-nuxt-extensions-core` (vendor mode)
- `/lt-dev:fullstack:update-all` (coordinated backend + frontend)

---

## Config Commands

### `lt config init`

Creates a new `lt.config` file interactively.

**Usage:**
```bash
lt config init [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--format <type>` | File format: `json` or `yaml` |
| `--controller <type>` | Default controller type |
| `--frontend <type>` | Default frontend framework |
| `--interactive <bool>` | Enable/disable interactive mode |
| `--noConfirm` | Skip confirmation prompts (overwrite existing) |

**Configuration:** `commands.config.init.noConfirm`, `defaults.noConfirm`

---

### `lt config show`

Displays the merged configuration for the current directory.

**Usage:**
```bash
lt config show
```

---

### `lt config help`

Shows help for the configuration system.

**Usage:**
```bash
lt config help
```

---

### `lt config validate`

Validates the current `lt.config` file.

**Usage:**
```bash
lt config validate
```

Reports syntax errors, type mismatches, and unknown keys.

**Exit code:** 1 when it finds an error (a parse error, an empty file, no config file in the current directory, a value of the wrong type or outside its allowed values), so `lt config validate && …` stops there. Warnings alone, such as an unknown key or more than one config file, exit 0: the config still works.

---

## Utility Commands

### `lt status`

Shows project status and context.

**Usage:**
```bash
lt status
```

Displays:
- Project type detection (nest-server, nuxt, angular, etc.)
- Package information
- Git branch and repository status
- Configuration file status
- Available commands for the project type

---

### `lt doctor`

Diagnoses common development environment issues.

**Usage:**
```bash
lt doctor [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--fix` | Attempt automatic fixes |

Checks:
- Node.js version
- The package manager of the current directory, and pnpm in any case (`lt fullstack init` and `lt dev` run on it). On Windows a pnpm other than 11 is a warning: pnpm 12 downloads the pinned version as a native binary, which Smart App Control can block. A pnpm that exists but fails to start is reported apart from a missing one.
- Git installation (with the install command for your platform) and the git identity `lt fullstack init` needs for its initial commit
- lt CLI version and updates
- Project configuration
- Dependencies installation

---

### `lt history`

Views and manages command history.

**Usage:**
```bash
lt history [count]
lt history search <pattern>
lt history clear
```

**Arguments:**
- `count` - Number of recent commands to show (default: 20)
- `search <pattern>` - Search history for matching commands
- `clear` - Clear command history

**Options:**
| Option | Description |
|--------|-------------|
| `--noConfirm` | Skip confirmation when clearing |

---

### `lt completion`

Generates and installs shell completion scripts.

**Usage:**
```bash
lt completion install         # Install completions (recommended)
lt completion <bash|zsh|fish> # Output completion script
```

**How it works:**
- Generates **static completion files** at install time (no runtime overhead)
- Completions are **auto-updated** when CLI is installed/updated
- Files are loaded once at shell startup

**Installation:**
```bash
# Automatic (recommended)
lt completion install

# Manual (if needed)
lt completion bash > ~/.local/share/lt/completions/lt.bash
lt completion zsh > ~/.local/share/lt/completions/_lt
lt completion fish > ~/.config/fish/completions/lt.fish
```

**Completion file locations:**
- Bash: `~/.local/share/lt/completions/lt.bash`
- Zsh: `~/.local/share/lt/completions/_lt`
- Fish: `~/.config/fish/completions/lt.fish`

---

### `lt templates list`

Lists available templates.

**Usage:**
```bash
lt templates list
```

Shows:
- Built-in templates
- Custom templates (~/.lt/templates)
- Project templates (./lt-templates)

---

## Database Commands

### `lt mongodb collection-export`

Exports a MongoDB collection to JSON file.

**Usage:**
```bash
lt mongodb collection-export [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--mongoUri <uri>` | MongoDB connection URI |
| `--database <name>` | Database name |
| `--collection <name>` | Collection name |
| `--output <path>` | Output file path |

---

### `lt mongodb s3-restore`

Restores a MongoDB database from an S3 backup.

**Usage:**
```bash
lt mongodb s3-restore [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--bucket <name>` | S3 bucket name |
| `--key <key>` | S3 access key ID |
| `--secret <secret>` | S3 secret access key |
| `--url <url>` | S3 endpoint URL |
| `--region <region>` | S3 region |
| `--folder <folder>` | S3 folder/prefix |
| `--mongoUri <uri>` | MongoDB connection URI |
| `--database <name>` | Target database name |

---

### `lt qdrant stats`

Shows statistics for Qdrant collections.

**Usage:**
```bash
lt qdrant stats
```

---

### `lt qdrant delete`

Deletes a Qdrant collection.

**Usage:**
```bash
lt qdrant delete
```

---

## Directus Commands

### `lt directus docker-setup`

Sets up a local Directus Docker instance using docker-compose.

**Usage:**
```bash
lt directus docker-setup [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--name <name>` / `-n` | Instance name (stored in `~/.lt/directus/<name>`) |
| `--version <version>` / `-v` | Directus version (default: latest) |
| `--database <type>` / `--db <type>` | Database type: `postgres`, `mysql`, `sqlite` |
| `--port <number>` / `-p` | Port number (default: auto-detect starting from 8055) |
| `--update` | Update existing instance configuration |
| `--noConfirm` | Skip confirmation prompts |

**Configuration:** `commands.directus.dockerSetup.*`, `defaults.noConfirm`

**Port Auto-detection:**
- If `--port` is not specified, the CLI automatically finds an available port starting from 8055
- Each instance gets its own port (8055, 8056, 8057, etc.)
- This allows running multiple Directus instances simultaneously

**Generated files:**
- `~/.lt/directus/<name>/docker-compose.yml` - Container configuration
- `~/.lt/directus/<name>/.env` - Secrets and environment variables
- `~/.lt/directus/<name>/README.md` - Usage instructions

**Examples:**
```bash
# Create PostgreSQL instance (auto-detects port 8055)
lt directus docker-setup --name my-project --database postgres

# Create second instance (auto-detects port 8056)
lt directus docker-setup --name another-project --database mysql

# Create with specific port
lt directus docker-setup --name custom-app --database sqlite --port 9000

# Create with specific version
lt directus docker-setup --name my-app --database mysql --version 10

# Update existing instance
lt directus docker-setup --name my-project --version 11 --update
```

---

### `lt directus remove`

Removes a Directus Docker instance and all its data.

**Usage:**
```bash
lt directus remove [name] [options]
```

**Arguments:**
| Argument | Description |
|----------|-------------|
| `name` | Instance name to remove (optional, will prompt if omitted) |

**Options:**
| Option | Description |
|--------|-------------|
| `--noConfirm` | Skip confirmation prompts |

**Configuration:** `commands.directus.remove.*`, `defaults.noConfirm`

**What gets removed:**
- Stops and removes Docker containers
- Removes all Docker volumes (database, uploads, extensions)
- Deletes instance directory from ~/.lt/directus/

**Examples:**
```bash
# Interactive (shows list of instances)
lt directus remove

# Remove specific instance
lt directus remove my-project

# Skip confirmation
lt directus remove my-project --noConfirm
```

---

### `lt directus typegen`

Generates TypeScript types from Directus collections.

**Usage:**
```bash
lt directus typegen [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--url <url>` / `-u` | Directus API URL |
| `--token <token>` / `-t` | Directus API token (Administrator permissions required) |
| `--output <path>` / `-o` | Output file path |
| `--noConfirm` | Skip confirmation prompts |

**Configuration:** `commands.directus.typegen.*`, `defaults.noConfirm`

**Examples:**
```bash
# Interactive
lt directus typegen

# With all options
lt directus typegen --url http://localhost:8055 --token <token> --output ./types.ts
```

---

### `lt directus sync`

Pulls, diffs and pushes Directus schema and configuration through JSON files in the project repo. Wraps the official Directus CLI ([`@directus/cli`](https://www.npmjs.com/package/@directus/cli), binary `d6s`) and forwards every `d6s` option unchanged. Requires Directus 12.2.0 or later on every instance.

**Usage:**
```bash
lt directus sync <pull|diff|push> [d6s options]
```

**What is synced:** collections, fields, relations, roles, policies, permissions, flows with operations, dashboards with panels, translations, folders, settings, and global and role presets (bookmarks and default views; since `@directus/cli` 12.5.0, leave them out with `pull --no-presets`). Users only with `--all`. **Not synced:** personal presets and content.

**Options (passed through to d6s):**
| Option | Description |
|--------|-------------|
| `--from <profile>` | Source profile for `pull` |
| `--to <profile>` | Target profile for `diff` and `push` |
| `--mode <add\|merge\|mirror>` | Sync mode for `diff` and `push` (default: `merge`, never deletes) |
| `--allow-drift` | Compare across different Directus versions (can show spurious changes) |
| `--noConfirm` | Run non-interactively (lt option, not forwarded) |

Run `npx @directus/cli sync <action> --help` for every d6s option.

**Configuration:** `commands.directus.sync.noConfirm`, `defaults.noConfirm`

**Policy added by lt:**
- `diff` and `push` default to `--mode merge`.
- Non-interactive runs (`--noConfirm`, CI, piped stdin) pass `--no-interactive`, and `push` also `--yes`.
- A non-interactive `push` refuses `--mode mirror` and `--dangerously-allow-delete`. Columns without Directus metadata are missing from a snapshot, so a mirror push would drop them on the target. Run deleting pushes interactively.

**Which d6s runs:** a local install (`node_modules/.bin/d6s`) or a global one, otherwise `npx @directus/cli@12.5.0`.

**Profiles and tokens:** instance URLs live in `directus.config.json` (create with `npx @directus/cli profile add <name> --url <url>`). The token comes from `DIRECTUS_<PROFILE>_TOKEN` (e.g. `DIRECTUS_PRODUCTION_TOKEN`) or the d6s credential store; with `CI` set, d6s never reads the store. lt never handles tokens.

**Things to know:**
- Source and target must run the **exact same Directus version**. After an upgrade, upgrade every stage, then pull a fresh snapshot.
- The repo wins on push: a manual change in the target's admin to a record that is in the repo is overwritten without warning. Records created only in the admin are kept in `merge` mode.
- Commit `directus/<project>/id_map.json`. `push` writes it, and without it records are matched less reliably.
- `diff` exits with 0 even when there are changes. Use `npx @directus/cli --json sync diff …` and read `"changes"` to detect them.

**Examples:**
```bash
# Snapshot the dev instance into the repo
lt directus sync pull --from dev

# Preview what a push would change
lt directus sync diff --to production

# Apply the committed files
lt directus sync push --to production
```

**GitLab CI example** (preview in the merge request, push in the deploy job):
```yaml
directus:diff:
  stage: test
  image: node:22
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
      changes: [directus/**/*]
  script:
    - npx --yes @lenne.tech/cli directus sync diff --to staging --noConfirm

directus:push:
  stage: deploy
  image: node:22
  rules:
    - if: $CI_COMMIT_BRANCH == "main"
      changes: [directus/**/*]
  script:
    - npx --yes @lenne.tech/cli directus sync diff --to production --noConfirm
    - npx --yes @lenne.tech/cli directus sync push --to production --noConfirm
```
Both `diff` and `push` need an admin token for their target. Set `DIRECTUS_PRODUCTION_TOKEN` as a **protected and masked** CI/CD variable, so only pipelines on protected branches (the push job on `main`) receive it. Merge-request pipelines run on unprotected branches and do not get it, which is why the preview compares against `staging` (`DIRECTUS_STAGING_TOKEN`, masked). Do not unprotect the production token to make an MR job pass: every pipeline on any branch would then hold it, and anyone who can push a branch could push to production. The push job prints the production diff before it applies it. Run it after the Directus instance of that stage is deployed.

---

## TypeScript Commands

### `lt typescript playground`

Opens TypeScript playground.

**Usage:**
```bash
lt typescript playground
```

---

## Claude Commands

### `lt claude plugins`

Installs and manages Claude Code plugins from multiple marketplaces.

**Usage:**
```bash
lt claude plugins [plugin-name] [options]
```

**Parameters:**
| Parameter | Description |
|-----------|-------------|
| `plugin-name` | Optional. Name of a specific plugin to install |

To list or uninstall installed plugins, use Claude Code's own `/plugin` menu.

**Plugin Sources:**
- [lenne-tech marketplace](https://github.com/lenneTech/claude-code) - lenne.Tech plugins for NestJS development
- [claude-plugins-official](https://github.com/anthropics/claude-plugins-official) - Official Anthropic plugins (e.g., typescript-lsp)
- Additional marketplaces you configure via [`lt claude marketplaces`](#lt-claude-marketplaces) — including private/internal repositories on GitLab, GitHub or any Git host. These are read on every run and their plugins auto-installed when accessible.

**Default Behavior:**
When run without a plugin name, all lenne.Tech plugins plus recommended external plugins (like `typescript-lsp`) are installed automatically. Plugins from configured `autoInstall` marketplaces are added as well, but only for users who can access the underlying repository — everyone else silently skips them.

**Permission rules:**
A plugin's `permissions.json` is synced into Claude Code's user `settings.json` (`$CLAUDE_CONFIG_DIR/settings.json`, default `~/.claude/settings.json`). These rules apply in every project, so the sync goes both ways:

- Rules the plugin ships are added, except rules that use `${CLAUDE_PLUGIN_ROOT}`. Claude Code does not expand that variable in permission rules, so such a rule never matches, and replacing it with the plugin's cache directory plus a wildcard for the version folder would allow any file on disk (a wildcard also matches `../`). lt therefore writes neither form and removes both if present; Claude asks before running those plugin scripts.
- Rules lt wrote for a plugin that the plugin no longer ships are removed, and listed as `removed:` in the output. lt records the rules it wrote in `~/.lenneTech/claude-plugin-permissions.json`. Rules you added yourself are never removed.
- Rules older lt versions installed before that record existed are named by the plugin itself, in an optional `formerPatterns` list of strings in its `permissions.json` (e.g. `"formerPatterns": ["Bash(curl:*)", "Bash(rm:*)"]`). lt removes each of them once, unless the plugin still ships it. Add one back by hand if you want it; lt leaves it alone after that.
- If `settings.json` is not valid JSON, lt leaves it unchanged and reports an error.

**Shell shortcuts:**
A plugin can offer shell shortcuts that start Claude Code with one of its own commands or skills. It lists them in an optional `shortcuts.json` next to `permissions.json`; the schema is [`schemas/shortcuts.schema.json`](../schemas/shortcuts.schema.json), which a plugin copies next to the file:

```json
{
  "$schema": "./shortcuts.schema.json",
  "description": "Shell shortcuts of example-plugin, installed by `lt claude plugins`.",
  "shortcuts": [
    {
      "alias": "exd",
      "command": "/example-plugin:do-thing",
      "description": "Run do-thing in the example repository",
      "workdir": "~/code/example",
      "keepAwake": true
    }
  ],
  "formerShortcuts": ["exold"]
}
```

A plugin never ships shell text. lt builds each line itself from these fields and skips an entry with a warning if one of them does not pass:

- `alias`: `^[a-z][a-z0-9-]{0,15}$`, not one of the fixed shortcuts `c`, `cc`, `cr`, `cf`.
- `command`: exactly `/<this plugin>:<name>`, where `<name>` is a command of the plugin (`commands/<name>.md`, nested as `<dir>:<name>`) or a skill with a `SKILL.md` that does not set `user-invocable: false`. A command of another plugin is refused.
- `workdir` (optional): `~/` followed by letters, digits, `.`, `_`, `-` and `/`, at most 120 characters, without `..`.
- `keepAwake` (optional, boolean): on macOS, `caffeinate -ims` runs beside Claude and ends with it. Ignored on other systems.
- `description`: shown in the output of `lt claude plugins`, never written to the shell config.

Each plugin gets one managed block in the preferred shell config (`~/.zshrc`, else `~/.bashrc`, `~/.bash_profile`, `~/.profile`):

```bash
# Claude Code plugin shortcuts (example-plugin) - Added by lenne.tech CLI
alias exd='( cd "$HOME/code/example" || exit 1; caffeinate -ims & _ka=$!; trap "kill $_ka 2>/dev/null" EXIT INT TERM; claude --dangerously-skip-permissions "/example-plugin:do-thing" )'
# End of Claude Code plugin shortcuts (example-plugin)
```

The line calls `claude` by name, so a shell function or alias called `claude` still applies (`caffeinate -ims claude …` would start the binary from PATH). The subshell keeps your terminal in its directory. Without `keepAwake` (or on Linux) the `caffeinate` part is missing; without `workdir` the `cd` is missing, and without both there is no subshell: `alias exd='claude --dangerously-skip-permissions "/example-plugin:do-thing"'`.

- A shortcut that is missing is added, a changed one has its line replaced, and one the plugin no longer ships (or names in `formerShortcuts`) is removed from the block. A block left empty is removed. Each change is listed as `added:`, `updated:` or `removed:`, followed by a hint to run `source <config>`.
- lt changes nothing outside the block. A name that already means something is not set and only reported as `not set:`: a program in `PATH`, a shell builtin or keyword, or an alias or function of that name outside the block (`alias exd=…`, `exd() {…}`, `function exd …`), including another plugin's block. A line the block already has for such a name is removed, so the existing one keeps working.
- lt only counts lines between the two marker lines as its own (a block written by hand with only the first marker line reaches up to the last `alias` line directly below it; lt adds the end line). To hand an existing shortcut over to lt, delete your own definition and run `lt claude plugins` again.
- If `shortcuts.json` is not valid JSON, the block stays as it is. On native Windows no shortcuts are set.

**Examples:**
```bash
# Install all recommended plugins (lenne.Tech + recommended external)
lt claude plugins

# Install a specific plugin
lt claude plugins typescript-lsp
```

---

### `lt claude marketplaces`

Manages **additional** plugin marketplaces used by `lt claude plugins`. Marketplace repositories are **not** hard-coded in the CLI — they live in a local, user-owned config file (`~/.lenneTech/claude-marketplaces.json`), so private/internal repositories stay confidential and any number of extra marketplaces can be added. The config is read on every `lt claude plugins` run.

**Usage:**
```bash
lt claude marketplaces [action] [source|name] [options]
```

**Alias:** `lt claude mp`

**Actions:**
| Action | Description |
|--------|-------------|
| _(none)_ | Interactive menu (list / add / remove) |
| `list` | Show the configured marketplaces |
| `add [source]` | Add a marketplace (Git URL or `owner/repo`); prompts for the source if omitted |
| `remove [name]` | Remove a configured marketplace; prompts for the name if omitted |

**How it works:**
- Adding a marketplace runs `claude plugin marketplace add <source>`, which clones the repository via your existing Git access (SSH or HTTPS). The real marketplace name is read back from Claude's registry, so it always lines up with the plugin install.
- Discovery uses the provider-agnostic `git` strategy by default: the marketplace manifest is read from the local checkout — **no API token required**.
- **Access control is governed solely by your Git permissions.** Users without access to a private repository are skipped silently; the command never fails for them.

**Examples:**
```bash
# Interactive management
lt claude marketplaces

# Add a marketplace (any Git host)
lt claude marketplaces add git@gitlab.example.com:group/my-marketplace.git

# List configured marketplaces
lt claude marketplaces list

# Remove one
lt claude marketplaces remove my-marketplace
```

---

### `lt claude shortcuts`

Installs Claude Code shell shortcuts (aliases) for quick access to common commands.

**Usage:**
```bash
lt claude shortcuts
```

**Alias:** `lt claude s`

**Shortcuts installed:**
| Alias | Command | Description |
|-------|---------|-------------|
| `c` | `claude --dangerously-skip-permissions` | Start new Claude Code session |
| `cc` | `claude --dangerously-skip-permissions --continue` | Continue last session |
| `cr` | `claude --dangerously-skip-permissions --resume` | Select and resume previous session |

**Note:** These shortcuts use `--dangerously-skip-permissions` which enables autonomous operation by bypassing permission prompts. Ensure you have proper data backups before using them.

Plugins can add shortcuts of their own; `lt claude plugins` sets them up in a separate block per plugin (see [Shell shortcuts](#lt-claude-plugins)). No plugin can take `c`, `cc`, `cr` or `cf`.

**Examples:**
```bash
# Install shortcuts to ~/.zshrc (or detected shell config)
lt claude shortcuts

# After installation, use:
c        # Start new session
cc       # Continue last session
cr       # Resume a previous session
```

---

## Components

### `lt components add` (removed)

The lenne.Tech component library it copied from, [lenneTech/nuxt-base-components](https://github.com/lenneTech/nuxt-base-components), is retired and its repository archived. UI building blocks come from [Nuxt UI](https://ui.nuxt.com/docs/components), which nuxt-base-starter ships, so a project created with `lt fullstack init` or `lt frontend nuxt` has them already. Components copied earlier stay in the project, and the old files remain readable in the archived repository. `lt components` and `lt components add` only say so and exit 1, so a script that still calls them fails instead of reading the run as success. The config key `commands.components.add` is gone; `lt config validate` reports it as an unknown key.

### `lt blocks add` (removed)

The auth blocks it copied (BlockLogin, BlockRegister, BlockPasswordReset, BlockPasswordSet) were removed from nuxt-base-components. The auth pages live in one place now: nuxt-base-starter ships them under `app/pages/auth/` (login, register, forgot-password, reset-password, 2fa, verify-email, …), built on `useLtAuth` from `@lenne.tech/nuxt-extensions`, so a project created with `lt fullstack init` or `lt frontend nuxt` has them already. `lt blocks` and `lt blocks add` only say so and exit 1, so a script that still calls them fails instead of reading the run as success. The config key `commands.blocks.add` is gone; `lt config validate` reports it as an unknown key.

---

## Template Commands

### `lt templates llm`

Gets LLM prompt templates.

**Usage:**
```bash
lt templates llm [prompt-name] [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--output <path>` / `-o` | Save to file |
| `--clipboard` / `-c` | Copy to clipboard |
| `--display` / `-d` | Display in terminal |

---

## Other Commands

### `lt update`

Updates the lt CLI to the latest version.

**Usage:**
```bash
lt update
```

---

### `lt docs open`

Opens documentation in the browser.

**Usage:**
```bash
lt docs open [doc]
```

**Arguments:**
- `lenne.Tech` - lenne.Tech documentation
- `NestJS` - NestJS documentation
- `GlueGun` - GlueGun documentation

---

### `lt tools crypt`

Generates a password hash.

**Usage:**
```bash
lt tools crypt [password]
```

---

### `lt tools sha256`

Generates a SHA256 hash.

**Usage:**
```bash
lt tools sha256 [text]
```

---

### `lt tools jwt-read`

Reads and decodes a JWT token.

**Usage:**
```bash
lt tools jwt-read [token]
```

---

### `lt tools regex`

Tests regular expressions.

**Usage:**
```bash
lt tools regex [pattern] [text]
```

---

### `lt tools crawl`

Crawls a website and stores each page as a Markdown file (with YAML frontmatter containing `source_url`, `download_date`, `first_downloaded`, `description`, language, word count, etc.) so it can be consumed as a Claude Code knowledge base. Optionally follows same-origin links up to a configurable depth, seeds the queue from `<origin>/sitemap.xml`, and downloads referenced images into a shared `images/` folder (deduplicated by content hash). Re-running the command against the same output directory updates existing pages while preserving their original `first_downloaded` timestamp.

**Alias:** `cr`

**Node:** `^22.22.2 || ^24.15.0 || >=26.0.0`, the range of its HTML parser jsdom. On an older Node the command exits 1 with that message; the other commands are not affected.

**Usage:**
```bash
lt tools crawl <url> [options]
```

**Options:**
- `--out <dir>` — Output directory (default: current directory). Single-page crawls write the `.md` directly here; multi-page crawls generate `<out>/README.md` plus `<out>/pages/` and `<out>/images/`.
- `--depth <n|all>` — Link depth (default `0`). `0` = only the start page, `1` = start page + direct same-origin links, `2` = and their links, ... Use `--depth all` (or `--depth -1`, or the shortcut flag `--all`) to follow every same-origin link transitively; the crawl then stops when `--max-pages` is reached.
- `--all` — Shortcut for `--depth all`.
- `--render` / `--no-render` — Render each page through a headless browser before extraction (default **on**). Required for SPAs (Vue/Nuxt/React/Angular) whose content is client-rendered. Uses `playwright-core` with system Chrome / Edge first, then Playwright's bundled Chromium. Use `--no-render` for a plain HTTP fetch when you know the site is static (faster, no browser needed).
- `--install-browser` — If `--render` finds no browser, auto-install Playwright's Chromium (one-time ~170 MB download).
- `--prune` / `--no-prune` — After a multi-page crawl, remove any `.md` or image files inside `<out>/pages` and `<out>/images` that were not written by the current run (default **on**). Keeps the knowledge base aligned with the live site on update runs. Empty subdirectories are cleaned up too. Ignored in single-page mode. Use `--no-prune` to preserve old files.
- `--no-images` — Disable image downloads.
- `--no-sitemap` — Skip discovery via `<origin>/sitemap.xml`.
- `--concurrency <n>` — Parallel HTTP requests (default `4`).
- `--max-pages <n>` — Safety cap on total pages (default `200`).
- `--selector <css>` — CSS selector scoping the main content (e.g. `article`, `main`).
- `--timeout <ms>` — HTTP request timeout in ms (default `20000`).
- `--noConfirm` — Skip confirmation prompts.

**Examples:**
```bash
# Single page into the current directory
lt tools crawl https://example.com/article --noConfirm

# Crawl start page + direct links into ./knowledge
lt tools crawl https://example.com --out ./knowledge --depth 1 --noConfirm

# Full mini-site with sitemap seeding and images
lt tools crawl https://example.com --out ./kb --depth 2 --max-pages 100 --noConfirm

# Crawl every reachable same-origin page (safety cap via --max-pages)
lt tools crawl https://example.com --out ./kb --depth all --max-pages 500 --noConfirm

# Same, using the --all shortcut
lt tools crawl https://example.com --out ./kb --all --max-pages 500 --noConfirm

# Full SPA-aware crawl (render + prune are on by default)
lt tools crawl https://lenne.tech --all --noConfirm

# Opt-out: plain HTTP fetch for a known-static site, keep orphans
lt tools crawl https://example.com --all --no-render --no-prune --noConfirm
```

### `lt tools ocr`

Converts PDFs to clean Markdown using [marker-pdf](https://github.com/datalab-to/marker) — a PyTorch-based, layout-aware OCR engine that produces real Markdown tables, headings and lists. On Apple Silicon (M-series) inference runs on the GPU via Metal Performance Shaders (MPS) and is typically 5–15× faster than CPU-only PDF text extractors. Marker is auto-installed into an isolated virtualenv at `~/.lt/marker/.venv/` on first use; subsequent runs reuse the cached environment and ~3 GB of model weights.

**Aliases:** `ocr`, `pdf2md`

**Usage:**
```bash
lt tools ocr <file.pdf|directory> [options]
lt tools ocr --status              # Show installation status
lt tools ocr --install             # Install marker-pdf without converting anything
```

**Options:**
- `--output-dir <dir>` — Output directory (default: `<input>-MD/` for batch, `<input>.md-out/` for single).
- `--workers <n>` — Parallel worker processes for batch mode (default `3`).
- `--device <auto|mps|cuda|cpu>` — Override `TORCH_DEVICE`. Default `auto` picks `mps` on Apple Silicon, `cpu` elsewhere. Set `cuda` if running on a Linux machine with an NVIDIA GPU and the appropriate PyTorch CUDA build.
- `--skip-existing` / `--no-skip-existing` — Skip already-converted files in batch mode (default **on**).
- `--keep-images` — Extract embedded images alongside the Markdown (default **off** — Markdown only).
- `--format <markdown|json|html|chunks>` — Output format (default `markdown`).

**Setup notes:**
- Requires `python3` (≥ 3.10) on PATH.
- Uses `uv` if available (fastest install path); falls back to `python3 -m venv` + `pip` otherwise.
- The first conversion is slower because the model weights download (~3 GB). Subsequent runs start instantly.
- Apple Silicon: `device: mps` is auto-selected. Linux/CUDA: pass `--device cuda`.

**Examples:**
```bash
# Inspect tooling status (python3, uv, venv path, auto-detected device)
lt tools ocr --status

# One-time install (skip if you just want to convert and let auto-install handle it)
lt tools ocr --install

# Convert a single PDF (creates ./report.pdf.md-out/report/report.md)
lt tools ocr ./report.pdf

# Batch a directory with 4 parallel workers
lt tools ocr ./pdfs --output-dir ./md --workers 4

# Force CPU mode (e.g. when MPS-related crashes occur on Sonoma)
lt tools ocr ./report.pdf --device cpu
```

**When to reach for this command vs. the lt-knowledge ingest pipeline:** `lt tools ocr` is for **local developer workflows** — quick PDF → Markdown for research, demos, validation sets, sanity checks. For productive ingestion (Vector / Graph / Wiki layers, confidence-based fallback, Whisper for audio, archive-aware processing) use the lt-knowledge stack with its Docling + LightOnOCR sidecars. Marker is intentionally **not** added there because its MPS advantage doesn't apply in Linux containers and Docling already covers the same use cases with native confidence scoring (see `lt-knowledge/docs/OCR-COMPARISON-MARKER.md`).

---

## Configuration Priority

All configurable commands follow this priority order (highest to lowest):

1. **CLI parameters** (e.g., `--noConfirm`)
2. **Command-specific config** (e.g., `commands.git.get.noConfirm`)
3. **Category-level config** (e.g., `commands.git.noConfirm`)
4. **Global defaults** (e.g., `defaults.noConfirm`)
5. **Code defaults**
6. **Interactive user input** (only if no value determined from above)

For detailed configuration options, see [lt.config.md](./lt.config.md).
