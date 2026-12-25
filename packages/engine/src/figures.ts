import type { BatterLine, BowlerLine, MatchState } from './types.ts';

/** What one player did in a match. Null for the part they took no part in. */
export interface PlayerFigures {
  playerId: string;
  batting: BatterLine | null;
  bowling: BowlerLine | null;
}

export function playerFigures(state: MatchState): PlayerFigures[] {
  const batters = Object.assign({}, ...state.innings.map((innings) => innings.batters));
  const bowlers = Object.assign({}, ...state.innings.map((innings) => innings.bowlers));
  return state.sides
    .flatMap((side) => side.playerIds)
    .map((playerId) => ({
      playerId,
      batting: batters[playerId] ?? null,
      bowling: bowlers[playerId] ?? null,
    }));
}

/**
 * How much a player did for the side, to pick the player of the match. A run is a point, with one
 * more for a four and two for a six. A wicket is worth 25, and every run given away costs half.
 */
export function impactOf({ batting, bowling }: PlayerFigures): number {
  const withBat = batting ? batting.runs + batting.fours + batting.sixes * 2 : 0;
  // A bowler starts each over with four points and loses them as runs go. That is eight an over.
  const withBall = bowling
    ? bowling.wickets * 25 + (bowling.legalBalls / 6) * 4 - bowling.runs * 0.5
    : 0;
  return withBat + withBall;
}

/** The player with the most impact, from the side that won. After a tie, from either. */
export function playerOfMatch(state: MatchState): string {
  const winner = state.result?.kind === 'won' ? state.result.winnerTeamId : null;
  const eligible = state.sides
    .filter((side) => winner === null || side.teamId === winner)
    .flatMap((side) => side.playerIds);
  const [best] = playerFigures(state)
    .filter(({ playerId }) => eligible.includes(playerId))
    .sort((a, b) => impactOf(b) - impactOf(a));
  if (!best) throw new Error('A side always has players');
  return best.playerId;
}
