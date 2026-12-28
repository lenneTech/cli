/**
 * Runs lt's outcome reporter inside a REAL Playwright, the way `lt dev test` starts it: appended
 * through `PW_TEST_REPORTER`, next to a project's own reporters. Installs `@playwright/test`
 * into a throwaway project, hence network and `*.manual.ts` (`npm run test:manual`). No browser
 * is needed: the specs never open a page.
 *
 * The unit suite (dev-test-outcome.test.ts) drives the reporter with fake tests. This one asks
 * what it cannot: does Playwright still read `PW_TEST_REPORTER`, does it keep the project's
 * reporters and its own default line reporter, and does `test.outcome()` mean what the reporter
 * assumes? `LT_IT_PLAYWRIGHT_VERSION` picks the version (default: the starters' pin when known).
 * First run 2026-12-28 against 1.65.2, which nuxt-base-starter and ng-base-starter pin.
 */
import { spawnSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import {
  createOutcomeDir,
  judgeTestRun,
  outcomeReporterEnv,
  readTestOutcome,
  removeOutcomeDir,
} from '../src/lib/dev-test-outcome';

const VERSION = process.env.LT_IT_PLAYWRIGHT_VERSION || '1.65.2';

describe(`outcome reporter inside @playwright/test@${VERSION} (network)`, () => {
  let project: string;

  beforeAll(() => {
    project = mkdtempSync(join(tmpdir(), 'lt-outcome-e2e-'));
    writeFileSync(join(project, 'package.json'), JSON.stringify({ name: 'outcome-e2e', private: true, version: '0.0.0' }));
    const install = spawnSync('npm', ['i', '--no-audit', '--no-fund', `@playwright/test@${VERSION}`], {
      cwd: project,
      encoding: 'utf8',
      timeout: 240_000,
    });
    expect(install.status).toBe(0);
    // A project gate that prints nothing, like a no-skips reporter, plus a JSON report.
    writeFileSync(
      join(project, 'gate.reporter.cjs'),
      "module.exports = class { onEnd() { require('fs').writeFileSync(require('path').join(__dirname, 'gate-ran.txt'), 'yes'); } printsToStdio() { return false; } };\n",
    );
    writeFileSync(
      join(project, 'playwright.config.cjs'),
      "module.exports = { testDir: './tests', reporter: [['json', { outputFile: 'report.json' }], ['./gate.reporter.cjs']] };\n",
    );
    mkdirSync(join(project, 'tests'));
    writeFileSync(
      join(project, 'tests', 'skipped.spec.cjs'),
      [
        "const { test } = require('@playwright/test');",
        "test('a', () => { test.skip(true, 'expects port 3000'); });",
        "test('b', () => { test.skip(true, 'expects port 3000'); });",
        "test.fixme('c', () => {});",
        '',
      ].join('\n'),
    );
  }, 300_000);

  afterAll(() => {
    rmSync(project, { force: true, recursive: true });
  });

  function run(args: string[] = []): { exitCode: null | number; outcome: ReturnType<typeof readTestOutcome>; stdout: string } {
    for (const f of ['gate-ran.txt', 'report.json']) rmSync(join(project, f), { force: true });
    const dir = createOutcomeDir();
    try {
      const result = spawnSync(
        process.execPath,
        [join(project, 'node_modules', '@playwright', 'test', 'cli.js'), 'test', '-c', 'playwright.config.cjs', ...args],
        { cwd: project, encoding: 'utf8', env: { ...process.env, CI: '', ...outcomeReporterEnv({}, dir) }, timeout: 120_000 },
      );
      return { exitCode: result.status, outcome: readTestOutcome(dir), stdout: `${result.stdout}${result.stderr}` };
    } finally {
      removeOutcomeDir(dir);
    }
  }

  it('a suite that skips every test exits 0, and lt dev test fails it', () => {
    const { exitCode, outcome, stdout } = run();
    expect(exitCode).toBe(0);
    expect(outcome).toMatchObject({ passed: 0, runs: 1, skipped: 3, total: 3 });
    expect(judgeTestRun(exitCode, outcome)).toMatchObject({ exitCode: 1, ok: false });
    // The project's reporters still ran, and Playwright still added its default line reporter.
    expect(existsSync(join(project, 'gate-ran.txt'))).toBe(true);
    expect(JSON.parse(readFileSync(join(project, 'report.json'), 'utf8')).stats).toMatchObject({ skipped: 3 });
    expect(stdout).toMatch(/3 skipped/);
  }, 120_000);

  it('one passing test makes the run green', () => {
    writeFileSync(
      join(project, 'tests', 'passing.spec.cjs'),
      "const { test, expect } = require('@playwright/test');\ntest('d', () => { expect(1).toBe(1); });\n",
    );
    try {
      const { exitCode, outcome } = run();
      expect(outcome).toMatchObject({ passed: 1, skipped: 3, total: 4 });
      expect(judgeTestRun(exitCode, outcome)).toMatchObject({ exitCode: 0, message: 'Tests passed: 1 passed, 3 skipped.' });
    } finally {
      rmSync(join(project, 'tests', 'passing.spec.cjs'), { force: true });
    }
  }, 120_000);

  it('--list is recognised as a listing, not as a run that skipped everything', () => {
    const { exitCode, outcome } = run(['--list']);
    expect(outcome?.listOnly).toBe(true);
    expect(judgeTestRun(exitCode, outcome)).toMatchObject({ exitCode: 0, ok: true });
  }, 120_000);
});
