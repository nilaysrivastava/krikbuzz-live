import { createHash, randomBytes } from 'node:crypto';
import type { Queryable } from '../db/client.ts';

export type Role = 'fan' | 'admin';
export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
}

const SESSION_DAYS = 14;
const TOKEN_SHAPE = /^kb_[A-Za-z0-9_-]{43}$/;

export const digest = (token: string): Buffer => createHash('sha256').update(token).digest();

/** Starts a session. The token is returned once and only its hash is stored. */
export async function createSession(sql: Queryable, userId: string): Promise<string> {
  const token = `kb_${randomBytes(32).toString('base64url')}`;
  await sql`
    insert into sessions (token_hash, user_id, expires_at)
    values (${digest(token)}, ${userId}, now() + make_interval(days => ${SESSION_DAYS}))`;
  return token;
}

/** Finds who a token belongs to. The role is read fresh, so a demotion applies immediately. */
export async function userForToken(sql: Queryable, token: string): Promise<User | null> {
  if (!TOKEN_SHAPE.test(token)) return null;
  const [user] = await sql<User[]>`
    select u.id, u.email, u.name, u.role
    from sessions s join users u on u.id = s.user_id
    where s.token_hash = ${digest(token)} and s.expires_at > now()`;
  return user ?? null;
}

export async function endSession(sql: Queryable, token: string): Promise<void> {
  await sql`delete from sessions where token_hash = ${digest(token)}`;
}

export async function deleteExpiredSessions(sql: Queryable): Promise<void> {
  await sql`delete from sessions where expires_at <= now()`;
}
