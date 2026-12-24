import { existsSync } from 'node:fs';
import { join } from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';

/** Runs the whole app locally with nothing to install: it brings its own Postgres. */
const databaseDir = join(import.meta.dirname, '..', '.data', 'postgres');
const port = Number(process.env.DEV_POSTGRES_PORT ?? 54_329);

const postgres = new EmbeddedPostgres({
  databaseDir,
  port,
  user: 'postgres',
  password: 'postgres',
  persistent: true,
  initdbFlags: ['--encoding=UTF8', '--locale=C'],
  onLog: () => {},
});
if (!existsSync(join(databaseDir, 'PG_VERSION'))) await postgres.initialise();
await postgres.start();

// Only for local use. The logins match the ones listed in the README.
const defaults: Record<string, string> = {
  DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${port}/postgres`,
  SIM_SECRET: 'local-development-secret-not-for-production',
  ADMIN_EMAIL: 'admin@krikbuzz.test',
  ADMIN_PASSWORD: 'admin-demo-2026',
  FAN_EMAIL: 'fan@krikbuzz.test',
  FAN_PASSWORD: 'fan-demo-2026',
};
for (const [name, value] of Object.entries(defaults)) process.env[name] ??= value;

await import('../apps/server/src/index.ts');
