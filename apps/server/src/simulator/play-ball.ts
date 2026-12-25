import { createHmac } from 'node:crypto';
import {
  applyDelivery,
  type MatchState,
  seededRandom,
  simulateDelivery,
  winChance,
} from '@krikbuzz/engine';
import type { Sql } from '../db/client.ts';
import {
  type BallRow,
  insertBall,
  type MatchRow,
  openingState,
  replay,
  type Snapshot,
} from '../matches/store.ts';

/** How long a fan can be away and still get every ball they missed. */
const KEEP_BALLS_FOR = '1 hour';

export interface PlayedBall {
  match: MatchRow;
  ball: BallRow;
  /** The match just after this ball. */
  state: MatchState;
  overEnded: { innings: 1 | 2; over: number; runs: number } | null;
  inningsEnded: boolean;
  matchEnded: boolean;
}

/**
 * Bowls and stores exactly one ball, or does nothing if the match is not live.
 *
 * Everything happens in one transaction that holds a lock on the match row. Two servers calling
 * this at once take turns, so no sequence number is ever skipped or used twice.
 *
 * The lock is `for no key update`, not `for update`. Storing a chat message briefly locks the match
 * row too, because of its foreign key. With the stronger lock, chat and balls would wait for each
 * other; with this one they do not.
 */
export async function playNextBall(
  sql: Sql,
  secret: string,
  matchId: string,
  memory: Map<string, Snapshot> = new Map(),
  /** How many finishes to play out for the win chance. Tests, which bowl thousands of balls, use few. */
  plays = 1_000,
): Promise<PlayedBall | null> {
  const played = await sql.begin(async (tx) => {
    const [locked] = await tx<MatchRow[]>`
      select * from matches where id = ${matchId} for no key update`;
    if (locked?.status !== 'live') return null;

    // `memory` only saves work. The locked row decides whether it is still up to date.
    let match = locked;
    let state = (await replay(tx, match, memory.get(matchId)))?.state;
    if (!state || state.status === 'complete') {
      match = startNextRun(match);
      state = openingState(match);
      await tx`
        delete from balls
        where match_id = ${matchId} and created_at < now() - ${KEEP_BALLS_FOR}::interval`;
    }

    const seq = match.lastSeq + 1;
    const random = seededRandom(seedFor(secret, matchId, match.runNo, seq));
    const delivery = simulateDelivery(state, random, match.nextOutcome ?? undefined);
    const result = applyDelivery(state, delivery);

    // About 20 ms. Seeded with `seq`, so a ball that has to be tried again gets the same answer.
    const chance = winChance(result.state, seq, plays)[state.sides[0].teamId] ?? 50;

    const [ball] = await insertBall(tx, matchId, seq, match.runNo, result.ball, chance);
    if (!ball) throw new Error('The ball was not stored');
    const [updated] = await tx<MatchRow[]>`
      update matches set
        run_no = ${match.runNo},
        run_first_seq = ${match.runFirstSeq},
        batting_first_id = ${match.battingFirstId},
        last_seq = ${seq},
        current_innings = ${result.ball.innings},
        current_over = ${result.ball.over},
        next_outcome = null,
        status = ${result.matchEnded && !match.loops ? 'completed' : 'live'},
        updated_at = now()
      where id = ${matchId}
      returning *`;
    if (!updated) throw new Error('The match row disappeared');

    const { overEnded, inningsEnded, matchEnded } = result;
    return {
      event: { match: updated, ball, state: result.state, overEnded, inningsEnded, matchEnded },
      snapshot: { runNo: match.runNo, seq, state: result.state },
    };
  });
  if (!played) return null;
  // Only after the commit, so memory can never be ahead of the database.
  memory.set(matchId, played.snapshot);
  return played.event;
}

function startNextRun(match: MatchRow): MatchRow {
  const runNo = match.runNo + 1;
  return {
    ...match,
    runNo,
    runFirstSeq: match.lastSeq + 1,
    // The sides take turns to bat first.
    battingFirstId: runNo % 2 === 1 ? match.homeTeamId : match.awayTeamId,
  };
}

/**
 * The same ball always gets the same seed, so a backup server that takes over mid-ball produces
 * the same outcome. The secret stops fans from working out future balls from the public code.
 */
function seedFor(secret: string, matchId: string, runNo: number, seq: number): number {
  return createHmac('sha256', secret).update(`${matchId}:${runNo}:${seq}`).digest().readUInt32BE(0);
}
