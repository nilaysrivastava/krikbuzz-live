import type { FastifyBaseLogger } from 'fastify';
import type { WebSocket } from 'ws';
import type { Queryable } from '../db/client.ts';
import type { Bus } from './bus.ts';
import { Client } from './client.ts';
import { Crowd } from './crowd.ts';
import { Room } from './room.ts';

interface Options {
  sql: Queryable;
  bus: Bus;
  log: FastifyBaseLogger;
  /** Shared with the parts that need to know whether anyone is watching. */
  crowd?: Crowd;
  /** Balls each room keeps in memory. Tests make this small to exercise the database path. */
  keepInMemory?: number;
}

const CHECK_EVERY_MS = 500;
/** With a working bus, this much silence means a message was lost. Balls are 2.5 s apart. */
const QUIET_MS = 3_000;
const PING_EVERY_MS = 25_000;
const COUNT_EVERY_MS = 2_000;
/** Close code for "the server is restarting, reconnect". */
const SERVICE_RESTART = 1012;

/** All the rooms on this server. */
export class Hub {
  private readonly options: Options;
  private readonly rooms = new Map<string, Room>();
  private readonly timers: NodeJS.Timeout[] = [];
  private readonly crowd: Crowd;
  /** The number each room was last told. */
  private readonly told = new Map<string, number>();

  constructor(options: Options) {
    this.options = options;
    this.crowd = options.crowd ?? new Crowd(options.bus);
    options.bus.onMessage((message) => this.receive(message));
    this.timers.push(
      setInterval(() => this.checkForMissedBalls(), CHECK_EVERY_MS),
      setInterval(() => this.checkConnections(), PING_EVERY_MS),
      setInterval(() => this.countFans(), COUNT_EVERY_MS),
    );
  }

  /** The room for a match, or null if there is no such match. */
  async room(matchId: string): Promise<Room | null> {
    let room = this.rooms.get(matchId);
    if (!room) {
      const { sql, log, keepInMemory } = this.options;
      room = new Room(matchId, sql, log, keepInMemory);
      this.rooms.set(matchId, room);
    }
    try {
      if (await room.opened) return room;
      this.rooms.delete(matchId);
      return null;
    } catch (err) {
      this.rooms.delete(matchId); // Let the next visitor try again.
      throw err;
    }
  }

  connect(
    room: Room,
    socket: WebSocket,
    since: number | null,
    onSent?: (bytes: number) => void,
  ): void {
    const client = new Client(socket, onSent);
    socket.on('close', () => room.clients.delete(client));
    socket.on('error', () => socket.terminate());
    room.admit(client, since, this.crowd.watching(room.matchId)).catch((err) => {
      this.options.log.error({ err, matchId: room.matchId }, 'Could not replay the feed');
      client.close(SERVICE_RESTART, 'Please reconnect');
    });
  }

  get clientCount(): number {
    let count = 0;
    for (const room of this.rooms.values()) count += room.clients.size;
    return count;
  }

  /** Tells every fan to reconnect, which moves them to another server. */
  close(): void {
    for (const timer of this.timers) clearInterval(timer);
    for (const room of this.rooms.values()) {
      for (const client of room.clients) client.close(SERVICE_RESTART, 'Server restarting');
    }
  }

  private receive(message: string): void {
    const { type, matchId, seq, run, ballSeq, text } = JSON.parse(message);
    if (type === 'crowd') return; // Between servers only.
    const room = this.rooms.get(matchId);
    if (!room) return; // Nobody here is watching that match.
    if (type === 'ball') void room.offer(seq, run, message);
    else if (type === 'commentary') void room.addCommentary(ballSeq, text, message);
    else room.broadcast(message);
  }

  private checkForMissedBalls(): void {
    const quietFor = this.options.bus.healthy ? QUIET_MS : CHECK_EVERY_MS;
    for (const room of this.rooms.values()) room.checkForMissed(quietFor);
  }

  /** Tells the other servers how many fans are here, and fans how many are watching in all. */
  private countFans(): void {
    for (const room of this.rooms.values()) {
      const { matchId, clients } = room;
      this.crowd.report(matchId, clients.size);
      const count = this.crowd.watching(matchId);
      if (this.told.get(matchId) === count) continue;
      this.told.set(matchId, count);
      room.broadcast(JSON.stringify({ type: 'watching', matchId, count }));
    }
  }

  private checkConnections(): void {
    for (const room of this.rooms.values()) {
      for (const client of room.clients) client.checkAlive();
    }
  }
}
