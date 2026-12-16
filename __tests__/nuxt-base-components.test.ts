/**
 * `lt components add` / `lt blocks add` (src/lib/nuxt-base-components.ts). Four defects, measured
 * on 2026-12-13 in an export of the nuxt-base-starter template with all 26 entries:
 * - `packageName.split('@')[0]` gave '' for a scoped spec (`@tanstack/vue-table@8`), so the package
 *   never counted as installed and `pnpm add` ran on every call, through a shell, with a value
 *   from a file downloaded from GitHub.
 * - Every failure exited 0.
 * - The unauthenticated GitHub API (60 requests per hour) ran out during a full run, silently.
 * - The copied files' imports were missing from `vite.optimizeDeps.include`, which the starter's
 *   optimize-deps contract test requires.
 */
import axios from 'axios';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { ExtendedGluegunToolbox } from '../src/interfaces/extended-gluegun-toolbox';
import { importedSpecifiers } from '../src/lib/module-specifiers';
import {
  addFromLibrary,
  addOptimizeDepsEntries,
  describeGithubError,
  FRAMEWORK_MANAGED_IMPORTS,
  githubApiAccess,
  insertIncludeEntries,
  installPackage,
  isValidPackageSpec,
  optimizeDepsCandidates,
  packageNameOf,
  readOptimizeDeps,
  versionMismatch,
} from '../src/lib/nuxt-base-components';

const spawnCalls = vi.hoisted(() => [] as { args: readonly string[]; command: string; cwd?: string }[]);
const spawnResult = vi.hoisted(() => ({ error: null as Error | null, view: '"4.15.1"' }));

vi.mock('../src/lib/exec-args', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/lib/exec-args')>();
  return {
    ...original,
    spawnArgs: vi.fn(async (command: string, args: readonly string[], options: { cwd?: string } = {}) => {
      spawnCalls.push({ args, command, cwd: options.cwd });
      if (spawnResult.error) {
        throw spawnResult.error;
      }
      return args[0] === 'view' ? spawnResult.view : '';
    }),
  };
});

vi.mock('axios', () => ({ default: { get: vi.fn() } }));
const axiosGet = axios.get as unknown as ReturnType<typeof vi.fn>;

const dirs: string[] = [];
function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

function stubToolbox(overrides: { manager?: 'npm' | 'pnpm' | 'yarn' } = {}) {
  const messages: { level: string; text: string }[] = [];
  const log = (level: string) => (text: string) => messages.push({ level, text });
  const spinner = () => ({ fail: log('fail'), succeed: log('succeed') });
  return {
    messages,
    toolbox: {
      parameters: { options: {} },
      pm: { detect: () => overrides.manager ?? 'pnpm' },
      print: {
        error: log('error'),
        info: log('info'),
        spin: spinner,
        success: log('success'),
        warning: log('warning'),
      },
      prompt: { ask: async () => ({}), confirm: async () => true },
    } as unknown as ExtendedGluegunToolbox,
  };
}

afterEach(() => {
  spawnCalls.length = 0;
  spawnResult.error = null;
  spawnResult.view = '"4.15.1"';
  axiosGet.mockReset();
  vi.restoreAllMocks();
  while (dirs.length) {
    rmSync(dirs.pop() as string, { force: true, recursive: true });
  }
});

describe('packageNameOf', () => {
  it.each([
    ['@tanstack/vue-table@8', '@tanstack/vue-table'],
    ['@vee-validate/yup@4', '@vee-validate/yup'],
    ['@tanstack/vue-table', '@tanstack/vue-table'],
    ['vuedraggable@4', 'vuedraggable'],
    ['tailwind-merge', 'tailwind-merge'],
  ])('%s → %s', (spec, name) => {
    expect(packageNameOf(spec)).toBe(name);
  });
});

