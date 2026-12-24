import type {
  ApplyResult,
  BatterLine,
  BowlerLine,
  Delivery,
  InningsState,
  MatchResult,
  MatchSide,
  MatchState,
  OverSummary,
  ScoredBall,
} from './types.ts';

export const BALLS_PER_OVER = 6;
export const MAX_WICKETS = 10;

/** Thrown when a delivery breaks the laws of the game. It means a bug upstream, never bad user input. */
export class InvalidDelivery extends Error {
  override name = 'InvalidDelivery';
}

/** 20 legal balls is "3.2": three completed overs and two balls. */
export function formatOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / BALLS_PER_OVER)}.${legalBalls % BALLS_PER_OVER}`;
}

/** Runs per over, to two decimals. Uses balls, not the "3.2" notation, which is not a decimal. */
export function runRate(runs: number, legalBalls: number): number {
  if (legalBalls === 0) return 0;
  return Math.round((runs * BALLS_PER_OVER * 100) / legalBalls) / 100;
}

/** In a 20-over match each bowler may bowl 4 overs; in a 5-over match, 1. */
export function maxOversPerBowler(oversPerInnings: number): number {
  return Math.ceil(oversPerInnings / 5);
}

export function currentInnings(state: MatchState): InningsState {
  const innings = state.innings.at(-1);
  if (!innings) throw new Error('A match always has at least one innings');
  return innings;
}

export function createMatch(sides: [MatchSide, MatchSide], oversPerInnings: number): MatchState {
  return {
    oversPerInnings,
    sides,
    innings: [openInnings(1, sides[0], sides[1], null)],
    status: 'live',
    result: null,
  };
}

function openInnings(
  number: 1 | 2,
  batting: MatchSide,
  bowling: MatchSide,
  target: number | null,
): InningsState {
  const [striker, nonStriker] = batting.playerIds;
  if (!striker || !nonStriker || batting.playerIds.length !== MAX_WICKETS + 1) {
    throw new Error(`${batting.teamId} needs exactly eleven players`);
  }
  return {
    number,
    battingTeamId: batting.teamId,
    bowlingTeamId: bowling.teamId,
    battingOrder: [...batting.playerIds],
    bowlingSquad: [...bowling.playerIds],
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    extras: { wide: 0, noball: 0, bye: 0, legbye: 0 },
    target,
    strikerId: striker,
    nonStrikerId: nonStriker,
    nextBatter: 2,
    bowlerId: null,
    previousBowlerId: null,
    freeHit: false,
    batters: { [striker]: newBatter(), [nonStriker]: newBatter() },
    bowlers: {},
    overs: [],
    fallOfWickets: [],
    partnership: { runs: 0, balls: 0 },
    ended: null,
  };
}

const newBatter = (): BatterLine => ({ runs: 0, balls: 0, fours: 0, sixes: 0, out: null });
const newBowler = (): BowlerLine => ({
  legalBalls: 0,
  runs: 0,
  wickets: 0,
  maidens: 0,
  wides: 0,
  noballs: 0,
});

/**
 * Applies one ball and returns a new state. The input state is never changed, so a failed
 * database write cannot leave the in-memory score ahead of the stored one.
 */
export function applyDelivery(previous: MatchState, delivery: Delivery): ApplyResult {
  if (previous.status === 'complete') throw new InvalidDelivery('The match is over');
  const state = structuredClone(previous);
  const innings = currentInnings(state);
  assertLegalMove(innings, delivery, state.oversPerInnings);

  const isLegal = delivery.extraType !== 'wide' && delivery.extraType !== 'noball';
  const strikerId = innings.strikerId;
  const nonStrikerId = innings.nonStrikerId;
  const over = Math.floor(innings.legalBalls / BALLS_PER_OVER);
  const ballInOver = (innings.legalBalls % BALLS_PER_OVER) + 1;

  const overSummary = openOverIfNeeded(innings, over, delivery.bowlerId);
  addRuns(innings, overSummary, delivery, isLegal);
  overSummary.symbols.push(symbolFor(delivery));

  // Batters change ends when they physically run an odd number. A wide's penalty run is not run.
  if (runsRun(delivery) % 2 === 1) swapEnds(innings);
  if (delivery.wicket) recordWicket(innings, overSummary, delivery);

  // A free hit follows a no-ball, and survives any wide or further no-ball bowled in its place.
  innings.freeHit = delivery.extraType === 'noball' || (innings.freeHit && !isLegal);

  const overDone = isLegal && innings.legalBalls % BALLS_PER_OVER === 0;
  if (overDone) closeOver(innings, overSummary);

  innings.ended = inningsEnd(innings, state.oversPerInnings);
  if (innings.ended) finishInnings(state, innings);

  const ball: ScoredBall = {
    ...delivery,
    innings: innings.number,
    over,
    ball: ballInOver,
    isLegal,
    strikerId,
    nonStrikerId,
    scoreAfter: {
      runs: innings.runs,
      wickets: innings.wickets,
      legalBalls: innings.legalBalls,
    },
  };

  return {
    state,
    ball,
    overEnded:
      overDone || innings.ended ? { innings: innings.number, over, runs: overSummary.runs } : null,
    inningsEnded: innings.ended !== null,
    matchEnded: state.status === 'complete',
  };
}

function openOverIfNeeded(innings: InningsState, over: number, bowlerId: string): OverSummary {
  const latest = innings.overs.at(-1);
  if (latest?.over === over) return latest;
  innings.bowlerId = bowlerId;
  innings.bowlers[bowlerId] ??= newBowler();
  const summary: OverSummary = { over, bowlerId, runs: 0, wickets: 0, conceded: 0, symbols: [] };
  innings.overs.push(summary);
  return summary;
}

function addRuns(
  innings: InningsState,
  over: OverSummary,
  delivery: Delivery,
  isLegal: boolean,
): void {
  const { runsBat, extraType, extraRuns } = delivery;
  const total = runsBat + extraRuns;
  const batter = lineOf(innings.batters, innings.strikerId);
  const bowler = lineOf(innings.bowlers, delivery.bowlerId);

  innings.runs += total;
  innings.partnership.runs += total;
  over.runs += total;
  if (extraType) innings.extras[extraType] += extraRuns;

  batter.runs += runsBat;
  if (runsBat === 4) batter.fours += 1;
  if (runsBat === 6) batter.sixes += 1;
  // A no-ball counts as a ball faced. A wide does not, because it could not be hit.
  if (extraType !== 'wide') {
    batter.balls += 1;
    innings.partnership.balls += 1;
  }

  // Byes and leg byes are not the bowler's fault.
  const conceded = extraType === 'bye' || extraType === 'legbye' ? 0 : total;
  bowler.runs += conceded;
  over.conceded += conceded;
  if (extraType === 'wide') bowler.wides += 1;
  if (extraType === 'noball') bowler.noballs += 1;

  if (isLegal) {
    innings.legalBalls += 1;
    bowler.legalBalls += 1;
  }
}

function recordWicket(innings: InningsState, over: OverSummary, delivery: Delivery): void {
  const wicket = delivery.wicket;
  if (!wicket) return;
  lineOf(innings.batters, wicket.playerOutId).out = {
    kind: wicket.kind,
    bowlerId: delivery.bowlerId,
    fielderId: wicket.fielderId,
  };
  innings.wickets += 1;
  over.wickets += 1;
  if (wicket.kind !== 'runout') lineOf(innings.bowlers, delivery.bowlerId).wickets += 1;

  innings.fallOfWickets.push({
    wicket: innings.wickets,
    runs: innings.runs,
    overs: formatOvers(innings.legalBalls),
    playerId: wicket.playerOutId,
  });
  innings.partnership = { runs: 0, balls: 0 };

  const incoming = innings.battingOrder[innings.nextBatter];
  if (!incoming) return; // All out: nobody is left to come in.
  innings.nextBatter += 1;
  innings.batters[incoming] = newBatter();
  if (wicket.playerOutId === innings.strikerId) innings.strikerId = incoming;
  else innings.nonStrikerId = incoming;
}

function closeOver(innings: InningsState, over: OverSummary): void {
  if (over.conceded === 0) lineOf(innings.bowlers, over.bowlerId).maidens += 1;
  innings.previousBowlerId = over.bowlerId;
  innings.bowlerId = null;
  swapEnds(innings);
}

function inningsEnd(innings: InningsState, oversPerInnings: number): InningsState['ended'] {
  // Checked first: a winning hit wins the match even if it also used up the last ball.
  if (innings.target !== null && innings.runs >= innings.target) return 'target-reached';
  if (innings.wickets === MAX_WICKETS) return 'all-out';
  if (innings.legalBalls === oversPerInnings * BALLS_PER_OVER) return 'overs-done';
  return null;
}

function finishInnings(state: MatchState, innings: InningsState): void {
  if (innings.number === 1) {
    state.innings.push(openInnings(2, state.sides[1], state.sides[0], innings.runs + 1));
    return;
  }
  state.status = 'complete';
  state.result = resultOf(innings);
}

function resultOf(chase: InningsState): MatchResult {
  const target = chase.target ?? 0;
  if (chase.runs >= target) {
    return {
      kind: 'won',
      winnerTeamId: chase.battingTeamId,
      by: 'wickets',
      margin: MAX_WICKETS - chase.wickets,
    };
  }
  const shortBy = target - 1 - chase.runs;
  if (shortBy === 0) return { kind: 'tied' };
  return { kind: 'won', winnerTeamId: chase.bowlingTeamId, by: 'runs', margin: shortBy };
}

function swapEnds(innings: InningsState): void {
  [innings.strikerId, innings.nonStrikerId] = [innings.nonStrikerId, innings.strikerId];
}

function runsRun({ runsBat, extraType, extraRuns }: Delivery): number {
  if (extraType === 'wide' || extraType === 'noball') return runsBat + extraRuns - 1;
  return runsBat + extraRuns;
}

/** The short form shown in an over strip: ".", "4", "W", "wd", "nb+2", "1lb". */
export function symbolFor(delivery: Delivery): string {
  const { wicket, runsBat, extraType, extraRuns } = delivery;
  if (wicket) return 'W';
  switch (extraType) {
    case 'wide':
      return extraRuns > 1 ? `wd+${extraRuns - 1}` : 'wd';
    case 'noball':
      return runsBat > 0 ? `nb+${runsBat}` : 'nb';
    case 'bye':
      return `${extraRuns}b`;
    case 'legbye':
      return `${extraRuns}lb`;
    case null:
      return runsBat === 0 ? '.' : String(runsBat);
  }
}

function lineOf<T>(lines: Record<string, T>, id: string): T {
  const line = lines[id];
  if (!line) throw new InvalidDelivery(`${id} is not in play`);
  return line;
}

function assertLegalMove(innings: InningsState, delivery: Delivery, oversPerInnings: number): void {
  const reject = (reason: string): never => {
    throw new InvalidDelivery(reason);
  };
  const { bowlerId, runsBat, extraType, extraRuns, wicket } = delivery;

  if (!innings.bowlingSquad.includes(bowlerId)) reject(`${bowlerId} is not in the fielding side`);
  if (innings.bowlerId !== null) {
    if (innings.bowlerId !== bowlerId) reject('The bowler cannot change during an over');
  } else {
    if (innings.previousBowlerId === bowlerId) reject('A bowler cannot bowl consecutive overs');
    const bowled = (innings.bowlers[bowlerId]?.legalBalls ?? 0) / BALLS_PER_OVER;
    if (bowled >= maxOversPerBowler(oversPerInnings)) reject('The bowler has no overs left');
  }

  if (!Number.isInteger(runsBat) || runsBat < 0 || runsBat > 6)
    reject('Batter runs must be 0 to 6');
  if (!Number.isInteger(extraRuns) || extraRuns < 0 || extraRuns > 6)
    reject('Extras must be 0 to 6');
  if (extraType === null && extraRuns !== 0) reject('Extra runs need an extra type');
  if (extraType !== null && extraRuns === 0) reject('An extra is worth at least one run');
  if (extraType === 'noball' && extraRuns !== 1) reject('A no-ball adds exactly one extra');
  if (extraType !== null && extraType !== 'noball' && runsBat !== 0) {
    reject('The batter cannot score off a wide, bye or leg bye');
  }

  if (!wicket) return;
  if (wicket.playerOutId !== innings.strikerId) {
    if (wicket.playerOutId !== innings.nonStrikerId) reject('The dismissed player is not batting');
    if (wicket.kind !== 'runout') reject('Only a run out can dismiss the non-striker');
  }
  if (wicket.kind === 'runout') return;
  if (innings.freeHit || extraType === 'noball') reject('Only a run out is possible on this ball');
  if (extraType === 'wide' && wicket.kind !== 'stumped')
    reject('That dismissal needs a legal ball');
  if (extraType === 'bye' || extraType === 'legbye') reject('No byes when the batter is out');
  if (runsBat !== 0) reject('No runs can be scored when the batter is out this way');
}
