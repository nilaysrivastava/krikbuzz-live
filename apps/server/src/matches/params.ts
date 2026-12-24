import { z } from 'zod';
import type { Queryable } from '../db/client.ts';
import { notFound } from '../errors.ts';
import { findMatch, type MatchRow } from './store.ts';

/** The same shape the database insists on. Anything else cannot be a match. */
export const matchId = z.string().regex(/^[a-z0-9-]{1,40}$/);
const params = z.object({ id: matchId });

/** The match named in the URL, or a 404. */
export async function matchFrom(sql: Queryable, input: unknown): Promise<MatchRow> {
  const { data } = params.safeParse(input);
  const match = data ? await findMatch(sql, data.id) : null;
  if (!match) throw notFound('Match');
  return match;
}
