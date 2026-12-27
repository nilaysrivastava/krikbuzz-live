import type { Config } from '../config.ts';
import { chatCompletions } from './chat-completions.ts';
import { gemini } from './gemini.ts';
import type { Model } from './model.ts';

type Keys = Pick<
  Config,
  'GEMINI_API_KEY' | 'CLOUDFLARE_API_TOKEN' | 'CLOUDFLARE_ACCOUNT_ID' | 'GROQ_API_KEY'
>;

/**
 * Every model we have a key for, in the order we ask them. Three companies, so that no single one
 * can take the AI away from us, by an outage or by a limit.
 *
 * What they give away for free in a day, on 27 Dec 2026, and what they are good at:
 * - Google: 500 calls to each model. The best at everything we ask.
 * - Groq: 100 calls to each model. Answers in under half a second, so it is kept for fans who wait.
 *   A third of its commentary failed our checks.
 * - Cloudflare: 10,000 of its own units, which is about 900 calls for commentary. Nine lines in ten
 *   passed, but it takes three or four seconds for them.
 */
export function modelsFrom(keys: Keys): Model[] {
  const models: Model[] = [];
  if (keys.GEMINI_API_KEY) {
    models.push(
      gemini(keys.GEMINI_API_KEY, 'gemini-3.5-flash-lite'),
      gemini(keys.GEMINI_API_KEY, 'gemini-3.1-flash-lite'),
    );
  }
  if (keys.GROQ_API_KEY) {
    models.push(
      groq(keys.GROQ_API_KEY, 'openai/gpt-oss-120b'),
      groq(keys.GROQ_API_KEY, 'openai/gpt-oss-20b'),
    );
  }
  if (keys.CLOUDFLARE_API_TOKEN && keys.CLOUDFLARE_ACCOUNT_ID) {
    models.push(cloudflare(keys.CLOUDFLARE_API_TOKEN, keys.CLOUDFLARE_ACCOUNT_ID));
  }
  return models;
}

export const cloudflare = (key: string, accountId: string): Model =>
  chatCompletions({
    company: 'Cloudflare',
    address: `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/v1`,
    key,
    model: '@cf/google/gemma-4-26b-a4b-it',
    price: { input: 0.1, output: 0.3 },
    onlyIfUrgent: false,
    roomToThink: 0,
    settings: { chat_template_kwargs: { enable_thinking: false } },
  });

const GROQ_PRICES = {
  'openai/gpt-oss-120b': { input: 0.33, output: 0.71 },
  'openai/gpt-oss-20b': { input: 0.17, output: 0.36 },
};

export const groq = (key: string, model: keyof typeof GROQ_PRICES): Model =>
  chatCompletions({
    company: 'Groq',
    address: 'https://api.groq.com/openai/v1',
    key,
    model,
    price: GROQ_PRICES[model],
    onlyIfUrgent: true,
    // These always think. We only ask them to keep it short.
    roomToThink: 600,
    settings: { reasoning_effort: 'low' },
  });
