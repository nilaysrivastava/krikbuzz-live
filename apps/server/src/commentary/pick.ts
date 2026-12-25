import type { BallRow } from '../matches/store.ts';
import { BANK } from './bank.ts';
import { problemWith } from './check.ts';
import { fill, gapsFor, kindOf } from './lines.ts';

/** Has no factor in common with the size of any list, so stepping by it reaches every line. */
const STEP = 17;

/**
 * Picks a line from the bank for a ball, with its gaps still open.
 *
 * Counting from `seq` means the same ball always gets the same line, on any server and at any time,
 * and a line is not heard again until the others have had their turn. A line that is not true of
 * this ball, such as one about spin for a fast bowler, is passed over.
 */
export function openLineFor(ball: BallRow): string {
  const lines: readonly string[] = BANK[kindOf(ball)];
  const at = (tries: number) => lines[(ball.seq + tries * STEP) % lines.length] ?? '';
  for (let tries = 0; tries < lines.length; tries++) {
    if (!problemWith(at(tries), ball)) return at(tries);
  }
  return at(0); // Never needed: a test finds a line for every kind of ball.
}

/**
 * The line a ball goes out with. Nothing here waits for a model, so there is always commentary,
 * however slow or broken the model is.
 */
export const lineFor = (ball: BallRow): string => fill(openLineFor(ball), gapsFor(ball)) ?? '';
