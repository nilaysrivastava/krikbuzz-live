import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { chatCompletions } from '../src/ai/chat-completions.ts';
import { ModelError } from '../src/ai/model.ts';
import { modelsFrom } from '../src/ai/providers.ts';
import { loadConfig } from '../src/config.ts';
import type { Json } from './harness.ts';

/** Stands in for Groq or Cloudflare, over real HTTP. The bodies follow their documentation. */
let company: Server;
let address: string;
let answer: {
  status: number;
  body: unknown;
  headers?: Record<string, string>;
  delayMs?: number;
};
let received: { url: string; headers: IncomingHttpHeaders; body: Json };

beforeAll(async () => {
  company = createServer(async (request, response) => {
    let text = '';
    for await (const chunk of request) text += chunk;
    received = { url: request.url ?? '', headers: request.headers, body: JSON.parse(text) };
    const { status, body, headers = {}, delayMs = 0 } = answer;
    setTimeout(() => {
      response.writeHead(status, { 'content-type': 'application/json', ...headers });
      response.end(typeof body === 'string' ? body : JSON.stringify(body));
    }, delayMs);
  });
  await new Promise<void>((done) => company.listen(0, '127.0.0.1', done));
  address = `http://127.0.0.1:${(company.address() as AddressInfo).port}/v1`;
});
afterAll(() => company.close());

const KEY = 'gsk_secret-key';
const wrote = (content: string | null, more: object = {}, message: object = {}) => ({
  status: 200,
  body: {
    id: 'chatcmpl-1',
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content, ...message },
        finish_reason: 'stop',
        ...more,
      },
    ],
    usage: { prompt_tokens: 120, completion_tokens: 11, total_tokens: 131 },
  },
});
const ask = (signal = AbortSignal.timeout(2_000)) =>
  chatCompletions({
    company: 'Groq',
    address,
    key: KEY,
    model: 'openai/gpt-oss-120b',
    price: { input: 1, output: 1 },
    onlyIfUrgent: true,
    roomToThink: 600,
    settings: { reasoning_effort: 'low' },
  }).generate({
    instructions: 'Judge the message',
    input: '{"message":"hello"}',
    schema: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: { abuse: { type: 'boolean' } },
      required: ['abuse'],
      additionalProperties: false,
    },
    maxTokens: 40,
    urgent: true,
    signal,
  });
const errorFrom = async (): Promise<ModelError> => {
  const err = await ask().catch((err) => err);
  expect(err).toBeInstanceOf(ModelError);
  return err;
};
beforeEach(() => {
  answer = wrote('{"abuse":false}');
});

test('gives back the JSON and what it used', async () => {
  expect(await ask()).toEqual({ output: { abuse: false }, inputTokens: 120, outputTokens: 11 });
});

test('keeps our instructions apart from what a fan wrote, and asks for a fixed shape', async () => {
  await ask();
  expect(received.url).toBe('/v1/chat/completions');
  expect(received.body).toEqual({
    model: 'openai/gpt-oss-120b',
    messages: [
      {
        role: 'system',
        content: 'Judge the message\n\nReply with JSON only, on one line, without extra spaces.',
      },
      { role: 'user', content: '{"message":"hello"}' },
    ],
    // Thinking counts towards the length, so the limit leaves room for it.
    max_completion_tokens: 640,
    response_format: {
      type: 'json_schema',
      json_schema: {
        name: 'reply',
        strict: true,
        schema: {
          type: 'object',
          properties: { abuse: { type: 'boolean' } },
          required: ['abuse'],
          additionalProperties: false,
        },
      },
    },
    reasoning_effort: 'low',
  });
});

test('sends the key in a header, never in the address or the text', async () => {
  await ask();
  expect(received.headers.authorization).toBe(`Bearer ${KEY}`);
  expect(received.url + JSON.stringify(received.body)).not.toContain(KEY);
});

test('a reply that was cut off or is not JSON counts as nothing, not as an error', async () => {
  const nothing = { output: undefined, inputTokens: 120, outputTokens: 11 };
  answer = wrote('{"abuse":true}', { finish_reason: 'length' });
  expect(await ask()).toEqual(nothing);
  answer = wrote('I think it is fine');
  expect(await ask()).toEqual(nothing);
  answer = wrote(null);
  expect(await ask()).toEqual(nothing);
  answer = { status: 200, body: {} };
  expect(await ask()).toEqual({ output: undefined, inputTokens: 0, outputTokens: 0 });
});

test('says so when the text itself is the problem', async () => {
  answer = wrote(null, { finish_reason: 'content_filter' });
  expect(await errorFrom()).toMatchObject({ reason: 'refused', inputTokens: 120 });
  answer = wrote(null, {}, { refusal: 'I cannot help with that' });
  expect(await errorFrom()).toMatchObject({ reason: 'refused' });
});

const groqSays = (message: string) => ({
  error: { message, type: 'requests', code: 'rate_limit_exceeded' },
});

