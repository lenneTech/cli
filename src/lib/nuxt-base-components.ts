/**
 * `lt blocks add` and `lt components add`: copy files from lenneTech/nuxt-base-components (the
 * `main` branch, unpinned) into a Nuxt project, together with what its `config.json` names for
 * each entry: npm packages, composables and further components.
 *
 * Four rules, each from a failure measured on 2026-12-13 in an export of the nuxt-base-starter
 * template with all entries:
 * - A package spec from `config.json` is a name with an optional version (`@tanstack/vue-table@8`).
 *   Its name is read with the scope (`packageNameOf`); `split('@')[0]` gave `''` for every scoped
 *   spec, so the package never counted as installed and `pnpm add` ran on every call. A package
 *   the project already declares is kept, never re-added at the library's version. `pnpm add` runs
 *   with an argument list, no shell, and a spec that is no plain npm name is refused: the file is
 *   downloaded from GitHub on every run.
 * - Every failure, and a name the library does not have, makes the command exit 1
 *   (`addFromLibrary` returns false). It exited 0 in all of these, so a script or an agent read a
 *   run that copied nothing as success.
 * - The file listing goes through the GitHub API, which allows 60 requests per hour and address
 *   without a token, and adding every entry takes about 32. `GITHUB_TOKEN` or `GH_TOKEN` is sent
 *   when set (5000 per hour), and a rate limit is named as such.
 * - What the copied files import is added to `vite.optimizeDeps.include` in `nuxt.config.ts`
 *   (`addOptimizeDepsEntries`), as the starter's `tests/unit/optimize-deps-contract.test.ts`
 *   requires for all client code.
 */
import axios from 'axios';
import * as fs from 'fs';
import * as glob from 'glob';
import { filesystem } from 'gluegun';
import { builtinModules } from 'module';
import * as path from 'path';
import * as semver from 'semver';
import * as ts from 'typescript';

import { ExtendedGluegunToolbox } from '../interfaces/extended-gluegun-toolbox';
import { hasCmdShimHazard, spawnArgs } from './exec-args';
import { fileImportedSpecifiers } from './module-specifiers';
import { isPathInside } from './safe-paths';

/** Files one run wrote (or found already in place), for the optimizeDeps update at its end. */
export interface CopyRun {
  written: string[];
}

export interface FileInfo {
  name: string;
  type: 'dir' | 'file';
}

/** The headers for the GitHub API, and which variable the token came from. */
export interface GithubApiAccess {
  headers: Record<string, string>;
  tokenVar: 'GH_TOKEN' | 'GITHUB_TOKEN' | null;
}

/** The library's `config.json`: per entry name, what it needs besides its own files. */
export interface LibraryConfig {
  config?: Record<string, LibraryEntryConfig>;
}

/** One entry of `config.json`: npm package specs, composables and components it depends on. */
export interface LibraryEntryConfig {
  components?: string[];
  composables?: string[];
  npm?: string[];
}

export type LibraryKind = 'blocks' | 'components';

/** `vite.optimizeDeps.include` / `exclude` as `nuxt.config.ts` writes them. */
export interface OptimizeDepsLists {
  exclude: string[];
  include: string[];
}

const GITHUB_BASE_URL = 'https://raw.githubusercontent.com/lenneTech/nuxt-base-components/main';
const GITHUB_API_URL = 'https://api.github.com/repos/lenneTech/nuxt-base-components/contents';

/**
 * Imports a Nuxt module keeps out of pre-bundling on purpose; an `include` entry for them fails
 * the starter's contract ("does not pre-bundle what a module deliberately keeps out"). The same
 * patterns as `MODULE_MANAGED` in nuxt-base-starter's
 * `nuxt-base-template/tests/unit/optimize-deps-contract.test.ts`, which a cross-repo test compares.
 */
export const FRAMEWORK_MANAGED_IMPORTS: readonly RegExp[] = [
  /^(vue|vue-router|vue-demi|nuxt|nuxt\/app|consola|defu|devalue|get-port-please|h3|hookable|klona|ofetch|pathe|ufo|unctx|unenv|@unhead\/vue|@vue\/(runtime-core|runtime-dom|reactivity|shared|devtools-api))(\/|$)/,
  /^@nuxt\/ui(\/|$)/,
  /^@vueuse\/(core|shared|components|motion|firebase|rxjs|sound|math|router)(\/|$)/,
  /^tus-js-client(\/|$)/,
];

