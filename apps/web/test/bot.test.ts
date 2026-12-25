import { BUCKETS, bucketFor, nextOver, pointsFor } from '@krikbuzz/engine';
import { expect, test } from 'vitest';
import type { PredictionRow } from '../../server/src/predictions/store.ts';
import { Bot, daringPick, duelOf, streakOf } from '../src/lib/bot.ts';
import { addBall, type Ball, type MatchView } from '../src/lib/match.ts';
import { racesOf } from '../src/lib/story.ts';
import { serverBalls } from './matches.ts';

const both = serverBalls(9, 1);
const first = both.filter(({ run }) => run === 1);
const second = both.filter(({ run }) => run === 2);
const viewOf = (balls: Ball[]) =>
  balls.reduce<MatchView | null>((view, ball) => addBall(view, ball, 20) as MatchView, null);
const allPicks = (bot: Bot) =>
  [1, 2].flatMap((innings) =>
    Array.from({ length: 20 }, (_, over) => bot.for({ innings, over })?.bucket ?? null),
  );

test('is the same bot for someone who watched every ball and someone who has just arrived', () => {
  const watching = new Bot();
  for (let i = 1; i <= first.length; i++) watching.follow(first.slice(0, i), 20);
  const arriving = new Bot();
  arriving.follow(first, 20);
  expect(allPicks(arriving)).toEqual(allPicks(watching));
  expect(allPicks(arriving).filter(Boolean).length).toBeGreaterThan(30);
});

test('has picked before an over starts, for every over that opens', () => {
  const bot = new Bot();
  let view: MatchView | null = null;
  for (const ball of first) {
    view = addBall(view, ball, 20) as MatchView;
    bot.follow(view.balls, 20);
    const next = nextOver(view.state);
    if (next) expect(bot.for(next)).not.toBeNull();
  }
});

test('forgets the last match when the next one starts', () => {
  const bot = new Bot();
  bot.follow(first, 20);
  bot.follow(second.slice(0, 1), 20);
  expect(allPicks(bot).filter(Boolean)).toHaveLength(1);
});

test('takes a risk when it is close, and only then', () => {
  expect(daringPick({ '0-5': 0.25, '6-10': 0.4, '11+': 0.35 })).toBe('11+');
  expect(daringPick({ '0-5': 0.37, '6-10': 0.42, '11+': 0.21 })).toBe('0-5');
  expect(daringPick({ '0-5': 0.25, '6-10': 0.45, '11+': 0.3 })).toBe('6-10');
});

test('is worth playing against: it varies its picks, and scores well enough', () => {
  const totals = { bot: 0, '0-5': 0, '6-10': 0, '11+': 0 };
  const picked = { '0-5': 0, '6-10': 0, '11+': 0 };
  let overs = 0;
  for (const seed of [9, 10, 11, 12, 13, 14]) {
    const balls = serverBalls(seed, 1);
    for (const run of [1, 2]) {
      const match = balls.filter((ball) => ball.run === run);
      const bot = new Bot();
      bot.follow(match, 20);
      racesOf(match).forEach((race, side) => {
        for (const { over, runs } of race.overs) {
          const pick = bot.for({ innings: side + 1, over: over - 1 });
          if (!pick) continue;
          overs += 1;
          picked[pick.bucket] += 1;
          const actual = bucketFor(runs);
          totals.bot += pointsFor(pick.bucket, actual);
          for (const bucket of BUCKETS) totals[bucket] += pointsFor(bucket, actual);
        }
      });
    }
  }
  expect(totals.bot).toBeGreaterThan(Math.max(totals['0-5'], totals['11+']));
  for (const bucket of BUCKETS) expect(picked[bucket] / overs, bucket).toBeGreaterThan(0.08);
  expect(picked['6-10'] / overs).toBeLessThan(0.75);
  // Twelve whole matches, which takes a few seconds on a slow machine.
}, 20_000);

const mine = (over: number, points: number | null, more: Partial<PredictionRow> = {}) =>
  ({
    run: 1,
    innings: 1,
    over,
    bucket: '6-10',
    status: points === null ? 'open' : 'scored',
    points,
    ...more,
  }) as PredictionRow;

test('only the overs you predicted count, and only in this match', () => {
  const bot = new Bot();
  bot.follow(first, 20);
  const state = viewOf(first)?.state;
  if (!state) throw new Error('No match');
  const predictions = [mine(7, 3), mine(4, 10), mine(9, null), mine(5, 10, { run: 0 })];
  const duel = duelOf(predictions, 1, state, bot);
  expect(duel.overs.map(({ over }) => over)).toEqual([4, 7]);
  expect(duel.me).toBe(13);
  const expected = [4, 7].map((over) => {
    const runs = state.innings[0]?.overs.find((line) => line.over === over)?.runs ?? -1;
    return pointsFor(bot.for({ innings: 1, over })?.bucket ?? '0-5', bucketFor(runs));
  });
  expect(duel.bot).toBe((expected[0] ?? 0) + (expected[1] ?? 0));
});

test('a streak counts back from the latest over, across matches', () => {
  expect(streakOf([])).toBe(0);
  expect(streakOf([mine(3, 3), mine(2, 10)])).toBe(0);
  expect(streakOf([mine(1, 0), mine(2, 10), mine(3, 10), mine(4, null)])).toBe(2);
  expect(streakOf([mine(19, 10), mine(1, 10, { run: 2 })])).toBe(2);
});
