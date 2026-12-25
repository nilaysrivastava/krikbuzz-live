import {
  type Bucket,
  bucketFor,
  type MatchState,
  nextOver,
  overOdds,
  pointsFor,
} from '@krikbuzz/engine';
import type { PredictionRow } from '../../../server/src/predictions/store.ts';
import { addBall, type Ball, type MatchView } from './match.ts';

export interface BotPick {
  innings: 1 | 2;
  over: number;
  bucket: Bucket;
  /** How likely it thinks each bucket is, from 0 to 1. */
  odds: Record<Bucket, number>;
}

const keyOf = ({ innings, over }: { innings: number; over: number }) => `${innings}-${over}`;

/** How close another bucket has to be before the bot leaves the safe one in the middle. */
const DARING = 0.08;

/**
 * The likeliest bucket, except that the bot enjoys a risk. The middle one is the likeliest nine times
 * out of ten and never far wrong, so a bot that played for points would hardly ever pick another.
 */
export function daringPick(odds: Record<Bucket, number>): Bucket {
  const side = odds['11+'] >= odds['0-5'] ? '11+' : '0-5';
  return odds[side] > odds['6-10'] - DARING ? side : '6-10';
}

/**
 * The bot that fans play against. It picks the moment an over opens for predictions, using the same
 * forecast as the win chance.
 *
 * It lives on the phone and not on the server. Its picks depend only on the balls, which are the same
 * for everyone, so every fan faces the same bot without a single request.
 */
export class Bot {
  private readonly picks = new Map<string, BotPick>();
  private view: MatchView | null = null;

  /** Brings the bot up to date with a match. Balls it has already seen cost nothing. */
  follow(balls: Ball[], oversPerInnings: number): void {
    const [first] = balls;
    if (!first) return;
    // Another match, or this one fetched again from its first ball.
    if (this.view && (this.view.run !== first.run || this.view.balls[0]?.seq !== first.seq)) {
      this.view = null;
    }
    if (!this.view) this.picks.clear();
    const seen = this.view?.lastSeq ?? 0;
    for (const ball of balls) {
      if (ball.seq <= seen) continue;
      const next = addBall(this.view, ball, oversPerInnings);
      if (typeof next === 'string') return; // The page itself is about to fetch the match again.
      this.view = next;
      this.pick(next.state, ball.seq);
    }
  }

  for(over: { innings: number; over: number }): BotPick | null {
    return this.picks.get(keyOf(over)) ?? null;
  }

  private pick(state: MatchState, seed: number): void {
    const next = nextOver(state);
    if (!next || this.picks.has(keyOf(next))) return;
    const odds = overOdds(state, seed);
    if (odds) this.picks.set(keyOf(next), { ...next, odds, bucket: daringPick(odds) });
  }
}

export interface Duel {
  /** Overs of this match that the fan predicted and that have been scored, oldest first. */
  overs: { innings: number; over: number; me: number; bot: number }[];
  me: number;
  bot: number;
}

/** You against the bot, over by over. Only the overs you predicted count, or it would always win. */
export function duelOf(mine: PredictionRow[], run: number, state: MatchState, bot: Bot): Duel {
  const overs = mine
    .filter((one) => one.run === run && one.status === 'scored')
    .flatMap(({ innings, over, points }) => {
      const pick = bot.for({ innings, over });
      const bowled = state.innings[innings - 1]?.overs.find((line) => line.over === over);
      if (!pick || !bowled) return [];
      return [
        { innings, over, me: points ?? 0, bot: pointsFor(pick.bucket, bucketFor(bowled.runs)) },
      ];
    })
    .sort((a, b) => a.innings - b.innings || a.over - b.over);
  const sum = (who: 'me' | 'bot') => overs.reduce((total, one) => total + one[who], 0);
  return { overs, me: sum('me'), bot: sum('bot') };
}

/** Exactly right how many times in a row, up to now. */
export function streakOf(mine: PredictionRow[]): number {
  const scored = mine
    .filter(({ status }) => status === 'scored')
    .sort((a, b) => b.run - a.run || b.innings - a.innings || b.over - a.over);
  const miss = scored.findIndex(({ points }) => points !== 10);
  return miss === -1 ? scored.length : miss;
}
