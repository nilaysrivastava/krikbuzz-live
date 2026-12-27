import { setTimeout as wait } from 'node:timers/promises';
import { afterEach, expect, test, vi } from 'vitest';
import { Backups } from '../src/ai/backup.ts';
import { type Model, ModelError, type ModelRequest } from '../src/ai/model.ts';
import { loadConfig } from '../src/config.ts';
import { createLogger } from '../src/log.ts';

const log = createLogger(
  loadConfig({ DATABASE_URL: 'postgres://x', SIM_SECRET: 'x'.repeat(32), LOG_LEVEL: 'silent' }),
);
const team = (...models: [Model, ...Model[]]) => new Backups(models, log);

const reply = (from: string) => ({ output: from, inputTokens: 1, outputTokens: 1 });
/** Answers with its own name after a while, or fails. Stops when told to. */
const model = (name: string, ms: number, error?: Error) => {
  const generate = vi.fn<Model['generate']>(async ({ signal }) => {
    await wait(ms, null, { signal });
    if (error) throw error;
    return reply(name);
  });
  return { name, price: { input: 1, output: 1 }, generate };
};
const request = (urgent: boolean, signal = AbortSignal.timeout(4_000)): ModelRequest => ({
  instructions: '',
  input: '{}',
  schema: {},
  maxTokens: 10,
  urgent,
  signal,
});

test('a quick first model answers alone', async () => {
  const [first, second] = [model('first', 20), model('second', 20)];
  expect((await team(first, second).generate(request(true))).output).toBe('first');
  expect(second.generate).not.toHaveBeenCalled();
});

test('when a fan is waiting, a slow first model gets company, and the loser is stopped', async () => {
  const [first, second] = [model('first', 3_500), model('second', 100)];
  const started = Date.now();
  expect((await team(first, second).generate(request(true))).output).toBe('second');
  expect(Date.now() - started).toBeLessThan(1_500);
  expect(first.generate.mock.calls[0]?.[0].signal.aborted).toBe(true);
});

test('the first model can still win after the second was asked', async () => {
  const [first, second] = [model('first', 1_100), model('second', 3_000)];
  expect((await team(first, second).generate(request(true))).output).toBe('first');
  expect(second.generate).toHaveBeenCalledOnce();
});

test('when nobody is waiting, the first model gets more time, but not forever', async () => {
  const [first, second] = [model('first', 1_100), model('second', 10)];
  expect((await team(first, second).generate(request(false))).output).toBe('first');
  expect(second.generate).not.toHaveBeenCalled();

  const both = team(model('first', 60_000), second);
  expect((await both.generate(request(false))).output).toBe('second');
});

test('the second takes over at once when the first fails', async () => {
  const [first, second] = [model('first', 10, new Error('503')), model('second', 10)];
  const started = Date.now();
  expect((await team(first, second).generate(request(false))).output).toBe('second');
  expect(Date.now() - started).toBeLessThan(500);
});

test('a refusal by either model is final, however the other one answers', async () => {
  const refused = new ModelError('refused', 'PROHIBITED_CONTENT');
  const never = model('second', 10);
  await expect(team(model('first', 10, refused), never).generate(request(true))).rejects.toBe(
    refused,
  );
  expect(never.generate).not.toHaveBeenCalled();

  const late = team(model('first', 3_000), model('second', 10, refused));
  await expect(late.generate(request(true))).rejects.toBe(refused);
});

test('if both fail, we hear about the one that can be asked again soonest', async () => {
  const busy = (retryAfterMs: number) => new ModelError('busy', 'Too many', { retryAfterMs });
  const fault = new Error('503');
  const why = (one: Error, two: Error) =>
    team(model('first', 10, one), model('second', 10, two))
      .generate(request(false))
      .catch((err: unknown) => err);
  const [long, short] = [busy(600_000), busy(5_000)];
  expect(await why(long, fault)).toBe(fault);
  expect(await why(fault, long)).toBe(fault);
  for (const err of [await why(long, short), await why(short, long)]) {
    expect(err).toMatchObject({ reason: 'busy' });
    expect((err as ModelError).retryAfterMs).toBeGreaterThan(4_000);
    expect((err as ModelError).retryAfterMs).toBeLessThanOrEqual(5_000);
  }
});

