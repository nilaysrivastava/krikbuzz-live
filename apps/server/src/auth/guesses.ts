import type { FastifyBaseLogger } from 'fastify';
import type { Redis } from 'ioredis';
import { SlidingWindow } from '../limits.ts';

const WINDOW_MS = 60_000;
/** Wrong passwords for one account from one address. Enough for anyone who has half forgotten it. */
const FROM_ONE_ADDRESS = 10;
/** Wrong passwords for one account from everywhere, for an attacker with many addresses. */
const FROM_EVERYWHERE = 100;

/**
 * Slows down guessing at passwords, without letting anyone lock somebody else out.
 *
 * Only wrong passwords count, so fifty people can use one test login at the same moment. And while
 * an account is under attack, an address that has not guessed wrong yet may still try. The owner
 * gets in, and an attacker gets one guess a minute from each new address.
 */
export class GuessLimit {
  private readonly here: SlidingWindow;
  private readonly everywhere: SlidingWindow;
  private readonly hasGuessedWrong: SlidingWindow;

  constructor(redis: Redis | null, log: FastifyBaseLogger) {
    const window = (name: string, max: number) =>
      new SlidingWindow({ redis, log, name, max, windowMs: WINDOW_MS });
    this.here = window('guess-here', FROM_ONE_ADDRESS);
    this.everywhere = window('guess-everywhere', FROM_EVERYWHERE);
    this.hasGuessedWrong = window('guess-wrong', 1);
  }

  /** How many milliseconds this address must wait before trying this account. Usually 0. */
  async wait(email: string, address: string): Promise<number> {
    const who = `${address} ${email}`;
    const here = await this.here.check(who);
    if (here > 0) return here;
    if ((await this.everywhere.check(email)) === 0) return 0;
    return this.hasGuessedWrong.check(who);
  }

  async wrong(email: string, address: string): Promise<void> {
    const who = `${address} ${email}`;
    await Promise.all([
      this.here.take(who),
      this.everywhere.take(email),
      this.hasGuessedWrong.take(who),
    ]);
  }
}
