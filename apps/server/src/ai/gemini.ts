import { setTimeout as wait } from 'node:timers/promises';
import { z } from 'zod';
import { type Model, ModelError, type ModelReply, type ModelRequest } from './model.ts';

/** Google's small, quick model. Made for many short requests, and on the free tier. */
const NAME = 'gemini-3.5-flash-lite';
const GOOGLE = 'https://generativelanguage.googleapis.com';

/** The model may think a little before it writes, and that counts towards the length of its reply. */
const ROOM_TO_THINK = 200;

/** Google is short of room for a moment. The next try usually gets through. */
const OVERLOADED = 503;
const RETRY_AFTER_MS = 300;

/** Google would not read the text, or would not repeat it, because of what it says. */
const HARMFUL = new Set(['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST']);

const count = z.number().default(0);
const success = z.object({
  candidates: z
    .array(
      z.object({
        content: z
          .object({
            parts: z
              .array(
                z.object({ text: z.string().default(''), thought: z.boolean().default(false) }),
              )
              .default([]),
          })
          .default({ parts: [] }),
        finishReason: z.string().default(''),
      }),
    )
    .default([]),
  promptFeedback: z.object({ blockReason: z.string().default('') }).default({ blockReason: '' }),
  usageMetadata: z.object({
    promptTokenCount: count,
    candidatesTokenCount: count,
    thoughtsTokenCount: count,
  }),
});

const failure = z.object({
  error: z.object({
    status: z.string().default(''),
    message: z.string().default(''),
    details: z
      .array(
        z.object({
          /** Such as "37s" or "1.5s". */
          retryDelay: z.string().optional(),
          violations: z
            .array(
              z.object({ quotaId: z.string().default(''), quotaValue: z.string().default('') }),
            )
            .default([]),
        }),
      )
      .default([]),
  }),
});

/** Everything that is particular to Google. No other file knows which model we use. */
export function gemini(apiKey: string, address = GOOGLE): Model {
  return {
    name: NAME,
    price: { input: 0.3, output: 2.5 },

    async generate(request: ModelRequest): Promise<ModelReply> {
      const { instructions, input, maxTokens, signal } = request;
      const { $schema: _, ...schema } = request.schema;
      const send = () =>
        fetch(`${address}/v1beta/models/${NAME}:generateContent`, {
          method: 'POST',
          // In a header, because addresses end up in logs.
          headers: { 'x-goog-api-key': apiKey, 'content-type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: instructions }] },
            contents: [{ role: 'user', parts: [{ text: input }] }],
            generationConfig: {
              maxOutputTokens: maxTokens + ROOM_TO_THINK,
              thinkingConfig: { thinkingLevel: 'MINIMAL' },
              responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema } },
            },
            store: false,
          }),
          redirect: 'error',
          signal,
        });
      let response = await send();
      if (response.status === OVERLOADED) {
        await response.body?.cancel();
        await wait(RETRY_AFTER_MS, null, { signal });
        response = await send();
      }
      if (!response.ok) throw await whyNot(response, apiKey);

      const { candidates, promptFeedback, usageMetadata } = success.parse(await response.json());
      const [candidate] = candidates;
      const used = {
        inputTokens: usageMetadata.promptTokenCount,
        outputTokens: usageMetadata.candidatesTokenCount + usageMetadata.thoughtsTokenCount,
      };
      const ending = promptFeedback.blockReason || candidate?.finishReason || 'NOTHING';
      if (HARMFUL.has(ending)) throw new ModelError('refused', `Google refused: ${ending}`, used);
      const text = (candidate?.content.parts ?? [])
        .filter(({ thought }) => !thought)
        .map((part) => part.text)
        .join('');
      return { output: ending === 'STOP' ? parse(text) : undefined, ...used };
    },
  };
}

/** Undefined if it is not JSON, which then fails the caller's own check. */
function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

async function whyNot(response: Response, apiKey: string): Promise<ModelError> {
  const { data } = failure.safeParse(await response.json().catch(() => null));
  const { status = '', message = '', details = [] } = data?.error ?? {};
  // Some of Google's messages repeat the key.
  const said = message.replaceAll(apiKey, '<key>').slice(0, 300);
  const text = `Google answered ${response.status} ${status}: ${said}`;
  if (response.status !== 429) return new ModelError('failed', text);

  const limits = details.flatMap(({ violations }) => violations);
  const forToday = limits.some(({ quotaId }) => /PerDay/i.test(quotaId));
  // Google shows an account's limits only to its owner, so the log is where we learn them.
  const which = limits.map(({ quotaId, quotaValue }) => `${quotaId} is ${quotaValue}`).join(', ');
  const delays = details.map(({ retryDelay = '' }) => Number.parseFloat(retryDelay) * 1000);
  const waitMs = Math.max(0, ...delays.filter(Number.isFinite));
  // The day's allowance does not come back in a few seconds, whatever the suggested delay.
  return new ModelError('busy', which ? `Google's limit ${which}` : text, {
    retryAfterMs: forToday ? 10 * 60_000 : waitMs,
  });
}