/** An npm package name with an optional version or range without spaces (`@scope/pkg@8`, `pkg@^4.1`). */
const PACKAGE_SPEC = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*(?:@[\w.^~*<>=|-]+)?$/;

/** A package import with an optional subpath (`@scope/pkg/sub/file.mjs`): no quote, backslash or whitespace. */
const PLAIN_PACKAGE_IMPORT = /^(?:@[\w.~-]+\/)?[\w.~-]+(?:\/[\w.~@+-]+)*$/;

/**
 * Copy one entry of the library, with everything its `config.json` names, then add the copied
 * files' imports to `vite.optimizeDeps.include`.
 *
 * @returns false on any failure and when `name` is no entry of the library; the command then
 *   exits 1. Declining a prompt is no failure.
 */
export async function addFromLibrary(
  toolbox: ExtendedGluegunToolbox,
  kind: LibraryKind,
  name: number | string | undefined,
  noConfirm = false,
): Promise<boolean> {
  const { print, prompt } = toolbox;
  const label = kind === 'blocks' ? 'block' : 'component';
  const run: CopyRun = { written: [] };

  try {
    const listSpinner = print.spin(`Load ${label} selection from GitHub...`);
    let entries: FileInfo[];
    try {
      entries = await getFileInfo(kind);
    } catch (error) {
      listSpinner.fail(`Could not load the ${label} selection from GitHub`);
      throw error;
    }
    listSpinner.succeed(`${label[0].toUpperCase()}${label.slice(1)} selection loaded from GitHub`);

    if (entries.length === 0) {
      print.error(`No ${label} found in lenneTech/nuxt-base-components.`);
      return false;
    }

    let wanted: string;
    if (name === undefined || name === null || name === '') {
      const response = await prompt.ask({
        choices: entries,
        message: `Which ${label} would you like to add?`,
        name: 'entry',
        type: 'select',
      });
      wanted = String(response.entry);
    } else {
      wanted = String(name);
    }

    const lower = wanted.toLowerCase();
    const selected = entries.find((e) => e.name.toLowerCase() === lower || e.name.toLowerCase() === `${lower}.vue`);
    if (!selected) {
      const available = entries.map((e) => e.name.replace(/\.vue$/, '')).join(', ');
      print.error(`No ${label} "${wanted}" in lenneTech/nuxt-base-components. Available: ${available}`);
      return false;
    }

    if (selected.type === 'dir') {
      print.success(`The directory ${selected.name} has been selected.`);
      const directoryFiles = await getFileInfo(kind, selected.name);
      if (directoryFiles.length === 0) {
        print.error(`The directory ${selected.name} is empty.`);
        return false;
      }
      for (const file of directoryFiles) {
        await copyFile({ name: `${selected.name}/${file.name}`, type: 'dir' }, toolbox, kind, noConfirm, run);
      }
      print.success(`All files from the directory ${selected.name} have been copied.`);
    } else {
      print.success(`The ${label} ${selected.name} was selected.`);
      await copyFile(selected, toolbox, kind, noConfirm, run);
    }

    await addOptimizeDepsEntries(process.cwd(), run.written, toolbox);
    return true;
  } catch (error) {
    print.error(`Error when adding the ${label}: ${(error as Error)?.message ?? String(error)}`);
    return false;
  }
}

/**
 * Add what `files` import at run time to `vite.optimizeDeps.include` of the project's
 * `nuxt.config.ts`, and format that file with the project's own formatter.
 *
 * Only a package the project declares is added: an entry that does not resolve pre-bundles
 * nothing and makes Nuxt warn on every start (NUXT_B7002), and the starter's contract fails on
 * it. An undeclared package is named instead. Nothing is restructured: a config without an
 * `include` array gets the list printed.
 */
