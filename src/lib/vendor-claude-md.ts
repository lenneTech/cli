/**
 * Single source of truth for the "Vendor-Mode Notice" blocks that the CLI
 * writes into project CLAUDE.md files.
 *
 * Why this exists: when a project runs in vendor mode, Claude Code (and humans)
 * must know — from the project itself, without the lt-dev plugin installed —
 * that the framework lives in a vendored `core/` tree and which command syncs
 * it (`update`) vs. ports local fixes back (`contribute`). The plugin hooks are
 * a proactive safety net, but they only fire when the plugin is installed; the
 * CLAUDE.md block is the plugin-independent channel.
 *
 * Three blocks are generated:
 *   - Backend  → `projects/api/CLAUDE.md`   (marker {@link BACKEND_VENDOR_MARKER})
 *   - Frontend → `projects/app/CLAUDE.md`   (marker {@link FRONTEND_VENDOR_MARKER})
 *   - Root     → workspace `CLAUDE.md`      (marker {@link ROOT_VENDOR_MARKER})
 *
 * The root block is new: Claude often reads the monorepo root CLAUDE.md first,
 * so it needs a short pointer to the per-subproject vendor docs.
 *
 * Each block starts with its HTML marker comment on a line of its own and ends
 * with the next `---` line (a horizontal rule), so {@link upsertVendorBlock} /
 * {@link removeVendorBlock} can find and replace exactly the generated region
 * without touching hand-written content below it.
 *
 * Both are recognised only as whole lines outside fenced code: nest-server-starter's
 * CLAUDE.md names the backend marker in prose (`… prepends a \`<!-- lt-vendor-marker -->\``),
 * and a Markdown table separator (`|-----|`) contains `---`. Up to 1.60.2 the
 * check was `content.includes(marker)` plus a regex ending at the first `---`
 * anywhere: the prose mention counted as an existing block, the notice was never
 * prepended, and every heal (`lt fullstack init` included) replaced the ~45 lines
 * between the mention and the next table with the notice.
 * {@link hasDisplacedVendorBlock} recognises that damage.
 */

import { agentDocFiles } from './dev-patches';
import { FrontendKind } from './frontend-kind';

export const BACKEND_VENDOR_MARKER = '<!-- lt-vendor-marker -->';
export const FRONTEND_VENDOR_MARKER = '<!-- lt-vendor-marker-frontend -->';
export const ROOT_VENDOR_MARKER = '<!-- lt-vendor-marker-root -->';

/** Minimal filesystem surface — compatible with gluegun's `filesystem`. */
export interface VendorClaudeMdFs {
  exists(path: string): unknown;
  read(path: string): null | string | undefined;
  write(path: string, content: string): unknown;
}

/** Describes the vendor state of a workspace for {@link healVendorClaudeMd}. */
export interface VendorClaudeMdState {
  /** Backend api project dir (contains CLAUDE.md), if present. */
  apiDir?: string;
  /** Frontend app project dir (contains CLAUDE.md), if present. */
  appDir?: string;
  /** True when the backend (`@lenne.tech/nest-server`) runs in vendor mode. */
  backendVendor: boolean;
  /**
   * The app's framework (`frontend-kind.ts`). Decides which vendor notice the app and the root
   * get: nuxt-extensions in `app/core/` or ng-base in `src/core/`. Defaults to `nuxt`.
   */
  frontendKind?: FrontendKind;
  /** True when the frontend (`@lenne.tech/nuxt-extensions` or `@lenne.tech/ng-base`) runs in vendor mode. */
  frontendVendor: boolean;
  /** Monorepo root dir (contains the workspace CLAUDE.md), if this is a workspace. */
  workspaceRoot?: string;
}

/** A generated block's position in a file. */
interface BlockSpan {
  /** Past the closing `---` line and the blank lines after it; `null` when no closing rule follows. */
  end: null | number;
  /** Start of the marker line. */
  start: number;
}

/** One line of a file: `text` without its line ending, `end` past it. */
interface Line {
  end: number;
  start: number;
  text: string;
}

/** A notice file of the workspace with the block it should carry (`null`: none). */
interface NoticeTarget {
  block: null | string;
  marker: string;
  path: string;
}

/**
 * Vendor-mode notice for the backend api project (`projects/api/CLAUDE.md`).
 */
