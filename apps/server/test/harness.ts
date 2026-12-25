import { randomBytes } from 'node:crypto';
import type { FastifyInstance, InjectOptions } from 'fastify';
import postgres from 'postgres';
import { inject } from 'vitest';
import { Ai } from '../src/ai/ai.ts';
import type { Model, ModelReply, ModelRequest } from '../src/ai/model.ts';
import type { Alert, Delivery, Push } from '../src/alerts/push.ts';
import { buildApp as build } from '../src/app.ts';
import { type Config, loadConfig } from '../src/config.ts';
import { connect, type Sql } from '../src/db/client.ts';
import { migrate } from '../src/db/migrate.ts';
import { seed } from '../src/db/seed.ts';
import type { DownloadLimit } from '../src/limits.ts';
import { type Bus, LocalBus } from '../src/live/bus.ts';
import { Crowd } from '../src/live/crowd.ts';
import { createLogger } from '../src/log.ts';
import type { Snapshot } from '../src/matches/store.ts';
import { type PlayedBall, playNextBall } from '../src/simulator/play-ball.ts';
import { Fleet } from '../src/status/fleet.ts';

export const ADMIN = { email: 'admin@test.dev', password: 'admin-password' };
export const FAN = { email: 'fan@test.dev', password: 'fan-password' };
export const SECRET = 'a-test-secret-that-is-long-enough';

// Tests read responses the way an outside caller would, without the server's own types.
// biome-ignore lint/suspicious/noExplicitAny: untyped on purpose
export type Json = any;

/** Another server on the same database. */
export function buildApp(
  config: Config,
  sql: Sql,
  parts: {
    bus?: Bus;
    push?: Push;
    ai?: Ai;
    crowd?: Crowd;
    fleet?: Fleet;
    downloads?: DownloadLimit;
  } = {},
) {
  const { bus = new LocalBus(), push = new FakePush() } = parts;
  const { ai = aiWith(null, sql, config), crowd = new Crowd(bus) } = parts;
  const { downloads } = parts;
  const { fleet = new Fleet({ bus, name: 'test', release: 'test', fans: () => 0 }) } = parts;
  const log = createLogger(config);
  return build({ config, sql, bus, push, ai, crowd, fleet, log, ...(downloads && { downloads }) });
}

export const aiWith = (model: Model | null, sql: Sql, config: Config) =>
  new Ai({
    model,
    sql,
    log: createLogger(config),
    redis: null,
    limits: {
      dailyBudgetUsd: config.AI_DAILY_BUDGET_USD,
      callsPerDay: config.AI_CALLS_PER_DAY,
      callsPerMinute: config.AI_CALLS_PER_MINUTE,
    },
  });

/** Stands in for the language model. Each test says what it replies, which can be nonsense. */
export class FakeModel implements Model {
  readonly name = 'fake';
  readonly price = { input: 1, output: 2 };
  readonly requests: ModelRequest[] = [];
  /** Gets the parsed input. Throw to fail, or never resolve to be too slow. */
  reply: (input: Json) => unknown = () => ({});

  async generate(request: ModelRequest): Promise<ModelReply> {
    this.requests.push(request);
    const output = await this.reply(JSON.parse(request.input));
    return { output, inputTokens: 100, outputTokens: 10 };
  }
}

/** Stands in for Google's and Apple's push services, which tests must not contact. */
export class FakePush implements Push {
  readonly publicKey = 'test-key';
  readonly sent: { endpoint: string; alert: Alert }[] = [];
  /** What each address answers. Anything not listed is delivered. */
  readonly answers = new Map<string, Delivery>();

  readonly send: Push['send'] = async ({ endpoint }, alert) => {
    this.sent.push({ endpoint, alert });
    return this.answers.get(endpoint) ?? 'sent';
  };
}

export interface Harness {
  app: FastifyInstance;
  sql: Sql;
  config: Config;
  memory: Map<string, Snapshot>;
  push: FakePush;
  /** Connected only if the harness was made with it. */
  model: FakeModel;
  bus: LocalBus;
  /** Bowls one ball and returns everything about it, as the leader sees it. */
  next: (matchId?: string) => Promise<PlayedBall | null>;
  /** Bowls balls straight away, with no timers involved. */
  bowl: (count: number, matchId?: string) => Promise<void>;
  call: (
    method: 'GET' | 'POST' | 'DELETE',
    url: string,
    options?: { token?: string; body?: InjectOptions['payload'] },
  ) => Promise<{ status: number; body: Json }>;
  login: (who: { email: string; password: string }) => Promise<string>;
  close: () => Promise<void>;
}

/** A full copy of the server on its own empty database. */
export async function createHarness(
  settings: NodeJS.ProcessEnv = {},
  { withModel = false } = {},
): Promise<Harness> {
  const server = inject('postgresUrl');
  const name = `test_${randomBytes(6).toString('hex')}`;
  const root = postgres(`${server}/postgres`, { max: 1 });
  await root.unsafe(`create database ${name}`);
  await root.end();

  const config = loadConfig({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    DATABASE_URL: `${server}/${name}`,
    SIM_SECRET: SECRET,
    ADMIN_EMAIL: ADMIN.email,
    ADMIN_PASSWORD: ADMIN.password,
    FAN_EMAIL: FAN.email,
    FAN_PASSWORD: FAN.password,
    // Tests ask far more often than fans do.
    AI_CALLS_PER_MINUTE: '1000',
    ...settings,
  });
  const sql = connect(config.DATABASE_URL);
  await migrate(sql);
  await seed(sql, config);
  const push = new FakePush();
  const model = new FakeModel();
  const bus = new LocalBus();
  const ai = aiWith(withModel ? model : null, sql, config);
  const app = await buildApp(config, sql, { push, bus, ai });
  const memory = new Map<string, Snapshot>();

  const next: Harness['next'] = (matchId = 'demo') =>
    playNextBall(sql, SECRET, matchId, memory, 10);

  const call: Harness['call'] = async (method, url, { token, body } = {}) => {
    const response = await app.inject({
      method,
      url,
      ...(token && { headers: { authorization: `Bearer ${token}` } }),
      ...(body !== undefined && { payload: body }),
    });
    return {
      status: response.statusCode,
      body: response.body === '' ? null : response.json(),
    };
  };

  return {
    app,
    sql,
    config,
    memory,
    push,
    model,
    bus,
    next,
    call,
    bowl: async (count, matchId = 'demo') => {
      for (let i = 0; i < count; i++) await next(matchId);
    },
    login: async (who) => {
      const { status, body } = await call('POST', '/api/auth/login', { body: who });
      if (status !== 200) throw new Error(`Login failed with ${status}`);
      return body.token;
    },
    close: async () => {
      await app.close();
      await sql.end();
    },
  };
}
