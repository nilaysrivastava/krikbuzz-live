import type { Sql } from '../db/client.ts';

export type Feature = 'commentary' | 'ask' | 'moderation' | 'summary';
/** Work nobody asked for. Fans would not notice if it stopped, so it must never use everything. */
export type Background = 'commentary' | 'summary';

/** The day starts when Google's daily allowance does, so that our count matches theirs. */
const DAY_STARTS_IN = 'America/Los_Angeles';

/** The part of the day's calls that each kind of background work may have. */
const SHARE: Record<Background, number> = { commentary: 0.6, summary: 0.2 };
/** This much of a share is there when the day starts. The rest is earned evenly through the day. */
const HEAD_START = 0.2;
/** Background work leaves the end of the day's calls alone, whoever used the others. */
const BACKGROUND_STOPS_AT = 0.9;
/** With this much of its share saved up, commentary can afford a line for every ball. */
const PLENTY = 0.15;

export interface UsedToday {
  /** How much of the day has passed, from 0 to 1. */
  dayPart: number;
  calls: number;
  failures: number;
  microusd: number;
  /** Calls made by each kind of background work. */
  background: Record<Background, number>;
}

export const isBackground = (feature: Feature): feature is Background => feature in SHARE;

/** What every server together has used since the day began. */
export async function usedToday(sql: Sql): Promise<UsedToday> {
  const [row] = await sql<(Omit<UsedToday, 'background'> & Record<Background, number>)[]>`
    with clock as (select now() at time zone ${DAY_STARTS_IN}::text as local)
    select (extract(epoch from local - date_trunc('day', local)) / 86400)::float8 as day_part,
           coalesce(sum(calls), 0)::int as calls,
           coalesce(sum(failures), 0)::int as failures,
           coalesce(sum(cost_microusd), 0)::float8 as microusd,
           coalesce(sum(calls) filter (where feature = 'commentary'), 0)::int as commentary,
           coalesce(sum(calls) filter (where feature = 'summary'), 0)::int as summary
    from clock left join ai_usage on day = local::date
    group by local`;
  if (!row) throw new Error('The database did not say what time it is');
  const { commentary, summary, ...rest } = row;
  return { ...rest, background: { commentary, summary } };
}

/** Adds one call to today's count. */
export async function recordCall(
  sql: Sql,
  feature: Feature,
  used: { failed: boolean; inputTokens: number; outputTokens: number; microusd: number },
): Promise<void> {
  const { failed, inputTokens, outputTokens, microusd } = used;
  await sql`
    insert into ai_usage as u
      (day, feature, calls, failures, input_tokens, output_tokens, cost_microusd)
    values
      ((now() at time zone ${DAY_STARTS_IN}::text)::date, ${feature}, 1, ${failed ? 1 : 0},
       ${inputTokens}, ${outputTokens}, ${microusd})
    on conflict (day, feature) do update set
      calls = u.calls + 1,
      failures = u.failures + excluded.failures,
      input_tokens = u.input_tokens + excluded.input_tokens,
      output_tokens = u.output_tokens + excluded.output_tokens,
      cost_microusd = u.cost_microusd + excluded.cost_microusd`;
}

/**
 * How many calls some background work has saved up.
 *
 * It earns its share bit by bit and keeps what it does not use. So a quiet morning pays for a busy
 * evening, and whenever a fan arrives there is something left, instead of everything being gone in
 * the first two hours.
 */
export function savedUp(feature: Background, used: UsedToday, callsPerDay: number): number {
  const share = SHARE[feature] * callsPerDay;
  const earned = share * (HEAD_START + (1 - HEAD_START) * used.dayPart);
  const left = BACKGROUND_STOPS_AT * callsPerDay - used.calls;
  return Math.max(0, Math.floor(Math.min(earned - used.background[feature], left)));
}

/** Which balls get a line written live: all, only wickets and sixes, or none until more is earned. */
export type Pace = 'every ball' | 'big moments' | 'none';

export function paceOf(used: UsedToday, callsPerDay: number): Pace {
  const saved = savedUp('commentary', used, callsPerDay);
  if (saved < 1) return 'none';
  return saved >= SHARE.commentary * callsPerDay * PLENTY ? 'every ball' : 'big moments';
}
