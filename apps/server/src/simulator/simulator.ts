import { setTimeout as wait } from 'node:timers/promises';
import type { FastifyBaseLogger } from 'fastify';
import type { Sql } from '../db/client.ts';
import type { Snapshot } from '../matches/store.ts';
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

/** Keeps every live match moving, one ball per interval. */
export class Simulator {
  private readonly options: Options;
  private readonly stopping = new AbortController();
  private readonly memory = new Map<string, Snapshot>();
  private readonly running = new Map<string, Promise<void>>();
  private watching: Promise<void> | null = null;

  constructor(options: Options) {
    this.options = options;
  }

  start(): void {
    this.watching ??= this.watch();
  }

  /** Lets any ball in progress finish, then stops. */
  async stop(): Promise<void> {
    this.stopping.abort();
    await this.watching;
    await Promise.all(this.running.values());
  }

  /** The database says which matches are live, so a match an admin starts is picked up here. */
  private async watch(): Promise<void> {
    const { sql, log } = this.options;
    while (!this.stopping.signal.aborted) {
      try {
        const live = await sql<{ id: string }[]>`select id from matches where status = 'live'`;
        for (const { id } of live) {
          if (this.running.has(id)) continue;
          this.running.set(
            id,
            this.play(id).finally(() => this.running.delete(id)),
          );
        }
      } catch (err) {
        log.error({ err }, 'Could not look for live matches');
      }
      await this.pause(LOOK_FOR_MATCHES_MS);
    }
  }

  private async play(matchId: string): Promise<void> {
    const { sql, secret, intervalMs, log, onBall } = this.options;
    let due = Date.now();
    while (!this.stopping.signal.aborted) {
      try {
        const played = await playNextBall(sql, secret, matchId, this.memory);
        if (!played) return; // No longer live.
        onBall?.(played);
      } catch (err) {
        // Nothing was saved, so trying again bowls the same ball.
        log.error({ err, matchId }, 'Ball failed, retrying');
        await this.pause(RETRY_MS);
        continue;
      }
      // Counting from when the ball was due stops small delays from adding up. After a long stall,
      // carry on from now instead of rushing through the balls that were missed.
      due = Math.max(due + intervalMs, Date.now());
      await this.pause(due - Date.now());
    }
  }

  private async pause(ms: number): Promise<void> {
    if (ms <= 0) return;
    await wait(ms, undefined, { signal: this.stopping.signal }).catch(() => {});
  }
}
