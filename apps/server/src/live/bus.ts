import type { FastifyBaseLogger } from 'fastify';
import { Redis } from 'ioredis';

/**
 * Carries live messages between servers.
 *
 * Delivery is best effort. Nothing here retries or remembers, because anything that must not be
 * lost is already in Postgres, and each room repairs its own gaps from there.
 */
export interface Bus {
  /** Sends a message to every server, including this one. Never throws and never waits. */
  publish(message: string): void;
  onMessage(handler: (message: string) => void): void;
  /** False while messages may be going missing. Rooms then check the database more often. */
  readonly healthy: boolean;
  close(): Promise<void>;
}

/** For a single server: messages go straight back to the same process. */
export class LocalBus implements Bus {
  readonly healthy = true;
  private readonly handlers: ((message: string) => void)[] = [];

  publish(message: string): void {
    queueMicrotask(() => {
      for (const handler of this.handlers) handler(message);
    });
  }

  onMessage(handler: (message: string) => void): void {
    this.handlers.push(handler);
  }

  async close(): Promise<void> {}
}

const CHANNEL = 'krikbuzz:live';

/** For several servers. Redis needs one connection to publish and another to listen. */
export class RedisBus implements Bus {
  private readonly publisher: Redis;
  private readonly subscriber: Redis;
  private subscribed = false;
  private readonly log: FastifyBaseLogger;

  constructor(url: string, log: FastifyBaseLogger) {
    this.log = log;
    this.publisher = connectRedis(url, log, 'publisher');
    this.subscriber = connectRedis(url, log, 'subscriber');
    this.subscriber.on('ready', () => {
      this.subscriber
        .subscribe(CHANNEL)
        .then(() => {
          this.subscribed = true;
        })
        .catch((err) => log.error({ err }, 'Could not listen on Redis'));
    });
    this.subscriber.on('close', () => {
      this.subscribed = false;
    });
  }

  get healthy(): boolean {
    return this.subscribed && this.publisher.status === 'ready';
  }

  publish(message: string): void {
    this.publisher.publish(CHANNEL, message).catch((err) => {
      this.log.warn({ err: err.message }, 'Live message not published');
    });
  }

  onMessage(handler: (message: string) => void): void {
    this.subscriber.on('message', (_channel, message) => handler(message));
  }

  async close(): Promise<void> {
    this.publisher.disconnect();
    this.subscriber.disconnect();
  }
}

/** A connection that fails fast when Redis is down, so callers are never left hanging. */
export function connectRedis(url: string, log: FastifyBaseLogger, role: string): Redis {
  const redis = new Redis(url, {
    connectionName: `krikbuzz-${role}`,
    connectTimeout: 2_000,
    commandTimeout: 1_000,
    maxRetriesPerRequest: 0,
    enableOfflineQueue: false,
    autoResubscribe: false,
    retryStrategy: (attempt) => Math.min(attempt * 100, 2_000),
  });
  let down = false;
  redis.on('error', (err) => {
    if (!down) log.error({ role, err: err.message }, 'Redis is unavailable');
    down = true;
  });
  redis.on('ready', () => {
    if (down) log.info({ role }, 'Redis is back');
    down = false;
  });
  return redis;
}
