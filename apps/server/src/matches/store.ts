import {
  applyDelivery,
  createMatch,
  type Delivery,
  type ExtraType,
  type MatchSide,
  type MatchState,
  type Outcome,
  type ScoredBall,
  teamById,
  type WicketKind,
} from '@krikbuzz/engine';
import type { Queryable } from '../db/client.ts';

export interface MatchRow {
  id: string;
  title: string;
  venue: string;
  homeTeamId: string;
  awayTeamId: string;
  oversPerInnings: number;
  loops: boolean;
  status: 'scheduled' | 'live' | 'completed';
  runNo: number;
  runFirstSeq: number;
  lastSeq: number;
  battingFirstId: string | null;
  currentInnings: number;
  currentOver: number;
  nextOutcome: Outcome | null;
  updatedAt: Date;
}

export interface BallRow {
  matchId: string;
  seq: number;
  runNo: number;
  innings: 1 | 2;
  overNo: number;
  ballNo: number;
  strikerId: string;
  nonStrikerId: string;
  bowlerId: string;
  runsBat: number;
  extraType: ExtraType | null;
  extraRuns: number;
  isLegal: boolean;
  wicketKind: WicketKind | null;
  playerOutId: string | null;
  fielderId: string | null;
  shotAngle: number | null;
  shotDistance: number | null;
  speedKph: number;
  scoreRuns: number;
  scoreWickets: number;
  scoreLegalBalls: number;
  /** For the side batting first, in per cent. */
  winChance: number | null;
  createdAt: Date;
  /** The line written by the model, if there is one yet. */
  commentary?: string | null;
}

export async function listMatches(sql: Queryable): Promise<MatchRow[]> {
  return sql<MatchRow[]>`select * from matches order by loops desc, id`;
}

export async function findMatch(sql: Queryable, id: string): Promise<MatchRow | null> {
  const [match] = await sql<MatchRow[]>`select * from matches where id = ${id}`;
  return match ?? null;
}

/** Every stored ball after `seq`, oldest first. */
export async function ballsAfter(
  sql: Queryable,
  matchId: string,
  seq: number,
  upTo = Number.MAX_SAFE_INTEGER,
  limit: number | null = null,
): Promise<BallRow[]> {
  return sql<BallRow[]>`
    select b.*, c.text as commentary
    from balls b left join commentary c on c.match_id = b.match_id and c.seq = b.seq
    where b.match_id = ${matchId} and b.seq > ${seq} and b.seq <= ${upTo}
    order by b.seq
    limit ${limit}`;
}

export function insertBall(
  sql: Queryable,
  matchId: string,
  seq: number,
  run: number,
  b: ScoredBall,
  winChance: number,
) {
  const row = {
    matchId,
    seq,
    runNo: run,
    innings: b.innings,
    overNo: b.over,
    ballNo: b.ball,
    strikerId: b.strikerId,
    nonStrikerId: b.nonStrikerId,
    bowlerId: b.bowlerId,
    runsBat: b.runsBat,
    extraType: b.extraType,
    extraRuns: b.extraRuns,
    wicketKind: b.wicket?.kind ?? null,
    playerOutId: b.wicket?.playerOutId ?? null,
    fielderId: b.wicket?.fielderId ?? null,
    shotAngle: b.shot?.angle ?? null,
    shotDistance: b.shot?.distance ?? null,
    speedKph: b.speedKph,
    scoreRuns: b.scoreAfter.runs,
    scoreWickets: b.scoreAfter.wickets,
    scoreLegalBalls: b.scoreAfter.legalBalls,
    winChance,
  };
  return sql<BallRow[]>`insert into balls ${sql(row)} returning *`;
}

export interface Snapshot {
  runNo: number;
  seq: number;
  state: MatchState;
}

/** Works out the score by replaying stored balls. Pass an earlier snapshot to replay only new ones. */
export async function replay(
  sql: Queryable,
  match: MatchRow,
  earlier?: Snapshot,
): Promise<Snapshot | null> {
  if (match.runNo === 0 || !match.battingFirstId) return null;
  const reusable = earlier?.runNo === match.runNo && earlier.seq <= match.lastSeq;
  const start: Snapshot = reusable
    ? earlier
    : { runNo: match.runNo, seq: match.runFirstSeq - 1, state: openingState(match) };
  if (start.seq === match.lastSeq) return start;

  const balls = await ballsAfter(sql, match.id, start.seq, match.lastSeq);
  const state = balls.reduce((s, ball) => applyDelivery(s, toDelivery(ball)).state, start.state);
  return { runNo: match.runNo, seq: match.lastSeq, state };
}

export function openingState(
  match: Pick<MatchRow, 'homeTeamId' | 'awayTeamId' | 'battingFirstId' | 'oversPerInnings'>,
): MatchState {
  const { homeTeamId, awayTeamId, battingFirstId, oversPerInnings } = match;
  const first = battingFirstId === awayTeamId ? awayTeamId : homeTeamId;
  const second = first === homeTeamId ? awayTeamId : homeTeamId;
  return createMatch([sideOf(first), sideOf(second)], oversPerInnings);
}

function sideOf(teamId: string): MatchSide {
  return { teamId, playerIds: teamById(teamId).players.map((player) => player.id) };
}

function toDelivery(ball: BallRow): Delivery {
  return {
    bowlerId: ball.bowlerId,
    runsBat: ball.runsBat,
    extraType: ball.extraType,
    extraRuns: ball.extraRuns,
    wicket:
      ball.wicketKind && ball.playerOutId
        ? { kind: ball.wicketKind, playerOutId: ball.playerOutId, fielderId: ball.fielderId }
        : null,
    shot:
      ball.shotAngle !== null && ball.shotDistance !== null
        ? { angle: ball.shotAngle, distance: ball.shotDistance }
        : null,
    speedKph: ball.speedKph,
  };
}

/** Remembers the latest score of each match, so a page view replays only the newest balls. */
export class ScoreReader {
  private readonly sql: Queryable;
  private readonly latest = new Map<string, Snapshot>();

  constructor(sql: Queryable) {
    this.sql = sql;
  }

  async read(match: MatchRow): Promise<MatchState | null> {
    const snapshot = await replay(this.sql, match, this.latest.get(match.id));
    const known = this.latest.get(match.id);
    if (snapshot && (!known || snapshot.seq >= known.seq)) this.latest.set(match.id, snapshot);
    return snapshot?.state ?? null;
  }
}
