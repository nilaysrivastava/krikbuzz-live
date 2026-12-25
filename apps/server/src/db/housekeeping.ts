import type { FastifyBaseLogger } from 'fastify';
import { deleteExpiredSessions } from '../auth/sessions.ts';
import { pause } from '../pause.ts';
import type { Sql } from './client.ts';

const EVERY_MS = 60 * 60_000;
const KEEP_CHAT_FOR = '7 days';
const KEEP_REFUSED_FOR = '7 days';

/** Clears what is no longer needed, so the disk cannot fill up and old messages do not pile up. */
export async function tidy(sql: Sql): Promise<void> {
  await deleteExpiredSessions(sql);
  await sql`delete from refused_lines where created_at < now() - ${KEEP_REFUSED_FOR}::interval`;
  await sql`delete from chat_messages where created_at < now() - ${KEEP_CHAT_FOR}::interval`;
}

/** Done by the leader, every hour, until the signal aborts. */
export async function keepTidy(
  sql: Sql,
  log: FastifyBaseLogger,
  signal: AbortSignal,
): Promise<void> {
  while (!signal.aborted) {
    await tidy(sql).catch((err) => log.error({ err }, 'Cleanup failed'));
    await pause(EVERY_MS, signal);
  }
}