export async function addOptimizeDepsEntries(
  projectRoot: string,
  files: string[],
  toolbox: Pick<ExtendedGluegunToolbox, 'print'>,
): Promise<string[]> {
  const { print } = toolbox;
  if (files.length === 0) {
    return [];
  }
  const read = (p: string) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : undefined);
  const specifiers = [...new Set(files.flatMap((file) => fileImportedSpecifiers(file, read, { runtimeOnly: true })))];

  const packageJson = filesystem.read(path.join(projectRoot, 'package.json'), 'json') ?? {};
  const declared = new Set([
    ...Object.keys(packageJson.dependencies ?? {}),
    ...Object.keys(packageJson.devDependencies ?? {}),
  ]);
  const configPath = ['nuxt.config.ts', 'nuxt.config.mts', 'nuxt.config.js', 'nuxt.config.mjs']
    .map((file) => path.join(projectRoot, file))
    .find((file) => fs.existsSync(file));
  const source = configPath ? fs.readFileSync(configPath, 'utf8') : null;
  const lists = source !== null ? readOptimizeDeps(source) : null;

  const { add, undeclared } = optimizeDepsCandidates(specifiers, {
    declared,
    exclude: lists?.exclude ?? [],
    include: lists?.include ?? [],
  });
  for (const pkg of undeclared) {
    print.warning(
      `A copied file imports ${pkg}, which package.json does not declare. Install it before the app builds.`,
    );
  }
  if (add.length === 0) {
    return [];
  }

  const manual = `Add to vite.optimizeDeps.include in nuxt.config.ts, so the dev server pre-bundles them: ${add.join(', ')}`;
  const updated = source !== null ? insertIncludeEntries(source, add) : null;
  if (!configPath || updated === null || fs.lstatSync(configPath).isSymbolicLink()) {
    print.warning(manual);
    return [];
  }
  fs.writeFileSync(configPath, updated);
  await formatWithProjectFormatter(projectRoot, configPath, print);
  print.success(`Added to vite.optimizeDeps.include in ${path.basename(configPath)}: ${add.join(', ')}`);
  return add;
}

/**
 * Copy a composable from GitHub to the local composables directory
 */
export async function copyComposable(
  composable: string,
  toolbox: ExtendedGluegunToolbox,
  noConfirm = false,
  run?: CopyRun,
): Promise<void> {
  const { print, prompt } = toolbox;
  const sourceCode = await download(`composables/${composable}.ts`);
  const targetDirectory = targetDirectoryFor('composables');
  const targetPath = path.join(targetDirectory, `${composable}.ts`);
  if (!isPathInside(targetDirectory, targetPath)) {
    throw new Error(`config.json names the composable "${composable}", which leaves ${targetDirectory}; refused.`);
  }

  if (fs.existsSync(targetPath)) {
    print.info(`The composable ${composable} already exists`);
    run?.written.push(targetPath);
    return;
  }

  if (!noConfirm) {
    const confirmAdd = await prompt.confirm(`The composable ${composable} is required. Would you like to add it?`);
    if (!confirmAdd) {
      return;
    }
  }

  fs.mkdirSync(targetDirectory, { recursive: true });
  fs.writeFileSync(targetPath, sourceCode);
  run?.written.push(targetPath);
  print.success(`The composable ${composable} was copied to ${targetPath}`);
}

/**
 * Copy a file (block or component) from GitHub to local directory
 */
export async function copyFile(
  file: FileInfo,
  toolbox: ExtendedGluegunToolbox,
  type: LibraryKind,
  noConfirm = false,
  run?: CopyRun,
): Promise<string> {
  const { print } = toolbox;
  const label = type === 'blocks' ? 'block' : 'component';

  const config = await getConfigForFile(file.name, toolbox, label);
  if (config) {
    await processConfig(config, toolbox, type, noConfirm, run);
  }

  const loadSpinner = print.spin(`Load ${label} ${file.name} from GitHub...`);
  let sourceCode: string;
  try {
    sourceCode = await download(`${type}/${file.name}`);
  } catch (error) {
    loadSpinner.fail(`Could not load ${label} ${file.name} from GitHub`);
    throw error;
  }
  loadSpinner.succeed(`${label[0].toUpperCase()}${label.slice(1)} ${file.name} loaded from GitHub`);

  const targetDirectory = targetDirectoryFor(type === 'blocks' ? 'pages' : 'components');
  let targetName = file.name;
  if (type === 'blocks') {
    targetName = file.name
      .replace(/([a-z])([A-Z])/g, '$1-$2')
      .toLowerCase()
      .replace(/^block-/, '');
  }
  const targetPath = path.join(targetDirectory, targetName);
  if (!isPathInside(targetDirectory, targetPath)) {
    throw new Error(`The ${label} "${file.name}" leaves ${targetDirectory}; refused.`);
  }

  if (fs.existsSync(targetPath)) {
    print.info(`The ${label} ${file.name} already exists`);
    run?.written.push(targetPath);
    return targetPath;
  }

  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, sourceCode);
  run?.written.push(targetPath);
  print.success(`The ${label} ${targetName} was copied to ${targetPath}`);
  return targetPath;
}