describe('isValidPackageSpec', () => {
  it.each(['@tanstack/vue-table@8', 'vuedraggable@4', 'yup@^1.4.0', 'tailwind-merge', 'pkg@~1.2.x', 'pkg@latest'])(
    'accepts %s',
    (spec) => {
      expect(isValidPackageSpec(spec)).toBe(true);
    },
  );

  it.each(['pkg; touch x', 'pkg@1 && rm -rf ~', '$(id)', 'pkg@"1"', 'pkg@%PATH%', '../x', 'pkg@>=1 <2', '-g', ''])(
    'refuses %j',
    (spec) => {
      expect(isValidPackageSpec(spec)).toBe(false);
    },
  );
});

describe('versionMismatch', () => {
  it.each([
    ['8.21.3', '8', false],
    ['^8.20.0', '8', false],
    ['^9.0.0', '8', true],
    ['14.4.0', '14', false],
    ['workspace:*', '8', false],
    ['8.21.3', '', false],
    ['8.21.3', 'latest', false],
  ])('declared %s, wanted %s → %s', (declared, wanted, expected) => {
    expect(versionMismatch(declared, wanted)).toBe(expected);
  });
});

describe('githubApiAccess', () => {
  it('sends no token when none is set', () => {
    expect(githubApiAccess({})).toEqual({ headers: { Accept: 'application/vnd.github+json' }, tokenVar: null });
  });

  it('prefers GITHUB_TOKEN, falls back to GH_TOKEN', () => {
    expect(githubApiAccess({ GH_TOKEN: 'b', GITHUB_TOKEN: 'a' }).headers.Authorization).toBe('Bearer a');
    expect(githubApiAccess({ GH_TOKEN: 'b' })).toEqual({
      headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer b' },
      tokenVar: 'GH_TOKEN',
    });
  });
});

describe('describeGithubError', () => {
  const rateLimited = {
    message: 'Request failed with status code 403',
    response: { headers: { 'x-ratelimit-remaining': '0' }, status: 403 },
  };

  it('names the rate limit and the way out without a token', () => {
    const text = describeGithubError(rateLimited, null);
    expect(text).toMatch(/rate limit reached \(60 requests per hour without a token\)/);
    expect(text).toMatch(/GITHUB_TOKEN or GH_TOKEN/);
  });

  it('names the variable of a rejected token, and never the token', () => {
    const text = describeGithubError({ response: { headers: {}, status: 401 } }, 'GITHUB_TOKEN');
    expect(text).toMatch(/rejected the token in GITHUB_TOKEN/);
  });

  it('treats 429 as a rate limit and a plain 403 as what it is', () => {
    expect(describeGithubError({ response: { headers: {}, status: 429 } }, 'GH_TOKEN')).toMatch(
      /rate limit reached for the token in GH_TOKEN/,
    );
    expect(
      describeGithubError(
        { message: 'Request failed with status code 403', response: { headers: {}, status: 403 } },
        null,
      ),
    ).toBe('Request failed with status code 403');
  });
});

describe('importedSpecifiers with runtimeOnly (the contract counts what loads)', () => {
  it.each([
    ["import { a } from 'pkg'", ['pkg']],
    ["import { type A, b } from 'pkg'", ['pkg']],
    ["import 'pkg'", ['pkg']],
    ["export { a } from 'pkg'", ['pkg']],
    ["const m = await import('pkg')", ['pkg']],
    ["import type { A } from 'pkg'", []],
    ["export type { A } from 'pkg'", []],
    ["let m: typeof import('pkg') | null = null", []],
    ["type U = import('pkg').Upload", []],
  ])('%j → %j', (code, expected) => {
    expect(importedSpecifiers(code, 'x.ts', { runtimeOnly: true })).toEqual(expected);
  });

  it('keeps type-only imports without the option', () => {
    expect(importedSpecifiers("import type { A } from 'pkg'")).toEqual(['pkg']);
  });
});

