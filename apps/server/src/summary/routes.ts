import type { FastifyInstance } from 'fastify';
import type { Sql } from '../db/client.ts';
import { matchFrom } from '../matches/params.ts';
import { latestSummaries } from './store.ts';

export function registerSummaryRoute(app: FastifyInstance, sql: Sql): void {
  app.get('/api/matches/:id/summaries', { config: { access: 'public' } }, async (request) => {
    const match = await matchFrom(sql, request.params);
    return { summaries: await latestSummaries(sql, match.id) };
  });
}
