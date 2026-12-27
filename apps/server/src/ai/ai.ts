import { setTimeout as wait } from 'node:timers/promises';
import type { FastifyBaseLogger } from 'fastify';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import type { Sql } from '../db/client.ts';
import { SlidingWindow } from '../limits.ts';
import {
  type Feature,
  isBackground,
  type Pace,
  paceOf,
  recordCall,
  savedUp,
  usedToday,
} from './allowance.ts';
import { type Model, ModelError } from './model.ts';

export type { Feature };

/**
 * How much may be used before each feature stops, of the day's money and of the calls in any minute.
 * Commentary uses the most and matters the least, because every ball already has a line. So it stops
 * first, and there is always something left for questions and for keeping the chat clean.
 *
 * The day's calls are shared out in `allowance.ts`.
 */
const STOPS_AT: Record<Feature, number> = { commentary: 0.6, summary: 0.8, ask: 1, moderation: 1 };

/** After this many failures in a row, stop calling for a while instead of making fans wait. */
const TOO_MANY_FAILURES = 4;
const REST_MS = 30_000;
/** However long the provider asks us to wait, look again after this. */
const LONGEST_REST_MS = 10 * 60_000;

/** How many calls a feature may make in a minute, if nothing else is using the model. */
export const callsPerMinute = (feature: Feature, limit: number): number =>
  Math.max(1, Math.floor(limit * STOPS_AT[feature]));

export interface Job<T> {
  feature: Feature;
  instructions: string;
  input: string;
  schema: z.ZodType<T>;
  maxTokens: number;
  timeoutMs: number;
  /** Whether a fan is waiting for the reply. */
  urgent?: boolean;
  /** The answer to assume if the provider will not even handle the text. Otherwise null. */
  ifRefused?: T;
}

export interface AiLimits {
  dailyBudgetUsd: number;
  callsPerDay: number;
  callsPerMinute: number;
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
  private readonly limits: AiLimits;
  private readonly lastMinute: SlidingWindow;
  /** Kept apart, so that commentary finding no model does not switch off questions too. */
  private readonly trouble = {
    urgent: { failures: 0, restUntil: 0 },
    calm: { failures: 0, restUntil: 0 },
  };

  constructor(options: {
    model: Model | null;
    sql: Sql;
    log: FastifyBaseLogger;
    redis: Redis | null;
    limits: AiLimits;
  }) {
    this.model = options.model;
    this.sql = options.sql;
    this.log = options.log;
    this.limits = options.limits;
    this.lastMinute = new SlidingWindow({
      redis: options.redis,
      log: options.log,
      name: 'model',
      max: options.limits.callsPerMinute,
      windowMs: 60_000,
    });
  }

  /** Whether it makes sense to ask, for work a fan is waiting for or for work in the background. */
  ready(kind: 'urgent' | 'calm'): boolean {
    return this.model !== null && Date.now() >= this.trouble[kind].restUntil;
  }

  async run<T>(job: Job<T>): Promise<T | null> {
    const { model } = this;
    const { feature, instructions, input, maxTokens, timeoutMs, urgent = false } = job;
    const kind = urgent ? 'urgent' : 'calm';
    if (!model || !this.ready(kind)) return null;
    const trouble = this.trouble[kind];
    const started = Date.now();
    // If no reply comes, we may still be charged, so count the most it could have cost.
    let used = { inputTokens: (instructions.length + input.length) / 3, outputTokens: maxTokens };
    let problem: unknown = null;
    let result: T | null = null;
    let by: Pick<Model, 'name' | 'price'> = model;
    try {
      if (!(await this.canAfford(feature))) return null;
      // Shared by all servers. Nobody waits for a free place: the caller has another way.
      const most = callsPerMinute(feature, this.limits.callsPerMinute);
      if ((await this.lastMinute.take('all', most)) > 0) return null;
      const signal = AbortSignal.timeout(timeoutMs);
      const reply = await Promise.race([
        model.generate({
          instructions,
          input,
          schema: z.toJSONSchema(job.schema) as Record<string, unknown>,
          maxTokens,
          urgent,
          signal,
        }),
        // In case the provider's code does not stop when told to.
        wait(timeoutMs + 100, null, { ref: false }),
      ]);
      if (!reply) throw new Error('The model did not answer in time');
      trouble.failures = 0;
      if (reply.by) by = reply.by;
      used = { inputTokens: reply.inputTokens, outputTokens: reply.outputTokens };
      const checked = job.schema.safeParse(reply.output);
      if (checked.success) result = checked.data;
      else problem = new Error('The reply had the wrong shape');
    } catch (err) {
      problem = err;
      // An answer from the provider tells us what it cost, which is usually nothing.
      if (err instanceof ModelError) used = err;
      if (err instanceof ModelError && err.reason === 'refused') {
        // The model is fine. Counting this would let one person switch it off for everybody.
        result = job.ifRefused ?? null;
      } else if (err instanceof ModelError && err.reason === 'busy') {
        this.rest(kind, Math.min(Math.max(err.retryAfterMs, REST_MS), LONGEST_REST_MS));
      } else {
        trouble.failures += 1;
        if (trouble.failures >= TOO_MANY_FAILURES) this.rest(kind, REST_MS);
      }
    }
    const ms = Date.now() - started;
    if (problem)
      this.log.warn({ err: problem, feature, ms, model: by.name }, 'No use from the model');
    else this.log.debug({ feature, ms, model: by.name, ...used }, 'Model answered');
    await this.record(feature, by.price, used, problem !== null);
    return result;
  }

  private rest(kind: 'urgent' | 'calm', restMs: number): void {
    // Changed in place, because calls still on their way hold on to it.
    Object.assign(this.trouble[kind], { failures: 0, restUntil: Date.now() + restMs });
    this.log.error({ kind, restMs }, 'Leaving the model alone for a while');
  }

  /** What commentary can afford right now. */
  async pace(): Promise<Pace> {
    return paceOf(await usedToday(this.sql), this.limits.callsPerDay);
  }

  /**
   * Checked before each call. Calls already on their way are not counted yet, so a limit can be
   * passed by a few of them, which cost a fraction of a cent.
   */
  private async canAfford(feature: Feature): Promise<boolean> {
    const { callsPerDay, dailyBudgetUsd } = this.limits;
    const used = await usedToday(this.sql);
    const calls = isBackground(feature)
      ? savedUp(feature, used, callsPerDay)
      : callsPerDay - used.calls;
    const money = STOPS_AT[feature] * dailyBudgetUsd - used.microusd / 1_000_000;
    if (calls >= 1 && money > 0) return true;
    this.log.debug({ feature, calls, money }, 'Nothing left for this right now');
    return false;
  }

  private async record(
    feature: Feature,
    price: Model['price'],
    { inputTokens, outputTokens }: { inputTokens: number; outputTokens: number },
    failed: boolean,
  ): Promise<void> {
    const input = Math.ceil(inputTokens);
    // Dollars per million tokens is the same number as millionths of a dollar per token.
    const microusd = Math.ceil(input * price.input + outputTokens * price.output);
    await recordCall(this.sql, feature, {
      failed,
      inputTokens: input,
      outputTokens,
      microusd,
    }).catch((err) => this.log.error({ err, feature }, 'Could not record what the model cost'));
  }
}
