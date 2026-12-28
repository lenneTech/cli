import { readFileSync } from 'fs';
import { join } from 'path';
import * as ts from 'typescript';

const COMMAND = join(__dirname, '..', 'src', 'commands', 'dev', 'test.ts');
const SESSION = join(__dirname, '..', 'src', 'lib', 'dev-test-session.ts');

/**
 * `lt dev test` (unsharded) must start its Playwright runner with the env from
 * `buildTestRunnerEnv`, which carries the test build dirs (`NG_OUTPUT_DIR`,
 * `NITRO_OUTPUT_DIR`, `NUXT_BUILD_DIR`).
 *
 * Until 1.58.7 the command built that env inline without them, so ng-base-starter's
 * `ssr-internal-api-url.spec.ts`, which starts the BUILT server itself, looked in
 * `.output/` and skipped — the check that no page carries the internal API address
 * never ran under `lt dev test`. The helper has its own tests in
 * `dev-test-session.test.ts`, but they cannot see the command: putting the 1.58.6
 * `test.ts` back left every one of them green. Running the real command would need
 * a whole test stack, so this guard reads the command's source instead, from the AST.
 */
function isTestE2eScript(node: ts.Node | undefined): boolean {
  return (
    !!node &&
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === 'runScript' &&
    !!node.arguments[0] &&
    ts.isStringLiteral(node.arguments[0]) &&
    node.arguments[0].text === 'test:e2e'
  );
}

/** The value of the property `name` in an object literal, `undefined` when absent or not a plain property. */
function propertyValue(object: ts.ObjectLiteralExpression, name: string): ts.Node | undefined {
  const prop = object.properties.find((p) => p.name && ts.isIdentifier(p.name) && p.name.text === name);
  if (prop && ts.isShorthandPropertyAssignment(prop)) {
    return prop.name;
  }
  return prop && ts.isPropertyAssignment(prop) ? prop.initializer : undefined;
}

/**
 * Why the env of the App runner, `runChildInherit(…, <pm>.runScript('test:e2e', …),
 * { cwd: <…>appDir, env })`, in `source` does not come from `buildTestRunnerEnv(…)`,
 * or `null` when it does. The `--api` runner (`cwd: layout.apiDir`) is out of scope:
 * it starts the API's own suite, which needs no test stack and keeps `process.env`.
 */
function runnerEnvProblem(source: string): null | string {
  const file = ts.createSourceFile('test.ts', source, ts.ScriptTarget.Latest, true);

  const runs: ts.CallExpression[] = [];
  const findRuns = (node: ts.Node): void => {
    const options = ts.isCallExpression(node) ? node.arguments[2] : undefined;
    const cwd = options && ts.isObjectLiteralExpression(options) ? propertyValue(options, 'cwd') : undefined;
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'runChildInherit' &&
      isTestE2eScript(node.arguments[1]) &&
      !!cwd &&
      /\bappDir$/.test(cwd.getText())
    ) {
      runs.push(node);
    }
    ts.forEachChild(node, findRuns);
  };
  findRuns(file);
  if (runs.length !== 1) {
    return `expected one App runner runChildInherit(…, runScript('test:e2e', …), { cwd: …appDir }), found ${runs.length}`;
  }
  const run = runs[0];
  const options = run.arguments[2] as ts.ObjectLiteralExpression;

  const envValue = propertyValue(options, 'env');
  const envName = envValue && ts.isIdentifier(envValue) ? envValue.text : undefined;
  if (!envName) {
    return 'the test:e2e runner env is not a variable built by buildTestRunnerEnv';
  }

  let scope: ts.Node = run;
  while (scope.parent && !ts.isFunctionLike(scope)) {
    scope = scope.parent;
  }

  let declaration: ts.VariableDeclaration | undefined;
  let reassigned = false;
  const collect = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === envName &&
      node.getStart() < run.getStart()
    ) {
      declaration = node;
    }
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isIdentifier(node.left) &&
      node.left.text === envName
    ) {
      reassigned = true;
    }
    ts.forEachChild(node, collect);
  };
  collect(scope);

  const init = declaration?.initializer && unwrap(declaration.initializer);
  if (!init || !ts.isCallExpression(init) || !ts.isIdentifier(init.expression)) {
    return `\`${envName}\` is not initialised by a buildTestRunnerEnv(…) call`;
  }
  if (init.expression.text !== 'buildTestRunnerEnv') {
    return `\`${envName}\` comes from ${init.expression.text}(…), not buildTestRunnerEnv(…)`;
  }
  if (reassigned) {
    return `\`${envName}\` is reassigned after buildTestRunnerEnv(…)`;
  }
  return null;
}

