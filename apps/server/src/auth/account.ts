import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Sql } from '../db/client.ts';
import { AppError } from '../errors.ts';
import { bearerToken, currentUser } from './access.ts';
import type { GuessLimit } from './guesses.ts';
import { checkPassword, hashPassword } from './passwords.ts';
import { digest, type User } from './sessions.ts';

const password = z.string().min(1).max(128);
const PER_IP = { max: 60, timeWindow: '1 minute' };

/**
 * What people may do with their own account. Anything that cannot be undone asks for the password
 * again, so a phone left unlocked is not enough.
 *
 * `shared` holds the emails of the public test logins. Many people use them at once, so nobody may
 * change them for everyone else.
 */
export function registerAccountRoutes(
  app: FastifyInstance,
  sql: Sql,
  { guesses, newPassword, shared }: Options,
): void {
  const mine = { config: { access: 'user', rateLimit: PER_IP } } as const;
  const change = z.object({ current: password, next: newPassword });
  const remove = z.object({ password });

  /** The signed-in user, unless the account is a shared one. */
  function owner(request: FastifyRequest): User {
    const user = currentUser(request);
    if (shared.has(user.email)) {
      throw new AppError(403, 'SHARED_ACCOUNT', 'This is a shared test account. Make your own');
    }
    return user;
  }

  /** Guesses here count together with guesses at the login page. */
  async function confirm(request: FastifyRequest, user: User, attempt: string): Promise<void> {
    const [row] = await sql<{ passwordHash: string }[]>`
      select password_hash from users where id = ${user.id}`;
    const right = await checkPassword(row?.passwordHash ?? null, attempt, {
      before: async () => {
        if ((await guesses.wait(user.email, request.ip)) > 0) {
          throw new AppError(
            429,
            'RATE_LIMITED',
            'Too many wrong passwords. Try again in a minute',
          );
        }
      },
      wrong: () => guesses.wrong(user.email, request.ip),
    });
    // Not 401, which would tell the page that the session has ended.
    if (!right) throw new AppError(403, 'WRONG_PASSWORD', 'That is not your password');
  }

  app.post('/api/auth/password', mine, async (request, reply) => {
    const user = owner(request);
    const { current, next } = change.parse(request.body);
    await confirm(request, user, current);
    const passwordHash = await hashPassword(next);
    const here = digest(bearerToken(request) ?? '');
    // Someone who changes a password often fears that another person knows it, so everyone else is
    // signed out in the same step.
    await sql.begin(async (tx) => {
      await tx`update users set password_hash = ${passwordHash} where id = ${user.id}`;
      await tx`delete from sessions where user_id = ${user.id} and token_hash <> ${here}`;
    });
    request.log.info({ audit: 'password', userId: user.id }, 'Password changed');
    return reply.status(204).send();
  });

  app.post('/api/auth/logout-everywhere', mine, async (request, reply) => {
    await sql`delete from sessions where user_id = ${owner(request).id}`;
    return reply.status(204).send();
  });

  /** Takes the fan's predictions, messages, alerts and sessions with it. */
  app.delete('/api/auth/me', mine, async (request, reply) => {
    const user = owner(request);
    await confirm(request, user, remove.parse(request.body).password);
    await sql`delete from users where id = ${user.id}`;
    request.log.info({ audit: 'delete', userId: user.id }, 'Account deleted');
    return reply.status(204).send();
  });
}

interface Options {
  guesses: GuessLimit;
  /** The rule for new passwords, which is the same as when signing up. */
  newPassword: z.ZodType<string>;
  shared: ReadonlySet<string>;
}
