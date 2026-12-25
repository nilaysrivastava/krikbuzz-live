import { randomUUID } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import type { Redis } from 'ioredis';

/**
 * Allows a number of actions in any stretch of time, not per clock minute. A fixed window would let
 * someone send five messages at the end of one and five more at the start of the next.
 */
export class SlidingWindow {
  private readonly redis: Redis | null;
  private readonly log: FastifyBaseLogger;
  private readonly name: string;
  private readonly max: number;
  private readonly windowMs: number;
  private readonly memory = new Map<string, number[]>();

  constructor(options: {
    redis: Redis | null;
    log: FastifyBaseLogger;
    name: string;
    max: number;
    windowMs: number;
  }) {
    this.redis = options.redis;
    this.log = options.log;
    this.name = options.name;
    this.max = options.max;
    this.windowMs = options.windowMs;
  }

  /**
   * Uses one action. Returns 0 if allowed, or how many milliseconds to wait. A lower `max` is for
   * those who must leave the last places to others.
   */
  take(who: string, max = this.max): Promise<number> {
    return this.ask(who, randomUUID(), max);
  }

  /** Gives the same answer as `take`, but uses nothing. */
  check(who: string): Promise<number> {
    return this.ask(who, '', this.max);
  }

  /** With no id for the action, it only looks. */
  private async ask(who: string, id: string, max: number): Promise<number> {
    if (!this.redis) return this.askMemory(who, id, max);
    try {
      const key = `krikbuzz:window:${this.name}:${who}`;
      return Number(await this.redis.eval(ASK, 1, key, this.windowMs, max, id));
    } catch (err) {
      // Each server counts for itself until Redis is back, which is still a limit.
      this.log.warn({ err: (err as Error).message, limit: this.name }, 'Limiting from memory');
      return this.askMemory(who, id, max);
    }
  }

  private askMemory(who: string, id: string, max: number): number {
    const now = Date.now();
    const recent = (this.memory.get(who) ?? []).filter((time) => time > now - this.windowMs);
    const [oldest] = recent;
    if (oldest !== undefined && recent.length >= max) return oldest + this.windowMs - now;
    if (id === '') return 0;
    recent.push(now);
    this.memory.set(who, recent);
    if (this.memory.size > 10_000) this.memory.clear();
    return 0;
  }
}

/**
 * Runs inside Redis as one step, so two servers cannot both take the last place. Each action has its
 * own id, because several can happen in the same microsecond and would otherwise count as one.
 */
const ASK = `
  local time = redis.call('TIME')
  local now = time[1] * 1000 + math.floor(time[2] / 1000)
  local window = tonumber(ARGV[1])
  redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, now - window)
  if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[2]) then
    local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
    return math.max(1, tonumber(oldest[2]) + window - now)
  end
  if ARGV[3] == '' then return 0 end
  redis.call('ZADD', KEYS[1], now, ARGV[3])
  redis.call('PEXPIRE', KEYS[1], window)
  return 0`;

/**
 * Limits how much data each address may download in an hour.
 *
 * Counting requests is not enough, because a request of 60 bytes can ask for an hour of balls, which
 * is over a megabyte. Data sent is what the server pays for, so data is what gets counted. Each
 * server keeps its own count in memory. Losing it in a restart does no harm.
 */
export class DownloadLimit {
  private readonly maxBytes: number;
  private readonly used = new Map<string, number>();
  private hour = 0;

  constructor(maxBytes = 500_000_000) {
    this.maxBytes = maxBytes;
  }

  add(address: string, bytes: number): void {
    this.startNewHour();
    this.used.set(address, (this.used.get(address) ?? 0) + bytes);
  }

  isOver(address: string): boolean {
    this.startNewHour();
    return (this.used.get(address) ?? 0) >= this.maxBytes;
  }

  private startNewHour(): void {
    const hour = Math.floor(Date.now() / 3_600_000);
    if (hour !== this.hour) this.used.clear();
    this.hour = hour;
  }
}
