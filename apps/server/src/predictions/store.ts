import { BUCKETS, type Bucket, bucketFor, pointsFor } from '@krikbuzz/engine';
import type { Queryable } from '../db/client.ts';

export interface PredictionRow {
  run: number;
  innings: number;
  over: number;
  bucket: Bucket;
  status: 'open' | 'scored' | 'void';
  points: number | null;
}

interface Guess {
  userId: string;
  matchId: string;
  innings: number;
  over: number;
  bucket: Bucket;
}

export type Refusal = 'match-not-live' | 'over-started' | 'already-predicted';

/**
 * Stores a prediction, or says why not.
 *
 * One statement does the check and the write. `for share` conflicts with the lock the simulator
 * takes to bowl, so the first ball of an over and a prediction for it can never overlap: whichever
 * gets the row first goes first, and the other then sees the result.
 */
export async function placePrediction(
  sql: Queryable,
  { userId, matchId, innings, over, bucket }: Guess,
): Promise<PredictionRow | Refusal> {
  const [placed] = await sql<PredictionRow[]>`
    insert into predictions (user_id, match_id, run_no, innings, over_no, bucket)
    select ${userId}, m.id, m.run_no, ${innings}, ${over}, ${bucket}
    from matches m
    where m.id = ${matchId}
      and m.status = 'live'
      and m.run_no > 0
      and (m.current_innings, m.current_over) < (${innings}, ${over})
    for share of m
    on conflict do nothing
    returning run_no as run, innings, over_no as over, bucket, status, points`;
  if (placed) return placed;

  // Nothing was stored. This second look is only to give a helpful reason.
  const [why] = await sql<{ live: boolean; started: boolean }[]>`
    select status = 'live' and run_no > 0 as live,
           (current_innings, current_over) >= (${innings}, ${over}) as started
    from matches where id = ${matchId}`;
  if (!why?.live) return 'match-not-live';
  return why.started ? 'over-started' : 'already-predicted';
}

export interface OverResult {
  run: number;
  innings: number;
  over: number;
  /** Null when the over was never bowled. */
  runs: number | null;
  settled: number;
}

/**
 * Scores every open prediction up to and including the given over.
 *
 * Safe to repeat and safe to be interrupted. Only open predictions are touched, and each over is
 * one statement, so a second run finds nothing left to do. Looking at all earlier overs also picks
 * up anything a crashed server left behind.
 */
export async function settleOvers(
  sql: Queryable,
  matchId: string,
  through: { run: number; innings: number; over: number },
): Promise<OverResult[]> {
  const waiting = await sql<{ run: number; innings: number; over: number }[]>`
    select distinct run_no as run, innings, over_no as over
    from predictions
    where match_id = ${matchId} and status = 'open'
      and (run_no, innings, over_no) <= (${through.run}, ${through.innings}, ${through.over})
    order by 1, 2, 3`;

  const results: OverResult[] = [];
  for (const { run, innings, over } of waiting) {
    // No index needed: a match keeps at most two hours of balls.
    const [total] = await sql<{ runs: number | null }[]>`
      select sum(runs_bat + extra_runs)::int as runs from balls
      where match_id = ${matchId} and run_no = ${run} and innings = ${innings} and over_no = ${over}`;
    const runs = total?.runs ?? null;
    const here = sql`
      match_id = ${matchId} and run_no = ${run} and innings = ${innings} and over_no = ${over}
      and status = 'open'`;

    if (runs === null) {
      const { count } = await sql`
        update predictions set status = 'void', settled_at = now() where ${here}`;
      results.push({ run, innings, over, runs, settled: count });
      continue;
    }
    const actual = bucketFor(runs);
    const [low, middle, high] = BUCKETS.map((bucket) => pointsFor(bucket, actual));
    const { count } = await sql`
      update predictions set
        status = 'scored',
        settled_at = now(),
        points = case bucket
          when '0-5' then ${low ?? 0}::smallint
          when '6-10' then ${middle ?? 0}::smallint
          else ${high ?? 0}::smallint
        end
      where ${here}`;
    results.push({ run, innings, over, runs, settled: count });
  }
  return results;
}

export interface Standing {
  rank: number;
  userId: string;
  name: string;
  points: number;
  predictions: number;
  /** How many were exactly right. Breaks ties. */
  exact: number;
}

/** Worked out from scored predictions every time, so there is no running total to go wrong. */
export async function leaderboard(
  sql: Queryable,
  matchId: string,
  { run = null, limit = 50 }: { run?: number | null; limit?: number } = {},
): Promise<Standing[]> {
  return sql<Standing[]>`
    select
      rank() over (order by sum(p.points) desc, count(*) filter (where p.points = 10) desc)::int
        as rank,
      p.user_id,
      u.name,
      sum(p.points)::int as points,
      count(*)::int as predictions,
      (count(*) filter (where p.points = 10))::int as exact
    from predictions p
    join users u on u.id = p.user_id
    where p.match_id = ${matchId} and p.status = 'scored'
      and (${run}::int is null or p.run_no = ${run}::int)
    group by p.user_id, u.name
    order by rank, min(p.settled_at), p.user_id
    limit ${limit}`;
}

export async function predictionsBy(
  sql: Queryable,
  matchId: string,
  userId: string,
): Promise<PredictionRow[]> {
  return sql<PredictionRow[]>`
    select run_no as run, innings, over_no as over, bucket, status, points
    from predictions
    where match_id = ${matchId} and user_id = ${userId}
    order by run_no desc, innings desc, over_no desc
    limit 60`;
}
