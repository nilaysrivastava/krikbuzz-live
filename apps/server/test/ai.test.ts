import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { z } from 'zod';
import type { Ai, Feature, Job } from '../src/ai/ai.ts';
import { ModelError } from '../src/ai/model.ts';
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

test('commentary finding no model does not switch off questions, or the other way round', async () => {
  const fan = { ...job(), urgent: true };
  model.reply = () => {
    throw new ModelError('busy', 'Every model is resting', { retryAfterMs: 60_000 });
  };
  await ai.run(job('commentary'));
  expect(ai.ready('calm')).toBe(false);
  expect(ai.ready('urgent')).toBe(true);
  model.reply = () => ({ word: 'hello' });
  expect(await ai.run(job('commentary'))).toBeNull();
  expect(await ai.run(fan)).toEqual({ word: 'hello' });

  const other = aiWith(model, h.sql, h.config);
  model.reply = () => {
    throw new Error('503');
  };
  for (let i = 0; i < 4; i++) await other.run(fan);
  expect(other.ready('urgent')).toBe(false);
  expect(other.ready('calm')).toBe(true);
});

test('charges what the model that answered costs, not the first one on the list', async () => {
  const spare = { name: 'spare', price: { input: 0.1, output: 0.2 } };
  vi.spyOn(model, 'generate').mockResolvedValue({
    output: { word: 'hello' },
    inputTokens: 100,
    outputTokens: 10,
    by: spare,
  });
  expect(await ai.run(job())).toEqual({ word: 'hello' });
  expect(await usage()).toMatchObject({ calls: 1, costMicrousd: 12 });
});

test('gives back null when there is no model at all', async () => {
  const none = aiWith(null, h.sql, h.config);
  expect(none.ready('calm')).toBe(false);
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
  expect(ai.ready('calm')).toBe(false);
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
  expect(ai.ready('calm')).toBe(true);
});

test('as the budget runs out, commentary stops first and moderation last', async () => {
  const working = async (spent: number) => {
    await h.sql`delete from ai_usage`;
    // Spent by another server, on another feature: the limit is shared.
    await h.sql`insert into ai_usage (day, feature, calls, cost_microusd)
      values ((now() at time zone 'America/Los_Angeles')::date, 'moderation', 1, ${spent})`;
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
    values ((now() at time zone 'America/Los_Angeles')::date - 1, 'ask', 1, 5000)`;
  expect(await ai.run(job())).toEqual({ word: 'hello' });
});

test('commentary and summaries have a share of the day’s calls, and leave the last for fans', async () => {
  const made = async (feature: Feature, calls: number) => {
    await h.sql`delete from ai_usage`;
    await h.sql`insert into ai_usage (day, feature, calls)
      values ((now() at time zone 'America/Los_Angeles')::date, ${feature}, ${calls})`;
  };
  const few = aiWith(model, h.sql, { ...h.config, AI_CALLS_PER_DAY: 100 });
  // Its whole share. At any time of day, that is all it can have earned.
  await made('commentary', 60);
  expect(await few.pace()).toBe('none');
  expect(await few.run(job('commentary'))).toBeNull();
  expect(await few.run(job('summary'))).not.toBeNull();
  await made('summary', 20);
  expect(await few.run(job('summary'))).toBeNull();
  expect(await few.run(job('commentary'))).not.toBeNull();

  await made('moderation', 89);
  expect(await few.run(job('commentary'))).not.toBeNull();
  await made('moderation', 90);
  expect(await few.run(job('commentary'))).toBeNull();
  expect(await few.run(job('ask'))).not.toBeNull();
  await made('moderation', 100);
  expect(await few.run(job('ask'))).toBeNull();
  expect(await few.run(job('moderation'))).toBeNull();
});

test('never asks more often than it may in a minute, and does not wait for a place', async () => {
  const slow = aiWith(model, h.sql, { ...h.config, AI_CALLS_PER_MINUTE: 2 });
  const replies = [await slow.run(job()), await slow.run(job()), await slow.run(job())];
  expect(replies).toEqual([{ word: 'hello' }, { word: 'hello' }, null]);
  expect(model.requests).toHaveLength(2);

  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 60_001 });
  expect(await slow.run(job())).toEqual({ word: 'hello' });
});

test('in a busy minute, commentary makes way for questions and chat', async () => {
  const few = aiWith(model, h.sql, { ...h.config, AI_DAILY_BUDGET_USD: 1, AI_CALLS_PER_MINUTE: 5 });
  // Commentary may have three of the five calls, and only while the others leave them free.
  for (let i = 0; i < 2; i++) expect(await few.run(job('moderation'))).not.toBeNull();
  expect(await few.run(job('commentary'))).not.toBeNull();
  expect(await few.run(job('commentary'))).toBeNull();
  expect(await few.run(job('ask'))).not.toBeNull();
  expect(await few.run(job('moderation'))).not.toBeNull();
  expect(await few.run(job('moderation'))).toBeNull();
});

test('when told to slow down, it stops for as long as it was asked to, and pays nothing', async () => {
  model.reply = () => {
    throw new ModelError('busy', 'Too many requests', { retryAfterMs: 90_000 });
  };
  expect(await ai.run(job())).toBeNull();
  expect(ai.ready('calm')).toBe(false);
  expect(await usage()).toMatchObject({ calls: 1, failures: 1, costMicrousd: 0 });

  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 89_000 });
  expect(ai.ready('calm')).toBe(false);
  vi.setSystemTime(Date.now() + 2_000);
  expect(ai.ready('calm')).toBe(true);
});

test('a refusal gives the answer the feature chose, and never switches the model off', async () => {
  model.reply = () => {
    throw new ModelError('refused', 'Will not read that', { inputTokens: 30 });
  };
  for (let i = 0; i < 6; i++) {
    expect(await ai.run({ ...job(), ifRefused: { word: 'rude' } })).toEqual({ word: 'rude' });
  }
  expect(await ai.run(job())).toBeNull();
  expect(ai.ready('calm')).toBe(true);
  expect(await usage()).toMatchObject({ inputTokens: 210, outputTokens: 0 });
});
