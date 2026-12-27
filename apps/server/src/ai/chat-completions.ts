import { z } from 'zod';
import {
  type Model,
  ModelError,
  type ModelReply,
  type ModelRequest,
  parseOrNothing,
  TODAY_IS_USED_UP_MS,
} from './model.ts';

export interface Service {
  company: string;
  address: string;
  key: string;
  /** The model's name as the company writes it. */
  model: string;
  price: Model['price'];
  onlyIfUrgent: boolean;
  /** The most a reply may grow by thinking before it is written. That counts towards its length. */
  roomToThink: number;
  /** What this model needs besides the usual, such as how hard to think. */
  settings: Record<string, unknown>;
}

/**
 * Being held to a shape is not enough: a small model that does not know it is writing JSON can go on
 * adding blank space until it runs out of room. This also makes replies twice as quick.
 */
const ON_ONE_LINE = 'Reply with JSON only, on one line, without extra spaces.';

const count = z.number().default(0);
const success = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({ content: z.string().nullish(), refusal: z.string().nullish() }),
        finish_reason: z.string().nullish(),
      }),
    )
    .default([]),
  usage: z.object({ prompt_tokens: count, completion_tokens: count }).nullish(),
});

/** Most companies send one error, Cloudflare sends a list. */
const problem = z.object({ message: z.string().default('') });
const failure = z.object({ error: problem.optional(), errors: z.array(problem).default([]) });

/**
 * Many companies copied the way OpenAI takes requests, so this one file is enough for all of them.
 * What differs between them is in `providers.ts`.
 */
export function chatCompletions(service: Service): Model {
  const { company, address, key, model, price, onlyIfUrgent, roomToThink, settings } = service;
  return {
    name: `${company} ${model.replace(/^.*\//, '')}`,
    price,
    onlyIfUrgent,

    async generate(request: ModelRequest): Promise<ModelReply> {
      const { instructions, input, maxTokens, signal } = request;
      const { $schema: _, ...schema } = request.schema;
      const response = await fetch(`${address}/chat/completions`, {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: `${instructions}\n\n${ON_ONE_LINE}` },
            { role: 'user', content: input },
          ],
          max_completion_tokens: maxTokens + roomToThink,
          response_format: {
            type: 'json_schema',
            json_schema: { name: 'reply', strict: true, schema },
          },
          ...settings,
        }),
        redirect: 'error',
        signal,
      });
      if (!response.ok) throw await whyNot(response, service);

      const { choices, usage } = success.parse(await response.json());
      const [choice] = choices;
      const used = {
        inputTokens: usage?.prompt_tokens ?? 0,
        outputTokens: usage?.completion_tokens ?? 0,
      };
      if (choice?.message.refusal || choice?.finish_reason === 'content_filter') {
        throw new ModelError('refused', `${company} refused`, used);
      }
      const whole = choice?.finish_reason === 'stop';
      return { output: whole ? parseOrNothing(choice?.message.content ?? '') : undefined, ...used };
    },
  };
}

async function whyNot(response: Response, { company, key }: Service): Promise<ModelError> {
  const { data } = failure.safeParse(await response.json().catch(() => null));
  const message = data?.error?.message ?? data?.errors.map((one) => one.message).join(', ') ?? '';
  const said = message.replaceAll(key, '<key>').slice(0, 300);
  const text = `${company} answered ${response.status}: ${said}`;
  if (response.status !== 429) return new ModelError('failed', text);

  const waitMs = Number.parseFloat(response.headers.get('retry-after') ?? '') * 1000 || 0;
  const forToday = /per day|daily/i.test(message);
  return new ModelError('busy', text, {
    retryAfterMs: Math.max(waitMs, forToday ? TODAY_IS_USED_UP_MS : 0),
  });
}
