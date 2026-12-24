import type { FastifyBaseLogger } from 'fastify';
import type { Sql } from '../db/client.ts';
import type { Snapshot } from '../matches/store.ts';
import { pause } from '../pause.ts';
import { type PlayedBall, playNextBall } from './play-ball.ts';

interface Options {
  sql: Sql;
  secret: string;
  intervalMs: number;
  log: FastifyBaseLogger;
  onBall?: (played: PlayedBall) => void;
}

const LOOK_FOR_MATCHES_MS = 1_000;
const RETRY_MS = 250;

/** Keeps every live match moving, one ball per interval, until the signal aborts. */
export async function runSimulator(options: Options, signal: AbortSignal): Promise<void> {
  const { sql, secret, intervalMs, log, onBall } = options;
  const memory = new Map<string, Snapshot>();
  const playing = new Map<string, Promise<void>>();

  // The database says which matches are live, so a match an admin starts is picked up here.
  while (!signal.aborted) {
    try {
      const live = await sql<{ id: string; updatedAt: Date }[]>`
        select id, updated_at from matches where status = 'live'`;
      for (const { id, updatedAt } of live) {
        if (playing.has(id)) continue;
        // After a hand-over, keep the rhythm the previous leader had.
        const due = updatedAt.getTime() + intervalMs;
        const match = play(id, due).finally(() => playing.delete(id));
        playing.set(id, match);
      }
    } catch (err) {
      log.error({ err }, 'Could not look for live matches');
    }
    await pause(LOOK_FOR_MATCHES_MS, signal);
  }
  // Let any ball in progress finish.
  await Promise.all(playing.values());

  async function play(matchId: string, firstDue: number): Promise<void> {
    let due = firstDue;
    while (!signal.aborted) {
      await pause(due - Date.now(), signal);
      if (signal.aborted) return;
      try {
        const played = await playNextBall(sql, secret, matchId, memory);
        if (!played) return; // No longer live.
        onBall?.(played);
      } catch (err) {
        // If the ball was not saved, trying again bowls the same one.
        log.error({ err, matchId }, 'Ball failed, retrying');
        due = Date.now() + RETRY_MS;
        continue;
      }
      // Counting from when the ball was due stops small delays from adding up. After a long stall,
      // carry on from now instead of rushing through the balls that were missed.
      due = Math.max(due + intervalMs, Date.now());
    }
  }
}
