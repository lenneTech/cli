import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

/**
 * Whether an `lt dev test` run tested anything.
 *
 * Playwright ends with exit 0 when every test was skipped. `lt dev test` read only the
 * exit code, so a suite whose 49 specs all skipped themselves (they expected the fixed
 * ports 3000/3001, while the test stack runs on its own URLs) printed "Tests passed."
 * with exit 0 — the same answer as a green suite.
 *
 * The counts come from a reporter the CLI APPENDS to the project's own reporters
 * through Playwright's `PW_TEST_REPORTER` variable (`createReporters` in Playwright's
 * `lib/runner`, read since at least 1.40). A CLI `--reporter` is not an option: it
 * replaces the project's reporter list, release gates included (DEV-2676). The reporter
 * (`templates/dev-test/outcome-reporter.cjs`) writes one JSON file per Playwright process
 * into a directory named by `LT_DEV_TEST_OUTCOME_DIR`; {@link readTestOutcome} sums them.
 *
 * When no count arrives (Playwright before 1.40, a `PW_TEST_REPORTER` the shell already
 * sets, a `test:e2e` that is not Playwright), the exit code decides as before.
 */

/** Playwright's variable for one extra reporter next to the configured ones. */
export const PLAYWRIGHT_EXTRA_REPORTER_ENV = 'PW_TEST_REPORTER';

/** The directory the outcome reporter writes into. */
export const TEST_OUTCOME_DIR_ENV = 'LT_DEV_TEST_OUTCOME_DIR';

/** What one or more Playwright runs reported. */
export interface TestOutcome {
  /** Tests that failed (`unexpected`). */
  failed: number;
  /** Tests that passed on a retry (`flaky`); counted in `passed` as well. */
  flaky: number;
  /** True when every run only listed tests (`--list`). */
  listOnly: boolean;
  /** Tests that passed, flaky ones included (`expected` + `flaky`). */
  passed: number;
  /** Playwright processes that reported. */
  runs: number;
  /** Tests that did not run (`skipped`, `fixme`, not reached). */
  skipped: number;
  /** All tests the runs knew. */
  total: number;
}

/** The result `lt dev test` reports for a run. */
export interface TestRunVerdict {
  exitCode: number;
  /** A dim follow-up line, when there is something to explain. */
  hint?: string;
  message: string;
  ok: boolean;
}

/** A fresh, empty directory for the outcome files of one runner (outside the project). */
export function createOutcomeDir(): string {
  return mkdtempSync(join(tmpdir(), 'lt-dev-test-outcome-'));
}

/** `47 passed, 2 skipped` — zero counts other than `passed` are left out. */
export function formatTestCounts(outcome: TestOutcome): string {
  const parts = [`${outcome.passed} passed`];
  if (outcome.flaky > 0) parts.push(`${outcome.flaky} flaky`);
  if (outcome.failed > 0) parts.push(`${outcome.failed} failed`);
  if (outcome.skipped > 0) parts.push(`${outcome.skipped} skipped`);
  return parts.join(', ');
}

/**
 * Decide what a finished run reports, from the runner's exit code and, when it arrived,
 * the reporter's counts. A run that exits 0 with tests of which none passed fails: nothing
 * was tested. Two runs that test nothing on purpose stay green: `--list`, and an empty
 * selection. Playwright itself fails an empty selection ("No tests found", exit 1) unless
 * the run allows one (`--pass-with-no-tests`, `--only-changed`, `--test-list`, checked in
 * 1.66), so exit 0 with no test at all means the run asked for exactly that.
 */
export function judgeTestRun(
  exitCode: null | number,
  outcome: TestOutcome | undefined,
  forwarded: readonly string[] = [],
): TestRunVerdict {
  const code = exitCode ?? 1;
  const listOnly = forwarded.includes('--list') || outcome?.listOnly === true;
  if (code !== 0) {
    const counts = outcome && !listOnly ? `: ${formatTestCounts(outcome)}` : '';
    return { exitCode: code, message: `Tests failed (exit ${code})${counts}.`, ok: false };
  }
  if (listOnly) {
    return { exitCode: 0, message: 'Tests listed (--list runs no test).', ok: true };
  }
  if (!outcome) {
    return {
      exitCode: 0,
      hint: `No test counts arrived (lt's reporter is read by Playwright 1.40 and later, through ${PLAYWRIGHT_EXTRA_REPORTER_ENV}), so only the exit code was checked.`,
      message: 'Tests passed.',
      ok: true,
    };
  }
  if (outcome.passed > 0) {
    return { exitCode: 0, message: `Tests passed: ${formatTestCounts(outcome)}.`, ok: true };
  }
  if (outcome.total === 0) {
    return { exitCode: 0, message: 'No tests selected (the run allows an empty selection).', ok: true };
  }
  return {
    exitCode: 1,
    hint:
      'Playwright exits 0 when every test is skipped; lt dev test counts that as a failure. Check the ' +
      "specs' skip conditions: the test stack runs on the URLs in .lt-dev/.env.test, not on ports 3000/3001.",
    message: `No test passed: ${formatTestCounts(outcome)}.`,
    ok: false,
  };
}

