import { hostname } from 'node:os';
import { Ai, callsPerMinute } from './ai/ai.ts';
import { Backups } from './ai/backup.ts';
import { modelsFrom } from './ai/providers.ts';
import { sendAlerts } from './alerts/live.ts';
import { createPush } from './alerts/push.ts';
import { buildApp } from './app.ts';
import { workWhileLeader } from './cluster/leader.ts';
import { CommentaryWriter } from './commentary/writer.ts';
import { loadConfig } from './config.ts';
import { connect } from './db/client.ts';
import { keepTidy } from './db/housekeeping.ts';
import { migrate } from './db/migrate.ts';
import { seed } from './db/seed.ts';
import { DownloadLimit } from './limits.ts';
import { connectRedis, LocalBus, RedisBus } from './live/bus.ts';
import { Crowd } from './live/crowd.ts';
import { Hub } from './live/hub.ts';
import { acceptLiveConnections } from './live/upgrade.ts';
import { createLogger } from './log.ts';
import { ballView } from './matches/views.ts';
import { finishOver } from './predictions/live.ts';
import { keepMissedResults, keepResult } from './results/live.ts';
import { runSimulator } from './simulator/simulator.ts';
import { Fleet } from './status/fleet.ts';
import { summariseInnings } from './summary/live.ts';

const config = loadConfig();
const log = createLogger(config);
const sql = connect(config.DATABASE_URL);
// The match has its own connections, so no flood of requests can make a ball wait for one.
const matchSql = connect(config.DATABASE_URL, { max: 4 });
const bus = config.REDIS_URL ? new RedisBus(config.REDIS_URL, log) : new LocalBus();
const push = createPush(config.SIM_SECRET, log);
const redis = config.REDIS_URL ? connectRedis(config.REDIS_URL, log, 'model') : null;
const [first, ...others] = modelsFrom(config);
const model = first ? new Backups([first, ...others], log) : null;
const ai = new Ai({
  model,
  sql,
  log,
  redis,
  limits: {
    dailyBudgetUsd: config.AI_DAILY_BUDGET_USD,
    callsPerDay: config.AI_CALLS_PER_DAY,
    callsPerMinute: config.AI_CALLS_PER_MINUTE,
  },
});
log.info({ model: model?.name ?? 'none' }, 'Language model');
const crowd = new Crowd(bus);
const downloads = new DownloadLimit();
// Spread over the minute, so that a call is always ready for the next few balls.
const gapMs = 60_000 / callsPerMinute('commentary', config.AI_CALLS_PER_MINUTE);
const commentary = new CommentaryWriter({ ai, sql: matchSql, bus, crowd, log, gapMs });
const hub = new Hub({ sql, bus, log, crowd });
const fleet = new Fleet({
  bus,
  // On the server this is the container's name. Elsewhere it could be someone's own computer.
  name: config.NODE_ENV === 'production' ? hostname() : 'app',
  release: config.RELEASE,
  fans: () => hub.clientCount,
  models: () => model?.standings() ?? [],
});
const app = await buildApp({ config, sql, bus, log, push, ai, crowd, fleet, downloads });

const applied = await migrate(sql);
if (applied.length > 0) log.info({ applied }, 'Database updated');
await seed(sql, config);

acceptLiveConnections(app, hub, config.TRUST_PROXY_HOPS, downloads);
await app.listen({ host: config.HOST, port: config.PORT });

// Every server serves fans. Only the leader bowls.
const stopping = new AbortController();
const leading = workWhileLeader({
  databaseUrl: config.DATABASE_URL,
  log,
  signal: stopping.signal,
  work: async (signal) => {
    fleet.leader = true;
    void keepTidy(sql, log, signal);
    void keepMissedResults(matchSql, log);
    await runSimulator(
      {
        sql: matchSql,
        secret: config.SIM_SECRET,
        intervalMs: config.BALL_INTERVAL_MS,
        log,
        onBall: (played) => {
          bus.publish(JSON.stringify(ballView(played.ball)));
          void finishOver(matchSql, bus, log, played);
          void keepResult(matchSql, bus, log, played);
          void sendAlerts(matchSql, push, log, played);
          void summariseInnings({ sql: matchSql, bus, log, ai, crowd }, played);
          commentary.add(played.ball);
        },
      },
      signal,
    );
    fleet.leader = false;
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
  redis?.disconnect();
  await Promise.all([sql.end({ timeout: 5 }), matchSql.end({ timeout: 5 })]);
}
process.once('SIGTERM', () => void shutDown('SIGTERM'));
process.once('SIGINT', () => void shutDown('SIGINT'));
