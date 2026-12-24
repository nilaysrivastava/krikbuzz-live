import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';

/**
 * What the browser may load. Scripts come only from this server, so even if someone managed to put
 * markup on the page, it could not run code or read a login token.
 */
export const PAGE_POLICY = {
  defaultSrc: ["'self'"],
  scriptSrc: ["'self'"],
  // Animations set inline styles.
  styleSrc: ["'self'", "'unsafe-inline'"],
  imgSrc: ["'self'", 'data:', 'blob:'],
  fontSrc: ["'self'"],
  connectSrc: ["'self'", 'ws:', 'wss:'],
  // The confetti draws from a small worker.
  workerSrc: ["'self'", 'blob:'],
  objectSrc: ["'none'"],
  frameAncestors: ["'none'"],
  baseUri: ["'self'"],
  formAction: ["'self'"],
  upgradeInsecureRequests: null,
};

/** Asking by voice needs the microphone. Nothing here needs the rest. */
export const PERMISSIONS = 'microphone=(self), camera=(), geolocation=(), payment=(), usb=()';

/** Serves the built web app from the same address as the API, so there is no CORS to get wrong. */
export async function serveWebApp(app: FastifyInstance, folder: string): Promise<void> {
  if (!existsSync(join(folder, 'index.html'))) {
    app.log.warn({ folder }, 'No web app found, serving the API only');
    return;
  }
  // The files are listed once, and only these names are ever served. A request for anything else,
  // such as "/../.env", is not a file we know.
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  const files = new Set(
    entries
      .filter((entry) => entry.isFile())
      .map((entry) => relative(folder, join(entry.parentPath, entry.name)).split(sep).join('/')),
  );
  await app.register(fastifyStatic, { root: folder, serve: false, cacheControl: false });

  app.get<{ Params: { '*': string } }>(
    '/*',
    { config: { access: 'public' }, logLevel: 'warn' },
    async (request, reply) => {
      const path = request.params['*'];
      if (path.startsWith('api/')) return reply.callNotFound();
      const file = files.has(path) ? path : 'index.html';
      // Page addresses have no dot. A missing file does, and must be a 404, not the page.
      if (file !== path && path.includes('.')) return reply.callNotFound();
      // Built files have a fingerprint in their name, so they never change. The page itself is
      // checked every time, so fans get a new release on their next visit.
      const forever = file.startsWith('assets/');
      reply.header('cache-control', forever ? 'public, max-age=31536000, immutable' : 'no-cache');
      return reply.sendFile(file);
    },
  );
}
