import {
  BALLS_PER_OVER,
  currentInnings,
  formatOvers,
  howOut,
  type InningsState,
  MAX_WICKETS,
  type MatchState,
  playerById,
  resultText,
  runRate,
  teamById,
} from '@krikbuzz/engine';
import { lineFor } from '../commentary/lines.ts';
import { best, partnerships } from '../matches/stats.ts';
import type { BallRow, MatchRow } from '../matches/store.ts';
import { count, listOf, oversText } from '../words.ts';

/** Everything an answer may use. All of it comes from stored balls. */
export interface Facts {
  match: MatchRow;
  state: MatchState;
  /** Every ball of this match so far, oldest first. */
  balls: BallRow[];
}

/** Who or what the question is about. Code finds these in the question, never the model. */
export interface Subject {
  playerId?: string;
  teamId?: string;
  innings?: 1 | 2 | 'current';
  /** Counted from 1, the way people say it. */
  over?: number;
}
const who = (id: string) => playerById(id).name;
const team = (id: string) => teamById(id).name;
const scoreOf = ({ runs, wickets }: InningsState) => `${runs}/${wickets}`;
const oversOf = ({ legalBalls }: InningsState) => oversText(legalBalls);
const strikeRate = ({ runs, balls }: { runs: number; balls: number }) =>
  ((runs * 100) / balls).toFixed(1);
const figures = (runs: number, balls: number) => `${runs} from ${count(balls, 'ball')}`;

/** The innings a question is about. A team is matched by whether it was batting or bowling. */
function inningsFor({ state }: Facts, { teamId, innings }: Subject, side: 'batting' | 'bowling') {
  const number = innings === 'current' ? currentInnings(state).number : innings;
  return state.innings.filter(
    (one) =>
      (!number || one.number === number) &&
      (!teamId || (side === 'batting' ? one.battingTeamId : one.bowlingTeamId) === teamId),
  );
}

/** Says why there is nothing to tell yet, instead of answering about something else. */
function notYet({ teamId, innings }: Subject, side: 'batted' | 'bowled'): string {
  if (teamId) return `${team(teamId)} have not ${side} yet.`;
  return innings === 2 ? 'The second innings has not started yet.' : 'That has not happened yet.';
}

/** ", for Deccan Comets" or " in the match", so an answer always says what it covers. */
function scope({ state }: Facts, { teamId, innings }: Subject): string {
  if (teamId) return ` for ${team(teamId)}`;
  if (!innings) return ' in the match';
  const number = innings === 'current' ? currentInnings(state).number : innings;
  return number === 1 ? ' in the first innings' : ' in the second innings';
}

function battersIn(facts: Facts, subject: Subject) {
  return inningsFor(facts, subject, 'batting').flatMap(({ batters, battingTeamId }) =>
    Object.entries(batters).map(([id, line]) => ({ id, teamId: battingTeamId, ...line })),
  );
}
function bowlersIn(facts: Facts, subject: Subject) {
  return inningsFor(facts, subject, 'bowling').flatMap(({ bowlers, bowlingTeamId }) =>
    Object.entries(bowlers).map(([id, line]) => ({ id, teamId: bowlingTeamId, ...line })),
  );
}
function ballsIn(facts: Facts, subject: Subject, side: 'batting' | 'bowling'): BallRow[] {
  const numbers = inningsFor(facts, subject, side).map(({ number }) => number);
  return facts.balls.filter((ball) => numbers.includes(ball.innings));
}

/** "45 from 30 balls, at 9.00 an over". */
function stillNeeded(state: MatchState): string {
  const now = currentInnings(state);
  const balls = state.oversPerInnings * BALLS_PER_OVER - now.legalBalls;
  const runs = (now.target ?? 0) - now.runs;
  return `${runs} from ${count(balls, 'ball')}, at ${runRate(runs, balls).toFixed(2)} an over`;
}

export function chase(state: MatchState): string {
  const result = resultText(state);
  if (result) return `${result}.`;
  const now = currentInnings(state);
  if (now.target === null) {
    return `There is no target yet. ${team(now.battingTeamId)} are batting first and are ${scoreOf(now)}.`;
  }
  return (
    `${team(now.battingTeamId)} need ${stillNeeded(state)}, with ` +
    `${count(MAX_WICKETS - now.wickets, 'wicket')} in hand. The target is ${now.target}.`
  );
}