export function buildBackendVendorBlock(): string {
  return block([
    BACKEND_VENDOR_MARKER,
    '',
    '# Vendor-Mode Notice',
    '',
    'This api project runs in **vendor mode**: the `@lenne.tech/nest-server`',
    'core/ tree has been copied directly into `src/core/` as first-class',
    'project code. There is **no** `@lenne.tech/nest-server` npm dependency.',
    '',
    '- **Read framework code from `src/core/**`** — not from `node_modules/`.',
    '- **Generated imports use relative paths** to `src/core`, e.g.',
    "  `import { CrudService } from '../../../core';` (CommonJS) or",
    "  `import { CrudService } from '../../../core/index.js';` (ES modules,",
    '  `"type": "module"` in package.json). The exact depth depends on the',
    '  file location. `lt server module` computes it automatically.',
    '- **Baseline + patch log** live in `src/core/VENDOR.md`. Log any',
    '  substantial local change there so the `nest-server-core-updater`',
    '  agent can classify it at sync time.',
    '- **Update flow:** run `/lt-dev:backend:update-nest-server-core` (the',
    '  agent clones upstream, computes a delta, and presents a review). The',
    '  update also raises npm packages to at least the upstream baseline',
    '  (via `/lt-dev:maintenance:maintain`).',
    '- **Contribute back:** run `/lt-dev:backend:contribute-nest-server-core`',
    '  to propose local fixes as upstream PRs.',
    '- **Freshness check:** `pnpm run check:vendor-freshness` warns (non-',
    '  blockingly) when upstream has a newer release than the baseline.',
  ]);
}

/**
 * Vendor-mode notice for the frontend app project (`projects/app/CLAUDE.md`).
 */
export function buildFrontendVendorBlock(kind: FrontendKind = 'nuxt'): string {
  if (kind === 'angular') {
    return block([
      FRONTEND_VENDOR_MARKER,
      '',
      '# Vendor-Mode Notice (Frontend)',
      '',
      'This frontend project runs in **vendor mode**: the `@lenne.tech/ng-base` library',
      'has been copied directly into `src/core/` as first-class project code. There is',
      '**no** `@lenne.tech/ng-base` npm dependency.',
      '',
      '- **Read framework code from `src/core/**`** — not from `node_modules/`.',
      '- **Imports stay the package specifiers** (`@lenne.tech/ng-base`,',
      '  `@lenne.tech/ng-base/auth`, …): `tsconfig.json` maps them onto `src/core/`.',
      '- **Baseline + patch log** live in `src/core/VENDOR.md`. Log any substantial',
      '  local change there so the `ng-base-core-updater` agent can classify it at',
      '  sync time.',
      '- **Update flow:** run `/lt-dev:frontend:update-ng-base-core`. The update also',
      '  raises npm packages to at least the upstream baseline (via',
      '  `/lt-dev:maintenance:maintain`).',
      '- **Contribute back:** run `/lt-dev:frontend:contribute-ng-base-core`.',
      '- **Freshness check:** `pnpm run check:vendor-freshness` warns when',
      '  upstream has a newer release than the baseline.',
    ]);
  }
  return block([
    FRONTEND_VENDOR_MARKER,
    '',
    '# Vendor-Mode Notice (Frontend)',
    '',
    'This frontend project runs in **vendor mode**: the `@lenne.tech/nuxt-extensions`',
    'module has been copied directly into `app/core/` as first-class',
    'project code. There is **no** `@lenne.tech/nuxt-extensions` npm dependency.',
    '',
    '- **Read framework code from `app/core/**`** — not from `node_modules/`.',
    "- **nuxt.config.ts** references `'./app/core/module'` instead of",
    "  `'@lenne.tech/nuxt-extensions'`.",
    '- **Baseline + patch log** live in `app/core/VENDOR.md`. Log any',
    '  substantial local change there so the `nuxt-extensions-core-updater`',
    '  agent can classify it at sync time.',
    '- **Update flow:** run `/lt-dev:frontend:update-nuxt-extensions-core`. The',
    '  update also raises npm packages to at least the upstream baseline',
    '  (via `/lt-dev:maintenance:maintain`).',
    '- **Contribute back:** run `/lt-dev:frontend:contribute-nuxt-extensions-core`.',
    '- **Freshness check:** `pnpm run check:vendor-freshness` warns when',
    '  upstream has a newer release than the baseline.',
    '',
    '**If `config.public.*` types as `unknown`** (projects vendored before lt CLI',
    '1.43.0), check with:',
    '',
    '    grep -rn "declare module \'@nuxt/schema\'" app/core/',
    '',
    'A match means the vendored core still augments `PublicRuntimeConfig` under both',
    '`nuxt/schema` and `@nuxt/schema`. Those are one interface (the former re-exports',
    "the latter), and as project source they close a cycle with Nuxt's generated",
    'runtime-config types — TS2310, which `skipLibCheck` hides, so every',
    '`config.public.*` read silently becomes `unknown`. Delete both blocks from',
    '`app/core/runtime/types/module.ts`; nothing is lost, because `ltExtensions`',
    "reaches the app through the module's runtime-config defaults either way.",
    'New conversions strip them automatically — but a core update copies upstream',
    'verbatim, so re-run the grep after every sync.',
  ]);
}

