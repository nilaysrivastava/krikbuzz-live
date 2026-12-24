import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { currentUser } from '../auth/access.ts';
import type { Sql } from '../db/client.ts';
import { AppError } from '../errors.ts';
import { matchFrom } from '../matches/params.ts';
import { replay } from '../matches/store.ts';
import { WELCOME } from './live.ts';
import { isPushService, type Push } from './push.ts';
import { forgetDevices, removeDevice, saveDevice } from './store.ts';

const endpoint = z.string().max(1000).refine(isPushService, 'Not a push service we know');
/** Exactly what a browser's `PushSubscription` turns into as JSON. The lengths are fixed. */
const deviceBody = z.object({
  endpoint,
  keys: z.object({
    p256dh: z.string().regex(/^[\w-]{87}=?$/),
    auth: z.string().regex(/^[\w-]{22}(==)?$/),
  }),
});
const endpointBody = z.object({ endpoint });

/** Each request makes us send an alert, so it is limited more tightly than most. */
const LIMIT = { max: 30, timeWindow: '1 minute' };

export function registerAlertRoutes(app: FastifyInstance, sql: Sql, push: Push): void {
  app.get('/api/matches/:id/alerts', { config: { access: 'public' } }, async (request) => {
    await matchFrom(sql, request.params);
    return { publicKey: push.publicKey };
  });

  const limited = { config: { access: 'user', rateLimit: LIMIT } } as const;
  app.post('/api/matches/:id/alerts', limited, async (request, reply) => {
    const match = await matchFrom(sql, request.params);
    const device = deviceBody.parse(request.body);
    if (match.status !== 'live') {
      throw new AppError(409, 'MATCH_NOT_LIVE', 'This match is not being played right now');
    }
    // Between the last ball of one match and the first of the next, the fan means the next.
    const state = (await replay(sql, match))?.state;
    const run = state?.status === 'complete' ? match.runNo + 1 : match.runNo;
    await saveDevice(sql, { ...device, userId: currentUser(request).id, matchId: match.id, run });

    // Shows the fan that it works. They are not kept waiting for the push service.
    void push
      .send(device, WELCOME)
      .then((delivery) => (delivery === 'gone' ? forgetDevices(sql, [device.endpoint]) : undefined))
      .catch((err) => request.log.error({ err }, 'Welcome alert failed'));
    return reply.status(201).send({ alerts: { run } });
  });

  app.delete('/api/matches/:id/alerts', { config: { access: 'user' } }, async (request, reply) => {
    await matchFrom(sql, request.params);
    await removeDevice(sql, currentUser(request).id, endpointBody.parse(request.body).endpoint);
    return reply.status(204).send();
  });
}
