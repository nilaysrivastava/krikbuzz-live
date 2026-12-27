import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { noteRefusal } from '../src/ai/refusals.ts';
import { tidy } from '../src/db/housekeeping.ts';
import { createLogger } from '../src/log.ts';
import { Fleet } from '../src/status/fleet.ts';
import { buildApp, createHarness, type Harness, type Json } from './harness.ts';

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
});
afterAll(() => h.close());
const ask = async (app: Harness['app']): Promise<Json> =>
  (await app.inject({ method: 'GET', url: '/api/status' })).json();

test('any copy can answer for all of them, and one that stops drops off the list', async () => {
  const make = (name: string, fans: number) =>
    new Fleet({ bus: h.bus, name, release: 'abc123', fans: () => fans });
  const [a, b] = [make('app-a', 12), make('app-b', 30)];
  a.leader = true;
  const app = await buildApp(h.config, h.sql, { bus: h.bus, fleet: b });
  const names = async () =>
    (await ask(app)).servers
      .map(({ name }: Json) => name)
      .filter((name: string) => name !== 'test');
  await vi.waitFor(async () => expect(await names()).toEqual(['app-a', 'app-b']));
  // Being the leader is told with the next announcement.
  await vi.waitFor(
    async () => {
      const { servers } = await ask(app);
      expect(servers.find(({ name }: Json) => name === 'app-a')).toMatchObject({
        leader: true,
        fans: 12,
        release: 'abc123',
      });
      expect(servers.find(({ name }: Json) => name === 'app-b')).toMatchObject({ leader: false });
    },
    { timeout: 4_000, interval: 200 },
  );
  a.close();
  await vi.waitFor(async () => expect(await names()).toEqual(['app-b']), {
    timeout: 9_000,
    interval: 300,
  });
  await app.close();
}, 15_000);

test('each copy tells how its models are doing, and one from before the change is no problem', async () => {
  const models = [
    { name: 'Google one', onlyIfUrgent: false, resting: true, answered: 3 },
    { name: 'Groq two', onlyIfUrgent: true, resting: false, answered: 1 },
  ];
  const fleet = new Fleet({
    bus: h.bus,
    name: 'app-new',
    release: 'abc123',
    fans: () => 0,
    models: () => models,
  });
  h.bus.publish(JSON.stringify({ type: 'server', id: 'x', name: 'app-old', startedAt: '2026' }));
  const app = await buildApp(h.config, h.sql, { bus: h.bus, fleet });
  await vi.waitFor(async () => {
    const { servers } = await ask(app);
    const modelsOf = (name: string) => servers.find((server: Json) => server.name === name)?.models;
    expect(modelsOf('app-new')).toEqual(models);
    expect(modelsOf('app-old')).toEqual([]);
  });
  await app.close();
});

test('counts balls, and shows what the checks refused and what fans saw instead', async () => {
  await h.bowl(12);
  const [last] = await h.sql<{ seq: number }[]>`select max(seq) as seq from balls`;
  await h.sql`insert into commentary (match_id, seq, text) values ('demo', ${last?.seq ?? 0}, 'A')`;
  const refusal = {
    feature: 'commentary' as const,
    line: 'Virat Kohli hits {bowler} for four.',
    problem: 'has a name',
    instead: 'Glorious! It goes for four.',
  };
  noteRefusal(h.sql, createLogger(h.config), refusal);
  // Nothing to show for an empty reply.
  noteRefusal(h.sql, createLogger(h.config), { ...refusal, line: '  ' });

  const app = await buildApp(h.config, h.sql, { bus: h.bus });
  await vi.waitFor(
    async () => {
      const status = await ask(app);
      expect(status.refused.today).toBe(1);
      expect(status.refused.lines[0]).toMatchObject({
        line: refusal.line,
        problem: refusal.problem,
        instead: refusal.instead,
      });
      expect(status.feed).toMatchObject({ lastSeq: last?.seq, balls: 12, writtenLive: 1 });
      expect(status.ai).toMatchObject({ calls: 0, limit: 1500, pace: 'every ball' });
      expect(status.ai.saved).toBeGreaterThanOrEqual(180);
    },
    { timeout: 5_000, interval: 300 },
  );
  await app.close();
}, 10_000);

test('gives away nothing private', async () => {
  const text = JSON.stringify(await ask(h.app));
  expect(text).not.toMatch(/@|password|secret|postgres:|redis:|token|AIza/i);
});

test('old refused lines are cleared', async () => {
  await h.sql`update refused_lines set created_at = now() - interval '8 days'`;
  await tidy(h.sql);
  expect(await h.sql`select 1 from refused_lines`).toHaveLength(0);
});
