import type { AddressInfo } from 'node:net';
import { buildApp } from '../src/app.ts';
import { type Bus, LocalBus } from '../src/live/bus.ts';
import { Hub } from '../src/live/hub.ts';
import { acceptLiveConnections } from '../src/live/upgrade.ts';
import { ballView } from '../src/matches/views.ts';
import { playNextBall } from '../src/simulator/play-ball.ts';
import { type Harness, type Json, SECRET } from './harness.ts';

export interface LiveServer {
  url: string;
  hub: Hub;
  bus: Bus;
  stop: () => Promise<void>;
}

/** One running server with real sockets, sharing the harness database. */
export async function startLiveServer(
  h: Harness,
  { bus = new LocalBus() as Bus, keepInMemory = 600 } = {},
): Promise<LiveServer> {
  const app = await buildApp(h.config, h.sql);
  const hub = new Hub({ sql: h.sql, bus, log: app.log, keepInMemory });
  acceptLiveConnections(app, hub, 0);
  await app.listen({ host: '127.0.0.1', port: 0 });
  const { port } = app.server.address() as AddressInfo;
  return {
    url: `ws://127.0.0.1:${port}`,
    hub,
    bus,
    stop: async () => {
      hub.close();
      await app.close();
      await bus.close();
    },
  };
}

/** Bowls balls and announces them, as the leader does. */
export async function bowlLive(h: Harness, bus: Bus, count: number): Promise<number> {
  let seq = 0;
  for (let i = 0; i < count; i++) {
    const played = await playNextBall(h.sql, SECRET, 'demo', h.memory);
    if (!played) throw new Error('The demo is not live');
    bus.publish(JSON.stringify(ballView(played.ball)));
    seq = played.ball.seq;
  }
  return seq;
}

/** A fan using a plain WebSocket, knowing nothing about how the server works. */
export class Fan {
  readonly messages: Json[] = [];
  private readonly socket: WebSocket;
  private waiting: { done: () => boolean; resolve: () => void }[] = [];
  closeCode: number | null = null;

  private constructor(socket: WebSocket) {
    this.socket = socket;
    socket.addEventListener('message', ({ data }) => {
      this.messages.push(JSON.parse(String(data)));
      this.wake();
    });
    socket.addEventListener('close', ({ code }) => {
      this.closeCode = code;
      this.wake();
    });
  }

  static async watch(server: LiveServer, since?: number, matchId = 'demo'): Promise<Fan> {
    const query = new URLSearchParams({ matchId });
    if (since !== undefined) query.set('since', String(since));
    const socket = new WebSocket(`${server.url}/ws?${query}`);
    const fan = new Fan(socket);
    await fan.until(() => fan.messages.length > 0 || fan.closeCode !== null);
    return fan;
  }

  get seqs(): number[] {
    return this.messages.filter((message) => message.type === 'ball').map((ball) => ball.seq);
  }

  /** Waits for something to be true, checking after every message. No sleeping. */
  until(done: () => boolean, ms = 5_000): Promise<void> {
    if (done()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timed out. Got ${this.seqs}`)), ms);
      this.waiting.push({
        done,
        resolve: () => {
          clearTimeout(timer);
          resolve();
        },
      });
    });
  }

  reaches(seq: number): Promise<void> {
    return this.until(() => this.seqs.at(-1) === seq);
  }

  async leave(): Promise<void> {
    this.socket.close();
    await this.until(() => this.closeCode !== null);
  }

  private wake(): void {
    const ready = this.waiting.filter(({ done }) => done());
    this.waiting = this.waiting.filter((entry) => !ready.includes(entry));
    for (const { resolve } of ready) resolve();
  }
}
