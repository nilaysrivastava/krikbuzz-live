import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { z } from 'zod';
import type { Ai, Feature, Job } from '../src/ai/ai.ts';
import { aiWith, createHarness, FakeModel, type Harness } from './harness.ts';

let h: Harness;
let model: FakeModel;
let ai: Ai;
beforeAll(async () => {
  h = await createHarness({ AI_DAILY_BUDGET_USD: '0.001' });
});
afterAll(() => h.close());
beforeEach(async () => {
  await h.sql`delete from ai_usage`;
  model = new FakeModel();
  model.reply = () => ({ word: 'hello' });
  ai = aiWith(model, h.sql, h.config);
});
afterEach(() => vi.useRealTimers());

const job = (feature: Feature = 'ask', timeoutMs = 1_000): Job<{ word: string }> => ({
  feature,
  instructions: 'Say a word',
  input: '{}',
  schema: z.object({ word: z.string() }),
  maxTokens: 50,
  timeoutMs,
});
const usage = async () =>
  (
    await h.sql`select feature, calls, failures, input_tokens, output_tokens, cost_microusd from ai_usage`
  )[0];

test('gives back a reply of the right shape, and records what it cost', async () => {
  expect(await ai.run(job())).toEqual({ word: 'hello' });
  expect(await ai.run(job())).toEqual({ word: 'hello' });
  // The fake charges 1 dollar per million tokens in and 2 out, for 100 in and 10 out.
  expect(await usage()).toEqual({
    feature: 'ask',
    calls: 2,
    failures: 0,
    inputTokens: 200,
    outputTokens: 20,
    costMicrousd: 240,
  });
  expect(model.requests[0]?.schema).toMatchObject({ type: 'object', required: ['word'] });
});

test('gives back null when there is no model at all', async () => {
  const none = aiWith(null, h.sql, h.config);
  expect(none.ready).toBe(false);
  expect(await none.run(job())).toBeNull();
  expect(await usage()).toBeUndefined();
});

test('gives back null for the wrong shape or an error, never an exception', async () => {
  model.reply = () => ({ word: 7 });
  expect(await ai.run(job())).toBeNull();
  model.reply = () => {
    throw new Error('overloaded');
  };
  expect(await ai.run(job())).toBeNull();
  expect(await usage()).toMatchObject({ calls: 2, failures: 2 });
});

test('stops waiting in time, even if the provider ignores the signal, and assumes it was charged', async () => {
  model.reply = () => new Promise(() => {});
  const started = Date.now();
  expect(await ai.run(job('ask', 50))).toBeNull();
  expect(Date.now() - started).toBeLessThan(1_000);
  expect(model.requests[0]?.signal.aborted).toBe(true);
  expect(await usage()).toMatchObject({ failures: 1, outputTokens: 50 });
});

test('leaves a failing model alone for a while, then tries it again', async () => {
  model.reply = () => {
    throw new Error('down');
  };
  for (let i = 0; i < 4; i++) await ai.run(job());
  expect(ai.ready).toBe(false);
  expect(await ai.run(job())).toBeNull();
  expect(model.requests).toHaveLength(4);

  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 30_000 });
  model.reply = () => ({ word: 'back' });
  expect(await ai.run(job())).toEqual({ word: 'back' });
});

test('one good reply forgives earlier failures', async () => {
  for (let i = 0; i < 6; i++) {
    model.reply = () => {
      if (i % 3 < 2) throw new Error('down');
      return { word: 'fine' };
    };
    await ai.run(job());
  }
  expect(ai.ready).toBe(true);
});

test('as the budget runs out, commentary stops first and moderation last', async () => {
  const working = async (spent: number) => {
    await h.sql`delete from ai_usage`;
    // Spent by another server, on another feature: the limit is shared.
    await h.sql`insert into ai_usage (day, feature, calls, cost_microusd)
      values ((now() at time zone 'utc')::date, 'moderation', 1, ${spent})`;
    const features: Feature[] = ['commentary', 'summary', 'ask', 'moderation'];
    const replies = [];
    for (const feature of features) {
      const other = aiWith(model, h.sql, h.config);
      // Undo each call's own cost, so that only `spent` counts.
      replies.push((await other.run(job(feature))) ? feature : null);
      await h.sql`delete from ai_usage where feature <> 'moderation'`;
      await h.sql`update ai_usage set cost_microusd = ${spent}`;
    }
    return replies.filter(Boolean);
  };
  // The whole budget is 1,000 millionths of a dollar.
  expect(await working(599)).toEqual(['commentary', 'summary', 'ask', 'moderation']);
  expect(await working(600)).toEqual(['summary', 'ask', 'moderation']);
  expect(await working(800)).toEqual(['ask', 'moderation']);
  expect(await working(1_000)).toEqual([]);
});

test('yesterday’s spending does not count today', async () => {
  await h.sql`insert into ai_usage (day, feature, calls, cost_microusd)
    values ((now() at time zone 'utc')::date - 1, 'ask', 1, 5000)`;
  expect(await ai.run(job())).toEqual({ word: 'hello' });
});
