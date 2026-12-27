import { setTimeout as wait } from 'node:timers/promises';
import { afterEach, expect, test, vi } from 'vitest';
import { Shared } from '../src/shared.ts';

afterEach(() => void vi.useRealTimers());

test('a crowd that asks at once costs one piece of work', async () => {
  const shared = new Shared<string>(1_000);
  const work = vi.fn(async () => {
    await wait(20);
    return 'the match';
  });
  const answers = await Promise.all(Array.from({ length: 500 }, () => shared.get('ball 7', work)));
  expect(new Set(answers)).toEqual(new Set(['the match']));
  expect(work).toHaveBeenCalledOnce();
});

test('another key is another answer, even at the same moment', async () => {
  const shared = new Shared<number>(1_000);
  expect(await Promise.all([1, 2].map((n) => shared.get(`ball ${n}`, async () => n)))).toEqual([
    1, 2,
  ]);
});

test('an answer grows old, and old ones do not pile up', async () => {
  vi.useFakeTimers();
  const shared = new Shared<number>(1_000);
  let count = 0;
  const next = async () => ++count;
  expect(await shared.get('a', next)).toBe(1);
  vi.advanceTimersByTime(999);
  expect(await shared.get('a', next)).toBe(1);
  vi.advanceTimersByTime(1);
  expect(await shared.get('a', next)).toBe(2);
  for (let i = 0; i < 50; i++) {
    await shared.get(`ball ${i}`, next);
    vi.advanceTimersByTime(1_000);
  }
  expect((shared as unknown as { known: Map<string, unknown> }).known.size).toBeLessThanOrEqual(1);
});

test('everyone waiting hears about a failure, and the next one tries again', async () => {
  const shared = new Shared<string>(60_000);
  const fails = async () => {
    throw new Error('database is away');
  };
  const both = await Promise.allSettled([shared.get('a', fails), shared.get('a', fails)]);
  expect(both.map(({ status }) => status)).toEqual(['rejected', 'rejected']);
  expect(await shared.get('a', async () => 'back')).toBe('back');
});
