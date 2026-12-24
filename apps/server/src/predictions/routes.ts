import { BUCKETS } from '@krikbuzz/engine';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { currentUser } from '../auth/access.ts';
import type { Sql } from '../db/client.ts';
import { AppError } from '../errors.ts';
import { matchFrom } from '../matches/params.ts';
import { leaderboard, placePrediction, predictionsBy, type Refusal } from './store.ts';

const body = z.object({
  innings: z.number().int().min(1).max(2),
  /** Counts from 0, the same as `over` on a ball. */
  over: z.number().int().min(0),
  bucket: z.enum(BUCKETS),
});
const boardQuery = z.object({ scope: z.enum(['all', 'match']).default('all') });

const REFUSALS: Record<Refusal, [code: string, message: string]> = {
  'match-not-live': ['MATCH_NOT_LIVE', 'This match is not being played right now'],
  'over-started': ['OVER_LOCKED', 'That over has already started'],
  'already-predicted': ['ALREADY_PREDICTED', 'You have already predicted that over'],
};

export function registerPredictionRoutes(app: FastifyInstance, sql: Sql): void {
  app.post(
    '/api/matches/:id/predictions',
    { config: { access: 'user' } },
    async (request, reply) => {
      const match = await matchFrom(sql, request.params);
      const guess = body.parse(request.body);
      if (guess.over >= match.oversPerInnings) {
        const last = match.oversPerInnings - 1;
        throw new AppError(400, 'INVALID_INPUT', `over: must be between 0 and ${last}`);
      }
      const userId = currentUser(request).id;
      const result = await placePrediction(sql, { userId, matchId: match.id, ...guess });
      if (typeof result === 'string') {
        const [code, message] = REFUSALS[result];
        throw new AppError(409, code, message);
      }
      return reply.status(201).send({ prediction: result });
    },
  );

  app.get('/api/matches/:id/predictions', { config: { access: 'user' } }, async (request) => {
    const match = await matchFrom(sql, request.params);
    return { predictions: await predictionsBy(sql, match.id, currentUser(request).id) };
  });

  app.get('/api/matches/:id/leaderboard', { config: { access: 'public' } }, async (request) => {
    const match = await matchFrom(sql, request.params);
    const { scope } = boardQuery.parse(request.query);
    // The demo starts again every ten minutes or so. By default points add up across all of them,
    // so a fan's score does not vanish when it does.
    const run = scope === 'match' ? match.runNo : null;
    return { scope, leaderboard: await leaderboard(sql, match.id, { run }) };
  });
}
