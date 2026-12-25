import {
  BALLS_PER_OVER,
  type BatterLine,
  currentInnings,
  formatOvers,
  howOut,
  type InningsState,
  type MatchState,
  nextOver,
  playerById,
  resultText,
  runRate,
  symbolFor,
  teamById,
  teamOf,
  zoneFor,
} from '@krikbuzz/engine';
import { lineFor } from '../commentary/pick.ts';
import type { BallRow, MatchRow } from './store.ts';

/** Turns stored rows and scoring state into the JSON the API sends. Nothing here changes data. */

const person = (id: string) => ({ id, name: playerById(id).name });
const teamView = (id: string) => {
  const { name, shortName, color } = teamById(id);
  return { id, name, shortName, color };
};

export type BallMessage = ReturnType<typeof ballView>;

/** One ball, as sent by both the REST API and the WebSocket. */
export function ballView(ball: BallRow) {
  const wicket = ball.wicketKind && ball.playerOutId ? { kind: ball.wicketKind } : null;
  return {
    type: 'ball' as const,
    matchId: ball.matchId,
    seq: ball.seq,
    /** Which time through a looping match this is. */
    run: ball.runNo,
    innings: ball.innings,
    over: ball.overNo,
    ball: ball.ballNo,
    label: `${ball.overNo}.${ball.ballNo}`,
    batter: person(ball.strikerId),
    nonStriker: person(ball.nonStrikerId),
    bowler: person(ball.bowlerId),
    /** Total runs from the ball, extras included. */
    runs: ball.runsBat + ball.extraRuns,
    runsBat: ball.runsBat,
    extras: ball.extraType ? { type: ball.extraType, runs: ball.extraRuns } : null,
    isLegal: ball.isLegal,
    wicket: wicket && {
      ...wicket,
      batter: person(ball.playerOutId ?? ball.strikerId),
      fielder: ball.fielderId ? person(ball.fielderId) : null,
    },
    symbol: symbolFor({
      bowlerId: ball.bowlerId,
      runsBat: ball.runsBat,
      extraType: ball.extraType,
      extraRuns: ball.extraRuns,
      wicket: ball.wicketKind && {
        kind: ball.wicketKind,
        playerOutId: ball.playerOutId ?? ball.strikerId,
        fielderId: ball.fielderId,
      },
      shot: null,
      speedKph: ball.speedKph,
    }),
    shot:
      ball.shotAngle !== null && ball.shotDistance !== null
        ? {
            angle: ball.shotAngle,
            distance: ball.shotDistance,
            zone: zoneFor(ball.shotAngle, playerById(ball.strikerId).batHand),
          }
        : null,
    speedKph: ball.speedKph,
    score: scoreView(ball.scoreRuns, ball.scoreWickets, ball.scoreLegalBalls),
    winChance: chanceView(ball),
    ...commentaryView(ball),
    at: ball.createdAt.toISOString(),
  };
}

/** Each side's chance of winning after this ball, in per cent, by team id. */
function chanceView({ winChance, innings, strikerId, bowlerId }: BallRow) {
  if (winChance === null) return null;
  const [batting, bowling] = [teamOf(strikerId), teamOf(bowlerId)];
  const [first, second] = innings === 1 ? [batting, bowling] : [bowling, batting];
  return { [first]: winChance, [second]: 100 - winChance };
}

/**
 * Every ball has a line the moment it is bowled, from the bank an AI wrote ahead of time. One the
 * model writes for this very ball may replace it soon after.
 */
function commentaryView(ball: BallRow): { commentary: string; commentaryBy: 'ai' | 'ai-bank' } {
  if (ball.commentary) return { commentary: ball.commentary, commentaryBy: 'ai' };
  return { commentary: lineFor(ball), commentaryBy: 'ai-bank' };
}

function scoreView(runs: number, wickets: number, legalBalls: number) {
  return { runs, wickets, overs: formatOvers(legalBalls), runRate: runRate(runs, legalBalls) };
}

/** A match for a list: who is playing and the score of each innings so far. */
export function matchSummary(match: MatchRow, state: MatchState | null) {
  return {
    id: match.id,
    title: match.title,
    venue: match.venue,
    status: match.status,
    oversPerInnings: match.oversPerInnings,
    run: match.runNo,
    lastSeq: match.lastSeq,
    teams: [teamView(match.homeTeamId), teamView(match.awayTeamId)],
    innings: (state?.innings ?? []).map((innings) => ({
      number: innings.number,
      teamId: innings.battingTeamId,
      ...scoreView(innings.runs, innings.wickets, innings.legalBalls),
    })),
    result: state ? resultText(state) : null,
  };
}

/** The full scorecard. */
export function matchDetail(match: MatchRow, state: MatchState | null) {
  const summary = matchSummary(match, state);
  if (!state) return { ...summary, innings: [], live: null, nextOver: null };
  return {
    ...summary,
    innings: state.innings.map((innings) => inningsView(innings, state.oversPerInnings)),
    live: state.status === 'live' ? liveView(currentInnings(state)) : null,
    nextOver: nextOver(state),
  };
}

function liveView(innings: InningsState) {
  return {
    innings: innings.number,
    striker: person(innings.strikerId),
    nonStriker: person(innings.nonStrikerId),
    bowler: innings.bowlerId ? person(innings.bowlerId) : null,
    freeHit: innings.freeHit,
    partnership: innings.partnership,
  };
}

function inningsView(innings: InningsState, oversPerInnings: number) {
  const ballsLeft = oversPerInnings * BALLS_PER_OVER - innings.legalBalls;
  const needed = innings.target === null ? null : Math.max(0, innings.target - innings.runs);
  return {
    number: innings.number,
    teamId: innings.battingTeamId,
    ...scoreView(innings.runs, innings.wickets, innings.legalBalls),
    target: innings.target,
    runsNeeded: needed,
    ballsLeft,
    requiredRate: needed === null || ballsLeft === 0 ? null : runRate(needed, ballsLeft),
    extras: {
      ...innings.extras,
      total: Object.values(innings.extras).reduce((sum, runs) => sum + runs, 0),
    },
    batting: innings.battingOrder.map((id) => batterView(id, innings.batters[id])),
    bowling: Object.entries(innings.bowlers).map(([id, line]) => ({
      ...person(id),
      overs: formatOvers(line.legalBalls),
      maidens: line.maidens,
      runs: line.runs,
      wickets: line.wickets,
      wides: line.wides,
      noballs: line.noballs,
      economy: runRate(line.runs, line.legalBalls),
    })),
    fallOfWickets: innings.fallOfWickets.map((fall) => ({
      wicket: fall.wicket,
      runs: fall.runs,
      overs: fall.overs,
      batter: person(fall.playerId),
    })),
    overByOver: innings.overs.map(({ over, bowlerId, runs, wickets, symbols }) => ({
      over,
      bowler: person(bowlerId),
      runs,
      wickets,
      symbols,
    })),
  };
}

function batterView(id: string, line: BatterLine | undefined) {
  if (!line) return { ...person(id), status: 'yet to bat' as const };
  const { runs, balls, fours, sixes } = line;
  return {
    ...person(id),
    status: line.out ? ('out' as const) : ('not out' as const),
    howOut: line.out ? howOut(line.out) : null,
    runs,
    balls,
    fours,
    sixes,
    strikeRate: balls === 0 ? 0 : Math.round((runs * 10_000) / balls) / 100,
  };
}
