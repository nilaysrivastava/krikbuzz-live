import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import {
  type Background,
  paceOf,
  recordCall,
  savedUp,
  type UsedToday,
  usedToday,
} from '../src/ai/allowance.ts';
import { createHarness, type Harness } from './harness.ts';

const LIMIT = 500;
const used = (dayPart: number, own: Partial<Record<Background, number>> = {}, others = 0) => {
  const background = { commentary: 0, summary: 0, ...own };
  const calls = background.commentary + background.summary + others;
  return { dayPart, calls, failures: 0, microusd: 0, background } satisfies UsedToday;
};

describe('earning calls through the day', () => {
  test('a fifth of the share is there at once, and all of it by the end of the day', () => {
    expect(savedUp('commentary', used(0), LIMIT)).toBe(60);
    expect(savedUp('commentary', used(0.5), LIMIT)).toBe(180);
    expect(savedUp('commentary', used(1), LIMIT)).toBe(300);
    expect(savedUp('summary', used(0), LIMIT)).toBe(20);
    expect(savedUp('summary', used(1), LIMIT)).toBe(100);
  });

  test('what is not used is kept, and what is used is gone', () => {
    expect(savedUp('commentary', used(0.5, { commentary: 100 }), LIMIT)).toBe(80);
    expect(savedUp('commentary', used(0.5, { commentary: 180 }), LIMIT)).toBe(0);
    expect(savedUp('commentary', used(0.5, { commentary: 250 }), LIMIT)).toBe(0);
  });

  test('one kind of work cannot use the share of another', () => {
    expect(savedUp('commentary', used(0.5, { summary: 100 }), LIMIT)).toBe(180);
    expect(savedUp('summary', used(1, { commentary: 300 }), LIMIT)).toBe(100);
  });

  test('the last tenth of the day’s calls is for questions and chat, whoever used the rest', () => {
    expect(savedUp('commentary', used(1, {}, 400), LIMIT)).toBe(50);
    expect(savedUp('commentary', used(1, {}, 449), LIMIT)).toBe(1);
    expect(savedUp('commentary', used(1, {}, 450), LIMIT)).toBe(0);
    expect(savedUp('summary', used(1, {}, 500), LIMIT)).toBe(0);
  });

  test('with plenty saved every ball gets a line, then only big moments, then none', () => {
    const pace = (saved: number) => paceOf(used(1, { commentary: 300 - saved }), LIMIT);
    expect(pace(300)).toBe('every ball');
    expect(pace(45)).toBe('every ball');
    expect(pace(44)).toBe('big moments');
    expect(pace(1)).toBe('big moments');
    expect(pace(0)).toBe('none');
  });

  test('a page left open all day gets live lines in every hour of it', () => {
    const hours = new Map<number, number>();
    let commentary = 0;
    // A chance to write every nine seconds. One ball in ten is a wicket or a six.
    for (let i = 0; i < 9_600; i++) {
      const pace = paceOf(used(i / 9_600, { commentary }), LIMIT);
      if (pace === 'none' || (pace === 'big moments' && i % 3 > 0)) continue;
      commentary++;
      const hour = Math.floor(i / 400);
      hours.set(hour, (hours.get(hour) ?? 0) + 1);
    }
    expect(hours.size).toBe(24);
    expect(Math.min(...hours.values())).toBeGreaterThanOrEqual(9);
    expect(commentary).toBeLessThanOrEqual(300);
  });
});

describe('counting what was used', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(() => h.close());
  beforeEach(() => h.sql`delete from ai_usage`);
  const call = { failed: false, inputTokens: 10, outputTokens: 5, microusd: 20 };

  test('knows how much of the day has passed where Google counts it, even before any call', async () => {
    const now = await usedToday(h.sql);
    expect(now).toMatchObject({ calls: 0, failures: 0, microusd: 0 });
    expect(now.background).toEqual({ commentary: 0, summary: 0 });
    const [hours = 0, minutes = 0, seconds = 0] = new Date()
      .toLocaleTimeString('en-GB', { timeZone: 'America/Los_Angeles' })
      .split(':')
      .map(Number);
    const passed = (hours * 3600 + minutes * 60 + seconds) / 86_400;
    // A test that runs at midnight there may see two different days.
    const apart = Math.abs(now.dayPart - passed);
    expect(Math.min(apart, 1 - apart)).toBeLessThan(0.001);
  });

  test('adds up every feature, keeps background work apart, and forgets yesterday', async () => {
    await recordCall(h.sql, 'commentary', call);
    await recordCall(h.sql, 'commentary', { ...call, failed: true });
    await recordCall(h.sql, 'summary', call);
    await recordCall(h.sql, 'ask', call);
    await h.sql`insert into ai_usage (day, feature, calls)
      values ((now() at time zone 'America/Los_Angeles')::date - 1, 'commentary', 300)`;
    expect(await usedToday(h.sql)).toMatchObject({
      calls: 4,
      failures: 1,
      microusd: 80,
      background: { commentary: 2, summary: 1 },
    });
  });
});
