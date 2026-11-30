import { spawnSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { deployedSqlReason } from '../src/lib/dev-sql';

const STARTER_CONFIG = join(__dirname, '..', '..', 'nest-server-starter', 'src', 'config.env.ts');
const itStarterSibling = existsSync(STARTER_CONFIG) || process.env.LT_DRIFT_STRICT === '1' ? test : test.skip;

const switchToSql = (config: string): string =>
  config.replace(
    /const PROJECT_SQL_ENGINE: DatabaseSqlEngine \| undefined = undefined;/,
    "const PROJECT_SQL_ENGINE: DatabaseSqlEngine | undefined = 'typeorm';",
  );

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'lt-deploy-sql-'));
});

afterEach(() => {
  rmSync(dir, { force: true, recursive: true });
});

function apiWith(config: string): string {
  const api = join(dir, `api-${Math.random().toString(36).slice(2)}`);
  mkdirSync(join(api, 'src'), { recursive: true });
  writeFileSync(join(api, 'src', 'config.env.ts'), config);
  return api;
}

describe('deployedSqlReason', () => {
  test('MongoDB, no config file and no directory read as MongoDB', () => {
    expect(deployedSqlReason(apiWith("const c = { production: { mongoose: { uri: 'mongodb://x/shop' } } };"))).toBeNull();
    expect(deployedSqlReason(join(dir, 'missing'))).toBeNull();
    expect(deployedSqlReason(null)).toBeNull();
  });

  test("nest-server-starter's switch puts every environment on SQL", () => {
    const api = apiWith("const PROJECT_SQL_ENGINE: DatabaseSqlEngine | undefined = 'typeorm';");
    expect(deployedSqlReason(api)).toBe("PROJECT_SQL_ENGINE is 'typeorm' in src/config.env.ts");
  });

  test('a SQL URL counts outside the local block only, a MongoDB URL in `database` never', () => {
    const localOnly = "const c = { local: { database: { url: 'postgres://app@127.0.0.1:5433/shop-local' } } };";
    expect(deployedSqlReason(apiWith(localOnly))).toBeNull();
    const deployed = "const c = { production: { database: { url: process.env.X || 'mysql://app@db/shop' } } };";
    expect(deployedSqlReason(apiWith(deployed))).toBe('src/config.env.ts names a MySQL database');
    expect(deployedSqlReason(apiWith("const c = { production: { database: 'mongodb://db/shop' } };"))).toBeNull();
  });

  test('a commented-out switch does not count', () => {
    const api = apiWith("// const PROJECT_SQL_ENGINE: DatabaseSqlEngine | undefined = 'typeorm';\nconst x = 1;");
    expect(deployedSqlReason(api)).toBeNull();
  });

  itStarterSibling('the real nest-server-starter config reads as MongoDB until PROJECT_SQL_ENGINE is set', () => {
    const real = readFileSync(STARTER_CONFIG, 'utf8');
    expect(switchToSql(real)).not.toBe(real);
    expect(deployedSqlReason(apiWith(real))).toBeNull();
    expect(deployedSqlReason(apiWith(switchToSql(real)))).toMatch(/^PROJECT_SQL_ENGINE is 'typeorm'/);
  });
});

describe('lt deployment create on an API on SQL', () => {
  // Kai's decision (2026-11-30): the TurboOps deployment stays MongoDB only, so the command refuses
  // a project on the PostgreSQL variant instead of printing a MongoDB checklist for it.
  test('exits 1, says why and writes nothing', () => {
    const root = join(dir, 'shop');
    mkdirSync(join(root, 'projects', 'api', 'src'), { recursive: true });
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'shop' }));
    writeFileSync(
      join(root, 'projects', 'api', 'src', 'config.env.ts'),
      "const PROJECT_SQL_ENGINE: DatabaseSqlEngine | undefined = 'typeorm';\n",
    );
    const before = readdirSync(root).sort();

    const result = spawnSync(
      process.execPath,
      [join(__dirname, '..', 'bin', 'lt'), 'deployment', 'create', 'Shop', '--domain', 'shop.example.com', '--noConfirm'],
      { cwd: root, encoding: 'utf8', timeout: 120_000 },
    );

    expect(result.status).toBe(1);
    expect(`${result.stdout}${result.stderr}`).toMatch(/runs on SQL: PROJECT_SQL_ENGINE is 'typeorm'/);
    expect(readdirSync(root).sort()).toEqual(before);
  }, 180_000);
});