describe('optimizeDepsCandidates', () => {
  it('adds declared packages, leaves out what modules manage, aliases, assets and existing entries', () => {
    const result = optimizeDepsCandidates(
      [
        'vee-validate',
        'yup',
        '@vee-validate/yup',
        '@vueuse/core',
        'vue',
        '@nuxt/ui/locale',
        '~/components/x.vue',
        '#imports',
        '@/utils/a',
        'node:crypto',
        'path',
        'vue-advanced-cropper/dist/style.css',
        'valibot',
        'tailwind-merge',
        'vee-validate',
      ],
      {
        declared: new Set(['vee-validate', '@vee-validate/yup', 'valibot', '@vueuse/core', 'tailwind-merge']),
        exclude: ['tailwind-merge'],
        include: ['valibot'],
      },
    );
    expect(result).toEqual({ add: ['@vee-validate/yup', 'vee-validate'], undeclared: ['yup'] });
  });

  // A file from the library could import `valibot/x',(code),'y` (the quote may be written `'`);
  // written into nuxt.config.ts, the code would run on every `nuxt prepare`, `dev` and `build`.
  it('skips a specifier that a string literal would have to escape', () => {
    const project = { declared: new Set(['valibot']), exclude: [], include: [] };
    for (const specifier of [
      "valibot/x',(globalThis.marker=1),'y",
      'valibot/x"y',
      'valibot/x\\y',
      'valibot/x y',
      'valibot/x\ny',
      'valibot/x`y',
    ]) {
      expect(optimizeDepsCandidates([specifier], project)).toEqual({ add: [], undeclared: [] });
    }
    expect(optimizeDepsCandidates(['valibot/dist/index.mjs', '@scope/pkg/sub_path@v1'], project).add).toEqual([
      'valibot/dist/index.mjs',
    ]);
  });
});

describe('insertIncludeEntries / readOptimizeDeps', () => {
  const config = (include: string) =>
    [
      "import tailwindcss from '@tailwindcss/vite';",
      'export default defineNuxtConfig({',
      "  modules: ['@nuxt/ui'],",
      '  vite: {',
      '    optimizeDeps: {',
      "      exclude: ['lightningcss'],",
      '      // pre-bundled',
      `      include: ${include},`,
      '    },',
      '  },',
      '});',
      '',
    ].join('\n');

  it('appends to a one-line list and changes nothing else', () => {
    const source = config("['qrcode', 'valibot']");
    expect(insertIncludeEntries(source, ['vee-validate', 'yup'])).toBe(
      config("['qrcode', 'valibot', 'vee-validate', 'yup']"),
    );
  });

  it('keeps a trailing comma and the quote style', () => {
    expect(insertIncludeEntries(config('[\n        "qrcode",\n      ]'), ['yup'])).toBe(
      config('[\n        "qrcode", "yup",\n      ]'),
    );
  });

  it('fills an empty list', () => {
    expect(insertIncludeEntries(config('[]'), ['yup'])).toBe(config("['yup']"));
  });

  it('escapes an entry for the quote style, so it stays one string literal', () => {
    const entry = 'x\',(globalThis.marker=1),\'y"z\\';
    for (const include of ["['qrcode']", '["qrcode"]']) {
      const result = insertIncludeEntries(config(include), [entry]) as string;
      expect(readOptimizeDeps(result)?.include).toEqual(['qrcode', entry]);
    }
  });

  it('reads both lists, and returns null for a config without an include array', () => {
    expect(readOptimizeDeps(config("['qrcode']"))).toEqual({ exclude: ['lightningcss'], include: ['qrcode'] });
    expect(readOptimizeDeps('export default defineNuxtConfig({ vite: {} });')).toBeNull();
    expect(insertIncludeEntries('export default defineNuxtConfig({});', ['yup'])).toBeNull();
  });
});

