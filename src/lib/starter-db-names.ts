/**
 * Database names of nest-server-starter in a project `lt fullstack init` / `lt server create` creates: the starter's
 * `nest-server-starter-<env>` (and the legacy `nest-server-<env>`) becomes `<project>-<env>`, in src/config.env.ts and
 * in the local PostgreSQL service of docker-compose.yml, whose init script creates exactly the databases listed in
 * `POSTGRES_APP_DATABASES`. Both go through {@link renameStarterDbName}, so the database the `local` env names is the
 * one the init script creates.
 */
const STARTER_DB_PREFIX = /nest-server-(?:starter-)?/g;

/** The `POSTGRES_APP_DATABASES:` lines of a compose file with the project's database names; every other byte stays. */
export function renameComposeAppDatabases(content: string, projectDir: string): string {
  return content.replace(
    /^([ \t]*POSTGRES_APP_DATABASES:)(.*)$/gm,
    (_match, key: string, value: string) => key + renameStarterDbName(value, projectDir),
  );
}

/** `nest-server-starter-local` → `<projectDir>-local`, `nest-server-ci` → `<projectDir>-ci`. */
export function renameStarterDbName(text: string, projectDir: string): string {
  return text.replace(STARTER_DB_PREFIX, () => `${projectDir}-`);
}
