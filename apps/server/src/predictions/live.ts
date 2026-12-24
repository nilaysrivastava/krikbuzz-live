import { bucketFor } from '@krikbuzz/engine';
import type { FastifyBaseLogger } from 'fastify';
import type { Sql } from '../db/client.ts';
import type { Bus } from '../live/bus.ts';
import type { PlayedBall } from '../simulator/play-ball.ts';
import { leaderboard, settleOvers } from './store.ts';

const LIVE_BOARD_SIZE = 10;

/**
 * Called by the leader after every ball. When an over ends, scores its predictions and tells fans.
 *
 * It runs beside the match, never in its way. If it fails, the next over's call settles both.
 */
export async function finishOver(
  sql: Sql,
  bus: Bus,
  log: FastifyBaseLogger,
  { match, overEnded }: PlayedBall,
): Promise<void> {
  if (!overEnded) return;
  const { innings, over, runs } = overEnded;
  const matchId = match.id;
  try {
    const results = await settleOvers(sql, matchId, { run: match.runNo, innings, over });
    const bucket = bucketFor(runs);
    bus.publish(
      JSON.stringify({ type: 'over', matchId, run: match.runNo, innings, over, runs, bucket }),
    );
    if (results.every((result) => result.settled === 0)) return;
    const top = await leaderboard(sql, matchId, { limit: LIVE_BOARD_SIZE });
    bus.publish(JSON.stringify({ type: 'leaderboard', matchId, scope: 'all', leaderboard: top }));
  } catch (err) {
    log.error({ err, matchId, innings, over }, 'Could not score the over, will retry next over');
  }
}
