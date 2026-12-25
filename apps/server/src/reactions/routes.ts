import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Bus } from '../live/bus.ts';
import type { Crowd } from '../live/crowd.ts';
import { matchId } from '../matches/params.ts';

export const REACTIONS = ['clap', 'fire', 'wow', 'heart', 'sad'] as const;
export type Reaction = (typeof REACTIONS)[number];
export type ReactionCounts = Partial<Record<Reaction, number>>;

/** A page sends its taps once a second, so this is many taps a second. */
const MOST_AT_ONCE = 20;
const PER_ADDRESS = { max: 1_200, timeWindow: '1 minute' };
const EVERY_MS = 1_000;

const params = z.object({ id: matchId });
const body = z.object({
  counts: z.partialRecord(z.enum(REACTIONS), z.number().int().min(1).max(MOST_AT_ONCE)),
});

/**
 * Fans clapping and groaning. Nobody needs to log in, and nothing is stored.
 *
 * Passing on every tap would mean fans multiplied by taps, which is what breaks chat at scale. So
 * each server adds up what it hears and tells everyone the total once a second. However many fans
 * tap, a page gets at most one small message a second from each server.
 */
export function registerReactionRoutes(app: FastifyInstance, bus: Bus, crowd: Crowd): void {
  const heard = new Map<string, ReactionCounts>();

  const timer = setInterval(() => {
    for (const [id, counts] of heard) {
      bus.publish(JSON.stringify({ type: 'reactions', matchId: id, counts }));
    }
    heard.clear();
  }, EVERY_MS);
  app.addHook('onClose', async () => clearInterval(timer));

  const open = { config: { access: 'public', rateLimit: PER_ADDRESS } } as const;
  app.post('/api/matches/:id/reactions', open, async (request, reply) => {
    const { id } = params.parse(request.params);
    const { counts } = body.parse(request.body);
    // With nobody watching there is nobody to tell. This also ignores matches that do not exist,
    // without asking the database about each tap.
    if (crowd.watching(id) > 0) {
      const total = heard.get(id) ?? {};
      for (const [kind, count] of Object.entries(counts) as [Reaction, number][]) {
        total[kind] = (total[kind] ?? 0) + count;
      }
      heard.set(id, total);
    }
    return reply.status(202).send({ ok: true });
  });
}
