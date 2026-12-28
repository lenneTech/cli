'use strict';

/**
 * Playwright reporter that `lt dev test` APPENDS to a project's own reporters through
 * Playwright's `PW_TEST_REPORTER` variable (src/lib/dev-test-outcome.ts). A CLI
 * `--reporter` would replace them instead, release gates included (DEV-2676).
 *
 * It only counts. Playwright ends with exit 0 when every test was skipped, so the exit
 * code alone cannot tell "47 passed" from "49 skipped, none ran". At the end of a run it
 * writes the outcome of every test into its own file in `LT_DEV_TEST_OUTCOME_DIR`, which
 * the CLI reads after the runner exits. One file per Playwright process, so a `test:e2e`
 * script that starts Playwright twice is counted twice, not overwritten.
 *
 * It prints nothing and says so (`printsToStdio`): Playwright adds its default line / dot
 * reporter only when no configured reporter claims stdio, and a reporter without that
 * method counts as one that does.
 *
 * Plain CommonJS with no dependencies: Playwright loads it from the CLI's install
 * directory, outside the project and its node_modules. It never throws, because a
 * reporter error must not fail a test run.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

class LtDevTestOutcomeReporter {
  constructor(options) {
    // `_mode` is `list` for `playwright test --list`, which runs no test.
    this.mode = options && typeof options._mode === 'string' ? options._mode : null;
    this.suite = null;
  }

  onBegin(_config, suite) {
    this.suite = suite;
  }

  onEnd(result) {
    const dir = process.env.LT_DEV_TEST_OUTCOME_DIR;
    if (!dir || !this.suite) return;
    try {
      const counts = { expected: 0, flaky: 0, skipped: 0, unexpected: 0 };
      for (const test of this.suite.allTests()) {
        const outcome = test.outcome();
        if (Object.prototype.hasOwnProperty.call(counts, outcome)) counts[outcome] += 1;
      }
      const payload = {
        counts,
        mode: this.mode,
        status: result && typeof result.status === 'string' ? result.status : null,
        version: 1,
      };
      const file = path.join(dir, `${process.pid}-${crypto.randomBytes(6).toString('hex')}.json`);
      fs.writeFileSync(file, JSON.stringify(payload), { flag: 'wx' });
    } catch {
      // Counting is a bonus; the run's own result stands without it.
    }
  }

  printsToStdio() {
    return false;
  }
}

module.exports = LtDevTestOutcomeReporter;
