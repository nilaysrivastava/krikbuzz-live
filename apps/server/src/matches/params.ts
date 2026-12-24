import { z } from 'zod';
import type { Queryable } from '../db/client.ts';
import { notFound } from '../errors.ts';
import { findMatch, type MatchRow } from './store.ts';

const params = z.object({ id: z.string().max(40) });

/** The match named in the URL, or a 404. */
export async function matchFrom(sql: Queryable, input: unknown): Promise<MatchRow> {
  const match = await findMatch(sql, params.parse(input).id);
  if (!match) throw notFound('Match');
  return match;
}