/**
 * The message for a failed GitHub API request. A rate limit and a rejected token are named as
 * such; nothing from the request (its headers carry the token) goes into the text.
 */
export function describeGithubError(error: unknown, tokenVar: GithubApiAccess['tokenVar']): string {
  const response = (error as { response?: { headers?: Record<string, string>; status?: number } })?.response;
  const status = response?.status;
  if (status === 401 && tokenVar) {
    return `GitHub rejected the token in ${tokenVar} (401). Renew it, or unset ${tokenVar} to use the API without a token (60 requests per hour).`;
  }
  if (status === 429 || (status === 403 && response?.headers?.['x-ratelimit-remaining'] === '0')) {
    const reset = Number(response?.headers?.['x-ratelimit-reset']);
    const when =
      Number.isFinite(reset) && reset > 0 ? ` It resets at ${new Date(reset * 1000).toLocaleTimeString()}.` : '';
    return tokenVar
      ? `GitHub API rate limit reached for the token in ${tokenVar}.${when}`
      : `GitHub API rate limit reached (60 requests per hour without a token).${when} Set GITHUB_TOKEN or GH_TOKEN to raise it to 5000.`;
  }
  return (error as Error)?.message ?? String(error);
}

/**
 * Get the config.json from the nuxt-base-components repository
 */
export async function getConfig(): Promise<LibraryConfig> {
  const response = await axios.get<LibraryConfig>(`${GITHUB_BASE_URL}/config.json`);
  return response.data;
}

/**
 * Get configuration for a specific block or component
 */
export async function getConfigForFile(
  fileName: string,
  toolbox: ExtendedGluegunToolbox,
  type: 'block' | 'component',
): Promise<LibraryEntryConfig> {
  const { print } = toolbox;
  const configSpinner = print.spin(`Checking the config for ${type}...`);
  let data: LibraryConfig;
  try {
    data = await getConfig();
  } catch (error) {
    configSpinner.fail(`Could not load config.json from GitHub`);
    throw error;
  }
  const name = fileName.split('.').slice(0, -1).join('.');
  const rootName = name.split('/')[0];
  configSpinner.succeed(`Config for ${rootName} loaded successfully`);
  return data?.config?.[rootName] || {};
}

/**
 * Get file info from GitHub API for blocks or components
 */
