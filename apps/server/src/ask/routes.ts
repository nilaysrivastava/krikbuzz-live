import { currentInnings, formatOvers } from '@krikbuzz/engine';
import type { FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import type { Ai } from '../ai/ai.ts';
import type { Sql } from '../db/client.ts';
import { SlidingWindow } from '../limits.ts';
import { matchFrom } from '../matches/params.ts';
import { ballsAfter, ScoreReader } from '../matches/store.ts';
import { typedText } from '../words.ts';
import { type Remembered, routeByAi } from './route-by-ai.ts';
import { answerTo } from './topics.ts';
import { understand } from './understand.ts';

const body = z.object({ question: typedText('Ask a question first') });
/** Per address. Enough for a room full of testers. */
const LIMIT = { max: 200, timeWindow: '1 minute' };
/** Questions that need the model cost money, so nobody may use up the day's budget alone. */
const MODEL_LIMIT = { max: 20, windowMs: 60_000 };

const FUTURE =
  /\b(will|would|should|going to|gonna|predict\w*|chances?|probab\w*|likely|expect\w*|next (over|ball) (be|go))\b/i;
const HELLO = /^\W*(hi|hello|hey|help|namaste|who are you|what (can|do) (you|i) (do|ask|know))\b/i;
export const TRY_THESE = [
  'Who is the top scorer?',
  'What do they need to win?',
  'Who has most wickets?',
];

export function registerAskRoute(
  app: FastifyInstance,
  sql: Sql,
  ai: Ai,
  redis: Redis | null,
): void {
  const modelLimit = new SlidingWindow({ redis, log: app.log, name: 'ask-model', ...MODEL_LIMIT });
  const scores = new ScoreReader(sql);
  const remembered: Remembered = new Map();

  // Open to everyone, so a fan can ask before deciding to sign up.
  const open = { config: { access: 'public', rateLimit: LIMIT } } as const;
  app.post('/api/matches/:id/ask', open, async (request) => {
    await matchFrom(sql, request.params); // A 404 before anything is spent.
    const { question } = body.parse(request.body);
    const mayAskModel = async () => (await modelLimit.take(request.ip)) === 0;
    const asked = understand(question) ?? (await routeByAi(ai, question, remembered, mayAskModel));

    // Read only now, so that the answer is up to date even if the model took a while.
    const match = await matchFrom(sql, request.params);
    const state = await scores.read(match);
    if (!state) return refusal('This match has not started yet, so there is nothing to look up.');
    if (!asked) {
      request.log.info({ matchId: match.id }, 'Question refused');
      return refusal(whyNot(question));
    }

    const balls = await ballsAfter(sql, match.id, match.runFirstSeq - 1, match.lastSeq);
    const facts = { match, state, balls };
    const { number, legalBalls } = currentInnings(state);
    return {
      answer: asked.map(({ topic, subject }) => answerTo(topic, facts, subject)).join(' '),
      answered: true,
      topics: asked.map(({ topic }) => topic),
      /** Which ball the answer goes up to. A new one arrives every few seconds. */
      asOf: { seq: match.lastSeq, innings: number, overs: formatOvers(legalBalls) },
    };
  });
}

function whyNot(question: string): string {
  if (HELLO.test(question)) {
    return 'I answer questions about this match, straight from its scorecard. Try one of these.';
  }
  if (FUTURE.test(question)) {
    return 'I only know what has already happened in this match, so I cannot say what comes next.';
  }
  return 'I cannot answer that from the scorecard of this match, and I will not guess.';
}

const refusal = (answer: string) => ({ answer, answered: false, tryThese: TRY_THESE });