function unwrap(node: ts.Expression): ts.Expression {
  let current = node;
  while (ts.isAsExpression(current) || ts.isParenthesizedExpression(current) || ts.isSatisfiesExpression(current)) {
    current = current.expression;
  }
  return current;
}

const wrap = (body: string[]): string => ['async function run() {', ...body, '}'].join('\n');

const RUN_LINE =
  "  exitCode = await runChildInherit(appPm.bin, appPm.runScript('test:e2e', forwarded), { cwd: appDir, env });";

describe('lt dev test hands the unsharded runner the env of buildTestRunnerEnv', () => {
  it('src/commands/dev/test.ts builds the runner env with buildTestRunnerEnv', () => {
    expect(runnerEnvProblem(readFileSync(COMMAND, 'utf8'))).toBeNull();
  });

  it('reports the inline env of 1.58.6, which lacked the test build dirs', () => {
    const source = wrap([
      '  const env: NodeJS.ProcessEnv = {',
      '    ...process.env,',
      '    ...readBridgeEnv(layout.root),',
      "    MONGO_URI: 'mongodb://127.0.0.1/shop-test',",
      '  };',
      RUN_LINE,
    ]);
    expect(runnerEnvProblem(source)).toMatch(/not initialised by a buildTestRunnerEnv/);
  });

  it('reports an env built by the helper and then replaced', () => {
    const source = wrap([
      "  let env = buildTestRunnerEnv({ baseEnv: process.env, bridgeEnv: {}, dbName: 'shop-test' });",
      '  env = { ...process.env };',
      RUN_LINE,
    ]);
    expect(runnerEnvProblem(source)).toMatch(/reassigned/);
  });

  it('reports an env object written into the runner call itself', () => {
    const source = wrap([
      "  exitCode = await runChildInherit(appPm.bin, appPm.runScript('test:e2e', forwarded), { cwd: layout.appDir, env: { ...process.env } });",
    ]);
    expect(runnerEnvProblem(source)).toMatch(/not a variable/);
  });

  it('leaves the --api runner, which keeps process.env, alone', () => {
    const source = wrap([
      "  await runChildInherit(apiPm.bin, apiPm.runScript('test:e2e', forwarded), { cwd: layout.apiDir, env: process.env });",
      "  const env = buildTestRunnerEnv({ baseEnv: process.env, bridgeEnv: {}, dbName: 'shop-test' });",
      RUN_LINE,
    ]);
    expect(runnerEnvProblem(source)).toBeNull();
  });

  it('accepts debug flags set on the helper result', () => {
    const source = wrap([
      "  const env = buildTestRunnerEnv({ baseEnv: process.env, bridgeEnv: {}, dbName: 'shop-test' }) as NodeJS.ProcessEnv;",
      "  if (debug) { env.PWDEBUG = '1'; }",
      RUN_LINE,
    ]);
    expect(runnerEnvProblem(source)).toBeNull();
  });
});

/**
 * Why `source` (the command) could still report "Tests passed." for a run in which no test
 * passed, `[]` when it cannot. Playwright exits 0 when every test is skipped; until 1.64.0 both
 * App runners (unsharded and `--shard`) judged by that exit code alone. `judgeTestRun` and the
 * outcome dir have their own tests (dev-test-outcome.test.ts); this guard checks that the
 * command uses them, which those tests cannot see.
 */
