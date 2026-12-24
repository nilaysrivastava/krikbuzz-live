import { randomBytes } from 'node:crypto';
import type { FastifyInstance, InjectOptions } from 'fastify';
import postgres from 'postgres';
import { inject } from 'vitest';
import { buildApp as build } from '../src/app.ts';
import { type Config, loadConfig } from '../src/config.ts';
import { connect, type Sql } from '../src/db/client.ts';
import { migrate } from '../src/db/migrate.ts';
import { seed } from '../src/db/seed.ts';
import { type Bus, LocalBus } from '../src/live/bus.ts';
import { createLogger } from '../src/log.ts';
import type { Snapshot } from '../src/matches/store.ts';
import { playNextBall } from '../src/simulator/play-ball.ts';

export const ADMIN = { email: 'admin@test.dev', password: 'admin-password' };
export const FAN = { email: 'fan@test.dev', password: 'fan-password' };
export const SECRET = 'a-test-secret-that-is-long-enough';

// Tests read responses the way an outside caller would, without the server's own types.
// biome-ignore lint/suspicious/noExplicitAny: untyped on purpose
export type Json = any;

/** Another server on the same database. */
export function buildApp(config: Config, sql: Sql, bus: Bus = new LocalBus()) {
  return build({ config, sql, bus, log: createLogger(config) });
}

export interface Harness {
  app: FastifyInstance;
  sql: Sql;
  config: Config;
  memory: Map<string, Snapshot>;
  /** Bowls balls straight away, with no timers involved. */
  bowl: (count: number, matchId?: string) => Promise<void>;
  call: (
    method: 'GET' | 'POST',
    url: string,
    options?: { token?: string; body?: InjectOptions['payload'] },
  ) => Promise<{ status: number; body: Json }>;
  login: (who: { email: string; password: string }) => Promise<string>;
  close: () => Promise<void>;
}

/** A full copy of the server on its own empty database. */
export async function createHarness(settings: NodeJS.ProcessEnv = {}): Promise<Harness> {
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
    ...settings,
  });
  const sql = connect(config.DATABASE_URL);
  await migrate(sql);
  await seed(sql, config);
  const app = await buildApp(config, sql);
  const memory = new Map<string, Snapshot>();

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
    call,
    bowl: async (count, matchId = 'demo') => {
      for (let i = 0; i < count; i++) await playNextBall(sql, SECRET, matchId, memory);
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
