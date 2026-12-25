import type { FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import { breaksRules } from '../chat/moderation.ts';
import type { Sql } from '../db/client.ts';
import { AppError, unauthorized } from '../errors.ts';
import { SlidingWindow } from '../limits.ts';
import { bearerToken, currentUser } from './access.ts';
import { registerAccountRoutes } from './account.ts';
import { GuessLimit } from './guesses.ts';
import { checkPassword, hashPassword } from './passwords.ts';
import { createSession, endSession, type User } from './sessions.ts';

const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
// The upper limit stops someone sending a huge password to waste CPU.
const newPassword = z.string().min(8, 'Use at least 8 characters').max(128);
const name = z
  .string()
  .transform((value) => value.replace(/[\p{C}\s]+/gu, ' ').trim())
  .pipe(z.string().min(1, 'Enter a name').max(40))
  // Names appear in the chat and on the leaderboard, so the chat rules apply to them too.
  .refine((value) => !breaksRules(value), 'Choose another name');

// Unknown fields such as "role" are dropped here, so nobody can sign up as an admin.
const signupBody = z.object({ email, password: newPassword, name });
const loginBody = z.object({ email, password: z.string().min(1).max(128) });

/** Generous per address, because a whole hostel or office can share one. */
const PER_IP = { max: 300, timeWindow: '1 minute' };
const SIGNUPS_PER_HOUR = 1_000;

export function registerAuthRoutes(
  app: FastifyInstance,
  sql: Sql,
  redis: Redis | null,
  shared: ReadonlySet<string>,
): void {
  const guesses = new GuessLimit(redis, app.log);
  registerAccountRoutes(app, sql, { guesses, newPassword, shared });
  const signups = new SlidingWindow({
    redis,
    log: app.log,
    name: 'signup',
    max: SIGNUPS_PER_HOUR,
    windowMs: 3_600_000,
  });

  app.post(
    '/api/auth/signup',
    { config: { access: 'public', rateLimit: PER_IP } },
    async (request, reply) => {
      const input = signupBody.parse(request.body);
      if ((await signups.take(request.ip)) > 0) throw tooMany('Too many new accounts from here');
      const passwordHash = await hashPassword(input.password);
      const result = await sql.begin(async (tx) => {
        // The unique constraint decides, so two signups at the same moment cannot both succeed.
        const [user] = await tx<User[]>`
          insert into users (email, password_hash, name)
          values (${input.email}, ${passwordHash}, ${input.name})
          on conflict (email) do nothing
          returning id, email, name, role`;
        return user ? { token: await createSession(tx, user.id), user } : null;
      });
      if (!result) throw new AppError(409, 'EMAIL_TAKEN', 'That email already has an account');
      return reply.status(201).send(result);
    },
  );

  app.post(
    '/api/auth/login',
    { config: { access: 'public', rateLimit: PER_IP } },
    async (request) => {
      const input = loginBody.parse(request.body);
      const [row] = await sql<(User & { passwordHash: string })[]>`
        select id, email, name, role, password_hash from users where email = ${input.email}`;
      const matches = await checkPassword(row?.passwordHash ?? null, input.password, {
        before: async () => {
          const waitMs = await guesses.wait(input.email, request.ip);
          if (waitMs > 0) throw tooMany('Too many wrong passwords. Try again in a minute');
        },
        wrong: () => guesses.wrong(input.email, request.ip),
      });
      if (!matches || !row) {
        request.log.info('Login refused');
        throw unauthorized('Wrong email or password');
      }
      const { passwordHash: _, ...user } = row;
      return { token: await createSession(sql, user.id), user };
    },
  );

  app.get('/api/auth/me', { config: { access: 'user' } }, async (request) => {
    return { user: currentUser(request) };
  });

  app.post('/api/auth/logout', { config: { access: 'user' } }, async (request, reply) => {
    const token = bearerToken(request);
    if (token) await endSession(sql, token);
    return reply.status(204).send();
  });
}

const tooMany = (message: string) => new AppError(429, 'RATE_LIMITED', message);
