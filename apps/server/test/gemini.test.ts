import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { gemini } from '../src/ai/gemini.ts';
import { ModelError } from '../src/ai/model.ts';
import { loadConfig } from '../src/config.ts';
import type { Json } from './harness.ts';

/** Stands in for Google, over real HTTP. The bodies follow Google's documentation. */
let google: Server;
let address: string;
interface Answer {
  status: number;
  body: unknown;
  delayMs?: number;
}
let answer: Answer;
/** Given before `answer`, one per request. */
let first: Answer[] = [];
let requests = 0;
let received: { url: string; headers: IncomingHttpHeaders; body: Json };

beforeAll(async () => {
  google = createServer(async (request, response) => {
    let text = '';
    for await (const chunk of request) text += chunk;
    received = { url: request.url ?? '', headers: request.headers, body: JSON.parse(text) };
    requests += 1;
    const { status, body, delayMs = 0 } = first.shift() ?? answer;
    setTimeout(() => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(typeof body === 'string' ? body : JSON.stringify(body));
    }, delayMs);
  });
  await new Promise<void>((done) => google.listen(0, '127.0.0.1', done));
  address = `http://127.0.0.1:${(google.address() as AddressInfo).port}`;
});
afterAll(() => google.close());

const KEY = 'AIza-secret-key';
const wrote = (text: string, more: object = {}) => ({
  status: 200,
  body: {
    candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP', ...more }],
    usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 8, thoughtsTokenCount: 3 },
  },
});
const ask = (signal = AbortSignal.timeout(2_000)) =>
  gemini(KEY, address).generate({
    instructions: 'Judge the message',
    input: '{"message":"hello"}',
    schema: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: { abuse: { type: 'boolean' } },
      required: ['abuse'],
    },
    maxTokens: 40,
    signal,
  });
const errorFrom = async (): Promise<ModelError> => {
  const err = await ask().catch((err) => err);
  expect(err).toBeInstanceOf(ModelError);
  return err;
};
beforeEach(() => {
  first = [];
  requests = 0;
  answer = wrote('{"abuse":false}');
});

test('gives back the JSON, and counts the thinking we pay for', async () => {
  expect(await ask()).toEqual({ output: { abuse: false }, inputTokens: 120, outputTokens: 11 });
});

test('keeps our instructions apart from what a fan wrote, and asks for a fixed shape', async () => {
  await ask();
  const { systemInstruction, contents, generationConfig, store } = received.body;
  expect(systemInstruction.parts).toEqual([{ text: 'Judge the message' }]);
  expect(contents).toEqual([{ role: 'user', parts: [{ text: '{"message":"hello"}' }] }]);
  const { mimeType, schema } = generationConfig.responseFormat.text;
  expect(mimeType).toBe('APPLICATION_JSON');
  expect(schema).toEqual({
    type: 'object',
    properties: { abuse: { type: 'boolean' } },
    required: ['abuse'],
  });
  // Thinking counts towards the length, so the limit leaves room for it.
  expect(generationConfig.maxOutputTokens).toBeGreaterThan(40);
  expect(store).toBe(false);
});

test('sends the key in a header, never in the address', async () => {
  await ask();
  expect(received.headers['x-goog-api-key']).toBe(KEY);
  expect(received.url).toBe('/v1beta/models/gemini-3.5-flash-lite:generateContent');
});

test('leaves out the model’s thoughts', async () => {
  const parts = [{ text: 'Let me see', thought: true }, { text: '{"abuse"' }, { text: ':true}' }];
  answer = wrote('', { content: { parts } });
  expect((await ask()).output).toEqual({ abuse: true });
});

test('a reply that was cut off or is not JSON counts as nothing, not as an error', async () => {
  answer = wrote('{"abuse":true}', { finishReason: 'MAX_TOKENS' });
  expect((await ask()).output).toBeUndefined();
  answer = wrote('I think it is fine');
  expect((await ask()).output).toBeUndefined();
  answer = { status: 200, body: { usageMetadata: {} } };
  expect(await ask()).toEqual({ output: undefined, inputTokens: 0, outputTokens: 0 });
});