/**
 * Vendor-mode notice for the monorepo root (`<workspace>/CLAUDE.md`).
 *
 * Tailored to which halves are vendored so Claude sees only the relevant
 * commands. At least one of `backend` / `frontend` must be true; otherwise the
 * caller should {@link removeVendorBlock} instead of writing an empty notice.
 */
export function buildRootVendorBlock(opts: {
  backend: boolean;
  frontend: boolean;
  frontendKind?: FrontendKind;
}): string {
  const { backend, frontend, frontendKind = 'nuxt' } = opts;
  const angular = frontendKind === 'angular';
  const lines: string[] = [
    ROOT_VENDOR_MARKER,
    '',
    '# Vendor-Mode Notice (Monorepo)',
    '',
    'This workspace runs at least one framework in **vendor mode** — the',
    'framework source is vendored directly into the project tree instead of',
    'being an npm dependency. Read framework code from the vendored `core/`',
    'trees, not from `node_modules/`.',
    '',
    '**Vendored frameworks:**',
  ];
  if (backend) {
    lines.push(
      '- **Backend** (`@lenne.tech/nest-server`): `projects/api/src/core/` —',
      '  details in `projects/api/CLAUDE.md` and `projects/api/src/core/VENDOR.md`.',
    );
  }
  if (frontend) {
    lines.push(
      ...(angular
        ? [
            '- **Frontend** (`@lenne.tech/ng-base`): `projects/app/src/core/` —',
            '  details in `projects/app/CLAUDE.md` and `projects/app/src/core/VENDOR.md`.',
          ]
        : [
            '- **Frontend** (`@lenne.tech/nuxt-extensions`): `projects/app/app/core/` —',
            '  details in `projects/app/CLAUDE.md` and `projects/app/app/core/VENDOR.md`.',
          ]),
    );
  }
  lines.push(
    '',
    '**Update** (sync from upstream; also raises npm packages to at least the',
    'upstream baseline via `/lt-dev:maintenance:maintain`):',
  );
  if (backend) {
    lines.push('- Backend: `/lt-dev:backend:update-nest-server-core`');
  }
  if (frontend) {
    lines.push(
      angular
        ? '- Frontend: `/lt-dev:frontend:update-ng-base-core`'
        : '- Frontend: `/lt-dev:frontend:update-nuxt-extensions-core`',
    );
  }
  lines.push('', '**Contribute back** generally-useful core fixes as upstream PRs:');
  if (backend) {
    lines.push('- Backend: `/lt-dev:backend:contribute-nest-server-core`');
  }
  if (frontend) {
    lines.push(
      angular
        ? '- Frontend: `/lt-dev:frontend:contribute-ng-base-core`'
        : '- Frontend: `/lt-dev:frontend:contribute-nuxt-extensions-core`',
    );
  }
  lines.push(
    '',
    'Project-specific code never goes into a `core/` tree — see each',
    "subproject's VENDOR.md Modification Policy.",
  );
  return block(lines);
}

/**
 * CLAUDE.md / AGENTS.md files of the workspace that carry a notice an earlier CLI wrote into the
 * middle of the text ({@link hasDisplacedVendorBlock}). The text it replaced cannot be recovered
 * from the file, so the caller reports these files instead of editing them.
 * @returns the affected file paths
 */
export function findDisplacedVendorNotices(fs: VendorClaudeMdFs, state: VendorClaudeMdState): string[] {
  return noticeTargets(state)
    .filter(({ marker, path }) => fs.exists(path) && hasDisplacedVendorBlock(fs.read(path) || '', marker))
    .map(({ path }) => path);
}