export async function getFileInfo(
  type: LibraryKind,
  subPath?: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<FileInfo[]> {
  const { headers, tokenVar } = githubApiAccess(env);
  try {
    const response = await axios.get<FileInfo[]>(`${GITHUB_API_URL}/${type}${subPath ? `/${subPath}` : ''}`, {
      headers,
    });
    return response.data.map(({ name, type: fileType }) => ({ name, type: fileType }));
  } catch (error) {
    throw new Error(describeGithubError(error, tokenVar));
  }
}

/**
 * The headers for the GitHub API: with `GITHUB_TOKEN` or `GH_TOKEN` when one is set. Sent only to
 * `api.github.com`; the raw file downloads need no token.
 */
export function githubApiAccess(env: NodeJS.ProcessEnv = process.env): GithubApiAccess {
  const headers: Record<string, string> = { Accept: 'application/vnd.github+json' };
  const tokenVar = env.GITHUB_TOKEN ? 'GITHUB_TOKEN' : env.GH_TOKEN ? 'GH_TOKEN' : null;
  if (tokenVar) {
    headers.Authorization = `Bearer ${env[tokenVar]}`;
  }
  return { headers, tokenVar };
}

/** The package an import names (`@scope/pkg/sub` → `@scope/pkg`, `pkg/sub` → `pkg`). */
export function importPackageName(specifier: string): string {
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

/**
 * `source` with `entries` appended to `vite.optimizeDeps.include`, or null when the config has
 * no such array literal. Only the array changes; the caller formats the file afterwards.
 */
export function insertIncludeEntries(source: string, entries: string[]): null | string {
  const include = findOptimizeDepsArray(source, 'include');
  if (!include || entries.length === 0) {
    return include ? source : null;
  }
  const first = include.elements.find((e) => ts.isStringLiteral(e));
  const quote = first && first.getText().startsWith('"') ? '"' : "'";
  // Escaped for the quote style, so an entry can never end its string literal and become code.
  const literal = (entry: string): string => {
    const json = JSON.stringify(entry);
    return quote === '"' ? json : `'${json.slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'")}'`;
  };
  const list = entries.map(literal).join(', ');
  if (include.elements.length === 0) {
    const open = include.getStart() + 1;
    return `${source.slice(0, open)}${list}${source.slice(open)}`;
  }
  const last = include.elements[include.elements.length - 1];
  return `${source.slice(0, last.end)}, ${list}${source.slice(last.end)}`;
}

/**
 * Install an npm package if not already installed
 */
export async function installPackage(spec: string, toolbox: ExtendedGluegunToolbox, noConfirm = false): Promise<void> {
  const { pm, print, prompt } = toolbox;
  if (!isValidPackageSpec(spec)) {
    throw new Error(`config.json names "${spec}", which is no npm package name with an optional version; refused.`);
  }

  const name = packageNameOf(spec);
  const wanted = spec.slice(name.length + 1);
  const packageJson = filesystem.read(path.resolve(process.cwd(), 'package.json'), 'json') ?? {};
  const declared: string | undefined = packageJson.dependencies?.[name] ?? packageJson.devDependencies?.[name];

  if (declared) {
    if (versionMismatch(declared, wanted)) {
      print.warning(
        `The project declares ${name}@${declared}, the component library expects ${name}@${wanted}. The project's version is kept; check that the copied files work with it.`,
      );
    } else {
      print.info(`Package ${name} is already installed`);
    }
    return;
  }

  if (!noConfirm) {
    const confirmInstall = await prompt.confirm(`The package ${spec} is required. Would you like to install it?`);
    if (!confirmInstall) {
      return;
    }
  }

  const manager = pm.detect();
  const installSpinner = print.spin(`Install package ${spec}...`);
  let installed = spec;
  try {
    // pnpm 11 saves a range spec as a range (`@8` → `^8.21.3`) despite `--save-exact`
    // (measured 2026-12-16); only an exact version is saved exactly. npm pins either way.
    if (manager === 'pnpm' && wanted && !semver.valid(wanted)) {
      installed = `${name}@${await resolveExactVersion(manager, spec, wanted)}`;
    }
    const args =
      manager === 'npm'
        ? ['install', installed, '--save-exact']
        : ['add', installed, manager === 'yarn' ? '--exact' : '--save-exact'];
    await spawnArgs(manager, args, { cwd: process.cwd() });
  } catch (error) {
    installSpinner.fail(`Installing ${spec} failed`);
    throw error;
  }
  installSpinner.succeed(`Package ${installed} installed`);
}

/**
 * A specifier that names an npm package, not a file, an alias, an asset or a Node builtin. Only a
 * plain one (package name plus optional subpath) counts: the specifier comes from a downloaded file
 * and is written into nuxt.config.ts, so a quote, backslash or whitespace in it is refused.
 */
export function isBarePackageImport(specifier: string): boolean {
  if (!PLAIN_PACKAGE_IMPORT.test(specifier)) {
    return false;
  }
  if (/^[./~#]|^virtual:|^node:/.test(specifier)) {
    return false;
  }
  if (specifier.startsWith('@') && !/^@[^/]+\/[^/]/.test(specifier)) {
    return false;
  }
  if (/\.(css|scss|sass|less|styl|svg|png|jpe?g|gif|webp|woff2?)$/.test(specifier)) {
    return false;
  }
  return !builtinModules.includes(importPackageName(specifier));
}

/** True for an import a Nuxt module keeps out of pre-bundling ({@link FRAMEWORK_MANAGED_IMPORTS}). */
export function isFrameworkManagedImport(specifier: string): boolean {
  return FRAMEWORK_MANAGED_IMPORTS.some((pattern) => pattern.test(specifier));
}

/** True for a plain npm package spec that is safe to hand to the package manager. */
export function isValidPackageSpec(spec: string): boolean {
  return typeof spec === 'string' && PACKAGE_SPEC.test(spec) && !hasCmdShimHazard(spec);
}

/**
 * Which of `specifiers` go into `vite.optimizeDeps.include`, and which packages the project would
 * have to declare first. Sorted, without duplicates.
 */
export function optimizeDepsCandidates(
  specifiers: string[],
  project: { declared: Set<string>; exclude: string[]; include: string[] },
): { add: string[]; undeclared: string[] } {
  const add = new Set<string>();
  const undeclared = new Set<string>();
  for (const specifier of specifiers) {
    if (!isBarePackageImport(specifier) || isFrameworkManagedImport(specifier)) {
      continue;
    }
    if (project.include.includes(specifier) || project.exclude.includes(specifier)) {
      continue;
    }
    const pkg = importPackageName(specifier);
    if (!project.declared.has(pkg)) {
      undeclared.add(pkg);
      continue;
    }
    add.add(specifier);
  }
  return { add: [...add].sort(), undeclared: [...undeclared].sort() };
}

/** The package name of a spec, with its scope (`@scope/pkg@8` → `@scope/pkg`, `pkg@4` → `pkg`). */
export function packageNameOf(spec: string): string {
  const at = spec.indexOf('@', spec.startsWith('@') ? 1 : 0);
  return at === -1 ? spec : spec.slice(0, at);
}

/**
 * Process config dependencies (npm packages, composables, components)
 */
export async function processConfig(
  config: LibraryEntryConfig,
  toolbox: ExtendedGluegunToolbox,
  type: LibraryKind,
  noConfirm = false,
  run?: CopyRun,
): Promise<void> {
  for (const npmPackage of config?.npm ?? []) {
    await installPackage(npmPackage, toolbox, noConfirm);
  }

  for (const composable of config?.composables ?? []) {
    await copyComposable(composable, toolbox, noConfirm, run);
  }

  for (const component of config?.components ?? []) {
    if (component.endsWith('/*')) {
      const folderName = component.split('/')[0];
      const directoryFiles = await getFileInfo('components', folderName);
      for (const file of directoryFiles) {
        await copyFile({ name: `${folderName}/${file.name}`, type: 'dir' }, toolbox, 'components', noConfirm, run);
      }
    } else {
      await copyFile({ name: `${component}.vue`, type: 'file' }, toolbox, 'components', noConfirm, run);
    }
  }
}

/** `vite.optimizeDeps.include` and `exclude` of a Nuxt config, or null when there is no include array. */
export function readOptimizeDeps(source: string): null | OptimizeDepsLists {
  const include = findOptimizeDepsArray(source, 'include');
  if (!include) {
    return null;
  }
  const exclude = findOptimizeDepsArray(source, 'exclude');
  const strings = (array: null | ts.ArrayLiteralExpression) =>
    (array?.elements ?? []).filter((e) => ts.isStringLiteralLike(e)).map((e) => (e as ts.StringLiteralLike).text);
  return { exclude: strings(exclude), include: strings(include) };
}

/**
 * True when the version a project declares cannot satisfy the one the library pins. Unreadable
 * values (`workspace:`, `catalog:`, a tag) are never a mismatch.
 */
export function versionMismatch(declared: string, wanted: string): boolean {
  if (!wanted || !semver.validRange(wanted)) {
    return false;
  }
  try {
    const min = semver.minVersion(declared);
    return min ? !semver.satisfies(min, wanted) : false;
  } catch {
    return false;
  }
}

/** A file of the library, from the raw host. */
async function download(repoPath: string): Promise<string> {
  try {
    const response = await axios.get(`${GITHUB_BASE_URL}/${repoPath}`, { responseType: 'text' });
    return response.data;
  } catch (error) {
    throw new Error(`Could not load ${repoPath} from GitHub: ${(error as Error)?.message ?? String(error)}`);
  }
}

/** The array literal at `vite.optimizeDeps.<key>` in the object the Nuxt config exports. */
function findOptimizeDepsArray(source: string, key: 'exclude' | 'include'): null | ts.ArrayLiteralExpression {
  const sourceFile = ts.createSourceFile('nuxt.config.ts', source, ts.ScriptTarget.Latest, true);
  const property = (object: ts.ObjectLiteralExpression, name: string): ts.Expression | undefined => {
    for (const prop of object.properties) {
      if (ts.isPropertyAssignment(prop) && (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name))) {
        if (prop.name.text === name) {
          return prop.initializer;
        }
      }
    }
    return undefined;
  };
  for (const statement of sourceFile.statements) {
    if (!ts.isExportAssignment(statement)) {
      continue;
    }
    let config: ts.Expression = statement.expression;
    if (ts.isCallExpression(config) && config.arguments[0]) {
      config = config.arguments[0];
    }
    if (!ts.isObjectLiteralExpression(config)) {
      return null;
    }
    const vite = property(config, 'vite');
    const optimizeDeps = vite && ts.isObjectLiteralExpression(vite) ? property(vite, 'optimizeDeps') : undefined;
    const array = optimizeDeps && ts.isObjectLiteralExpression(optimizeDeps) ? property(optimizeDeps, key) : undefined;
    return array && ts.isArrayLiteralExpression(array) ? array : null;
  }
  return null;
}

/** Format one file with the formatter the project itself uses (oxfmt, else prettier), if installed. */
async function formatWithProjectFormatter(
  projectRoot: string,
  file: string,
  print: ExtendedGluegunToolbox['print'],
): Promise<void> {
  const packageJson = filesystem.read(path.join(projectRoot, 'package.json'), 'json') ?? {};
  const formatScript = String(packageJson.scripts?.format ?? '');
  const bin = (name: string) =>
    path.join(projectRoot, 'node_modules', '.bin', process.platform === 'win32' ? `${name}.cmd` : name);
  const candidates: [string, string[]][] = [
    [bin('oxfmt'), [file]],
    [bin('prettier'), ['--write', file]],
  ];
  if (formatScript.includes('prettier')) {
    candidates.reverse();
  }
  const formatter = candidates.find(([command]) => fs.existsSync(command));
  if (!formatter) {
    return;
  }
  try {
    await spawnArgs(formatter[0], formatter[1], { cwd: projectRoot });
  } catch {
    print.warning(`Could not format ${path.basename(file)}; run the project's formatter on it.`);
  }
}

/** The highest version of a range spec, as the project's registry reports it (`<pm> view`). */
async function resolveExactVersion(manager: string, spec: string, range: string): Promise<string> {
  const output = await spawnArgs(manager, ['view', spec, 'version', '--json'], { cwd: process.cwd() });
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch {
    parsed = null;
  }
  const versions = (Array.isArray(parsed) ? parsed : [parsed]).filter(
    (v): v is string => typeof v === 'string' && semver.valid(v) !== null,
  );
  const exact = semver.validRange(range)
    ? semver.maxSatisfying(versions, range)
    : (versions[versions.length - 1] ?? null);
  if (!exact) {
    throw new Error(`Could not resolve ${spec} to an exact version.`);
  }
  return exact;
}

/** Where files of a kind go: `<cwd>/<dir>`, else the first `*\/<dir>` below it (`app/components`). */
function targetDirectoryFor(dirName: string): string {
  const cwd = process.cwd();
  if (fs.existsSync(path.resolve(cwd, dirName))) {
    return path.resolve(cwd, dirName);
  }
  const directories = glob.sync(`*/${dirName}`, { cwd });
  return directories.length > 0 ? path.join(cwd, directories[0]) : cwd;
}