test('a first model without calls is left alone until it said to come back', async () => {
  const none = new ModelError('busy', 'No calls left', { retryAfterMs: 300 });
  const [first, second] = [model('first', 10, none), model('second', 10)];
  const both = team(first, second);
  for (let i = 0; i < 3; i++) {
    expect((await both.generate(request(true))).output).toBe('second');
  }
  expect(first.generate).toHaveBeenCalledOnce();
  await wait(320);
  await both.generate(request(true));
  expect(first.generate).toHaveBeenCalledTimes(2);
});

test('a first model that merely failed is asked again at once', async () => {
  const [first, second] = [model('first', 10, new Error('503')), model('second', 10)];
  const both = team(first, second);
  for (let i = 0; i < 2; i++) await both.generate(request(true));
  expect(first.generate).toHaveBeenCalledTimes(2);
});

test('stops when told to, without asking anyone else', async () => {
  const [first, second] = [model('first', 3_000), model('second', 10)];
  const both = team(first, second);
  await expect(both.generate(request(false, AbortSignal.timeout(50)))).rejects.toThrow();
  expect(second.generate).not.toHaveBeenCalled();
});

const none = (retryAfterMs: number) => new ModelError('busy', 'No calls left', { retryAfterMs });
const busyUntilLater = none(600_000);

test('goes down the list until someone answers, and says who it was', async () => {
  const [a, b, c, d] = [
    model('a', 10, busyUntilLater),
    model('b', 10, new Error('503')),
    model('c', 10, new Error('401')),
    model('d', 10),
  ];
  const started = Date.now();
  const answer = await team(a, b, c, d).generate(request(true));
  expect(answer).toMatchObject({ output: 'd', by: { name: 'd' } });
  // Failing is quick, so nobody has to wait for a head start to run out.
  expect(Date.now() - started).toBeLessThan(500);
});

test('when the first two companies hang, the third still answers a waiting fan in time', async () => {
  const [a, b, c] = [model('a', 60_000), model('b', 60_000), model('c', 50)];
  const started = Date.now();
  expect((await team(a, b, c).generate(request(true))).output).toBe('c');
  expect(Date.now() - started).toBeLessThan(2_300);
  expect(a.generate.mock.calls[0]?.[0].signal.aborted).toBe(true);
  expect(b.generate.mock.calls[0]?.[0].signal.aborted).toBe(true);
});

test('a slow first model still wins if everyone after it fails', async () => {
  const [a, b, c] = [
    model('a', 1_200),
    model('b', 10, new Error('503')),
    model('c', 10, busyUntilLater),
  ];
  expect((await team(a, b, c).generate(request(true))).output).toBe('a');
});

test('a refusal counts even when it comes from a spare', async () => {
  const refused = new ModelError('refused', 'content_filter');
  const last = model('c', 10);
  const all = team(model('a', 10, new Error('503')), model('b', 10, refused), last);
  await expect(all.generate(request(true))).rejects.toBe(refused);
  expect(last.generate).not.toHaveBeenCalled();
});

afterEach(() => void vi.useRealTimers());

test('a model that keeps failing gets a minute of rest, then one more chance', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const broken = model('a', 1, new Error('503'));
  const both = team(broken, model('b', 1));
  for (let i = 0; i < 6; i++) await both.generate(request(true));
  expect(broken.generate).toHaveBeenCalledTimes(3);
  expect(both.standings()).toEqual([
    { name: 'a', onlyIfUrgent: false, resting: true, answered: 0 },
    { name: 'b', onlyIfUrgent: false, resting: false, answered: 6 },
  ]);
  vi.setSystemTime(Date.now() + 60_001);
  expect(both.standings()[0]?.resting).toBe(false);
  // Still broken, so one try is enough to send it back.
  for (let i = 0; i < 3; i++) await both.generate(request(true));
  expect(broken.generate).toHaveBeenCalledTimes(4);
});

