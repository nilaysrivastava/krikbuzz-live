import type { FastifyBaseLogger } from 'fastify';
import type { Sql } from '../db/client.ts';
import type { Bus } from '../live/bus.ts';
import { listMatches } from '../matches/store.ts';
import type { PlayedBall } from '../simulator/play-ball.ts';
import { keepFinished } from './store.ts';

/** Called by the leader after every ball. When a match ends, keeps it and tells fans. */
export async function keepResult(
  sql: Sql,
  bus: Bus,
  log: FastifyBaseLogger,
  { match, matchEnded }: PlayedBall,
): Promise<void> {
  if (!matchEnded) return;
  try {
    await keepFinished(sql, match.id);
    bus.publish(JSON.stringify({ type: 'result', matchId: match.id, run: match.runNo }));
  } catch (err) {
    log.error({ err, matchId: match.id, run: match.runNo }, 'Could not keep the result');
  }
}

/** Called by a new leader, in case the last one stopped just as a match ended. */
export async function keepMissedResults(sql: Sql, log: FastifyBaseLogger): Promise<void> {
  try {
    for (const { id } of await listMatches(sql)) await keepFinished(sql, id);
  } catch (err) {
    log.error({ err }, 'Could not look for missed results');
  }
}
