import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { currentUser } from '../auth/access.ts';
import type { Sql } from '../db/client.ts';
import { AppError, forbidden, notFound } from '../errors.ts';
import type { Bus } from '../live/bus.ts';
import { matchFrom } from '../matches/params.ts';
import { removeMessage } from './store.ts';

/** This many different fans, and a message goes. */
const ENOUGH = 3;
const LIMIT = { max: 120, timeWindow: '1 minute' };
const params = z.object({ messageId: z.uuid() });

/** For what the rules and the AI let through. */
export function registerChatReportRoutes(app: FastifyInstance, sql: Sql, bus: Bus): void {
  const signedIn = { config: { access: 'user', rateLimit: LIMIT } } as const;
  const tellEveryone = (matchId: string, messageId: string) =>
    bus.publish(JSON.stringify({ type: 'chat-removed', matchId, messageId }));

  app.post('/api/matches/:id/chat/:messageId/report', signedIn, async (request, reply) => {
    const match = await matchFrom(sql, request.params);
    const { messageId } = params.parse(request.params);
    const user = currentUser(request);
    const removed = await sql.begin(async (tx) => {
      // Locked, so that three reports at the same moment are counted one after another.
      const [message] = await tx<{ userId: string }[]>`
        select user_id from chat_messages
        where id = ${messageId} and match_id = ${match.id} for update`;
      if (!message) throw notFound('Message');
      if (message.userId === user.id) {
        throw new AppError(400, 'OWN_MESSAGE', 'You can delete your own message instead');
      }
      await tx`
        insert into chat_reports (message_id, user_id) values (${messageId}, ${user.id})
        on conflict do nothing`;
      const [reports] = await tx<{ count: number }[]>`
        select count(*)::int as count from chat_reports where message_id = ${messageId}`;
      if ((reports?.count ?? 0) < ENOUGH) return false;
      await removeMessage(tx, messageId);
      return true;
    });
    if (removed) tellEveryone(match.id, messageId);
    request.log.info({ audit: 'report', userId: user.id, messageId, removed }, 'Message reported');
    return reply.status(202).send({ removed });
  });

  app.delete('/api/matches/:id/chat/:messageId', signedIn, async (request, reply) => {
    const match = await matchFrom(sql, request.params);
    const { messageId } = params.parse(request.params);
    const user = currentUser(request);
    const [message] = await sql<{ userId: string }[]>`
      select user_id from chat_messages where id = ${messageId} and match_id = ${match.id}`;
    if (!message) throw notFound('Message');
    if (message.userId !== user.id && user.role !== 'admin') throw forbidden();
    await removeMessage(sql, messageId);
    tellEveryone(match.id, messageId);
    request.log.info({ audit: 'remove', userId: user.id, messageId }, 'Message removed');
    return reply.status(204).send();
  });
}
