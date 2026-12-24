import { buildApp } from './app.ts';
import { deleteExpiredSessions } from './auth/sessions.ts';
import { loadConfig } from './config.ts';
import { connect } from './db/client.ts';
import { migrate } from './db/migrate.ts';
import { seed } from './db/seed.ts';
import { Simulator } from './simulator/simulator.ts';

const config = loadConfig();
const sql = connect(config.DATABASE_URL);
const app = await buildApp(config, sql);

const applied = await migrate(sql);
if (applied.length > 0) app.log.info({ applied }, 'Database updated');
await seed(sql, config);
await deleteExpiredSessions(sql);
setInterval(() => {
  deleteExpiredSessions(sql).catch((err) => app.log.error({ err }, 'Session cleanup failed'));
}, 3_600_000).unref();

const simulator = new Simulator({
  sql,
  secret: config.SIM_SECRET,
  intervalMs: config.BALL_INTERVAL_MS,
  log: app.log,
});

await app.listen({ host: config.HOST, port: config.PORT });
simulator.start();

let stopping = false;
async function shutDown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  app.log.info({ signal }, 'Shutting down');
  await simulator.stop();
  await app.close();
  await sql.end({ timeout: 5 });
}
process.once('SIGTERM', () => void shutDown('SIGTERM'));
process.once('SIGINT', () => void shutDown('SIGINT'));
