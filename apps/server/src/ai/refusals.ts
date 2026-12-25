import type { FastifyBaseLogger } from 'fastify';
import type { Queryable } from '../db/client.ts';

export interface Refusal {
  feature: 'commentary' | 'summary';
  line: string;
  problem: string;
  /** What fans saw instead. */
  instead: string;
}

/** Notes a sentence our checks stopped. Losing one in a crash does not matter, so nobody waits. */
export function noteRefusal(sql: Queryable, log: FastifyBaseLogger, refusal: Refusal): void {
  const { feature, problem } = refusal;
  // An empty reply is refused too, but there is nothing to show.
  const line = refusal.line.slice(0, 300).trim();
  log.warn({ feature, problem, line }, 'Line refused');
  if (!line) return;
  sql`
    insert into refused_lines (feature, line, problem, instead)
    values (${feature}, ${line}, ${problem}, ${refusal.instead})`.catch((err) =>
    log.error({ err }, 'Could not note a refused line'),
  );
}
