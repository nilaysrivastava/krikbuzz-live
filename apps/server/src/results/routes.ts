import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Sql } from '../db/client.ts';
import { notFound } from '../errors.ts';
import { matchFrom } from '../matches/params.ts';
import { SeasonReader } from './records.ts';
import { finishedMatches, finishedState } from './store.ts';

const PAGE = 10;
const run = z.coerce.number().int().min(1).max(2_147_483_647);
const page = z.object({ before: run.optional() });
const which = z.object({ run });

/** Finished matches and the records they add up to. */
export function registerResultRoutes(app: FastifyInstance, sql: Sql): void {
  const seasons = new SeasonReader(sql);
  const open = { config: { access: 'public' } } as const;

  app.get('/api/matches/:id/results', open, async (request) => {
    const match = await matchFrom(sql, request.params);
    const { before = null } = page.parse(request.query);
    // One more than we show, to know whether there are older ones.
    const found = await finishedMatches(sql, match.id, { before, limit: PAGE + 1 });
    return { results: found.slice(0, PAGE), more: found.length > PAGE };
  });

  app.get('/api/matches/:id/results/:run', open, async (request) => {
    const match = await matchFrom(sql, request.params);
    const wanted = which.parse(request.params);
    const state = await finishedState(sql, match.id, wanted.run);
    if (!state) throw notFound('Finished match');
    return { run: wanted.run, state };
  });

  app.get('/api/matches/:id/season', open, async (request) => {
    const match = await matchFrom(sql, request.params);
    return { season: await seasons.read(match.id) };
  });
}
