import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import type { Ai } from './ai/ai.ts';
import type { Push } from './alerts/push.ts';
import { registerAlertRoutes } from './alerts/routes.ts';
import { registerAskRoute } from './ask/routes.ts';
import { registerAccessControl } from './auth/access.ts';
import { registerAuthRoutes } from './auth/routes.ts';
import { registerChatReportRoutes } from './chat/reports.ts';
import { registerChatRoutes } from './chat/routes.ts';
import type { Config } from './config.ts';
import type { Sql } from './db/client.ts';
import { AppError, registerErrorHandling } from './errors.ts';
import { DownloadLimit } from './limits.ts';
import { type Bus, connectRedis } from './live/bus.ts';
import type { Crowd } from './live/crowd.ts';
import { registerMatchRoutes } from './matches/routes.ts';
import { registerPredictionRoutes } from './predictions/routes.ts';
import { registerReactionRoutes } from './reactions/routes.ts';
import { registerResultRoutes } from './results/routes.ts';
import type { Fleet } from './status/fleet.ts';
import { registerStatusRoute } from './status/routes.ts';
import { registerSummaryRoute } from './summary/routes.ts';
import { PAGE_POLICY, PERMISSIONS, serveWebApp } from './web.ts';

/** If the demo has not had a ball for this long, something is wrong. */
const STALE_AFTER_MS = 10_000;

interface Parts {
  config: Config;
  sql: Sql;
  bus: Bus;
  log: FastifyBaseLogger;
  push: Push;
  ai: Ai;
  crowd: Crowd;
  fleet: Fleet;
  /** Shared with the live feed, so that both count towards one limit. */
  downloads?: DownloadLimit;
}

export async function buildApp(parts: Parts): Promise<FastifyInstance> {
  const { config, sql, bus, log, push, ai, crowd, fleet } = parts;
  const { downloads = new DownloadLimit() } = parts;
  const hops = config.TRUST_PROXY_HOPS;
  const app = Fastify({
    // Believe only our own proxies about who the caller is, never the caller.
    trustProxy: hops > 0 && ((_address, hop) => hop < hops),
    bodyLimit: 16 * 1024,
    loggerInstance: log,
  });

  const redis = config.REDIS_URL ? connectRedis(config.REDIS_URL, log, 'limits') : null;
  app.addHook('onClose', async () => redis?.disconnect());

  registerErrorHandling(app);
  allowEmptyJsonBody(app);
  await app.register(helmet, { contentSecurityPolicy: { directives: PAGE_POLICY } });
  // Wide enough for 50 test clients behind one address. Tighter limits sit on individual routes.
  await app.register(rateLimit, {
    global: true,
    max: 3_000,
    timeWindow: '1 minute',
    // With Redis, the servers share one count. If Redis fails, let people in instead of locking
    // every fan out of the match.
    ...(redis && { redis, nameSpace: 'krikbuzz:limit:', skipOnError: true }),
  });
  limitDownloads(app, downloads);
  registerAccessControl(app, sql);
  app.addHook('onSend', async (request, reply) => {
    reply.header('permissions-policy', PERMISSIONS);
    // Scores go stale in seconds, and some answers are about one person.
    if (request.url.startsWith('/api/')) reply.header('cache-control', 'no-store');
  });

  app.get('/api/health', { config: { access: 'public' }, logLevel: 'warn' }, async () => {
    return { status: 'ok' };
  });

  // Health only says the process is up. This also checks the database and that balls are flowing.
  app.get('/api/ready', { config: { access: 'public' }, logLevel: 'warn' }, async (_, reply) => {
    const [demo] = await sql<{ updatedAt: Date; lastSeq: number }[]>`
      select updated_at, last_seq from matches where id = 'demo'`;
    const ageMs = demo ? Date.now() - demo.updatedAt.getTime() : null;
    const ready = ageMs !== null && ageMs < STALE_AFTER_MS;
    return reply
      .status(ready ? 200 : 503)
      .send({ ready, lastSeq: demo?.lastSeq, ageMs, now: Date.now() });
  });

  const shared = [config.ADMIN_EMAIL, config.FAN_EMAIL].flatMap((email) => email ?? []);
  registerAuthRoutes(app, sql, redis, new Set(shared.map((email) => email.toLowerCase())));
  registerMatchRoutes(app, sql, crowd);
  registerPredictionRoutes(app, sql);
  registerChatRoutes(app, sql, bus, redis, ai);
  registerChatReportRoutes(app, sql, bus);
  registerAskRoute(app, sql, ai, redis);
  registerSummaryRoute(app, sql);
  registerResultRoutes(app, sql);
  registerAlertRoutes(app, sql, push);
  registerReactionRoutes(app, bus, crowd);
  registerStatusRoute(app, sql, fleet, config.AI_CALLS_PER_DAY);
  await serveWebApp(app, config.WEB_FOLDER);
  return app;
}

function limitDownloads(app: FastifyInstance, downloads: DownloadLimit): void {
  app.addHook('onRequest', async (request) => {
    if (downloads.isOver(request.ip)) {
      throw new AppError(429, 'RATE_LIMITED', 'Too much data for one hour. Try again later');
    }
  });
  app.addHook('onResponse', async (request, reply) => {
    downloads.add(request.ip, Number(reply.getHeader('content-length') ?? 0));
  });
}

/** Many clients send "content-type: application/json" with no body. Treat that as no input. */
function allowEmptyJsonBody(app: FastifyInstance): void {
  const parse = app.getDefaultJsonParser('error', 'error');
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) => {
    if (body === '') done(null, undefined);
    else parse(request, body as string, done);
  });
}