test('says so when Google will not handle the text', async () => {
  const usageMetadata = { promptTokenCount: 120 };
  answer = {
    status: 200,
    body: { promptFeedback: { blockReason: 'PROHIBITED_CONTENT' }, usageMetadata },
  };
  expect(await errorFrom()).toMatchObject({ reason: 'refused', inputTokens: 120, outputTokens: 0 });
  answer = wrote('', { content: undefined, finishReason: 'SAFETY' });
  expect(await errorFrom()).toMatchObject({ reason: 'refused' });
  // Not about what the text says, so it must not look like abuse.
  answer = { status: 200, body: { promptFeedback: { blockReason: 'OTHER' }, usageMetadata } };
  expect((await ask()).output).toBeUndefined();
});

const tooMany = (quotaId: string, retryDelay: string) => ({
  status: 429,
  body: {
    error: {
      code: 429,
      status: 'RESOURCE_EXHAUSTED',
      message: 'You exceeded your current quota',
      details: [
        {
          '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
          violations: [{ quotaId, quotaValue: '15' }],
        },
        { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay },
      ],
    },
  },
});

test('passes on how long Google wants us to wait', async () => {
  answer = tooMany('GenerateRequestsPerMinutePerProjectPerModel-FreeTier', '37.5s');
  const perMinute = await errorFrom();
  expect(perMinute).toMatchObject({ reason: 'busy', retryAfterMs: 37_500 });
  // Ends up in the log, which is where we learn what the account is allowed.
  expect(perMinute.message).toContain('GenerateRequestsPerMinutePerProjectPerModel-FreeTier is 15');
  // The day's allowance is gone, so trying again in 20 seconds would be pointless.
  answer = tooMany('GenerateRequestsPerDayPerProjectPerModel-FreeTier', '20s');
  expect(await errorFrom()).toMatchObject({ reason: 'busy', retryAfterMs: 600_000 });
  answer = { status: 429, body: 'slow down' };
  expect(await errorFrom()).toMatchObject({ reason: 'busy', retryAfterMs: 0 });
});

test('tries once more when Google is overloaded, and only then', async () => {
  const overloaded = { status: 503, body: { error: { status: 'UNAVAILABLE', message: 'busy' } } };
  first = [overloaded];
  expect((await ask()).output).toEqual({ abuse: false });
  expect(requests).toBe(2);

  requests = 0;
  first = [overloaded, overloaded, overloaded];
  expect(await errorFrom()).toMatchObject({ reason: 'failed' });
  expect(requests).toBe(2);

  // Asking again would only use up more of the allowance.
  requests = 0;
  first = [];
  answer = tooMany('GenerateRequestsPerMinutePerProjectPerModel-FreeTier', '30s');
  await errorFrom();
  expect(requests).toBe(1);
});

test('never repeats the key in an error, because errors are logged', async () => {
  const message = `Permission denied: Consumer 'api_key:${KEY}' has been suspended.`;
  answer = { status: 403, body: { error: { code: 403, status: 'PERMISSION_DENIED', message } } };
  const err = await errorFrom();
  expect(err.reason).toBe('failed');
  expect(err.message).toContain('403 PERMISSION_DENIED');
  expect(err.message).toContain("'api_key:<key>'");
  expect(JSON.stringify(err) + err.stack).not.toContain(KEY);
});

test('stops when told to', async () => {
  answer = { ...wrote('{"abuse":false}'), delayMs: 1_000 };
  const started = Date.now();
  await expect(ask(AbortSignal.timeout(50))).rejects.toThrow();
  expect(Date.now() - started).toBeLessThan(500);
});

test('an empty key means no model, and a mangled one stops the server from starting', () => {
  const env = { DATABASE_URL: 'postgres://x', SIM_SECRET: 'x'.repeat(32) };
  expect(loadConfig(env).GEMINI_API_KEY).toBeUndefined();
  expect(loadConfig({ ...env, GEMINI_API_KEY: '' }).GEMINI_API_KEY).toBeUndefined();
  expect(loadConfig({ ...env, GEMINI_API_KEY: ` ${KEY}\n` }).GEMINI_API_KEY).toBe(KEY);
  const mangled = () => loadConfig({ ...env, GEMINI_API_KEY: 'two words' });
  expect(mangled).toThrow('GEMINI_API_KEY: does not look like a key');
  expect(mangled).not.toThrow('two words');
});
