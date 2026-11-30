import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import * as ts from 'typescript';

import { renameComposeAppDatabases, renameStarterDbName } from '../src/lib/starter-db-names';

const STARTER_DIR = join(__dirname, '..', '..', 'nest-server-starter');
const STARTER_COMPOSE = join(STARTER_DIR, 'docker-compose.yml');
const STARTER_CONFIG = join(STARTER_DIR, 'src', 'config.env.ts');
const itStarterSibling =
  (existsSync(STARTER_COMPOSE) && existsSync(STARTER_CONFIG)) || process.env.LT_DRIFT_STRICT === '1' ? test : test.skip;

/** The names a compose file lists in POSTGRES_APP_DATABASES (comma or space separated, optionally quoted). */
const appDatabases = (compose: string): string[] =>
  [...compose.matchAll(/^[ \t]*POSTGRES_APP_DATABASES:(.*)$/gm)]
    .flatMap((match) => match[1].replace(/#.*$/, '').replace(/["']/g, '').split(/[\s,]+/))
    .filter(Boolean);

const stringLiterals = (source: string): string[] => {
  const file = ts.createSourceFile('config.env.ts', source, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) found.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
};

describe('renameStarterDbName', () => {
  test.each([
    ['nest-server-starter-local', 'shop-local'],
    ['nest-server-starter-production', 'shop-production'],
    ['nest-server-ci', 'shop-ci'],
    ['mongodb://127.0.0.1/nest-server-starter-local', 'mongodb://127.0.0.1/shop-local'],
    ['@lenne.tech/nest-server', '@lenne.tech/nest-server'],
  ])('%s → %s', (input, expected) => {
    expect(renameStarterDbName(input, 'shop')).toBe(expected);
  });
});

describe('renameComposeAppDatabases', () => {
  const compose = [
    'services:',
    '  postgres:',
    '    environment:',
    '      # It has to equal `dbName` of the `local` block, e.g. POSTGRES_APP_DATABASES: nest-server-starter-local',
    '      POSTGRES_APP_DATABASES: nest-server-starter-local',
    '      POSTGRES_DB: postgres',
    '',
  ].join('\n');

  test('renames the value and leaves comments and other keys alone', () => {
    const result = renameComposeAppDatabases(compose, 'shop');
    expect(result).toBe(
      compose.replace('      POSTGRES_APP_DATABASES: nest-server-starter-local\n', '      POSTGRES_APP_DATABASES: shop-local\n'),
    );
    expect(result).toContain('e.g. POSTGRES_APP_DATABASES: nest-server-starter-local\n');
  });

  test('handles quoted lists and CRLF', () => {
    const crlf = '    POSTGRES_APP_DATABASES: "nest-server-starter-local,nest-server-starter-e2e"\r\n    X: 1\r\n';
    expect(renameComposeAppDatabases(crlf, 'shop')).toBe(
      '    POSTGRES_APP_DATABASES: "shop-local,shop-e2e"\r\n    X: 1\r\n',
    );
  });

  test('a file without the key is returned unchanged', () => {
    const plain = 'services:\n  mongo:\n    image: mongo:7\n';
    expect(renameComposeAppDatabases(plain, 'shop')).toBe(plain);
  });
});

describe('nest-server-starter (sibling checkout)', () => {
  // The contract: the init script of the starter's PostgreSQL service creates the database the
  // `local` env of config.env.ts names, before and after `lt fullstack init` renames both.
  itStarterSibling('every database the compose file creates is a name config.env.ts uses, renamed alike', () => {
    const names = appDatabases(readFileSync(STARTER_COMPOSE, 'utf8'));
    expect(names.length).toBeGreaterThan(0);
    const literals = new Set(stringLiterals(readFileSync(STARTER_CONFIG, 'utf8')));
    for (const name of names) {
      expect(literals.has(name)).toBe(true);
    }
    const renamed = appDatabases(renameComposeAppDatabases(readFileSync(STARTER_COMPOSE, 'utf8'), 'shop'));
    expect(renamed).toEqual(names.map((name) => renameStarterDbName(name, 'shop')));
    expect(renamed).toContain('shop-local');
  });
});
