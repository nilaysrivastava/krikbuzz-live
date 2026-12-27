import {
  applyDelivery,
  currentInnings,
  type Delivery,
  type MatchState,
  projectedScore,
  winChance,
} from '@krikbuzz/engine';
import { addBall, type Ball, openingState } from './match.ts';
import { rebuild } from './saved.ts';

/**
 * Changes one ball of the match and asks where it would have led.
 *
 * It uses the same engine, the same 1,000 finishes and the same seed as the win chance the server
 * sends with every ball. So for a ball left as it was, the answer is exactly the server's.
 */
export type Change = 'dot' | 'one' | 'four' | 'six' | 'wicket';
export const CHANGES: Change[] = ['dot', 'one', 'four', 'six', 'wicket'];
const RUNS: Record<Change, number> = { dot: 0, one: 1, four: 4, six: 6, wicket: 0 };

export interface Outlook {
  /** The match right after the ball. */
  state: MatchState;
  /** Whole percentages by team id. */
  chance: Record<string, number>;
  /** Where the first innings is heading, on average. Null once it is over. */
  total: number | null;
}

/** What happened, if it is one of the choices. A two or a wide, for example, is not. */
export function happened(ball: Ball): Change | null {
  if (ball.wicket) return 'wicket';
  if (ball.extras) return null;
  return CHANGES.find((change) => change !== 'wicket' && RUNS[change] === ball.runsBat) ?? null;
}

/** The first thing to try: the one fans argue about. */
export const firstThought = (ball: Ball): Change =>
  ball.wicket ? 'dot' : ball.runsBat >= 4 ? 'wicket' : 'six';

/** One ball, with the match just before and just after it. */
export interface Moment {
  ball: Ball;
  before: MatchState;
  after: MatchState;
}

/** The last of these balls. Slow late in a match, so work it out once for each ball. */
export function momentOf(balls: Ball[], overs: number): Moment | null {
  const ball = balls.at(-1);
  if (!ball) return null;
  const earlier =
    balls.length > 1 ? rebuild({ oversPerInnings: overs, balls: balls.slice(0, -1) }) : null;
  if (balls.length > 1 && !earlier) return null;
  const now = addBall(earlier, ball, overs);
  if (typeof now === 'string') return null;
  return { ball, before: earlier?.state ?? openingState(ball, overs), after: now.state };
}

/** The outlook after the ball as it was bowled. */
export const asItWas = ({ ball, after }: Moment): Outlook => outlookOf(after, ball.seq);

/** The outlook if the ball had gone differently. Tests play out fewer finishes. */
export function ifItHadBeen(change: Change, { ball, before }: Moment, plays?: number): Outlook {
  const { state } = applyDelivery(before, deliveryOf(change, ball, before));
  return outlookOf(state, ball.seq, plays);
}

function deliveryOf(change: Change, { bowler, speedKph }: Ball, before: MatchState): Delivery {
  const { strikerId, freeHit } = currentInnings(before);
  return {
    bowlerId: bowler.id,
    runsBat: RUNS[change],
    extraType: null,
    extraRuns: 0,
    // On a free hit, a batter can only be run out.
    wicket:
      change === 'wicket'
        ? { kind: freeHit ? 'runout' : 'bowled', playerOutId: strikerId, fielderId: null }
        : null,
    shot: null,
    speedKph,
  };
}

function outlookOf(state: MatchState, seq: number, plays?: number): Outlook {
  const live = state.status === 'live';
  return {
    state,
    chance: winChance(state, seq, plays),
    total: live && state.innings.length === 1 ? Math.round(projectedScore(state, seq).runs) : null,
  };
}
