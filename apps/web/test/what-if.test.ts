import { currentInnings } from '@krikbuzz/engine';
import { expect, test } from 'vitest';
import type { Ball } from '../src/lib/match.ts';
import {
  asItWas,
  CHANGES,
  type Change,
  firstThought,
  happened,
  ifItHadBeen,
  momentOf,
} from '../src/lib/what-if.ts';
import { serverBalls } from './matches.ts';

/** One match, with the win chance worked out as thoroughly as on the server. */
const balls = serverBalls(5, 1_000, [1]);
const at = (index: number, match = balls) => {
  const moment = momentOf(match.slice(0, index + 1), 20);
  if (!moment) throw new Error(`no moment at ${index}`);
  return moment;
};
const find = (wanted: (ball: Ball) => unknown) => {
  const index = balls.findIndex(wanted);
  expect(index, 'the match has such a ball').toBeGreaterThanOrEqual(0);
  return index;
};
/** Everything the shot does not decide, so that a real six and an imagined one can be compared. */
const scoreOf = (index: number, change: Change) => {
  const { state } = ifItHadBeen(change, at(index), 1);
  const { runs, wickets, legalBalls, strikerId, nonStrikerId } = currentInnings(state);
  return { runs, wickets, legalBalls, strikerId, nonStrikerId };
};

test('for a ball left as it was, the chance is exactly the one the server sent', () => {
  for (let index = 0; index < balls.length; index += 17) {
    expect(asItWas(at(index)).chance, `ball ${index + 1}`).toEqual(balls[index]?.winChance);
  }
  expect(asItWas(at(balls.length - 1)).chance).toEqual(balls.at(-1)?.winChance);
});

test('choosing what really happened gives the real match', () => {
  for (const change of CHANGES.filter((one) => one !== 'wicket')) {
    const index = find((ball) => happened(ball) === change);
    expect(ifItHadBeen(change, at(index)).chance).toEqual(balls[index]?.winChance);
  }
});

test('changes that one ball and nothing before it', () => {
  const index = find((ball) => happened(ball) === 'dot' && ball.over > 2);
  const real = balls[index] as Ball;
  const six = scoreOf(index, 'six');
  expect(six).toMatchObject({ runs: real.score.runs + 6, wickets: real.score.wickets });
  expect(scoreOf(index, 'wicket')).toMatchObject({
    runs: real.score.runs,
    wickets: real.score.wickets + 1,
  });
  // The batters cross for a single, and only then.
  expect(scoreOf(index, 'one').strikerId).toBe(scoreOf(index, 'dot').nonStrikerId);
  expect(scoreOf(index, 'dot').legalBalls).toBe(six.legalBalls);
});

test('a dropped catch keeps the batter in, and helps their side', () => {
  let better = 0;
  let wickets = 0;
  balls.forEach((ball, index) => {
    if (!ball.wicket || ball.wicket.kind === 'runout') return;
    wickets += 1;
    const out = ball.wicket.batter.id;
    const { state, chance } = ifItHadBeen('dot', at(index));
    const innings = state.innings[ball.innings - 1];
    expect(innings?.batters[out]?.out).toBeNull();
    const side = innings?.battingTeamId ?? '';
    if ((chance[side] ?? 0) >= (ball.winChance?.[side] ?? 0)) better += 1;
  });
  expect(wickets).toBeGreaterThan(5);
  // Chance alone moves the forecast by a point or two, so not every last one has to be higher.
  expect(better / wickets).toBeGreaterThan(0.85);
});

test('works for every kind of ball: the first, a wide, a free hit, and the last', () => {
  const both = serverBalls(5, 1);
  const kinds: ((ball: Ball, index: number, match: Ball[]) => unknown)[] = [
    (_, index) => index === 0,
    (_, index, match) => index === match.length - 1,
    (ball) => ball.extras?.type === 'wide',
    (ball) => ball.extras?.type === 'noball',
    // The free hit.
    (ball, index, match) => !ball.extras && match[index - 1]?.extras?.type === 'noball',
    (ball) => ball.extras?.type === 'legbye',
    (ball) => ball.wicket,
  ];
  let freeHits = 0;
  for (const run of [1, 2]) {
    const match = both.filter((ball) => ball.run === run);
    for (const kind of kinds) {
      const index = match.findIndex(kind);
      if (index < 0) continue;
      const moment = at(index, match);
      if (currentInnings(moment.before).freeHit) freeHits += 1;
      for (const change of CHANGES) {
        const sum = Object.values(ifItHadBeen(change, moment, 10).chance).reduce((a, b) => a + b);
        expect(sum, `${change} at ${index}`).toBe(100);
      }
    }
  }
  expect(freeHits).toBeGreaterThan(0);
});

test('says where the first innings is heading, and nothing once it is over', () => {
  const first = find((ball) => ball.innings === 1 && ball.over === 10);
  const total = ifItHadBeen('six', at(first)).total ?? 0;
  expect(total).toBeGreaterThan(balls[first]?.score.runs ?? 0);
  expect(total).toBeGreaterThanOrEqual(ifItHadBeen('wicket', at(first)).total ?? 999);
  expect(ifItHadBeen('six', at(find((ball) => ball.innings === 2))).total).toBeNull();
});

test('starts with the question fans argue about, and never with what happened', () => {
  for (const ball of balls) expect(firstThought(ball)).not.toBe(happened(ball));
  expect(firstThought(balls[find((ball) => ball.wicket)] as Ball)).toBe('dot');
});

test('gives nothing for a match it cannot rebuild', () => {
  expect(momentOf(balls.slice(40, 60), 20)).toBeNull();
  expect(momentOf(balls.slice(60, 61), 20)).toBeNull();
  expect(momentOf([], 20)).toBeNull();
});
