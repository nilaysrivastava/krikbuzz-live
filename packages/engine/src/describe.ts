import { currentInnings } from './scoring.ts';
import { playerById, teamById } from './teams.ts';
import type { BatterLine, MatchState } from './types.ts';

/** How a scorecard describes a dismissal, such as "c Gowda b Qazi". */
export function howOut(out: NonNullable<BatterLine['out']>): string {
  const bowler = playerById(out.bowlerId).name;
  const fielder = out.fielderId ? playerById(out.fielderId).name : null;
  switch (out.kind) {
    case 'bowled':
      return `b ${bowler}`;
    case 'lbw':
      return `lbw b ${bowler}`;
    case 'caught':
      return out.fielderId === out.bowlerId ? `c & b ${bowler}` : `c ${fielder} b ${bowler}`;
    case 'stumped':
      return `st ${fielder} b ${bowler}`;
    case 'runout':
      return fielder ? `run out (${fielder})` : 'run out';
  }
}

export function resultText(state: MatchState): string | null {
  if (!state.result) return null;
  if (state.result.kind === 'tied') return 'Match tied';
  const { winnerTeamId, by, margin } = state.result;
  const unit = margin === 1 ? by.slice(0, -1) : by;
  return `${teamById(winnerTeamId).name} won by ${margin} ${unit}`;
}

/** The next over that has not started, which is the one fans can predict. */
export function nextOver(state: MatchState): { innings: 1 | 2; over: number } | null {
  if (state.status !== 'live') return null;
  const innings = currentInnings(state);
  const latest = innings.overs.at(-1);
  if (!latest) return { innings: innings.number, over: 0 };
  if (latest.over + 1 < state.oversPerInnings) {
    return { innings: innings.number, over: latest.over + 1 };
  }
  return innings.number === 1 ? { innings: 2, over: 0 } : null;
}
