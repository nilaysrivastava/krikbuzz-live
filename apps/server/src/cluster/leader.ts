import type { FastifyBaseLogger } from 'fastify';
import { connect, type Sql } from '../db/client.ts';
import { pause } from '../pause.ts';

/** Any fixed number works, as long as every server uses the same one. */
const LOCK_ID = 727_002;
/** A new leader must take over before the next ball is due, 2.5 s after the last. */
const TRY_EVERY_MS = 250;

interface Options {
  databaseUrl: string;
  log: FastifyBaseLogger;
  /** Aborted when this server shuts down. */
  signal: AbortSignal;
  /** Runs only while this server is the leader. Must return soon after its signal aborts. */
  work: (signal: AbortSignal) => Promise<void>;
}

/**
 * Makes sure one server at a time does the work, and that another takes over if it dies.
 *
 * It uses a Postgres advisory lock, which belongs to a database connection. If the leader crashes,
 * its connection closes and Postgres frees the lock by itself, so no timeout needs tuning.
 */
export async function workWhileLeader({ databaseUrl, log, signal, work }: Options): Promise<void> {
  while (!signal.aborted) {
    const lost = new AbortController();
    // The lock lives and dies with this connection, so it is never shared with the pool. The
    // driver's `reserve()` looks similar but crashes the process if its connection drops.
    const connection = connect(databaseUrl, {
      max: 1,
      // 0 means never. By default the driver replaces connections now and then, which would give
      // up the lead for no reason.
      idle_timeout: 0,
      max_lifetime: 0,
      onclose: () => lost.abort(),
    });
    const over = AbortSignal.any([signal, lost.signal]);
    try {
      await waitForLock(connection, over);
      if (!over.aborted) {
        log.info('This server is now the leader');
        await work(over);
        if (lost.signal.aborted) log.warn('No longer the leader: the database connection closed');
      }
    } catch (err) {
      log.error({ err }, 'Leader duty failed, trying again');
    } finally {
      // Closing the connection is what gives up the lock.
      await connection.end({ timeout: 1 }).catch(() => {});
    }
    await pause(TRY_EVERY_MS, signal);
  }
}

async function waitForLock(connection: Sql, over: AbortSignal): Promise<void> {
  while (!over.aborted) {
    const [attempt] = await connection<{ won: boolean }[]>`
      select pg_try_advisory_lock(${LOCK_ID}) as won`;
    if (attempt?.won) return;
    await pause(TRY_EVERY_MS, over);
  }
}