function verdictProblems(source: string): string[] {
  const file = ts.createSourceFile('test.ts', source, ts.ScriptTarget.Latest, true);
  const problems: string[] = [];
  let judgeCalls = 0;
  let runnerEnvWithOutcome = false;
  const judgedOutcomes: string[] = [];
  const outcomeSources = new Set<string>();
  const visit = (node: ts.Node): void => {
    // `outcome = readTestOutcome(…)` / `shardOutcome = sharded.outcome`: where a judged outcome comes from.
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isIdentifier(node.left) &&
      isOutcomeSource(node.right)
    ) {
      outcomeSources.add(node.left.text);
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const name = node.expression.text;
      if (name === 'judgeTestRun') {
        judgeCalls++;
        const second = node.arguments[1];
        judgedOutcomes.push(second && ts.isIdentifier(second) ? second.text : (second?.getText() ?? '<none>'));
      }
      if (name === 'buildTestRunnerEnv') {
        const options = node.arguments[0];
        if (options && ts.isObjectLiteralExpression(options) && propertyValue(options, 'outcomeDir')) {
          runnerEnvWithOutcome = true;
        }
      }
      const first = node.arguments[0];
      if (name === 'success' && first && ts.isStringLiteralLike(first) && /^Tests passed/.test(first.text)) {
        problems.push(`success('${first.text}') reports a pass without judgeTestRun`);
      }
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.getText() === 'process.exit' &&
      node.arguments[0] &&
      /^(exitCode|shardExit)\b/.test(node.arguments[0].getText())
    ) {
      problems.push(`process.exit(${node.arguments[0].getText()}) exits with the raw runner code`);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  if (judgeCalls !== 2) problems.push(`expected judgeTestRun for both App runners, found ${judgeCalls} call(s)`);
  if (!runnerEnvWithOutcome) problems.push('buildTestRunnerEnv(…) gets no outcomeDir, so no test counts arrive');
  for (const name of judgedOutcomes) {
    if (!outcomeSources.has(name)) {
      problems.push(`judgeTestRun(…, ${name}): \`${name}\` is never assigned from readTestOutcome(…) or a runner's .outcome`);
    }
  }
  return problems;
}

/** `readTestOutcome(…)` or `<runner result>.outcome`, the two places a judged outcome may come from. */
function isOutcomeSource(node: ts.Expression): boolean {
  const expr = unwrap(node);
  if (ts.isCallExpression(expr) && ts.isIdentifier(expr.expression)) return expr.expression.text === 'readTestOutcome';
  return ts.isPropertyAccessExpression(expr) && expr.name.text === 'outcome';
}

/**
 * Why `runShardedTestSession` in `source` could hand the command a run without test counts, `[]` when
 * it cannot: every shard's runner env comes from `buildShardRunnerEnv({ …, outcomeDir })` (whose content
 * dev-test-session.test.ts pins), each shard reads `readTestOutcome(…)`, and the result carries
 * `outcome: mergeTestOutcomes(…)`.
 */
function shardOutcomeProblems(source: string): string[] {
  const file = ts.createSourceFile('dev-test-session.ts', source, ts.ScriptTarget.Latest, true);
  let fn: ts.FunctionDeclaration | undefined;
  const find = (node: ts.Node): void => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === 'runShardedTestSession') fn = node;
    ts.forEachChild(node, find);
  };
  find(file);
  if (!fn) return ['runShardedTestSession not found'];

  let envFromHelper = false;
  let runnerEnvName: string | undefined;
  let readsOutcome = false;
  let returnsMerged = false;
  const envInits = new Map<string, string>();
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const init = unwrap(node.initializer);
      if (ts.isCallExpression(init) && ts.isIdentifier(init.expression)) envInits.set(node.name.text, init.expression.text);
      if (
        ts.isCallExpression(init) &&
        ts.isIdentifier(init.expression) &&
        init.expression.text === 'buildShardRunnerEnv' &&
        init.arguments[0] &&
        ts.isObjectLiteralExpression(init.arguments[0]) &&
        propertyValue(init.arguments[0], 'outcomeDir')
      ) {
        envFromHelper = true;
      }
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      if (node.expression.text === 'readTestOutcome') readsOutcome = true;
      if (node.expression.text === 'runChildToFile') {
        const options = node.arguments[2];
        const env = options && ts.isObjectLiteralExpression(options) ? propertyValue(options, 'env') : undefined;
        runnerEnvName = env && ts.isIdentifier(env) ? env.text : undefined;
      }
    }
    if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && node.name.text === 'outcome') {
      const init = unwrap(node.initializer);
      if (ts.isCallExpression(init) && ts.isIdentifier(init.expression) && init.expression.text === 'mergeTestOutcomes') {
        returnsMerged = true;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(fn);

  const problems: string[] = [];
  if (!envFromHelper) problems.push('no buildShardRunnerEnv({ …, outcomeDir }) call, so the shards load no outcome reporter');
  if (!runnerEnvName || envInits.get(runnerEnvName) !== 'buildShardRunnerEnv') {
    problems.push('the shard runner env passed to runChildToFile does not come from buildShardRunnerEnv(…)');
  }
  if (!readsOutcome) problems.push('no readTestOutcome(…) call, so the shard counts are never read');
  if (!returnsMerged) problems.push('the result carries no outcome: mergeTestOutcomes(…)');
  return problems;
}

describe('lt dev test fails a run in which no test passed', () => {
  it('src/commands/dev/test.ts judges both App runners through judgeTestRun, with test counts', () => {
    expect(verdictProblems(readFileSync(COMMAND, 'utf8'))).toEqual([]);
  });

  it('reports a judged outcome that no runner produced (the --shard half of the fix dropped)', () => {
    const source = wrap([
      "  const env = buildTestRunnerEnv({ baseEnv: process.env, bridgeEnv: {}, dbName: 'shop-test', outcomeDir });",
      '  shardExit = sharded.exitCode;',
      '  const shardVerdict = judgeTestRun(shardExit, shardOutcome, forwarded);',
      RUN_LINE,
      '  outcome = readTestOutcome(outcomeDir);',
      '  const verdict = judgeTestRun(exitCode, outcome, forwarded);',
    ]);
    expect(verdictProblems(source)).toEqual([expect.stringMatching(/shardOutcome.*never assigned/)]);
  });

  it('src/lib/dev-test-session.ts hands every shard the outcome reporter and returns the summed counts', () => {
    expect(shardOutcomeProblems(readFileSync(SESSION, 'utf8'))).toEqual([]);
  });

  it('reports a shard runner whose env is built inline again, without counts', () => {
    const source = [
      'export async function runShardedTestSession() {',
      '  const env = { ...ctx.appEnv, LT_DEV_TEST_SHARDS: String(total) };',
      '  const code = await runChildToFile(opts.pm.bin, args, { cwd: appDir, env, logFile });',
      '  return { exitCode: 0 };',
      '}',
    ].join('\n');
    expect(shardOutcomeProblems(source)).toEqual([
      expect.stringMatching(/no buildShardRunnerEnv/),
      expect.stringMatching(/does not come from buildShardRunnerEnv/),
      expect.stringMatching(/no readTestOutcome/),
      expect.stringMatching(/no outcome: mergeTestOutcomes/),
    ]);
  });

  it('reports the 1.64.0 command, which trusted the exit code', () => {
    const source = wrap([
      "  const env = buildTestRunnerEnv({ baseEnv: process.env, bridgeEnv: {}, dbName: 'shop-test' });",
      "  if (shardExit === 0) success('Tests passed (all shards).');",
      '  process.exit(shardExit ?? 1);',
      RUN_LINE,
      "  if (exitCode === 0) success('Tests passed.');",
      '  process.exit(exitCode ?? 1);',
    ]);
    const problems = verdictProblems(source);
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/success\('Tests passed \(all shards\)\.'\)/),
        expect.stringMatching(/success\('Tests passed\.'\)/),
        expect.stringMatching(/process\.exit\(shardExit/),
        expect.stringMatching(/process\.exit\(exitCode/),
        expect.stringMatching(/found 0 call/),
        expect.stringMatching(/no outcomeDir/),
      ]),
    );
  });
});
