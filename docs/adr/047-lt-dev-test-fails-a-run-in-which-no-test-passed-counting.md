# ADR-047: lt dev test fails a run in which no test passed, counting through a reporter appended with PW_TEST_REPORTER

**Date:** 2026-12-28 · **Status:** accepted · **Topic:** Local development

## Context

Playwright exits 0 when every test was skipped. `lt dev test` judged the run by that exit code
alone, so a project whose 49 specs all skipped themselves (they expected the fixed ports 3000/3001,
while the test stack runs on its own URLs) got "Tests passed." with exit 0, the same answer as a
green suite (reported by the smoke-test session on 2026-12-28, fixed in 1.64.1).

To see more than the exit code, the CLI needs the test counts. The obvious way, a CLI
`--reporter`, is ruled out: it replaces the project's whole reporter list, release gates included
([ADR-013](013-lt-dev-test-runs-the-e2e-suite-against-an-isolated-second.md), DEV-2676).

## Decision

- Playwright's `createReporters` appends one more reporter when `PW_TEST_REPORTER` names one (read
  since at least 1.40, checked in 1.40, 1.50 and 1.66 and run against 1.65.2). Both App runners
  of `lt dev test` (unsharded and every shard) set it to
  `templates/dev-test/outcome-reporter.cjs`, which counts the outcome of every test and writes one
  JSON file per Playwright process into a fresh temp directory (`LT_DEV_TEST_OUTCOME_DIR`). It
  prints nothing and says so (`printsToStdio() === false`), so Playwright still adds its default
  line / dot reporter when the project's reporters stay silent.
- `judgeTestRun` (`src/lib/dev-test-outcome.ts`) decides: a non-zero exit fails as before; exit 0
  with tests of which none passed fails with exit 1 and names the counts; `--list` and an empty
  selection stay green. Playwright itself fails an empty selection with exit 1 unless the run
  allows one (`--pass-with-no-tests`, `--only-changed`, `--test-list`), so exit 0 with no test at
  all is what the run asked for. `--list` is recognised from the forwarded arguments, and in
  current Playwright versions also from the `_mode` option the reporter receives (1.40 and 1.50
  pass it none). Shards are summed, and only when every shard reported.
- When no counts arrive, the exit code decides alone and the run says that only it was checked. A
  `PW_TEST_REPORTER` the developer already sets is left in place (Playwright takes one).

## Rationale

"Tests passed" must mean that something was tested. An appended reporter is the only channel that
neither replaces the project's reporters nor parses its output, which depends on the reporters it
configured and on whether stdout is a terminal.

## Rejected alternatives

- **A CLI `--reporter`**: drops the project's reporters (DEV-2676).
- **Reading Playwright's summary from stdout**: needs the runner's output piped instead of
  inherited, which changes Playwright's terminal output, and the summary lines differ per reporter.
- **`test-results/.last-run.json`**: records `passed` and the failed tests only, not skips.

## Consequences

- `PW_TEST_REPORTER` is not part of Playwright's documented API. If a later version drops it, no
  counts arrive and `lt dev test` falls back to the exit code, saying so. The manual test
  `__tests__/dev-test-outcome-e2e.manual.ts` checks it against a real Playwright
  (`LT_IT_PLAYWRIGHT_VERSION`).
- A suite that skips everything now fails `lt dev test`; such a project has to fix its skip
  conditions (usually: read the URLs from `.lt-dev/.env.test`).
- `--api` (the API's own E2E suite) is not Playwright and keeps judging by exit code.

## Evidence

- Measured 2026-12-28 with `@playwright/test` 1.65.2: three skipped tests → exit 0, the reporter
  counted 3 skipped; the project's JSON reporter and a silent gate reporter still ran; the default
  line reporter still printed; `--list` arrives with mode `list`.
- `createReporters` in `playwright/lib/runner/index.js` (1.66.1) and
  `playwright/lib/runner/reporters.js` (1.40.0, 1.50.0).