export function score(facts: Facts, subject: Subject): string {
  const { state } = facts;
  const chosen = inningsFor(facts, subject, 'batting');
  if (chosen.length === 0) return notYet(subject, 'batted');
  if (subject.over !== undefined) return scoreAfter(facts, chosen, subject.over);
  const innings = chosen.at(-1) ?? currentInnings(state);
  const name = team(innings.battingTeamId);
  if (innings.ended) return `${name} finished on ${scoreOf(innings)} after ${oversOf(innings)}.`;
  const rate = runRate(innings.runs, innings.legalBalls).toFixed(2);
  const now = `${name} are ${scoreOf(innings)} after ${oversOf(innings)}, at ${rate} an over.`;
  return innings.target === null ? now : `${now} They need ${stillNeeded(state)}.`;
}

function scoreAfter({ balls }: Facts, chosen: InningsState[], over: number): string {
  const lines = chosen.map(({ number, battingTeamId }) => {
    const end = balls.findLast(
      (ball) => ball.innings === number && ball.scoreLegalBalls === over * BALLS_PER_OVER,
    );
    return end
      ? `${team(battingTeamId)} were ${end.scoreRuns}/${end.scoreWickets} after ${count(over, 'over')}.`
      : `${team(battingTeamId)} have not completed ${count(over, 'over')}.`;
  });
  return lines.join(' ');
}

export function overs(facts: Facts, subject: Subject): string {
  const over = (subject.over ?? 1) - 1;
  const found = inningsFor(facts, subject, 'batting').flatMap((innings) =>
    innings.overs.filter((one) => one.over === over).map((one) => describeOver(innings, one)),
  );
  return found.length > 0 ? found.join(' ') : `Over ${over + 1} has not been bowled yet.`;
}
function describeOver(innings: InningsState, over: InningsState['overs'][number]): string {
  const wickets = over.wickets > 0 ? ` and ${count(over.wickets, 'wicket')}` : '';
  return (
    `Over ${over.over + 1} of the ${team(innings.battingTeamId)} innings, bowled by ` +
    `${who(over.bowlerId)}: ${count(over.runs, 'run')}${wickets} (${over.symbols.join(' ')}).`
  );
}

export function player({ state }: Facts, { playerId = '' }: Subject): string {
  const lines: string[] = [];
  for (const innings of state.innings) {
    const bat = innings.batters[playerId];
    if (bat) {
      const extras = [
        bat.fours > 0 && count(bat.fours, 'four'),
        bat.sixes > 0 && count(bat.sixes, 'six', 'sixes'),
      ].filter((text) => text !== false);
      const hits = extras.length > 0 ? `, with ${listOf(extras)}` : '';
      const rate = bat.balls > 0 ? `, at a strike rate of ${strikeRate(bat)}` : '';
      const end = bat.out ? `out (${howOut(bat.out)})` : 'not out';
      lines.push(`${who(playerId)}: ${figures(bat.runs, bat.balls)}${hits}${rate}, ${end}.`);
    }
    const bowl = innings.bowlers[playerId];
    if (bowl) {
      lines.push(
        `${who(playerId)} has bowled ${oversText(bowl.legalBalls)}, taking ` +
          `${count(bowl.wickets, 'wicket')} for ${count(bowl.runs, 'run')}, at ` +
          `${runRate(bowl.runs, bowl.legalBalls).toFixed(2)} an over.`,
      );
    }
  }
  return lines.length > 0
    ? lines.join(' ')
    : `${who(playerId)} has not batted or bowled in this match yet.`;
}

export function topScorer(facts: Facts, subject: Subject): string {
  const batters = battersIn(facts, subject);
  if (batters.length === 0) return notYet(subject, 'batted');
  const top = best(batters, ({ runs }) => runs);
  const [first] = top;
  const where = scope(facts, subject);
  if (!first || first.runs === 0) return `Nobody has scored off the bat yet${where}.`;
  if (top.length > 1) {
    const names = top.map(({ id, balls }) => `${who(id)} (${count(balls, 'ball')})`);
    return `${listOf(names)} are level as top scorers${where}, with ${first.runs} each.`;
  }
  const side = subject.teamId ? '' : ` for ${team(first.teamId)}`;
  return `${who(first.id)} is the top scorer${where}, with ${figures(first.runs, first.balls)}${side}.`;
}