/**
 * CLAUDE.md / AGENTS.md files of the workspace from which an earlier CLI deleted text without putting
 * a notice in its place ({@link hasVendorRemovalRemnant}). Like {@link findDisplacedVendorNotices},
 * the caller reports these files instead of editing them.
 * @returns the affected file paths
 */
export function findVendorRemovalRemnants(fs: VendorClaudeMdFs, state: VendorClaudeMdState): string[] {
  return noticeTargets(state)
    .filter(({ path }) => fs.exists(path) && hasVendorRemovalRemnant(fs.read(path) || ''))
    .map(({ path }) => path);
}

/**
 * True when `content` carries a notice that lt CLI 1.29.0–1.60.2 wrote into the middle of a line:
 * a line ending in the marker after other text (the prose mention it took for a block), followed
 * by a notice heading. The text between that mention and the next `---` was replaced and is gone.
 */
export function hasDisplacedVendorBlock(content: string, marker: string): boolean {
  const lines = proseLines(content);
  return lines.some((line, index) => {
    const text = line.text.trimEnd();
    if (text === marker || !text.endsWith(marker)) {
      return false;
    }
    const next = lines.slice(index + 1).find((candidate) => candidate.text.trim() !== '');
    return next !== undefined && next.text.startsWith('# Vendor-Mode Notice');
  });
}

/** True when `content` already contains the block of the given vendor marker. */
export function hasVendorBlock(content: string, marker: string): boolean {
  return findBlock(content, marker) !== null;
}

/**
 * True when `content` shows what lt CLI 1.29.0–1.60.2 left where it removed a notice that was none.
 * In npm mode the heal removes the notice instead of writing it, and it took nest-server-starter's
 * prose mention of the marker for one: it deleted from there to the first `---`, which lies in a
 * table separator row. The line of the mention then runs from an opening backtick straight into the
 * rest of that row (``… prepends a `------|------|``), and the ~45 lines between are gone.
 */
