import type { FastifyInstance } from 'fastify';
import { DAY_STARTS_IN } from '../ai/ai.ts';
import type { Sql } from '../db/client.ts';
import type { Fleet, ServerReport } from './fleet.ts';

/** However many fans have the page open, the database is asked this often. */
const FRESH_FOR_MS = 2_000;
const LINES_SHOWN = 8;

export interface Status {
  servers: ServerReport[];
  feed: {
    lastSeq: number;
    /** Balls in the last hour, and how many of them the model wrote a line for. */
    balls: number;
    writtenLive: number;
    /** The longest gap between two balls in the last hour, in milliseconds. */
    longestGapMs: number;
  };
  ai: { calls: number; limit: number; failures: number; costUsd: number };
  refused: {
    today: number;
    lines: { line: string; problem: string; instead: string; at: string }[];
  };
}

/** How the app is doing, for fans who like to look behind the scenes. Nothing in it is private. */
export function registerStatusRoute(
  app: FastifyInstance,
  sql: Sql,
  fleet: Fleet,
  callsPerDay: number,
): void {
  app.addHook('onClose', async () => fleet.close());
  let latest: { at: number; facts: Promise<Omit<Status, 'servers'>> } | null = null;

  app.get('/api/status', { config: { access: 'public' } }, async (): Promise<Status> => {
    if (!latest || Date.now() - latest.at > FRESH_FOR_MS) {
      latest = { at: Date.now(), facts: readFacts(sql, callsPerDay) };
      // A failure must not be handed out again for two seconds.
      latest.facts.catch(() => {
        latest = null;
      });
    }
    return { servers: fleet.list(), ...(await latest.facts) };
  });
}

async function readFacts(sql: Sql, callsPerDay: number): Promise<Omit<Status, 'servers'>> {
  const [feed, ai, lines, refused] = await Promise.all([
    sql<Status['feed'][]>`
      select coalesce(max(seq), 0)::bigint as last_seq, count(*)::int as balls,
             count(line)::int as written_live,
             coalesce(round(max(extract(epoch from at - before) * 1000)), 0)::int as longest_gap_ms
      from (
        select b.seq, c.text as line, b.created_at as at,
               lag(b.created_at) over (order by b.seq) as before
        from balls b left join commentary c on c.match_id = b.match_id and c.seq = b.seq
        where b.match_id = 'demo' and b.created_at > now() - interval '1 hour'
      ) recent`,
    sql<{ calls: number; failures: number; cost: number }[]>`
      select coalesce(sum(calls), 0)::int as calls, coalesce(sum(failures), 0)::int as failures,
             coalesce(sum(cost_microusd), 0)::bigint as cost
      from ai_usage where day = (now() at time zone ${DAY_STARTS_IN}::text)::date`,
    sql<{ line: string; problem: string; instead: string; at: Date }[]>`
      select line, problem, instead, created_at as at from refused_lines
      order by created_at desc limit ${LINES_SHOWN}`,
    sql<{ today: number }[]>`
      select count(*)::int as today from refused_lines
      where created_at > now() - interval '24 hours'`,
  ]);
  return {
    feed: feed[0] ?? { lastSeq: 0, balls: 0, writtenLive: 0, longestGapMs: 0 },
    ai: {
      calls: ai[0]?.calls ?? 0,
      limit: callsPerDay,
      failures: ai[0]?.failures ?? 0,
      costUsd: Number(ai[0]?.cost ?? 0) / 1_000_000,
    },
    refused: {
      today: refused[0]?.today ?? 0,
      lines: lines.map(({ at, ...line }) => ({ ...line, at: at.toISOString() })),
    },
  };
}
