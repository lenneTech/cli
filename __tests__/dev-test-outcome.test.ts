/**
 * `lt dev test` decides from the runner's exit code AND the test counts of lt's outcome
 * reporter (src/lib/dev-test-outcome.ts, src/templates/dev-test/outcome-reporter.cjs).
 *
 * Playwright exits 0 when every test was skipped. Until 1.64.0 the command read only the exit
 * code and printed "Tests passed." for a suite whose 49 specs had all skipped themselves.
 */
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import {
  createOutcomeDir,
  judgeTestRun,
  mergeTestOutcomes,
  outcomeReporterEnv,
  outcomeReporterPath,
  PLAYWRIGHT_EXTRA_REPORTER_ENV,
  readTestOutcome,
  removeOutcomeDir,
  TEST_OUTCOME_DIR_ENV,
  type TestOutcome,
} from '../src/lib/dev-test-outcome';

interface FakeTest {
  outcome: () => string;
}

interface OutcomeReporter {
  onBegin: (config: unknown, suite: { allTests: () => FakeTest[] }) => void;
  onEnd: (result: { status: string }) => void;
  printsToStdio: () => boolean;
}

type OutcomeReporterClass = new (options?: { _mode?: string }) => OutcomeReporter;

const ALL_SKIPPED: TestOutcome = { failed: 0, flaky: 0, listOnly: false, passed: 0, runs: 1, skipped: 49, total: 49 };
const GREEN: TestOutcome = { failed: 0, flaky: 1, listOnly: false, passed: 47, runs: 1, skipped: 2, total: 49 };

function loadReporter(): OutcomeReporterClass {
  return require(outcomeReporterPath()) as OutcomeReporterClass;
}

/** Run the real reporter over fake tests, the way Playwright calls it, and return the files it wrote. */
function runReporter(dir: string, outcomes: string[], options?: { _mode?: string }): void {
  const previous = process.env[TEST_OUTCOME_DIR_ENV];
  process.env[TEST_OUTCOME_DIR_ENV] = dir;
  try {
    const reporter = new (loadReporter())(options);
    reporter.onBegin({}, { allTests: () => outcomes.map((o) => ({ outcome: () => o })) });
    reporter.onEnd({ status: 'passed' });
  } finally {
    if (previous === undefined) delete process.env[TEST_OUTCOME_DIR_ENV];
    else process.env[TEST_OUTCOME_DIR_ENV] = previous;
  }
}

describe('judgeTestRun', () => {
  test('a run that exits 0 with every test skipped fails, and says why', () => {
    const verdict = judgeTestRun(0, ALL_SKIPPED);
    expect(verdict.ok).toBe(false);
    expect(verdict.exitCode).toBe(1);
    expect(verdict.message).toBe('No test passed: 0 passed, 49 skipped.');
    expect(verdict.hint).toMatch(/exits 0 when every test is skipped/);
    expect(verdict.hint).toMatch(/\.lt-dev\/\.env\.test/);
  });

  test('an empty selection Playwright accepted (exit 0) stays green', () => {
    // Playwright fails an empty selection itself ("No tests found", exit 1) unless the run allows
    // one: --pass-with-no-tests, --only-changed with nothing changed, --test-list.
    const verdict = judgeTestRun(0, { ...ALL_SKIPPED, skipped: 0, total: 0 }, ['--only-changed']);
    expect(verdict).toMatchObject({ exitCode: 0, ok: true });
    expect(verdict.message).toMatch(/No tests selected/);
  });

  test('a green run passes and names the counts', () => {
    expect(judgeTestRun(0, GREEN)).toEqual({
      exitCode: 0,
      message: 'Tests passed: 47 passed, 1 flaky, 2 skipped.',
      ok: true,
    });
  });

  test("a failing run keeps the runner's exit code and adds the counts", () => {
    const verdict = judgeTestRun(3, { ...GREEN, failed: 2 });
    expect(verdict).toMatchObject({ exitCode: 3, ok: false });
    expect(verdict.message).toBe('Tests failed (exit 3): 47 passed, 1 flaky, 2 failed, 2 skipped.');
  });

  test('a runner that died without an exit code fails with 1', () => {
    expect(judgeTestRun(null, undefined)).toMatchObject({ exitCode: 1, message: 'Tests failed (exit 1).', ok: false });
  });

  test('without counts the exit code decides as before, with a hint that only it was checked', () => {
    const verdict = judgeTestRun(0, undefined);
    expect(verdict).toMatchObject({ exitCode: 0, message: 'Tests passed.', ok: true });
    expect(verdict.hint).toMatch(new RegExp(PLAYWRIGHT_EXTRA_REPORTER_ENV));
  });

  test('--list runs no test and stays green', () => {
    expect(judgeTestRun(0, ALL_SKIPPED, ['--list'])).toMatchObject({ exitCode: 0, ok: true });
    expect(judgeTestRun(0, { ...ALL_SKIPPED, listOnly: true })).toMatchObject({ exitCode: 0, ok: true });
  });

  test('--pass-with-no-tests does not rescue a selection that found tests and skipped them all', () => {
    expect(judgeTestRun(0, ALL_SKIPPED, ['--pass-with-no-tests'])).toMatchObject({ exitCode: 1, ok: false });
    expect(judgeTestRun(0, ALL_SKIPPED, ['--only-changed'])).toMatchObject({ exitCode: 1, ok: false });
  });
});

describe('mergeTestOutcomes — the shards of one run', () => {
  test('sums the shards', () => {
    expect(mergeTestOutcomes([GREEN, ALL_SKIPPED])).toEqual({
      failed: 0,
      flaky: 1,
      listOnly: false,
      passed: 47,
      runs: 2,
      skipped: 51,
      total: 98,
    });
  });

  test('a shard without counts leaves the whole run without counts', () => {
    // The missing shard could hold every passed test; a partial sum must not fail the run.
    expect(mergeTestOutcomes([ALL_SKIPPED, undefined])).toBeUndefined();
    expect(mergeTestOutcomes([])).toBeUndefined();
  });
});

