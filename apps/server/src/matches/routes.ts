import { OUTCOMES } from '@krikbuzz/engine';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { currentUser } from '../auth/access.ts';
import type { Sql } from '../db/client.ts';
import type { Crowd } from '../live/crowd.ts';
import { Shared } from '../shared.ts';
import { matchFrom } from './params.ts';
import { ballsAfter, listMatches, type MatchRow, ScoreReader } from './store.ts';
import { ballView, matchDetail, matchSummary } from './views.ts';

const ballsQuery = z.object({
  since: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0),
});
/** With no body, this starts the match. `next` asks for a particular outcome on the next ball. */
const simulateBody = z.object({ next: z.enum(OUTCOMES).optional() }).default({});

/** Replays can be large, so this is tighter than the overall limit. Fifty clients still fit. */
const REPLAY_LIMIT = { max: 600, timeWindow: '1 minute' };
/** Lines the model writes later arrive over the live connection, so a second behind is no loss. */
const OPENING_FRESH_MS = 1_000;
const NUDGE_LIMIT = { max: 30, timeWindow: '1 minute' };

export function registerMatchRoutes(app: FastifyInstance, sql: Sql, crowd: Crowd): void {
  const scores = new ScoreReader(sql);

  app.get('/api/matches', { config: { access: 'public' } }, async () => {
    const matches = await listMatches(sql);
    return {
      matches: await Promise.all(
        matches.map(async (match) => matchSummary(match, await scores.read(match))),
      ),
    };
  });

  app.get('/api/matches/:id', { config: { access: 'public' } }, async (request) => {
    const match = await matchFrom(sql, request.params);
    return { match: matchDetail(match, await scores.read(match)) };
  });

  const replay = { config: { access: 'public', rateLimit: REPLAY_LIMIT } } as const;
  /** `since` 0 is what every page asks for when it opens, so a crowd can arrive on it at once. */
  const openings = new Shared<string>(OPENING_FRESH_MS);
  app.get('/api/matches/:id/balls', replay, async (request, reply) => {
    const match = await matchFrom(sql, request.params);
    const { since } = ballsQuery.parse(request.query);
    crowd.visit(match.id);
    if (since > 0) return ballsFrom(match, since);
    // The demo never ends, so 0 means "from the start of the current match", not of all time.
    const whole = async () => JSON.stringify(await ballsFrom(match, match.runFirstSeq - 1));
    // A new ball makes a new key, so nobody is ever given a match without it.
    reply.type('application/json; charset=utf-8');
    return openings.get(`${match.id} ${match.runFirstSeq} ${match.lastSeq}`, whole);
  });

  async function ballsFrom(match: MatchRow, from: number) {
    const balls = await ballsAfter(sql, match.id, from);
    return {
      balls: balls.map(ballView),
      lastSeq: balls.at(-1)?.seq ?? match.lastSeq,
      // False when the oldest balls asked for have been cleared, so a gap is never silent.
      complete: from >= match.lastSeq || balls[0]?.seq === from + 1,
    };
  }

  // Judges share the admin login, so a small limit stops one of them taking over the match.
  const nudge = { config: { access: 'admin', rateLimit: NUDGE_LIMIT } } as const;
  app.post('/api/matches/:id/simulate', nudge, async (request) => {
    const match = await matchFrom(sql, request.params);
    const { next } = simulateBody.parse(request.body ?? undefined);
    // There is deliberately no way to stop a match here: the demo must always be live.
    await sql`
      update matches
      set status = 'live', next_outcome = coalesce(${next ?? null}, next_outcome)
      where id = ${match.id}`;
    request.log.info(
      { audit: 'simulate', userId: currentUser(request).id, matchId: match.id, next },
      'Admin action',
    );
    return { matchId: match.id, status: 'live', lastSeq: match.lastSeq, next: next ?? null };
  });
}
