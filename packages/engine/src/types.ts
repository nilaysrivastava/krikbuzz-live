/** The vocabulary of the scoring engine. Nothing in this package touches a network, clock or database. */

export type BatHand = 'left' | 'right';
export type PlayerRole = 'batter' | 'keeper' | 'allrounder' | 'bowler';
export type BowlingStyle = 'fast' | 'medium' | 'spin';

export interface Player {
  id: string;
  name: string;
  role: PlayerRole;
  batHand: BatHand;
  /** 0 to 100. Only the simulator uses skill; scoring never looks at it. */
  batting: number;
  /** 0 to 100, or 0 for players who do not bowl. */
  bowling: number;
  bowlingStyle: BowlingStyle | null;
}

export interface Team {
  id: string;
  name: string;
  shortName: string;
  /** Hex colour. The web app tints itself with the batting side's colour. */
  color: string;
  /** Eleven players, in batting order. */
  players: readonly Player[];
}

export type ExtraType = 'wide' | 'noball' | 'bye' | 'legbye';
export type WicketKind = 'bowled' | 'caught' | 'lbw' | 'stumped' | 'runout';

export interface Wicket {
  kind: WicketKind;
  playerOutId: string;
  /** Catcher, keeper or thrower. Null for bowled and lbw. */
  fielderId: string | null;
}

/** Where the ball was hit. Angle runs clockwise from straight back past the bowler. */
export interface Shot {
  angle: number;
  /** Metres from the bat. The rope is at BOUNDARY_METRES. */
  distance: number;
}

/** What happened on one ball, before it is applied to the score. */
export interface Delivery {
  bowlerId: string;
  /** Runs credited to the batter. */
  runsBat: number;
  extraType: ExtraType | null;
  /** Total extras on this ball, including the one-run penalty for a wide or no-ball. */
  extraRuns: number;
  wicket: Wicket | null;
  shot: Shot | null;
  speedKph: number;
}

export interface ScoreLine {
  runs: number;
  wickets: number;
  legalBalls: number;
}

/** A delivery plus everything the scorer worked out about it. This is what gets stored. */
export interface ScoredBall extends Delivery {
  innings: 1 | 2;
  /** Completed overs before this ball, so the third over is 2. Matches the "2" in "2.4". */
  over: number;
  /** Position in the over, 1 to 6. A wide or no-ball shares its number with the ball that replaces it. */
  ball: number;
  isLegal: boolean;
  strikerId: string;
  nonStrikerId: string;
  scoreAfter: ScoreLine;
}

export interface BatterLine {
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  out: { kind: WicketKind; bowlerId: string; fielderId: string | null } | null;
}

export interface BowlerLine {
  legalBalls: number;
  runs: number;
  wickets: number;
  maidens: number;
  wides: number;
  noballs: number;
}

export interface OverSummary {
  over: number;
  bowlerId: string;
  runs: number;
  wickets: number;
  /** Runs charged to the bowler, which excludes byes and leg byes. Used for maidens. */
  conceded: number;
  symbols: string[];
}

export interface FallOfWicket {
  wicket: number;
  runs: number;
  overs: string;
  playerId: string;
}

export type InningsEnd = 'all-out' | 'overs-done' | 'target-reached';

export interface InningsState extends ScoreLine {
  number: 1 | 2;
  battingTeamId: string;
  bowlingTeamId: string;
  battingOrder: string[];
  bowlingSquad: string[];
  extras: Record<ExtraType, number>;
  /** Runs needed to win. Null in the first innings. */
  target: number | null;
  strikerId: string;
  nonStrikerId: string;
  /** Index in battingOrder of the next player to walk in. */
  nextBatter: number;
  /** Who is bowling the over in progress. Null between overs. */
  bowlerId: string | null;
  previousBowlerId: string | null;
  freeHit: boolean;
  batters: Record<string, BatterLine>;
  bowlers: Record<string, BowlerLine>;
  overs: OverSummary[];
  fallOfWickets: FallOfWicket[];
  partnership: { runs: number; balls: number };
  ended: InningsEnd | null;
}

export type MatchResult =
  { kind: 'won'; winnerTeamId: string; by: 'runs' | 'wickets'; margin: number } | { kind: 'tied' };

export interface MatchState {
  oversPerInnings: number;
  /** Batting order of the sides: first, then second. */
  sides: [MatchSide, MatchSide];
  /** One entry until the chase starts, then two. */
  innings: InningsState[];
  status: 'live' | 'complete';
  result: MatchResult | null;
}

export interface MatchSide {
  teamId: string;
  playerIds: string[];
}

export interface ApplyResult {
  state: MatchState;
  ball: ScoredBall;
  /** Set when this ball ended an over, or ended the innings part-way through one. */
  overEnded: { innings: 1 | 2; over: number; runs: number } | null;
  inningsEnded: boolean;
  matchEnded: boolean;
}
