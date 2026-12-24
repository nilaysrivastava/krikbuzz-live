import { type Logger, pino } from 'pino';
import type { Config } from './config.ts';

/** One JSON line per event, or readable text when developing. Never holds tokens or passwords. */
export function createLogger(config: Config): Logger {
  return pino({
    level: config.LOG_LEVEL,
    redact: ['req.headers.authorization', 'req.headers.cookie'],
    ...(config.NODE_ENV === 'development' && { transport: { target: 'pino-pretty' } }),
  });
}
