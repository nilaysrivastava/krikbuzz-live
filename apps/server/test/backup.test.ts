import { setTimeout as wait } from 'node:timers/promises';
import { expect, test, vi } from 'vitest';
import { withBackup } from '../src/ai/backup.ts';
import { type Model, ModelError, type ModelRequest } from '../src/ai/model.ts';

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
  expect((await withBackup(first, second).generate(request(true))).output).toBe('first');
  expect(second.generate).not.toHaveBeenCalled();
});

test('when a fan is waiting, a slow first model gets company, and the loser is stopped', async () => {
  const [first, second] = [model('first', 3_500), model('second', 100)];
  const started = Date.now();
  expect((await withBackup(first, second).generate(request(true))).output).toBe('second');
  expect(Date.now() - started).toBeLessThan(1_500);
  expect(first.generate.mock.calls[0]?.[0].signal.aborted).toBe(true);
});

test('the first model can still win after the second was asked', async () => {
  const [first, second] = [model('first', 1_100), model('second', 3_000)];
  expect((await withBackup(first, second).generate(request(true))).output).toBe('first');
  expect(second.generate).toHaveBeenCalledOnce();
});

test('when nobody is waiting, the first model gets more time, but not forever', async () => {
  const [first, second] = [model('first', 1_100), model('second', 10)];
  expect((await withBackup(first, second).generate(request(false))).output).toBe('first');
  expect(second.generate).not.toHaveBeenCalled();

  const both = withBackup(model('first', 60_000), second);
  expect((await both.generate(request(false))).output).toBe('second');
});

test('the second takes over at once when the first fails', async () => {
  const [first, second] = [model('first', 10, new Error('503')), model('second', 10)];
  const started = Date.now();
  expect((await withBackup(first, second).generate(request(false))).output).toBe('second');
  expect(Date.now() - started).toBeLessThan(500);
});

test('a refusal by either model is final, however the other one answers', async () => {
  const refused = new ModelError('refused', 'PROHIBITED_CONTENT');
  const never = model('second', 10);
  await expect(withBackup(model('first', 10, refused), never).generate(request(true))).rejects.toBe(
    refused,
  );
  expect(never.generate).not.toHaveBeenCalled();

  const late = withBackup(model('first', 3_000), model('second', 10, refused));
  await expect(late.generate(request(true))).rejects.toBe(refused);
});

test('if both fail, the first one says why', async () => {
  const busy = new ModelError('busy', 'Too many requests', { retryAfterMs: 5_000 });
  const both = withBackup(model('first', 10, busy), model('second', 10, new Error('503')));
  await expect(both.generate(request(false))).rejects.toBe(busy);
});

test('stops when told to, without asking anyone else', async () => {
  const [first, second] = [model('first', 3_000), model('second', 10)];
  const both = withBackup(first, second);
  await expect(both.generate(request(false, AbortSignal.timeout(50)))).rejects.toThrow();
  expect(second.generate).not.toHaveBeenCalled();
});