test('one good answer clears the record', async () => {
  const shaky = model('a', 1);
  const fails = () => shaky.generate.mockRejectedValueOnce(new Error('503'));
  const both = team(shaky, model('b', 1));
  for (let i = 0; i < 4; i++) {
    fails();
    await both.generate(request(true));
    fails();
    await both.generate(request(true));
    expect((await both.generate(request(true))).output).toBe('a');
  }
  expect(both.standings()[0]?.resting).toBe(false);
});

test('a model that hangs is rested too, so an outage does not slow down every call', async () => {
  const [hangs, quick] = [model('a', 60_000), model('b', 1)];
  const both = team(hangs, quick);
  for (let i = 0; i < 3; i++) await both.generate(request(true));
  const started = Date.now();
  await both.generate(request(true));
  expect(Date.now() - started).toBeLessThan(500);
  expect(hangs.generate).toHaveBeenCalledTimes(3);
});

test('a model that is late but answers after all is not rested', async () => {
  const both = team(model('a', 1_000), model('b', 60_000));
  for (let i = 0; i < 4; i++) expect((await both.generate(request(true))).output).toBe('a');
  expect(both.standings()[0]).toMatchObject({ resting: false, answered: 4 });
});

test('losing a close race is not held against a model', async () => {
  // Asked last and stopped at once, because the first one answered a moment later.
  const [first, second] = [model('a', 950), model('b', 60_000)];
  const both = team(first, second);
  for (let i = 0; i < 3; i++) await both.generate(request(true));
  expect(second.generate).toHaveBeenCalledTimes(3);
  expect(both.standings()[1]?.resting).toBe(false);
});

test('when every model is resting, nobody is asked, and we hear when to come back', async () => {
  const [a, b] = [model('a', 1, none(600_000)), model('b', 1, none(5_000))];
  const both = team(a, b);
  await both.generate(request(true)).catch(() => {});
  const err = await both.generate(request(true)).catch((err: unknown) => err);
  expect(err).toMatchObject({ reason: 'busy' });
  expect((err as ModelError).retryAfterMs).toBeGreaterThan(4_000);
  expect((err as ModelError).retryAfterMs).toBeLessThanOrEqual(5_000);
  expect(a.generate).toHaveBeenCalledOnce();
  expect(b.generate).toHaveBeenCalledOnce();
});

test('a spare with few calls is kept for fans who are waiting', async () => {
  const down = () => model('main', 1, new Error('503'));
  const quick = { ...model('quick', 1), onlyIfUrgent: true };
  const plenty = model('plenty', 1);
  const all = team(down(), quick, plenty);
  expect((await all.generate(request(true))).output).toBe('quick');
  expect((await all.generate(request(false))).output).toBe('plenty');
  expect(all.standings().map(({ onlyIfUrgent }) => onlyIfUrgent)).toEqual([false, true, false]);
  expect(quick.generate).toHaveBeenCalledOnce();
  // Without anyone else, it is better than nothing.
  expect((await team(quick).generate(request(false))).output).toBe('quick');
});

test('background work hears when its own models are back, not the one kept for fans', async () => {
  const quick = { ...model('quick', 1), onlyIfUrgent: true };
  const all = team(model('main', 1, none(400_000)), quick, model('plenty', 1, none(200_000)));
  const err = await all.generate(request(false)).catch((err: unknown) => err);
  expect(err).toMatchObject({ reason: 'busy' });
  expect((err as ModelError).retryAfterMs).toBeGreaterThan(190_000);
  expect((err as ModelError).retryAfterMs).toBeLessThanOrEqual(200_000);
  expect((await all.generate(request(true))).output).toBe('quick');
});

test('no provider can send itself away for more than an hour', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const both = team(model('a', 1, none(30 * 24 * 60 * 60_000)), model('b', 1));
  await both.generate(request(true));
  vi.setSystemTime(Date.now() + 60 * 60_000 + 1);
  expect(both.standings()[0]?.resting).toBe(false);
});
