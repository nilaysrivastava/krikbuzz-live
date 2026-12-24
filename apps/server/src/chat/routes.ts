import type { FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import { currentUser } from '../auth/access.ts';
import type { Sql } from '../db/client.ts';
import { AppError } from '../errors.ts';
import { SlidingWindow } from '../limits.ts';
import type { Bus } from '../live/bus.ts';
import { matchFrom } from '../matches/params.ts';
import { breaksRules } from './moderation.ts';
import { recentMessages, saveMessage } from './store.ts';

const MAX_MESSAGES = 5;
const WINDOW_MS = 10_000;

/** Control characters, and marks that reverse the direction of text and can disguise a message. */
const HIDDEN = /[\p{Cc}\u202A-\u202E\u2066-\u2069\uFEFF]+/gu;
const body = z.object({
  text: z
    .string()
    .max(2_000)
    .transform((text) => text.replace(HIDDEN, ' ').replace(/\s+/g, ' ').trim())
    .pipe(z.string().min(1, 'Write a message first').max(300, 'Keep it under 300 characters')),
});
const history = z.object({ before: z.uuid().optional() });

export function registerChatRoutes(
  app: FastifyInstance,
  sql: Sql,
  bus: Bus,
  redis: Redis | null,
): void {
  const limit = new SlidingWindow({
    redis,
    log: app.log,
    name: 'chat',
    max: MAX_MESSAGES,
    windowMs: WINDOW_MS,
  });

  app.post('/api/matches/:id/chat', { config: { access: 'user' } }, async (request, reply) => {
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

    if (breaksRules(text)) {
      request.log.info({ userId: id, matchId: match.id }, 'Chat message blocked');
      throw new AppError(422, 'MESSAGE_BLOCKED', 'That message breaks the chat rules');
    }

    const message = await saveMessage(sql, match.id, { id, name }, text);
    bus.publish(JSON.stringify({ type: 'chat', ...message }));
    return reply.status(201).send({ message });
  });

  app.get('/api/matches/:id/chat', { config: { access: 'public' } }, async (request) => {
    const match = await matchFrom(sql, request.params);
    const { before } = history.parse(request.query);
    return { messages: await recentMessages(sql, match.id, { before: before ?? null }) };
  });
}