export function topBowler(facts: Facts, subject: Subject): string {
  const bowlers = bowlersIn(facts, subject);
  if (bowlers.length === 0) return notYet(subject, 'bowled');
  const top = best(bowlers, ({ wickets }) => wickets).sort((a, b) => a.runs - b.runs);
  const [first] = top;
  const where = scope(facts, subject);
  if (!first || first.wickets === 0) return `No bowler has taken a wicket yet${where}.`;
  if (top.length > 1) {
    const names = top.map(({ id, runs }) => `${who(id)} (for ${runs})`);
    return `${listOf(names)} have the most wickets${where}, with ${first.wickets} each.`;
  }
  const side = subject.teamId ? '' : ` for ${team(first.teamId)}`;
  return (
    `${who(first.id)} has the most wickets${where}: ${first.wickets} for ${first.runs} in ` +
    `${oversText(first.legalBalls)}${side}.`
  );
}

/** Fours or sixes: for one player, or for each side with whoever has hit the most. */
export function hits(facts: Facts, subject: Subject, kind: 'fours' | 'sixes'): string {
  const word = (n: number) => (kind === 'fours' ? count(n, 'four') : count(n, 'six', 'sixes'));
  if (subject.playerId) {
    const { playerId } = subject;
    const line = battersIn(facts, {}).find(({ id }) => id === playerId);
    if (!line) return `${who(playerId)} has not batted yet.`;
    return `${who(playerId)} has hit ${word(line[kind])}.`;
  }
  const batters = battersIn(facts, subject);
  if (batters.length === 0) return notYet(subject, 'batted');
  const sides = inningsFor(facts, subject, 'batting').map(({ battingTeamId }) => {
    const own = batters.filter(({ teamId }) => teamId === battingTeamId);
    const total = own.reduce((sum, line) => sum + line[kind], 0);
    return `${team(battingTeamId)} have hit ${word(total)}.`;
  });
  const most = best(batters, (line) => line[kind]);
  const top = most[0]?.[kind] ?? 0;
  if (top === 0) return sides.join(' ');
  const names = listOf(most.map(({ id }) => who(id)));
  const have = most.length > 1 ? 'share' : 'has';
  return `${sides.join(' ')} ${names} ${have} the most, with ${word(top)}${most.length > 1 ? ' each' : ''}.`;
}

export function extras(facts: Facts, subject: Subject): string {
  const chosen = inningsFor(facts, subject, 'batting');
  if (chosen.length === 0) return notYet(subject, 'batted');
  return chosen
    .map(({ battingTeamId, extras: { wide, noball, bye, legbye } }) => {
      const total = wide + noball + bye + legbye;
      return (
        `The ${team(battingTeamId)} innings has ${count(total, 'extra')} ` +
        `(wides ${wide}, no-balls ${noball}, byes ${bye}, leg byes ${legbye}).`
      );
    })
    .join(' ');
}

export function wicketsLost(facts: Facts, subject: Subject): string {
  const chosen = inningsFor(facts, subject, 'batting');
  if (chosen.length === 0) return notYet(subject, 'batted');
  return chosen
    .map(({ battingTeamId, wickets }) => {
      return `${team(battingTeamId)} have lost ${count(wickets, 'wicket')}, so ${MAX_WICKETS - wickets} are left.`;
    })
    .join(' ');
}

export function wicketsTaken(facts: Facts, subject: Subject): string {
  const takers = bowlersIn(facts, subject)
    .filter(({ wickets }) => wickets > 0)
    .sort((a, b) => b.wickets - a.wickets || a.runs - b.runs);
  if (takers.length === 0) return `No bowler has taken a wicket yet${scope(facts, subject)}.`;
  const names = takers.map(({ id, wickets }) => `${who(id)} ${wickets}`);
  return `Wickets by each bowler${scope(facts, subject)}: ${listOf(names)}.`;
}

export function lastWicket(facts: Facts, subject: Subject): string {
  const innings = inningsFor(facts, subject, 'batting').findLast(({ wickets }) => wickets > 0);
  const fall = innings?.fallOfWickets.at(-1);
  const line = innings?.batters[fall?.playerId ?? ''];
  if (!innings || !fall || !line?.out) return `No wicket has fallen yet${scope(facts, subject)}.`;
  return (
    `The last wicket was ${who(fall.playerId)}, ${howOut(line.out)}, for ` +
    `${figures(line.runs, line.balls)}. ${team(innings.battingTeamId)} were ` +
    `${fall.runs}/${fall.wicket} after ${fall.overs} overs.`
  );
}

