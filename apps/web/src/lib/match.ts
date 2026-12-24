import { applyDelivery, createMatch, type MatchState, nextOver, teamById } from '@krikbuzz/engine';
import type { BallMessage } from '../../../server/src/matches/views.ts';

export type Ball = BallMessage;

/** Everything the page knows about the match, worked out from its balls alone. */
export interface MatchView {
  /** Which time through the looping match this is. */
  run: number;
  lastSeq: number;
  state: MatchState;
  balls: Ball[];
}

/**
 * Adds the next ball. The score is calculated here with the same engine the server uses, then
 * checked against the score the server sent with the ball.
 *
 * Returns 'duplicate' for a ball we already have, or 'broken' if this copy of the match can no
 * longer be trusted and must be fetched again from the start.
 */
export function addBall(
  view: MatchView | null,
  ball: Ball,
  oversPerInnings: number,
): MatchView | 'duplicate' | 'broken' {
  if (view && ball.seq <= view.lastSeq) return 'duplicate';
  if (view && ball.seq !== view.lastSeq + 1) return 'broken';

  const fresh = !view || view.run !== ball.run;
  const before = fresh ? openingState(ball, oversPerInnings) : view.state;
  try {
    const { state, ball: scored } = applyDelivery(before, {
      bowlerId: ball.bowler.id,
      runsBat: ball.runsBat,
      extraType: ball.extras?.type ?? null,
      extraRuns: ball.extras?.runs ?? 0,
      wicket: ball.wicket && {
        kind: ball.wicket.kind,
        playerOutId: ball.wicket.batter.id,
        fielderId: ball.wicket.fielder?.id ?? null,
      },
      shot: ball.shot,
      speedKph: ball.speedKph,
    });
    const agrees =
      scored.strikerId === ball.batter.id &&
      scored.scoreAfter.runs === ball.score.runs &&
      scored.scoreAfter.wickets === ball.score.wickets;
    if (!agrees) return 'broken';
    const balls = fresh ? [ball] : [...view.balls, ball];
    return { run: ball.run, lastSeq: ball.seq, state, balls };
  } catch {
    return 'broken';
  }
}

/**
 * Whether the over on offer can no longer be predicted, because a ball has moved the match on.
 *
 * The page shows a ball a moment after it arrives, once the shot lands. The server closed the over
 * when the ball was bowled, so the page must not wait to do the same.
 */
export function hasClosed(shown: MatchView, newest: MatchView): boolean {
  const offered = nextOver(shown.state);
  const now = nextOver(newest.state);
  return (
    newest.run !== shown.run || now?.innings !== offered?.innings || now?.over !== offered?.over
  );
}

export const teamOf = (playerId: string): string => playerId.slice(0, playerId.lastIndexOf('-'));

function openingState(first: Ball, oversPerInnings: number): MatchState {
  const side = (teamId: string) => ({
    teamId,
    playerIds: teamById(teamId).players.map((player) => player.id),
  });
  return createMatch(
    [side(teamOf(first.batter.id)), side(teamOf(first.bowler.id))],
    oversPerInnings,
  );
}
