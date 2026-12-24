import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Sql } from '../db/client.ts';
import { forbidden, unauthorized } from '../errors.ts';
import { type User, userForToken } from './sessions.ts';

export type Access = 'public' | 'user' | 'admin';

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Who may call this route. The server refuses to start if a route leaves it out. */
    access?: Access;
  }
  interface FastifyRequest {
    user: User | null;
  }
}

export function bearerToken(request: FastifyRequest): string | null {
  const match = /^Bearer (\S+)$/i.exec(request.headers.authorization ?? '');
  return match?.[1] ?? null;
}

/** The signed-in user, for handlers on routes marked 'user' or 'admin'. */
export function currentUser(request: FastifyRequest): User {
  if (!request.user) throw unauthorized();
  return request.user;
}

/**
 * The one place that decides who gets in. Routes only state who they are for, so there is no
 * per-route check to forget.
 */
export function registerAccessControl(app: FastifyInstance, sql: Sql): void {
  app.decorateRequest('user', null);

  app.addHook('onRoute', (route) => {
    if (!route.config?.access) {
      throw new Error(`${route.method} ${route.url} must declare config.access`);
    }
  });

  // preParsing runs after the rate limiter (onRequest) and before the body is read, so a flood of
  // made-up tokens is cut off before it can reach the database.
  app.addHook('preParsing', async (request) => {
    if (request.is404) return;
    const access = request.routeOptions.config.access;
    if (access === 'public') return;

    const token = bearerToken(request);
    request.user = token ? await userForToken(sql, token) : null;
    if (!request.user) {
      throw unauthorized(token ? 'Your session has expired. Log in again' : undefined);
    }
    if (access === 'user') return;
    if (access === 'admin' && request.user.role === 'admin') return;
    request.log.warn({ userId: request.user.id, url: request.url }, 'Admin access refused');
    throw forbidden();
  });
}
