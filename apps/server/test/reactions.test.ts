import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { Crowd } from '../src/live/crowd.ts';
import { buildApp, createHarness, type Harness, type Json } from './harness.ts';

let h: Harness;
let app: Awaited<ReturnType<typeof buildApp>>;
let crowd: Crowd;
let heard: Json[] = [];
beforeAll(async () => {
  h = await createHarness();
  crowd = new Crowd(h.bus);
  h.bus.onMessage((message) => {
    const parsed = JSON.parse(message);
    if (parsed.type === 'reactions') heard.push(parsed);
  });
  app = await buildApp(h.config, h.sql, { bus: h.bus, crowd });
});
afterAll(async () => {
  await app.close();
  await h.close();
});
beforeEach(async () => {
  crowd.report('demo', 3);
  await vi.waitFor(() => expect(crowd.watching('demo')).toBe(3));
  heard = [];
});

const react = async (counts: Json, id = 'demo') =>
  (
    await app.inject({
      method: 'POST',
      url: `/api/matches/${id}/reactions`,
      payload: { counts },
    })
  ).statusCode;

test('taps from many fans become one message with the totals', async () => {
  const replies = await Promise.all([
    react({ clap: 3 }),
    react({ clap: 2, fire: 1 }),
    ...Array.from({ length: 20 }, () => react({ heart: 1 })),
  ]);
  expect(new Set(replies)).toEqual(new Set([202]));
  await vi.waitFor(() => expect(heard.length).toBeGreaterThan(0), { timeout: 2_000 });
  expect(heard).toEqual([
    { type: 'reactions', matchId: 'demo', counts: { clap: 5, fire: 1, heart: 20 } },
  ]);
  // Told once, not again every second.
  await new Promise((resolve) => setTimeout(resolve, 1_200));
  expect(heard).toHaveLength(1);
});

test('refuses kinds and numbers that make no sense', async () => {
  for (const counts of [{ boo: 1 }, { clap: 0 }, { clap: -5 }, { clap: 1e9 }, { clap: 1.5 }, 7]) {
    expect(await react(counts), JSON.stringify(counts)).toBe(400);
  }
  expect(await react({ clap: 1 }, 'NOT A MATCH')).toBe(400);
});

test('a match nobody is watching costs nothing', async () => {
  expect(await react({ clap: 1 }, 'some-other-match')).toBe(202);
  await new Promise((resolve) => setTimeout(resolve, 1_200));
  expect(heard).toEqual([]);
});
