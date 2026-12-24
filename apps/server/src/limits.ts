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

  /** Uses one action. Returns 0 if allowed, or how many milliseconds to wait. */
  async take(who: string): Promise<number> {
    if (!this.redis) return this.takeFromMemory(who);
    try {
      const key = `krikbuzz:window:${this.name}:${who}`;
      const wait = await this.redis.eval(TAKE, 1, key, this.windowMs, this.max, randomUUID());
      return Number(wait);
    } catch (err) {
      // Each server counts for itself until Redis is back, which is still a limit.
      this.log.warn({ err: (err as Error).message, limit: this.name }, 'Limiting from memory');
      return this.takeFromMemory(who);
    }
  }

  private takeFromMemory(who: string): number {
    const now = Date.now();
    const recent = (this.memory.get(who) ?? []).filter((time) => time > now - this.windowMs);
    const [oldest] = recent;
    if (oldest !== undefined && recent.length >= this.max) return oldest + this.windowMs - now;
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
const TAKE = `
  local time = redis.call('TIME')
  local now = time[1] * 1000 + math.floor(time[2] / 1000)
  local window = tonumber(ARGV[1])
  redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, now - window)
  if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[2]) then
    local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
    return math.max(1, tonumber(oldest[2]) + window - now)
  end
  redis.call('ZADD', KEYS[1], now, ARGV[3])
  redis.call('PEXPIRE', KEYS[1], window)
  return 0`;