test('waits as long as Groq asks, and longer when the day is used up', async () => {
  answer = {
    status: 429,
    headers: { 'retry-after': '7' },
    body: groqSays('Rate limit reached on requests per minute (RPM): Limit 10, Used 10.'),
  };
  expect(await errorFrom()).toMatchObject({ reason: 'busy', retryAfterMs: 7_000 });
  const today = groqSays('Rate limit reached on requests per day (RPD): Limit 100, Used 100.');
  answer = { status: 429, headers: { 'retry-after': '864' }, body: today };
  expect(await errorFrom()).toMatchObject({ reason: 'busy', retryAfterMs: 864_000 });
  answer = { status: 429, headers: { 'retry-after': '2' }, body: today };
  expect(await errorFrom()).toMatchObject({ reason: 'busy', retryAfterMs: 600_000 });
});

test('understands Cloudflare, which sends a list of errors and no waiting time', async () => {
  const cloudflareSays = (code: number, message: string) => ({
    status: 429,
    body: { success: false, result: {}, messages: [], errors: [{ code, message }] },
  });
  answer = cloudflareSays(3036, 'You have used up your daily free allocation of 10,000 neurons.');
  const empty = await errorFrom();
  expect(empty).toMatchObject({ reason: 'busy', retryAfterMs: 600_000 });
  expect(empty.message).toContain('daily free allocation of 10,000 neurons');
  answer = cloudflareSays(3040, 'Capacity temporarily exceeded, please try again.');
  expect(await errorFrom()).toMatchObject({ reason: 'busy', retryAfterMs: 0 });
});

test('a page instead of JSON, or an odd waiting time, is still an ordinary error', async () => {
  answer = { status: 502, body: '<html>Bad gateway</html>' };
  expect(await errorFrom()).toMatchObject({ reason: 'failed', message: 'Groq answered 502: ' });
  answer = { status: 429, headers: { 'retry-after': 'soon' }, body: 'slow down' };
  expect(await errorFrom()).toMatchObject({ reason: 'busy', retryAfterMs: 0 });
});

test('never repeats the key in an error, because errors are logged', async () => {
  answer = { status: 401, body: { error: { message: `Invalid API Key: ${KEY}` } } };
  const err = await errorFrom();
  expect(err).toMatchObject({
    reason: 'failed',
    message: 'Groq answered 401: Invalid API Key: <key>',
  });
  expect(JSON.stringify(err) + err.stack).not.toContain(KEY);
});

test('stops when told to', async () => {
  answer = { ...wrote('{"abuse":false}'), delayMs: 1_000 };
  const started = Date.now();
  await expect(ask(AbortSignal.timeout(50))).rejects.toThrow();
  expect(Date.now() - started).toBeLessThan(500);
});

const env = { DATABASE_URL: 'postgres://x', SIM_SECRET: 'x'.repeat(32) };
const ACCOUNT = '0123456789abcdef0123456789abcdef';

test('asks Google first and the spares after it, but only those we have a key for', () => {
  const names = (keys: object) =>
    modelsFrom(loadConfig({ ...env, ...keys })).map(({ name }) => name);
  const google = ['Google gemini-3.5-flash-lite', 'Google gemini-3.1-flash-lite'];
  const groq = ['Groq gpt-oss-120b', 'Groq gpt-oss-20b'];
  const cloudflare = { CLOUDFLARE_API_TOKEN: 'token', CLOUDFLARE_ACCOUNT_ID: ACCOUNT };
  expect(names({})).toEqual([]);
  expect(names({ GEMINI_API_KEY: 'a', GROQ_API_KEY: '', CLOUDFLARE_API_TOKEN: '' })).toEqual(
    google,
  );
  expect(names({ GROQ_API_KEY: 'b' })).toEqual(groq);
  const all = { GROQ_API_KEY: 'b', GEMINI_API_KEY: 'a', ...cloudflare };
  expect(names(all)).toEqual([...google, ...groq, 'Cloudflare gemma-4-26b-a4b-it']);
  // Groq gives us few calls, so commentary must not use them up.
  const kept = modelsFrom(loadConfig({ ...env, ...all })).filter((model) => model.onlyIfUrgent);
  expect(kept.map(({ name }) => name)).toEqual(groq);
});

test('a mangled or half-finished Cloudflare setting stops the server from starting', () => {
  const start = (keys: object) => () => loadConfig({ ...env, ...keys });
  expect(start({ CLOUDFLARE_API_TOKEN: 'token' })).toThrow('only work together');
  expect(start({ CLOUDFLARE_ACCOUNT_ID: ACCOUNT })).toThrow('only work together');
  // It becomes part of an address, so it must not be able to point somewhere else.
  for (const id of ['../../evil', `${ACCOUNT}0`, 'abc', 'x'.repeat(32)]) {
    expect(start({ CLOUDFLARE_API_TOKEN: 'token', CLOUDFLARE_ACCOUNT_ID: id })).toThrow(
      'CLOUDFLARE_ACCOUNT_ID: does not look like',
    );
  }
  expect(start({ CLOUDFLARE_API_TOKEN: '', CLOUDFLARE_ACCOUNT_ID: '' })).not.toThrow();
});