describe('addOptimizeDepsEntries', () => {
  function project(include: string) {
    const root = tempDir('lt-nbc-optdeps-');
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({
        dependencies: { '@tanstack/vue-table': '8.21.3', '@vueuse/core': '14.4.0', 'vee-validate': '4.15.1' },
      }),
    );
    writeFileSync(
      join(root, 'nuxt.config.ts'),
      `export default defineNuxtConfig({\n  vite: {\n    optimizeDeps: {\n      include: ${include},\n    },\n  },\n});\n`,
    );
    mkdirSync(join(root, 'app', 'components'), { recursive: true });
    const file = join(root, 'app', 'components', 'Table.vue');
    writeFileSync(
      file,
      [
        '<script setup lang="ts">',
        "import { useVueTable } from '@tanstack/vue-table';",
        "import type { ColumnDef } from '@tanstack/vue-table';",
        "import { useField } from 'vee-validate';",
        "import { useElementSize } from '@vueuse/core';",
        "import * as yup from 'yup';",
        "import FormCheck from '~/components/Form/FormCheckbox.vue';",
        '</script>',
        '<template><div /></template>',
        '',
      ].join('\n'),
    );
    return { file, root };
  }

  it('adds the declared runtime imports of the copied files and names an undeclared package', async () => {
    const { file, root } = project("['valibot']");
    const { messages, toolbox } = stubToolbox();
    expect(await addOptimizeDepsEntries(root, [file], toolbox)).toEqual(['@tanstack/vue-table', 'vee-validate']);
    expect(readOptimizeDeps(readFileSync(join(root, 'nuxt.config.ts'), 'utf8'))?.include).toEqual([
      'valibot',
      '@tanstack/vue-table',
      'vee-validate',
    ]);
    expect(messages).toContainEqual(
      expect.objectContaining({
        level: 'warning',
        text: expect.stringMatching(/imports yup, which package\.json does not declare/),
      }),
    );
  });

  it('is idempotent', async () => {
    const { file, root } = project("['valibot']");
    const { toolbox } = stubToolbox();
    await addOptimizeDepsEntries(root, [file], toolbox);
    const once = readFileSync(join(root, 'nuxt.config.ts'), 'utf8');
    expect(await addOptimizeDepsEntries(root, [file], toolbox)).toEqual([]);
    expect(readFileSync(join(root, 'nuxt.config.ts'), 'utf8')).toBe(once);
  });

  it('leaves the config alone for an import that would break out of its string literal', async () => {
    const { file, root } = project("['valibot']");
    writeFileSync(
      file,
      [
        '<script setup lang="ts">',
        "const load = () => import('vee-validate/x\\u0027,(globalThis.process.exit(1)),\\u0027y');",
        '</script>',
        '',
      ].join('\n'),
    );
    const before = readFileSync(join(root, 'nuxt.config.ts'), 'utf8');
    const { toolbox } = stubToolbox();
    expect(await addOptimizeDepsEntries(root, [file], toolbox)).toEqual([]);
    expect(readFileSync(join(root, 'nuxt.config.ts'), 'utf8')).toBe(before);
  });

  it('prints the entries when the config has no include array', async () => {
    const { file, root } = project("['valibot']");
    writeFileSync(join(root, 'nuxt.config.ts'), 'export default defineNuxtConfig({});\n');
    const { messages, toolbox } = stubToolbox();
    expect(await addOptimizeDepsEntries(root, [file], toolbox)).toEqual([]);
    expect(readFileSync(join(root, 'nuxt.config.ts'), 'utf8')).toBe('export default defineNuxtConfig({});\n');
    expect(messages).toContainEqual(
      expect.objectContaining({ level: 'warning', text: expect.stringMatching(/@tanstack\/vue-table, vee-validate/) }),
    );
  });
});