describe('outcomeReporterEnv', () => {
  test("points Playwright at lt's reporter and the reporter at the outcome dir", () => {
    expect(outcomeReporterEnv({ PATH: '/usr/bin' }, '/tmp/x')).toEqual({
      [PLAYWRIGHT_EXTRA_REPORTER_ENV]: outcomeReporterPath(),
      [TEST_OUTCOME_DIR_ENV]: '/tmp/x',
    });
  });

  test("leaves a reporter the shell already sets alone (Playwright takes one, the developer's wins)", () => {
    expect(outcomeReporterEnv({ [PLAYWRIGHT_EXTRA_REPORTER_ENV]: '/my/reporter.js' }, '/tmp/x')).toEqual({});
  });

  test('a missing reporter file costs the counts, not the run (Playwright fails on a reporter it cannot load)', () => {
    expect(outcomeReporterEnv({}, '/tmp/x', join(tmpdir(), 'lt-no-such-reporter.cjs'))).toEqual({});
  });

  test('the reporter file exists where the module says (src/ here, build/ after copy-templates)', () => {
    expect(existsSync(outcomeReporterPath())).toBe(true);
  });
});

describe('outcome-reporter.cjs → readTestOutcome', () => {
  let dir: string;

  beforeEach(() => {
    dir = createOutcomeDir();
  });

  afterEach(() => {
    removeOutcomeDir(dir);
  });

  test('round trip: what the reporter counts is what the command reads', () => {
    runReporter(dir, ['skipped', 'skipped', 'expected', 'flaky', 'unexpected']);
    expect(readTestOutcome(dir)).toEqual({
      failed: 1,
      flaky: 1,
      listOnly: false,
      passed: 2,
      runs: 1,
      skipped: 2,
      total: 5,
    });
  });

  test('every test skipped reads as zero passed', () => {
    runReporter(dir, Array.from({ length: 49 }, () => 'skipped'));
    expect(judgeTestRun(0, readTestOutcome(dir)).exitCode).toBe(1);
  });

  test('two Playwright processes in one test:e2e script are summed, not overwritten', () => {
    runReporter(dir, ['expected']);
    runReporter(dir, ['skipped', 'expected']);
    expect(readdirSync(dir)).toHaveLength(2);
    expect(readTestOutcome(dir)).toMatchObject({ passed: 2, runs: 2, skipped: 1, total: 3 });
  });

  test('marks a --list run, which Playwright reports as all skipped', () => {
    runReporter(dir, ['skipped', 'skipped'], { _mode: 'list' });
    const outcome = readTestOutcome(dir);
    expect(outcome?.listOnly).toBe(true);
    expect(judgeTestRun(0, outcome).ok).toBe(true);
  });

  test('prints nothing, so Playwright still adds its default reporter when the project has none on stdio', () => {
    expect(new (loadReporter())().printsToStdio()).toBe(false);
  });

  test('writes nothing without an outcome dir, and never throws', () => {
    const reporter = new (loadReporter())();
    const previous = process.env[TEST_OUTCOME_DIR_ENV];
    delete process.env[TEST_OUTCOME_DIR_ENV];
    try {
      reporter.onBegin({}, { allTests: () => [{ outcome: () => 'expected' }] });
      expect(() => reporter.onEnd({ status: 'passed' })).not.toThrow();
    } finally {
      if (previous !== undefined) process.env[TEST_OUTCOME_DIR_ENV] = previous;
    }
    expect(readdirSync(dir)).toHaveLength(0);
  });

  test('an unwritable outcome dir does not throw either', () => {
    expect(() => runReporter(join(dir, 'missing', 'deeper'), ['expected'])).not.toThrow();
  });

  test('no file means no counts; a file in another shape is skipped', () => {
    expect(readTestOutcome(dir)).toBeUndefined();
    expect(readTestOutcome(join(dir, 'missing'))).toBeUndefined();
    writeFileSync(join(dir, 'a.json'), '{ not json');
    writeFileSync(join(dir, 'b.json'), JSON.stringify({ counts: { expected: 1 }, version: 1 }));
    writeFileSync(join(dir, 'c.json'), JSON.stringify({ counts: { expected: 1, flaky: 0, skipped: 0, unexpected: 0 }, version: 2 }));
    expect(readTestOutcome(dir)).toBeUndefined();
    runReporter(dir, ['expected']);
    expect(readTestOutcome(dir)).toMatchObject({ passed: 1, runs: 1 });
  });
});

describe('createOutcomeDir / removeOutcomeDir', () => {
  test('creates a fresh empty dir in the OS temp dir and removes it with its files', () => {
    const dir = createOutcomeDir();
    expect(dir.startsWith(tmpdir())).toBe(true);
    expect(readdirSync(dir)).toHaveLength(0);
    writeFileSync(join(dir, 'x.json'), '{}');
    removeOutcomeDir(dir);
    expect(existsSync(dir)).toBe(false);
    // A second removal is a no-op.
    expect(() => removeOutcomeDir(dir)).not.toThrow();
  });

  test('two runs never share a dir', () => {
    const parent = mkdtempSync(join(tmpdir(), 'lt-outcome-parent-'));
    try {
      const a = createOutcomeDir();
      const b = createOutcomeDir();
      expect(a).not.toBe(b);
      removeOutcomeDir(a);
      removeOutcomeDir(b);
    } finally {
      rmSync(parent, { force: true, recursive: true });
    }
  });
});