/**
 * Sum the outcomes of several runners (the shards of one run). `undefined` when any of
 * them has none: a missing shard could hold every passed test, so a partial sum must not
 * decide.
 */
export function mergeTestOutcomes(outcomes: ReadonlyArray<TestOutcome | undefined>): TestOutcome | undefined {
  if (outcomes.length === 0 || outcomes.some((o) => !o)) return undefined;
  return (outcomes as TestOutcome[]).reduce(sumOutcomes);
}

/**
 * The env that makes Playwright load lt's outcome reporter next to the project's own.
 * Empty when `baseEnv` already sets `PW_TEST_REPORTER` (Playwright takes only one, and
 * the developer's wins), and when the reporter file is missing: Playwright fails the whole
 * run on a reporter it cannot load, so a broken install must cost the counts, not the run.
 */
export function outcomeReporterEnv(
  baseEnv: NodeJS.ProcessEnv,
  outcomeDir: string,
  reporterPath = outcomeReporterPath(),
): NodeJS.ProcessEnv {
  if (baseEnv[PLAYWRIGHT_EXTRA_REPORTER_ENV] || !existsSync(reporterPath)) return {};
  return {
    [PLAYWRIGHT_EXTRA_REPORTER_ENV]: reporterPath,
    [TEST_OUTCOME_DIR_ENV]: outcomeDir,
  };
}

/** Absolute path of the reporter, next to this module in `src/` and in `build/` alike. */
export function outcomeReporterPath(): string {
  return join(__dirname, '..', 'templates', 'dev-test', 'outcome-reporter.cjs');
}

/**
 * Read and sum the outcome files in `dir`. `undefined` when there is none (the reporter
 * was not loaded); a file that is not the reporter's version-1 shape is skipped.
 */
export function readTestOutcome(dir: string): TestOutcome | undefined {
  let names: string[];
  try {
    names = readdirSync(dir).filter((name) => name.endsWith('.json'));
  } catch {
    return undefined;
  }
  const outcomes: TestOutcome[] = [];
  for (const name of names) {
    const outcome = parseOutcomeFile(join(dir, name));
    if (outcome) outcomes.push(outcome);
  }
  return outcomes.length > 0 ? outcomes.reduce(sumOutcomes) : undefined;
}

/** Remove an outcome directory; a failure leaves a few bytes in the OS temp dir, nothing more. */
export function removeOutcomeDir(dir: string): void {
  try {
    rmSync(dir, { force: true, recursive: true });
  } catch {
    // nothing to do
  }
}

/** One reporter file as a {@link TestOutcome}, `undefined` when it is not one. */
function parseOutcomeFile(file: string): TestOutcome | undefined {
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'));
    const counts = data?.counts;
    if (data?.version !== 1 || !counts) return undefined;
    const keys = ['expected', 'flaky', 'skipped', 'unexpected'];
    if (!keys.every((k) => Number.isInteger(counts[k]) && counts[k] >= 0)) return undefined;
    return {
      failed: counts.unexpected,
      flaky: counts.flaky,
      listOnly: data.mode === 'list',
      passed: counts.expected + counts.flaky,
      runs: 1,
      skipped: counts.skipped,
      total: counts.expected + counts.flaky + counts.skipped + counts.unexpected,
    };
  } catch {
    return undefined;
  }
}

function sumOutcomes(a: TestOutcome, b: TestOutcome): TestOutcome {
  return {
    failed: a.failed + b.failed,
    flaky: a.flaky + b.flaky,
    listOnly: a.listOnly && b.listOnly,
    passed: a.passed + b.passed,
    runs: a.runs + b.runs,
    skipped: a.skipped + b.skipped,
    total: a.total + b.total,
  };
}
