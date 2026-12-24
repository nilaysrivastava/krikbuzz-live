import { setTimeout as wait } from 'node:timers/promises';
import type { FastifyBaseLogger } from 'fastify';
import { z } from 'zod';
import type { Sql } from '../db/client.ts';
import type { Model } from './model.ts';

export type Feature = 'commentary' | 'ask' | 'moderation' | 'summary';

/**
 * How much of the day's money must be left for each feature to keep going. Commentary uses the most
 * and matters the least, because every ball already has a line. So it stops first, and there is
 * always something left for questions and for keeping the chat clean.
 */
const STOPS_AT: Record<Feature, number> = { commentary: 0.6, summary: 0.8, ask: 1, moderation: 1 };

/** After this many failures in a row, stop calling for a while instead of making fans wait. */
const TOO_MANY_FAILURES = 4;
const REST_MS = 30_000;

export interface Job<T> {
  feature: Feature;
  instructions: string;
  input: string;
  schema: z.ZodType<T>;
  maxTokens: number;
  timeoutMs: number;
}

/**
 * The only way to the model.
 *
 * `run` never throws. It gives back the model's answer or null, and every feature has something
 * sensible to do with null. That is why the match, chat and questions keep working when the model is
 * slow, broken, too expensive or not set up at all.
 */
export class Ai {
  private readonly model: Model | null;
  private readonly sql: Sql;
  private readonly log: FastifyBaseLogger;
  private readonly dailyBudgetUsd: number;
  private failures = 0;
  private restUntil = 0;

  constructor(options: {
    model: Model | null;
    sql: Sql;
    log: FastifyBaseLogger;
    dailyBudgetUsd: number;
  }) {
    this.model = options.model;
    this.sql = options.sql;
    this.log = options.log;
    this.dailyBudgetUsd = options.dailyBudgetUsd;
  }

  get ready(): boolean {
    return this.model !== null && Date.now() >= this.restUntil;
  }

  async run<T>(job: Job<T>): Promise<T | null> {
    const { model } = this;
    if (!model || !this.ready) return null;
    const { feature, instructions, input, maxTokens, timeoutMs } = job;
    const started = Date.now();
    // If no reply comes, we may still be charged, so count the most it could have cost.
    let used = { inputTokens: (instructions.length + input.length) / 3, outputTokens: maxTokens };
    let problem: unknown = null;
    let result: T | null = null;
    try {
      if (!(await this.canAfford(feature))) return null;
      const signal = AbortSignal.timeout(timeoutMs);
      const reply = await Promise.race([
        model.generate({
          instructions,
          input,
          schema: z.toJSONSchema(job.schema) as Record<string, unknown>,
          maxTokens,
          signal,
        }),
        // In case the provider's code does not stop when told to.
        wait(timeoutMs + 100, null, { ref: false }),
      ]);
      if (!reply) throw new Error('The model did not answer in time');
      this.failures = 0;
      used = { inputTokens: reply.inputTokens, outputTokens: reply.outputTokens };
      const checked = job.schema.safeParse(reply.output);
      if (checked.success) result = checked.data;
      else problem = new Error('The reply had the wrong shape');
    } catch (err) {
      problem = err;
      this.failures += 1;
      if (this.failures >= TOO_MANY_FAILURES) {
        this.failures = 0;
        this.restUntil = Date.now() + REST_MS;
        this.log.error({ feature, restMs: REST_MS }, 'The model keeps failing, giving it a rest');
      }
    }
    const ms = Date.now() - started;
    if (problem) this.log.warn({ err: problem, feature, ms }, 'No use from the model');
    else this.log.debug({ feature, ms, ...used }, 'Model answered');
    await this.record(feature, model, used, problem !== null);
    return result;
  }

  /**
   * Checked before each call. Calls already on their way are not counted yet, so the limit can be
   * passed by the cost of a few of them, which is a fraction of a cent.
   */
  private async canAfford(feature: Feature): Promise<boolean> {
    const [today] = await this.sql<{ spent: number }[]>`
      select coalesce(sum(cost_microusd), 0)::bigint as spent
      from ai_usage where day = (now() at time zone 'utc')::date`;
    const spentUsd = (today?.spent ?? 0) / 1_000_000;
    if (spentUsd < this.dailyBudgetUsd * STOPS_AT[feature]) return true;
    this.log.debug({ feature, spentUsd }, 'Today’s budget for this is used up');
    return false;
  }

  private async record(
    feature: Feature,
    { price }: Model,
    { inputTokens, outputTokens }: { inputTokens: number; outputTokens: number },
    failed: boolean,
  ): Promise<void> {
    const input = Math.ceil(inputTokens);
    // Dollars per million tokens is the same number as millionths of a dollar per token.
    const cost = Math.ceil(input * price.input + outputTokens * price.output);
    await this.sql`
      insert into ai_usage as u
        (day, feature, calls, failures, input_tokens, output_tokens, cost_microusd)
      values
        ((now() at time zone 'utc')::date, ${feature}, 1, ${failed ? 1 : 0}, ${input},
         ${outputTokens}, ${cost})
      on conflict (day, feature) do update set
        calls = u.calls + 1,
        failures = u.failures + excluded.failures,
        input_tokens = u.input_tokens + excluded.input_tokens,
        output_tokens = u.output_tokens + excluded.output_tokens,
        cost_microusd = u.cost_microusd + excluded.cost_microusd`.catch((err) =>
      this.log.error({ err, feature }, 'Could not record what the model cost'),
    );
  }
}
