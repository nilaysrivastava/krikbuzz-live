import {
  type InningsState,
  MAX_WICKETS,
  type MatchState,
  playerById,
  resultText,
  runRate,
  teamById,
} from '@krikbuzz/engine';
import { fill, type Gaps } from '../commentary/lines.ts';
import { best, partnerships } from '../matches/stats.ts';
import type { BallRow } from '../matches/store.ts';
import { count, oversText } from '../words.ts';

/** One moment worth remembering. The figure is shown large, with the sentence beside it. */
export interface Highlight {
  label: string;
  figure: string;
  text: string;
}
/** The same, before the facts are put into the sentence. The model only ever sees this form. */
export interface Draft {
  label: string;
  figure: string;
  line: string;
  gaps: Gaps;
}

const who = (id: string) => playerById(id).name;

/**
 * Picks the three highlights of an innings. Code does the picking, from stored balls, so what
 * counts as a highlight never depends on a model.
 *
 * The best batter and the best bowler always make it. The third is whichever of the other stories
 * stands out most.
 */
export function draftHighlights(innings: InningsState, balls: BallRow[]): Draft[] {
  const others = [bigStand(balls), bigOver(innings), collapse(balls), sixHitting(innings)]
    .filter((story) => story !== null)
    .sort((a, b) => b.weight - a.weight);
  return [topBatter(innings), topBowler(innings), others[0]?.draft ?? rate(innings)];
}

export const finish = ({ label, figure, line, gaps }: Draft): Highlight => ({
  label,
  figure,
  text: fill(line, gaps) ?? '',
});

function topBatter(innings: InningsState): Draft {
  const lines = Object.entries(innings.batters).map(([id, line]) => ({ id, ...line }));
  const [top] = best(lines, ({ runs, balls }) => runs - balls / 1000);
  const { id = '', runs = 0, balls = 0, fours = 0, sixes = 0 } = top ?? {};
  return {
    label: 'Top score',
    figure: String(runs),
    line: '{batter} led the way with {runs} from {balls}, including {hits}.',
    gaps: {
      batter: who(id),
      runs: count(runs, 'run'),
      balls: count(balls, 'ball'),
      hits: `${count(fours, 'four')} and ${count(sixes, 'six', 'sixes')}`,
    },
  };
}

function topBowler(innings: InningsState): Draft {
  const lines = Object.entries(innings.bowlers).map(([id, line]) => ({ id, ...line }));
  // Most wickets, then fewest runs.
  const [top] = best(lines, ({ wickets, runs }) => wickets * 1000 - runs);
  const { id = '', runs = 0, wickets = 0, legalBalls = 0 } = top ?? {};
  return {
    label: 'Best bowling',
    figure: `${wickets}/${runs}`,
    line: '{bowler} was the pick of the bowlers: {wickets} for {runs} in {overs}.',
    gaps: {
      bowler: who(id),
      wickets: count(wickets, 'wicket'),
      runs: count(runs, 'run'),
      overs: oversText(legalBalls),
    },
  };
}

interface Story {
  /** Around 1 for something a fan would mention afterwards. */
  weight: number;
  draft: Draft;
}

function bigStand(balls: BallRow[]): Story | null {
  const [top] = best(partnerships(balls), ({ runs }) => runs);
  if (!top) return null;
  const [one, two] = top.batterIds;
  return {
    weight: top.runs / 55,
    draft: {
      label: 'Biggest partnership',
      figure: String(top.runs),
      line: '{batter} and {partner} put on {runs} together from {balls}.',
      gaps: {
        batter: who(one),
        partner: who(two),
        runs: count(top.runs, 'run'),
        balls: count(top.balls, 'ball'),
      },
    },
  };
}

function bigOver(innings: InningsState): Story | null {
  const [top] = best(innings.overs, ({ runs }) => runs);
  if (!top) return null;
  return {
    weight: top.runs / 18,
    draft: {
      label: `Over ${top.over + 1}`,
      figure: String(top.runs),
      line: '{over} was the most expensive: {bowler} went for {runs}.',
      gaps: {
        over: `Over ${top.over + 1}`,
        bowler: who(top.bowlerId),
        runs: count(top.runs, 'run'),
      },
    },
  };
}

/** Three wickets close together. */
const COLLAPSE = { wickets: 3, withinBalls: 12 };
function collapse(balls: BallRow[]): Story | null {
  const falls = balls.flatMap((ball, index) => (ball.wicketKind ? [{ ball, index }] : []));
  const bursts = falls.flatMap((first, i) => {
    const last = falls[i + COLLAPSE.wickets - 1];
    if (!last || last.index - first.index >= COLLAPSE.withinBalls) return [];
    return [{ first, last, length: last.index - first.index + 1 }];
  });
  const [tightest] = best(bursts, ({ length }) => -length);
  if (!tightest) return null;
  const { first, last, length } = tightest;
  const { ball } = first;
  const runs = last.ball.scoreRuns - (ball.scoreRuns - ball.runsBat - ball.extraRuns);
  return {
    weight: 1 + (COLLAPSE.withinBalls - length) / 10,
    draft: {
      label: 'Collapse',
      figure: `${COLLAPSE.wickets} in ${length}`,
      line: '{wickets} fell in {balls}, with only {runs} added.',
      gaps: {
        wickets: `${COLLAPSE.wickets} wickets`,
        balls: count(length, 'ball'),
        runs: count(runs, 'run'),
      },
    },
  };
}

function sixHitting(innings: InningsState): Story | null {
  const total = Object.values(innings.batters).reduce((sum, { sixes }) => sum + sixes, 0);
  if (total === 0) return null;
  return {
    weight: total / 11,
    draft: {
      label: 'Sixes',
      figure: String(total),
      line: '{team} cleared the rope often, with {sixes} in the innings.',
      gaps: { team: teamById(innings.battingTeamId).name, sixes: count(total, 'six', 'sixes') },
    },
  };
}

function rate(innings: InningsState): Draft {
  const perOver = runRate(innings.runs, innings.legalBalls).toFixed(2);
  return {
    label: 'Run rate',
    figure: perOver,
    line: '{team} scored at {rate}.',
    gaps: { team: teamById(innings.battingTeamId).name, rate: `${perOver} runs an over` },
  };
}

/** "Deccan Comets made 168/7. Bengal Tuskers need 169 to win.", or how the match ended. */
export function headlineOf(state: MatchState, innings: InningsState): string {
  const result = resultText(state);
  if (result && innings.number === 2) return `${result}.`;
  const { runs, wickets } = innings;
  const batting = teamById(innings.battingTeamId).name;
  const total = wickets === MAX_WICKETS ? `were all out for ${runs}` : `made ${runs}/${wickets}`;
  return `${batting} ${total}. ${teamById(innings.bowlingTeamId).name} need ${runs + 1} to win.`;
}
