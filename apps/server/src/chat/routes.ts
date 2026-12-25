import { setTimeout as wait } from 'node:timers/promises';
import type { FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import type { Ai } from '../ai/ai.ts';
import { currentUser } from '../auth/access.ts';
import type { Sql } from '../db/client.ts';
import { AppError } from '../errors.ts';
import { SlidingWindow } from '../limits.ts';
import type { Bus } from '../live/bus.ts';
import { matchFrom } from '../matches/params.ts';
import { typedText } from '../words.ts';
import { breaksRules } from './moderation.ts';
import { secondOpinion, type Verdicts } from './second-opinion.ts';
import { recentMessages, removeMessage, saveMessage } from './store.ts';

const MAX_MESSAGES = 5;
const WINDOW_MS = 10_000;
/** For someone with many accounts. Fifty testers at one address stay well below it. */
const PER_ADDRESS = { max: 600, timeWindow: '1 minute' };

/**
 * How long a message may wait for the model. After that it goes out, and is taken down if the
 * verdict turns out to be abuse. The model usually answers within two seconds.
 *
 * Only the first messages wait that long. If all did, six sent one after another would take longer
 * than the ten seconds of the rate limit, and so never reach it.
 */
const PATIENCE_MS = 2_500;
const PATIENCE_IN_A_HURRY_MS = 1_000;
const PATIENT_MESSAGES = 2;

const body = z.object({ text: typedText('Write a message first') });
const history = z.object({ before: z.uuid().optional() });

export function registerChatRoutes(
  app: FastifyInstance,
  sql: Sql,
  bus: Bus,
  redis: Redis | null,
  ai: Ai,
): void {
  const limit = new SlidingWindow({
    redis,
    log: app.log,
    name: 'chat',
    max: MAX_MESSAGES,
    windowMs: WINDOW_MS,
  });
  const patient = new SlidingWindow({
    redis,
    log: app.log,
    name: 'chat-patience',
    max: PATIENT_MESSAGES,
    windowMs: WINDOW_MS,
  });
  const verdicts: Verdicts = new Map();

  const post = { config: { access: 'user', rateLimit: PER_ADDRESS } } as const;
  app.post('/api/matches/:id/chat', post, async (request, reply) => {
    const match = await matchFrom(sql, request.params);
    const { text } = body.parse(request.body);
    const { id, name } = currentUser(request);

    // Counted on arrival, before moderation. If slow moderation came first, six quick messages
    // could take more than ten seconds to process and slip past the limit.
    const waitMs = await limit.take(id);
    if (waitMs > 0) {
      const seconds = Math.ceil(waitMs / 1000);
      reply.header('retry-after', seconds);
      throw new AppError(429, 'RATE_LIMITED', `Slow down. Try again in ${seconds} s`);
    }

    const block = (by: 'rules' | 'ai') => {
      request.log.info({ userId: id, matchId: match.id, by }, 'Chat message blocked');
      return new AppError(422, 'MESSAGE_BLOCKED', 'That message breaks the chat rules');
    };
    // The rules have the first word and it is final. The model can block more, never allow more.
    if (breaksRules(text)) throw block('rules');
    const opinion = secondOpinion(ai, text, verdicts);
    const patience = (await patient.take(id)) > 0 ? PATIENCE_IN_A_HURRY_MS : PATIENCE_MS;
    const inTime = await Promise.race([opinion, wait(patience, null, { ref: false })]);
    if (inTime === 'abuse') throw block('ai');

    const message = await saveMessage(sql, match.id, { id, name }, text);
    bus.publish(JSON.stringify({ type: 'chat', ...message }));
    // Too slow to stop it, but not too late to take it down.
    if (inTime === null) {
      void opinion
        .then(async (late) => {
          if (late !== 'abuse') return;
          await removeMessage(sql, message.id);
          const { id: messageId, matchId } = message;
          bus.publish(JSON.stringify({ type: 'chat-removed', matchId, messageId }));
          request.log.info({ userId: id, matchId, by: 'ai' }, 'Chat message removed');
        })
        .catch((err) => request.log.error({ err }, 'Could not remove a chat message'));
    }
    return reply.status(201).send({ message });
  });

  app.get('/api/matches/:id/chat', { config: { access: 'public' } }, async (request) => {
    const match = await matchFrom(sql, request.params);
    const { before } = history.parse(request.query);
    return { messages: await recentMessages(sql, match.id, { before: before ?? null }) };
  });
}
