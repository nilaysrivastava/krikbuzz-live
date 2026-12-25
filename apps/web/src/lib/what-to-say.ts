import type { Ball } from './match.ts';

/** Balls worth interrupting for. */
const isBig = (ball: Ball) => ball.wicket !== null || ball.runsBat >= 4;

/**
 * Decides what the radio says after a ball.
 *
 * A ball comes every 2.5 seconds and a line takes three or four to say, so it cannot read them all.
 * It finishes what it is saying and skips the ordinary balls in between, but breaks off for a
 * boundary or a wicket. The score at the end of an over waits its turn.
 */
export function whatToSay(
  ball: Ball,
  speaking: boolean,
): { line: boolean; interrupt: boolean; score: boolean } {
  const score = ball.isLegal && ball.ball === 6;
  if (isBig(ball)) return { line: true, interrupt: speaking, score };
  return { line: !speaking, interrupt: false, score };
}
