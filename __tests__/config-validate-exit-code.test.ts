/**
 * `lt config validate` fails (exit 1) when it finds an error, and only then (ADR-023).
 *
 * Until 1.64.0 every path ended with exit 0: an invalid value, an unparseable file, an empty
 * file and a missing file all printed red and reported success to `$?`, so a CI step or an agent
 * running `lt config validate && …` carried on with a config the CLI would misread. Warnings
 * (an unknown key, more than one config file) stay at exit 0: the config still works.
 *
 * Runs the real command: `bin/lt` executes the TypeScript sources, so no build is needed.
 */
import { spawnSync } from 'child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const LT = join(__dirname, '..', 'bin', 'lt');

function validate(files: Record<string, string>): { output: string; status: null | number } {
  const dir = mkdtempSync(join(tmpdir(), 'lt-config-validate-'));
  try {
    for (const [name, content] of Object.entries(files)) {
      writeFileSync(join(dir, name), content);
    }
    const result = spawnSync(process.execPath, [LT, 'config', 'validate'], {
      cwd: dir,
      encoding: 'utf8',
      env: process.env,
      timeout: 60_000,
    });
    return { output: `${result.stdout}${result.stderr}`, status: result.status };
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
}

describe('lt config validate exit code', () => {
  test('a valid config exits 0', () => {
    const { output, status } = validate({ 'lt.config.json': JSON.stringify({ defaults: { apiMode: 'Rest' } }) });
    expect(output).toContain('Configuration is valid!');
    expect(status).toBe(0);
  }, 90_000);

  test('warnings alone (an unknown key) exit 0', () => {
    const { output, status } = validate({
      'lt.config.json': JSON.stringify({ commands: { components: { add: { noConfirm: true } } } }),
    });
    expect(output).toContain('Unknown key: commands.components');
    expect(output).toContain('valid with 1 warning(s)');
    expect(status).toBe(0);
  }, 90_000);

  test('an error (a value outside its enum) exits 1', () => {
    const { output, status } = validate({ 'lt.config.json': JSON.stringify({ defaults: { apiMode: 'Soap' } }) });
    expect(output).toContain('defaults.apiMode: expected one of');
    expect(output).toContain('Configuration has 1 error(s)');
    expect(status).toBe(1);
  }, 90_000);

  test('a parse error exits 1', () => {
    const { output, status } = validate({ 'lt.config.json': '{ "defaults": ' });
    expect(output).toContain('lt.config.json: Parse error');
    expect(status).toBe(1);
  }, 90_000);

  test('an empty file exits 1', () => {
    const { output, status } = validate({ 'lt.config.json': '   \n' });
    expect(output).toContain('lt.config.json: File is empty');
    expect(status).toBe(1);
  }, 90_000);

  test('no config file exits 1', () => {
    const { output, status } = validate({});
    expect(output).toContain('No lt.config file found');
    expect(status).toBe(1);
  }, 90_000);
});