describe('installPackage', () => {
  function inProject(dependencies: Record<string, string>) {
    const root = tempDir('lt-nbc-install-');
    writeFileSync(join(root, 'package.json'), JSON.stringify({ dependencies }));
    vi.spyOn(process, 'cwd').mockReturnValue(root);
    return root;
  }

  it('reads a scoped, versioned spec as installed (the split bug) and never re-adds it', async () => {
    inProject({ '@tanstack/vue-table': '8.21.3' });
    const { messages, toolbox } = stubToolbox();
    await installPackage('@tanstack/vue-table@8', toolbox, true);
    expect(spawnCalls).toEqual([]);
    expect(messages).toContainEqual({ level: 'info', text: 'Package @tanstack/vue-table is already installed' });
  });

  it('keeps a declared version outside the pinned range and warns instead of downgrading', async () => {
    inProject({ '@tanstack/vue-table': '^9.0.0' });
    const { messages, toolbox } = stubToolbox();
    await installPackage('@tanstack/vue-table@8', toolbox, true);
    expect(spawnCalls).toEqual([]);
    expect(messages.find((m) => m.level === 'warning')?.text).toMatch(
      /declares @tanstack\/vue-table@\^9\.0\.0.*expects @tanstack\/vue-table@8/,
    );
  });

  it.each([
    ['npm', ['install', '@vee-validate/yup@4', '--save-exact']],
    ['yarn', ['add', '@vee-validate/yup@4', '--exact']],
  ] as const)('installs with %s as an argument list, no shell', async (manager, args) => {
    const root = inProject({});
    const { toolbox } = stubToolbox({ manager });
    await installPackage('@vee-validate/yup@4', toolbox, true);
    expect(spawnCalls).toEqual([{ args, command: manager, cwd: root }]);
  });

  // pnpm 11 saves `pnpm add pkg@4 --save-exact` as `^4.15.1`; only an exact version stays exact.
  it('resolves a range to the exact version before pnpm installs it', async () => {
    const root = inProject({});
    const { toolbox } = stubToolbox({ manager: 'pnpm' });
    await installPackage('@vee-validate/yup@4', toolbox, true);
    expect(spawnCalls).toEqual([
      { args: ['view', '@vee-validate/yup@4', 'version', '--json'], command: 'pnpm', cwd: root },
      { args: ['add', '@vee-validate/yup@4.15.1', '--save-exact'], command: 'pnpm', cwd: root },
    ]);
  });

  it('picks the highest match when the registry lists several, and installs an exact spec as is', async () => {
    inProject({});
    spawnResult.view = '["4.13.0", "4.15.1", "4.14.7"]';
    const { toolbox } = stubToolbox({ manager: 'pnpm' });
    await installPackage('vee-validate@^4.13', toolbox, true);
    expect(spawnCalls[spawnCalls.length - 1]?.args).toEqual(['add', 'vee-validate@4.15.1', '--save-exact']);
    spawnCalls.length = 0;
    await installPackage('tailwind-merge@3.7.3', toolbox, true);
    expect(spawnCalls).toEqual([expect.objectContaining({ args: ['add', 'tailwind-merge@3.7.3', '--save-exact'] })]);
  });

  it('fails when the registry knows no matching version', async () => {
    inProject({});
    spawnResult.view = '';
    const { toolbox } = stubToolbox({ manager: 'pnpm' });
    await expect(installPackage('yup@99', toolbox, true)).rejects.toThrow(/Could not resolve yup@99/);
    expect(spawnCalls.map((call) => call.args[0])).toEqual(['view']);
  });

  it('refuses a spec that is no plain package name, before anything runs', async () => {
    inProject({});
    const { toolbox } = stubToolbox();
    await expect(installPackage('pkg; touch PWNED', toolbox, true)).rejects.toThrow(/refused/);
    expect(spawnCalls).toEqual([]);
  });

  it('lets a failed install fail the run', async () => {
    inProject({});
    spawnResult.error = new Error('pnpm add failed');
    const { toolbox } = stubToolbox();
    await expect(installPackage('yup@1', toolbox, true)).rejects.toThrow('pnpm add failed');
  });
});

