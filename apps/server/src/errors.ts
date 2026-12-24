import type { FastifyError, FastifyInstance } from 'fastify';
import { ZodError } from 'zod';

/** An error whose message is safe to show to the caller. Anything else becomes a plain 500. */
export class AppError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const unauthorized = (message = 'Log in to do this') =>
  new AppError(401, 'UNAUTHORIZED', message);
export const forbidden = () => new AppError(403, 'FORBIDDEN', 'Only an admin can do this');
export const notFound = (what: string) => new AppError(404, 'NOT_FOUND', `${what} not found`);

/** Every error leaves the API in one shape: { error: { code, message } }. */
export function registerErrorHandling(app: FastifyInstance): void {
  app.setNotFoundHandler((_request, reply) => {
    return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'No such endpoint' } });
  });

  app.setErrorHandler((error: FastifyError | AppError | ZodError, request, reply) => {
    if (error instanceof AppError) {
      return reply
        .status(error.status)
        .send({ error: { code: error.code, message: error.message } });
    }
    if (error instanceof ZodError) {
      const fields = error.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
      const message = fields.map((f) => (f.field ? `${f.field}: ${f.message}` : f.message));
      return reply
        .status(400)
        .send({ error: { code: 'INVALID_INPUT', message: message.join('; '), fields } });
    }
    // Fastify's own client errors, such as malformed JSON, an oversized body or a rate limit.
    const status = error.statusCode ?? 500;
    if (status < 500) {
      const code = status === 429 ? 'RATE_LIMITED' : 'BAD_REQUEST';
      return reply.status(status).send({ error: { code, message: error.message } });
    }
    request.log.error({ err: error }, 'Unhandled error');
    return reply
      .status(500)
      .send({ error: { code: 'INTERNAL', message: 'Something went wrong on our side' } });
  });
}
