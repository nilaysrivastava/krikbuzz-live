import {
  applyDelivery,
  currentInnings,
  type Delivery,
  type MatchState,
  projectedScore,
  winChance,
} from '@krikbuzz/engine';
import { type Ball, openingState } from './match.ts';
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

/** The outlook after the last of these balls, as it was bowled. */
export function asItWas(balls: Ball[], overs: number): Outlook | null {
  const view = rebuild({ oversPerInnings: overs, balls });
  return view && outlookOf(view.state, view.lastSeq);
}

/** The outlook if the last of these balls had gone differently. */
export function ifItHadBeen(change: Change, balls: Ball[], overs: number): Outlook | null {
  const last = balls.at(-1);
  if (!last) return null;
  const earlier = balls.slice(0, -1);
  const before =
    earlier.length === 0
      ? openingState(last, overs)
      : rebuild({ oversPerInnings: overs, balls: earlier })?.state;
  if (!before) return null;
  return outlookOf(applyDelivery(before, deliveryOf(change, last, before)).state, last.seq);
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

function outlookOf(state: MatchState, seq: number): Outlook {
  const live = state.status === 'live';
  return {
    state,
    chance: winChance(state, seq),
    total: live && state.innings.length === 1 ? Math.round(projectedScore(state, seq).runs) : null,
  };
}
