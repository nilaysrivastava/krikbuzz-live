import type { Ball } from '../lib/match.ts';

/** How long the bowler's delivery takes to reach the bat, in milliseconds. */
export const RUN_UP_MS = 430;

/** How long a shot is in motion, and when the result is clear enough to change the score. */
export function shotTiming(ball: Ball): { travels: number; lands: number } {
  const travels = !ball.shot
    ? 0
    : ball.runsBat === 6
      ? 1500
      : ball.runsBat === 4
        ? 1050
        : ball.wicket
          ? 950
          : 380 + ball.shot.distance * 8;
  return { travels, lands: RUN_UP_MS + travels * (ball.runsBat === 6 ? 0.62 : 0.85) };
}