export function fallOfWickets(facts: Facts, subject: Subject): string {
  const chosen = inningsFor(facts, subject, 'batting').filter(({ wickets }) => wickets > 0);
  if (chosen.length === 0) return `No wicket has fallen yet${scope(facts, subject)}.`;
  return chosen
    .map(({ battingTeamId, fallOfWickets: falls }) => {
      const list = falls.map((f) => `${f.runs}/${f.wicket} (${who(f.playerId)}, ${f.overs})`);
      return `${team(battingTeamId)}: ${list.join(', ')}.`;
    })
    .join(' ');
}

export function bestPartnership(facts: Facts, subject: Subject): string {
  const all = partnerships(ballsIn(facts, subject, 'batting'));
  if (all.length === 0) return notYet(subject, 'batted');
  const [top] = best(all, ({ runs }) => runs);
  if (!top || top.runs === 0) return 'No partnership has scored a run yet.';
  return (
    `The biggest partnership${scope(facts, subject)} is ${figures(top.runs, top.balls)}, between ` +
    `${listOf(top.batterIds.map(who))}.`
  );
}

export function atTheCrease({ state }: Facts, { teamId }: Subject): string {
  const now = currentInnings(state);
  if (teamId && teamId !== now.battingTeamId) return `${team(teamId)} are not batting right now.`;
  if (state.status === 'complete') return `${resultText(state)}. The next match is about to start.`;
  const bat = (id: string) => {
    const line = now.batters[id];
    return `${who(id)} (${figures(line?.runs ?? 0, line?.balls ?? 0)})`;
  };
  return (
    `${bat(now.strikerId)} and ${bat(now.nonStrikerId)} are batting for ` +
    `${team(now.battingTeamId)}. ${who(now.strikerId)} is on strike.`
  );
}

export function bowlingNow({ state }: Facts, { teamId }: Subject): string {
  const now = currentInnings(state);
  if (teamId && teamId !== now.bowlingTeamId) return `${team(teamId)} are not bowling right now.`;
  const id = now.bowlerId ?? now.previousBowlerId;
  const line = id ? now.bowlers[id] : undefined;
  if (!id || !line) return `Nobody has bowled yet in this innings.`;
  const spell = `${line.wickets} for ${line.runs} from ${oversText(line.legalBalls)}`;
  return now.bowlerId
    ? `${who(id)} is bowling for ${team(now.bowlingTeamId)}, with ${spell}.`
    : `It is between overs. ${who(id)} bowled the last one and has ${spell}.`;
}

export function yetToBat({ state }: Facts, { teamId }: Subject): string {
  const now = currentInnings(state);
  if (teamId && teamId !== now.battingTeamId) return `${team(teamId)} are not batting right now.`;
  const waiting = now.battingOrder.filter((id) => !now.batters[id]);
  if (waiting.length === 0) return `Everyone has batted for ${team(now.battingTeamId)}.`;
  return `Still to bat for ${team(now.battingTeamId)}, in order: ${listOf(waiting.map(who))}.`;
}

export function oversLeft({ state }: Facts): string {
  const now = currentInnings(state);
  const left = state.oversPerInnings * BALLS_PER_OVER - now.legalBalls;
  return (
    `${formatOvers(now.legalBalls)} of ${state.oversPerInnings} overs have been bowled in the ` +
    `${team(now.battingTeamId)} innings, so ${formatOvers(left)} are left (${count(left, 'ball')}).`
  );
}

export function result({ state }: Facts): string {
  const text = resultText(state);
  return text ? `${text}.` : `Nobody has won yet. ${chase(state)}`;
}

export function biggestOver(facts: Facts, subject: Subject): string {
  const all = inningsFor(facts, subject, 'batting').flatMap((innings) =>
    innings.overs.map((over) => ({ innings, over })),
  );
  if (all.length === 0) return notYet(subject, 'batted');
  const [top] = best(all, ({ over }) => over.runs);
  return top ? `The biggest over so far: ${describeOver(top.innings, top.over)}` : '';
}

export function lastOver({ state }: Facts): string {
  const now = currentInnings(state);
  const done = now.bowlerId === null ? now.overs : now.overs.slice(0, -1);
  const over = done.at(-1);
  return over ? describeOver(now, over) : 'No over has been completed in this innings yet.';
}
export function thisOver({ state }: Facts): string {
  const now = currentInnings(state);
  const over = now.overs.at(-1);
  if (!over || now.bowlerId === null) return 'It is between overs right now.';
  return describeOver(now, over);
}

export function lastBall({ balls }: Facts): string {
  const ball = balls.at(-1);
  if (!ball) return 'No ball has been bowled yet.';
  return `Ball ${ball.overNo}.${ball.ballNo}: ${lineFor(ball)}`;
}

