import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Sql } from '../db/client.ts';
import { AppError, unauthorized } from '../errors.ts';
import { bearerToken, currentUser } from './access.ts';
import { checkPassword, hashPassword } from './passwords.ts';
import { createSession, endSession, type User } from './sessions.ts';

const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
// The upper limit stops someone sending a huge password to waste CPU.
const newPassword = z.string().min(8, 'Use at least 8 characters').max(128);
const name = z
  .string()
  .transform((value) => value.replace(/[\p{C}\s]+/gu, ' ').trim())
  .pipe(z.string().min(1, 'Enter a name').max(40));

// Unknown fields such as "role" are dropped here, so nobody can sign up as an admin.
const signupBody = z.object({ email, password: newPassword, name });
const loginBody = z.object({ email, password: z.string().min(1).max(128) });

/** Generous per address, because a whole hostel or office can share one. Strict per account. */
const PER_IP = { max: 300, timeWindow: '1 minute' };
const PER_ACCOUNT = { max: 30, timeWindow: '1 minute' };

export function registerAuthRoutes(app: FastifyInstance, sql: Sql): void {
  const accountLimit = app.createRateLimit({
    ...PER_ACCOUNT,
    keyGenerator: (request) => `login:${loginBody.shape.email.parse(emailOf(request.body))}`,
  });

  app.post(
    '/api/auth/signup',
    { config: { access: 'public', rateLimit: PER_IP } },
    async (request, reply) => {
      const input = signupBody.parse(request.body);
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
      const limit = await accountLimit(request);
      if (!limit.isAllowed && limit.isExceeded) {
        throw new AppError(429, 'RATE_LIMITED', 'Too many attempts. Try again in a minute');
      }
      const [row] = await sql<(User & { passwordHash: string })[]>`
        select id, email, name, role, password_hash from users where email = ${input.email}`;
      if (!(await checkPassword(row?.passwordHash ?? null, input.password)) || !row) {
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

function emailOf(body: unknown): unknown {
  return typeof body === 'object' && body !== null && 'email' in body ? body.email : undefined;
}
