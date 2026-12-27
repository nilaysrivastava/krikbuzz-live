import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const key = z
  .string()
  .trim()
  .regex(/^[\w.-]*$/, 'does not look like a key')
  .transform((key) => key || undefined)
  .optional();

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(0).max(65535).default(3000),
  LOG_LEVEL: z.enum(['silent', 'error', 'warn', 'info', 'debug']).default('info'),
  DATABASE_URL: z.string().startsWith('postgres'),
  /** Needed only when running more than one server. */
  REDIS_URL: z.string().startsWith('redis').optional(),
  /** Seeds every ball. Anyone who knows it can predict the match, so it must stay private. */
  SIM_SECRET: z.string().min(32),
  /** The brief asks for a ball at least every 3 seconds, so this may never be set higher. */
  BALL_INTERVAL_MS: z.coerce.number().int().min(10).max(3000).default(2500),
  /**
   * Keys for the language models. The app works with any of them, or with none: then every AI feature
   * uses its version written in code. Compose passes the missing ones as ''.
   */
  GEMINI_API_KEY: key,
  GROQ_API_KEY: key,
  CLOUDFLARE_API_TOKEN: key,
  /** Part of the address we call, so it may hold nothing but its 32 letters and digits. */
  CLOUDFLARE_ACCOUNT_ID: key.pipe(
    z
      .string()
      .regex(/^[0-9a-f]{32}$/, 'does not look like an account ID')
      .optional(),
  ),
  /** The most to spend on the language model in a day, in US dollars. */
  AI_DAILY_BUDGET_USD: z.coerce.number().positive().max(50).default(1),
  /**
   * What we count on for free in a day: 500 requests to each of Google's two models, and about 900 to
   * Cloudflare's, which takes over when those are gone. Some calls ask two models, so this stays well
   * below the sum. Groq is not counted. It is kept for fans who are waiting.
   */
  AI_CALLS_PER_DAY: z.coerce.number().int().min(1).default(1_500),
  /** The free tier allows 15. Staying below it means Google never has to refuse us. */
  AI_CALLS_PER_MINUTE: z.coerce.number().int().min(1).default(13),
  /** The commit this was built from. Shown on the page about how the app works. */
  RELEASE: z.string().max(40).default('local'),
  /** The built web app. If it is missing, the server runs as an API only. */
  WEB_FOLDER: z.string().default(fileURLToPath(new URL('../../web/dist', import.meta.url))),
  /** How many reverse proxies sit in front of the app. Wrong values let clients fake their IP. */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  ADMIN_EMAIL: z.email().optional(),
  ADMIN_PASSWORD: z.string().min(8).optional(),
  FAN_EMAIL: z.email().optional(),
  FAN_PASSWORD: z.string().min(8).optional(),
});

export type Config = z.infer<typeof schema>;

/** Marks the secret in scripts/dev.ts, which is public. */
const DEV_MARKER = 'not-for-production';

/** Reads settings once at startup, and refuses to start if any are missing or wrong. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    // Names and reasons only. The values could be secrets.
    const problems = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid configuration:\n${problems.join('\n')}`);
  }
  const { CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: account } = parsed.data;
  if (Boolean(token) !== Boolean(account)) {
    throw new Error('CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID only work together.');
  }
  if (parsed.data.NODE_ENV === 'production' && parsed.data.SIM_SECRET.includes(DEV_MARKER)) {
    throw new Error('SIM_SECRET is the public development value. Generate a private one.');
  }
  return parsed.data;
}