export function longestSix(facts: Facts, subject: Subject): string {
  const sixes = ballsIn(facts, subject, 'batting').filter(({ runsBat }) => runsBat === 6);
  if (sixes.length === 0) return `Nobody has hit a six yet${scope(facts, subject)}.`;
  const [ball] = best(sixes, ({ shotDistance }) => shotDistance ?? 0);
  if (!ball) return '';
  return (
    `The longest six${scope(facts, subject)} went ${ball.shotDistance} metres, hit by ` +
    `${who(ball.strikerId)} off ${who(ball.bowlerId)}.`
  );
}
export function fastestBall(facts: Facts, subject: Subject): string {
  const [ball] = best(ballsIn(facts, subject, 'bowling'), ({ speedKph }) => speedKph);
  if (!ball) return notYet(subject, 'bowled');
  return (
    `The fastest ball${scope(facts, subject)} was ${ball.speedKph} km/h, from ` +
    `${who(ball.bowlerId)} to ${who(ball.strikerId)}.`
  );
}
export function dotBalls(facts: Facts, subject: Subject): string {
  const chosen = inningsFor(facts, subject, 'batting');
  if (chosen.length === 0) return notYet(subject, 'batted');
  return chosen
    .map(({ battingTeamId, overs: all }) => {
      const dots = all.flatMap(({ symbols }) => symbols).filter((symbol) => symbol === '.').length;
      return `The ${team(battingTeamId)} innings has ${count(dots, 'dot ball')}.`;
    })
    .join(' ');
}

export function fifties(facts: Facts, subject: Subject): string {
  const made = battersIn(facts, subject).filter(({ runs }) => runs >= 50);
  if (made.length === 0) return `Nobody has reached fifty${scope(facts, subject)}.`;
  const names = made.map(({ id, runs, balls }) => `${who(id)} (${figures(runs, balls)})`);
  return `Reached fifty${scope(facts, subject)}: ${listOf(names)}.`;
}

/** Below this many balls, one big hit would decide it. The answer says so. */
const MIN_BALLS = { batter: 10, bowler: 6 };
export function bestStrikeRate(facts: Facts, subject: Subject): string {
  const settled = battersIn(facts, subject).filter(({ balls }) => balls >= MIN_BALLS.batter);
  const [top] = best(settled, ({ runs, balls }) => runs / balls);
  if (!top) return `Nobody has faced ${MIN_BALLS.batter} balls yet${scope(facts, subject)}.`;
  return (
    `${who(top.id)} has the best strike rate${scope(facts, subject)}: ${strikeRate(top)}, with ` +
    `${figures(top.runs, top.balls)} (of batters who have faced ${MIN_BALLS.batter} or more).`
  );
}
export function bestEconomy(facts: Facts, subject: Subject): string {
  const settled = bowlersIn(facts, subject).filter(
    ({ legalBalls }) => legalBalls >= MIN_BALLS.bowler,
  );
  const [top] = best(settled, ({ runs, legalBalls }) => -runs / legalBalls);
  if (!top) return `Nobody has bowled a full over yet${scope(facts, subject)}.`;
  return (
    `${who(top.id)} has the best economy${scope(facts, subject)}: ` +
    `${runRate(top.runs, top.legalBalls).toFixed(2)} an over from ${oversText(top.legalBalls)} ` +
    `(of bowlers with a full over or more).`
  );
}

export function rates(facts: Facts, subject: Subject): string {
  const chosen = inningsFor(facts, subject, 'batting');
  if (chosen.length === 0) return notYet(subject, 'batted');
  const innings = chosen.at(-1) ?? currentInnings(facts.state);
  const rate = runRate(innings.runs, innings.legalBalls).toFixed(2);
  const now = `The ${team(innings.battingTeamId)} run rate is ${rate} an over.`;
  const chasing = innings.target !== null && !innings.ended;
  return chasing ? `${now} They need ${stillNeeded(facts.state)}.` : now;
}

export function teams({ match, state }: Facts): string {
  const [first, second] = state.sides;
  return (
    `${team(first.teamId)} v ${team(second.teamId)} at ${match.venue}, ` +
    `${state.oversPerInnings} overs a side. ${team(first.teamId)} batted first.`
  );
}

export function partnership({ state }: Facts): string {
  const { strikerId, nonStrikerId, partnership: now } = currentInnings(state);
  return `${who(strikerId)} and ${who(nonStrikerId)} have put on ${figures(now.runs, now.balls)}.`;
}
