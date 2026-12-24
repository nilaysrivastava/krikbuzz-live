import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { WebSocketServer } from 'ws';
import { z } from 'zod';
import type { Hub } from './hub.ts';

const MAX_CLIENTS = 5_000;
/** High enough for a whole college or office behind one address. */
const MAX_PER_ADDRESS = 500;

const query = z.object({
  matchId: z.string().min(1).max(40),
  since: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable(),
});

/**
 * Accepts WebSocket connections at /ws?matchId=<id>&since=<seq>.
 *
 * The feed is public and one-way. Fans act through the REST API, where logins and limits apply, so
 * anything sent up this socket is ignored.
 */
export function acceptLiveConnections(app: FastifyInstance, hub: Hub, proxyHops: number): void {
  const sockets = new WebSocketServer({
    noServer: true,
    maxPayload: 1024,
    // Compressing for each fan separately would cost more CPU than the bandwidth is worth.
    perMessageDeflate: false,
  });
  const perAddress = new Map<string, number>();

  app.server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on('error', () => socket.destroy());
    accept(request, socket, head).catch((err) => {
      app.log.error({ err }, 'WebSocket connection failed');
      refuse(socket, 503, 'Service Unavailable');
    });
  });

  async function accept(request: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    const url = new URL(request.url ?? '/', 'http://localhost');
    if (url.pathname !== '/ws') return refuse(socket, 404, 'Not Found');
    const input = query.safeParse({
      matchId: url.searchParams.get('matchId'),
      since: url.searchParams.get('since'),
    });
    if (!input.success) return refuse(socket, 400, 'Bad Request');

    const address = clientAddress(request, proxyHops);
    const open = perAddress.get(address) ?? 0;
    if (open >= MAX_PER_ADDRESS) return refuse(socket, 429, 'Too Many Requests');
    if (hub.clientCount >= MAX_CLIENTS) return refuse(socket, 503, 'Service Unavailable');

    const room = await hub.room(input.data.matchId);
    if (!room) return refuse(socket, 404, 'Not Found');

    sockets.handleUpgrade(request, socket, head, (webSocket) => {
      perAddress.set(address, (perAddress.get(address) ?? 0) + 1);
      webSocket.on('close', () => {
        const left = (perAddress.get(address) ?? 1) - 1;
        if (left > 0) perAddress.set(address, left);
        else perAddress.delete(address);
      });
      hub.connect(room, webSocket, input.data.since);
    });
  }
}

function refuse(socket: Duplex, status: number, reason: string): void {
  socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

/**
 * The caller's address. Each proxy adds the address it saw to the end of X-Forwarded-For, so with
 * two proxies the real caller is second from the end. Anything further left can be faked.
 */
export function clientAddress(request: IncomingMessage, proxyHops: number): string {
  const direct = request.socket.remoteAddress ?? 'unknown';
  if (proxyHops === 0) return direct;
  const header = request.headers['x-forwarded-for'];
  const forwarded = (Array.isArray(header) ? header.join(',') : (header ?? '')).split(',');
  return forwarded.at(-proxyHops)?.trim() || direct;
}
