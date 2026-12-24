import { sendAlerts } from './alerts/live.ts';
import { createPush } from './alerts/push.ts';
import { buildApp } from './app.ts';
import { deleteExpiredSessions } from './auth/sessions.ts';
import { workWhileLeader } from './cluster/leader.ts';
import { loadConfig } from './config.ts';
import { connect } from './db/client.ts';
import { migrate } from './db/migrate.ts';
import { seed } from './db/seed.ts';
import { LocalBus, RedisBus } from './live/bus.ts';
import { Hub } from './live/hub.ts';
import { acceptLiveConnections } from './live/upgrade.ts';
import { createLogger } from './log.ts';
import { ballView } from './matches/views.ts';
import { finishOver } from './predictions/live.ts';
import { runSimulator } from './simulator/simulator.ts';

const config = loadConfig();
const log = createLogger(config);
const sql = connect(config.DATABASE_URL);
const bus = config.REDIS_URL ? new RedisBus(config.REDIS_URL, log) : new LocalBus();
const push = createPush(config.SIM_SECRET, log);
const app = await buildApp({ config, sql, bus, log, push });

const applied = await migrate(sql);
if (applied.length > 0) log.info({ applied }, 'Database updated');
await seed(sql, config);

const hub = new Hub({ sql, bus, log });
acceptLiveConnections(app, hub, config.TRUST_PROXY_HOPS);
await app.listen({ host: config.HOST, port: config.PORT });

// Every server serves fans. Only the leader bowls.
const stopping = new AbortController();
const leading = workWhileLeader({
  databaseUrl: config.DATABASE_URL,
  log,
  signal: stopping.signal,
  work: async (signal) => {
    await deleteExpiredSessions(sql).catch((err) => log.error({ err }, 'Cleanup failed'));
    await runSimulator(
      {
        sql,
        secret: config.SIM_SECRET,
        intervalMs: config.BALL_INTERVAL_MS,
        log,
        onBall: (played) => {
          bus.publish(JSON.stringify(ballView(played.ball)));
          void finishOver(sql, bus, log, played);
          void sendAlerts(sql, push, log, played);
        },
      },
      signal,
    );
  },
});

async function shutDown(signal: string): Promise<void> {
  if (stopping.signal.aborted) return;
  log.info({ signal }, 'Shutting down');
  // Give up the lead first, so another server can bowl the next ball on time.
  stopping.abort();
  await leading;
  hub.close();
  await app.close();
  await bus.close();
  await sql.end({ timeout: 5 });
}
process.once('SIGTERM', () => void shutDown('SIGTERM'));
process.once('SIGINT', () => void shutDown('SIGINT'));