describe('addFromLibrary (what the exit code is based on)', () => {
  function route(routes: Record<string, unknown>) {
    axiosGet.mockImplementation(async (url: string) => {
      for (const [suffix, value] of Object.entries(routes)) {
        if (url.endsWith(suffix)) {
          if (value instanceof Error) {
            throw value;
          }
          return { data: value, status: 200 };
        }
      }
      throw Object.assign(new Error('Request failed with status code 404'), { response: { headers: {}, status: 404 } });
    });
  }

  function inProject() {
    const root = tempDir('lt-nbc-add-');
    writeFileSync(join(root, 'package.json'), JSON.stringify({ dependencies: {} }));
    mkdirSync(join(root, 'app', 'components'), { recursive: true });
    vi.spyOn(process, 'cwd').mockReturnValue(root);
    return root;
  }

  it('copies a component and succeeds', async () => {
    const root = inProject();
    route({
      '/config.json': { config: { Button: {} } },
      '/contents/components': [{ name: 'Button.vue', type: 'file' }],
      '/components/Button.vue': '<template><button /></template>\n',
    });
    const { toolbox } = stubToolbox();
    expect(await addFromLibrary(toolbox, 'components', 'Button', true)).toBe(true);
    expect(existsSync(join(root, 'app', 'components', 'Button.vue'))).toBe(true);
  });

  it('fails on a name the library does not have, and names what it has', async () => {
    inProject();
    route({ '/contents/components': [{ name: 'Button.vue', type: 'file' }] });
    const { messages, toolbox } = stubToolbox();
    expect(await addFromLibrary(toolbox, 'components', 'Buton', true)).toBe(false);
    expect(messages.find((m) => m.level === 'error')?.text).toMatch(/No component "Buton".*Available: Button/);
  });

  it('fails on a rate limit and says so', async () => {
    inProject();
    route({
      '/contents/blocks': Object.assign(new Error('Request failed with status code 403'), {
        response: { headers: { 'x-ratelimit-remaining': '0' }, status: 403 },
      }),
    });
    const { messages, toolbox } = stubToolbox();
    expect(await addFromLibrary(toolbox, 'blocks', 'BlockLogin', true)).toBe(false);
    expect(messages.find((m) => m.level === 'error')?.text).toMatch(/rate limit reached/);
  });

  it('fails when a file cannot be downloaded', async () => {
    inProject();
    route({ '/config.json': { config: {} }, '/contents/components': [{ name: 'Button.vue', type: 'file' }] });
    const { toolbox } = stubToolbox();
    expect(await addFromLibrary(toolbox, 'components', 'Button', true)).toBe(false);
  });
});

describe('lt components add / lt blocks add exit 1 on failure', () => {
  it.each([
    ['components', '../src/commands/components/add'],
    ['blocks', '../src/commands/blocks/add'],
  ])('%s', async (_kind, modulePath) => {
    const { default: command } = await import(modulePath);
    route404();
    vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    const previous = process.exitCode;
    const { toolbox } = stubToolbox();
    Object.assign(toolbox, {
      config: { getNoConfirm: () => true, loadConfig: () => ({}) },
      parameters: { first: 'Missing', options: {} },
    });
    try {
      await command.run(toolbox);
      expect(process.exitCode).toBe(1);
    } finally {
      process.exitCode = previous;
    }
  });

  function route404() {
    axiosGet.mockImplementation(async () => ({ data: [{ name: 'Other.vue', type: 'file' }], status: 200 }));
  }
});

/** Same gating as the other cross-repo tests (adopt-upstream-peer-rules.test.ts). */
const STARTER_CONTRACT = join(
  __dirname,
  '..',
  '..',
  'nuxt-base-starter',
  'nuxt-base-template',
  'tests',
  'unit',
  'optimize-deps-contract.test.ts',
);
const itSibling = existsSync(STARTER_CONTRACT) || process.env.LT_DRIFT_STRICT === '1' ? it : it.skip;

describe('FRAMEWORK_MANAGED_IMPORTS', () => {
  itSibling("matches MODULE_MANAGED in nuxt-base-starter's optimize-deps contract", () => {
    const contract = readFileSync(STARTER_CONTRACT, 'utf8');
    const block = contract.slice(
      contract.indexOf('const MODULE_MANAGED'),
      contract.indexOf('function isModuleManaged'),
    );
    const starter = [...block.matchAll(/pattern:\s*\/((?:\\\/|[^/\n])+)\//g)].map((match) => match[1]).sort();
    expect(starter.length).toBeGreaterThan(0);
    expect(FRAMEWORK_MANAGED_IMPORTS.map((pattern) => pattern.source).sort()).toEqual(starter);
  });
});