export function hasVendorRemovalRemnant(content: string): boolean {
  return proseLines(content).some((line) => {
    const tail = /`([-|: ]+)$/.exec(line.text.trimEnd())?.[1];
    return tail !== undefined && tail.includes('-') && tail.includes('|');
  });
}

/**
 * Bring every CLAUDE.md in a workspace in line with its current vendor state:
 * upsert the matching notice block where a framework is vendored, remove it
 * where it is not. Idempotent — running it on an already-correct workspace
 * changes nothing.
 *
 * This is what makes `lt fullstack update` able to *heal* pre-existing or
 * drifted vendor projects (e.g. ones scaffolded before the root notice existed,
 * or whose notice fell out of date).
 *
 * @returns the list of CLAUDE.md paths that were actually modified.
 */
export function healVendorClaudeMd(fs: VendorClaudeMdFs, state: VendorClaudeMdState): string[] {
  const changed: string[] = [];
  for (const { block: desiredBlock, marker, path } of noticeTargets(state)) {
    if (!fs.exists(path)) {
      continue;
    }
    const content = fs.read(path) || '';
    const next = desiredBlock ? upsertVendorBlock(content, marker, desiredBlock) : removeVendorBlock(content, marker);
    if (next !== content) {
      fs.write(path, next);
      changed.push(path);
    }
  }
  return changed;
}

/**
 * Insert the block at the very top of the file **only when it is missing**.
 * Used during conversion so a hand-customized existing block is never clobbered.
 */
export function insertVendorBlockIfMissing(content: string, marker: string, newBlock: string): string {
  if (hasVendorBlock(content, marker)) {
    return content;
  }
  return newBlock + content;
}

/**
 * Remove the generated block (marker line through the next `---` line) and trim
 * leading blank lines. Used when converting a project back to npm mode. A block
 * without its closing rule is left alone: where it ends is not known.
 */
export function removeVendorBlock(content: string, marker: string): string {
  const span = findBlock(content, marker);
  if (!span || span.end === null) {
    return content;
  }
  return (content.slice(0, span.start) + content.slice(span.end)).replace(/^(?:\r?\n)+/, '');
}

/**
 * Insert the block if missing, or replace the existing generated region with the
 * current canonical block (idempotent self-heal). Used by `lt fullstack update`
 * to bring pre-existing / drifted projects up to the current notice. A block
 * without its closing rule is left alone, like in {@link removeVendorBlock}.
 */
export function upsertVendorBlock(content: string, marker: string, newBlock: string): string {
  const span = findBlock(content, marker);
  if (!span) {
    return newBlock + content;
  }
  if (span.end === null) {
    return content;
  }
  return content.slice(0, span.start) + newBlock + content.slice(span.end);
}

/** Join block lines into the canonical `marker … --- ` shape (ends with `---\n\n`). */
function block(lines: string[]): string {
  // Blank line AFTER the `---` too, so the prepended block is separated from
  // the following template heading by an empty line — oxfmt requires a blank
  // line between a thematic break and a heading, otherwise `format:check`
  // fails on a freshly vendored CLAUDE.md. findBlock counts the blank lines
  // after the rule to the block, so removeVendorBlock stays round-trip-safe.
  return [...lines, '', '---', '', ''].join('\n');
}

/**
 * The block of `marker`: its marker on a line of its own up to the next `---` line, both outside
 * fenced code. A mention of the marker in prose or in a code example is not a block.
 */
function findBlock(content: string, marker: string): BlockSpan | null {
  const lines = proseLines(content);
  const at = lines.findIndex((line) => line.text.trimEnd() === marker);
  if (at === -1) {
    return null;
  }
  const rule = lines.findIndex((line, index) => index > at && /^---[ \t]*$/.test(line.text));
  if (rule === -1) {
    return { end: null, start: lines[at].start };
  }
  let end = lines[rule].end;
  for (let index = rule + 1; index < lines.length; index++) {
    const line = lines[index];
    if (line.start !== end || line.text.trim() !== '') {
      break;
    }
    end = line.end;
  }
  return { end, start: lines[at].start };
}

/** Split `content` into lines with their offsets; a `\r` before the `\n` is not part of `text`. */
function linesOf(content: string): Line[] {
  const lines: Line[] = [];
  let start = 0;
  while (start < content.length) {
    const newline = content.indexOf('\n', start);
    const textEnd = newline === -1 ? content.length : newline;
    const end = newline === -1 ? content.length : newline + 1;
    lines.push({ end, start, text: content.slice(start, textEnd).replace(/\r$/, '') });
    start = end;
  }
  return lines;
}

/**
 * Notice files of the workspace with the block each should carry.
 *
 * The paths come from `agentDocFiles`, which builds them with `join`: they are reported to the user
 * and compared by callers, so they have to be the spelling the rest of the CLI produces
 * (concatenating `/` onto a Windows directory yields `C:\ws\projects\api/CLAUDE.md`).
 *
 * CLAUDE.md and AGENTS.md alike (`agentDocFiles`): ng-base-starter keeps the two identical, and a
 * notice in CLAUDE.md only made them differ in every vendored Angular app. Only files that really
 * live in the project: a symlinked sub-project (`--frontend-link`, or a committed link) is skipped.
 */
function noticeTargets(state: VendorClaudeMdState): NoticeTarget[] {
  const docs = (dir: string): string[] => agentDocFiles(state.workspaceRoot ?? dir, [dir]);
  const targets: NoticeTarget[] = [];
  if (state.apiDir) {
    const desired = state.backendVendor ? buildBackendVendorBlock() : null;
    for (const path of docs(state.apiDir)) {
      targets.push({ block: desired, marker: BACKEND_VENDOR_MARKER, path });
    }
  }
  if (state.appDir) {
    const desired = state.frontendVendor ? buildFrontendVendorBlock(state.frontendKind) : null;
    for (const path of docs(state.appDir)) {
      targets.push({ block: desired, marker: FRONTEND_VENDOR_MARKER, path });
    }
  }
  if (state.workspaceRoot) {
    const desired =
      state.backendVendor || state.frontendVendor
        ? buildRootVendorBlock({
            backend: state.backendVendor,
            frontend: state.frontendVendor,
            frontendKind: state.frontendKind,
          })
        : null;
    for (const path of docs(state.workspaceRoot)) {
      targets.push({ block: desired, marker: ROOT_VENDOR_MARKER, path });
    }
  }
  return targets;
}

/**
 * The lines of `content` outside fenced code blocks (``` or ~~~), where a marker or a `---` is
 * Markdown and not part of an example.
 */
function proseLines(content: string): Line[] {
  const result: Line[] = [];
  let fence: null | string = null;
  for (const line of linesOf(content)) {
    const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line.text);
    if (fence !== null) {
      if (match && match[1][0] === fence[0] && match[1].length >= fence.length && match[2].trim() === '') {
        fence = null;
      }
      continue;
    }
    if (match) {
      fence = match[1];
      continue;
    }
    result.push(line);
  }
  return result;
}
