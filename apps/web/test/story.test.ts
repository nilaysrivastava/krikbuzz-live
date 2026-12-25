import { expect, test } from 'vitest';
import type { Ball } from '../src/lib/match.ts';
import { bestZone, keyMoments, racesOf, shotsByBatter, turningPoints } from '../src/lib/story.ts';
import { ticksUpTo } from '../src/lib/ticks.ts';
import { serverBalls } from './matches.ts';

const balls = [5, 6, 7].flatMap((seed) => {
  const both = serverBalls(seed);
  return [both.filter(({ run }) => run === 1), both.filter(({ run }) => run === 2)];
});
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

test('the overs of each innings add up to the score', () => {
  for (const match of balls) {
    const races = racesOf(match);
    expect(races).toHaveLength(2);
    races.forEach(({ teamId, overs }, side) => {
      const own = match.filter(({ innings }) => innings === side + 1);
      const end = own.at(-1);
      expect(own.every(({ batter }) => batter.id.startsWith(`${teamId}-`))).toBe(true);
      expect(overs.map(({ over }) => over)).toEqual(overs.map((_, index) => index + 1));
      expect(sum(overs.map(({ runs }) => runs))).toBe(end?.score.runs);
      expect(sum(overs.map(({ wickets }) => wickets))).toBe(end?.score.wickets);
      expect(overs.at(-1)).toMatchObject({ total: end?.score.runs, lost: end?.score.wickets });
    });
  }
});

test('an innings that has just begun is no problem, and nor is no match at all', () => {
  expect(racesOf([])).toEqual([]);
  expect(turningPoints([])).toEqual([]);
  expect(shotsByBatter([])).toEqual([]);
  expect(keyMoments([])).toEqual([]);
  expect(racesOf(balls[0]?.slice(0, 1) ?? [])[0]?.overs).toHaveLength(1);
});

test('the turning points are the balls that moved the win chance most', () => {
  for (const match of balls) {
    const turns = turningPoints(match, 3, 1);
    const jumps = match.map((ball, i) =>
      i === 0
        ? 0
        : Math.abs((ball.winChance?.comets ?? 0) - (match[i - 1]?.winChance?.comets ?? 0)),
    );
    expect(turns.map(({ by }) => by)).toEqual([...jumps].sort((a, b) => b - a).slice(0, 3));
    for (const { ball, index, to, by } of turns) {
      expect(match[index]).toBe(ball);
      const before = match[index - 1]?.winChance?.[to] ?? 0;
      expect((ball.winChance?.[to] ?? 0) - before).toBe(by);
    }
  }
});

test('every run off the bat is on somebody’s shot map', () => {
  for (const match of balls) {
    const batters = shotsByBatter(match);
    expect(sum(batters.map(({ runs }) => runs))).toBe(sum(match.map(({ runsBat }) => runsBat)));
    expect(batters.map(({ runs }) => runs)).toEqual(
      batters.map(({ runs }) => runs).sort((a, b) => b - a),
    );
    for (const { balls: shots, runs } of batters) {
      const zone = bestZone(shots);
      if (runs > 0) expect(zone?.runs).toBeGreaterThan(0);
      expect(zone?.runs ?? 0).toBeLessThanOrEqual(runs);
    }
  }
});

test('catching up shows the moments that matter, in order, and not too many', () => {
  for (const match of balls) {
    const moments = keyMoments(match, 10);
    expect(moments.length).toBeGreaterThan(3);
    expect(moments.length).toBeLessThanOrEqual(10);
    expect(moments.map(({ seq }) => seq)).toEqual(
      moments.map(({ seq }) => seq).sort((a, b) => a - b),
    );
  }
});

test('wickets come before sixes, and an ordinary ball needs a big swing to get in', () => {
  const ball = (seq: number, comets: number, more: Partial<Ball> = {}) =>
    ({
      seq,
      wicket: null,
      runsBat: 0,
      winChance: { comets, tuskers: 100 - comets },
      ...more,
    }) as Ball;
  const wicket = { wicket: { kind: 'bowled' } } as Partial<Ball>;
  const match = [
    ball(1, 50),
    ball(2, 50, { runsBat: 6 }),
    ball(3, 50, wicket),
    ball(4, 50, { runsBat: 4 }),
    ball(5, 65),
    ball(6, 65, wicket),
  ];
  const seqs = (count: number) => keyMoments(match, count).map(({ seq }) => seq);
  expect(seqs(2)).toEqual([3, 6]);
  expect(seqs(3)).toEqual([3, 5, 6]);
  expect(seqs(10)).toEqual([2, 3, 5, 6]);
});

test('the marks on an axis are round numbers that reach past the highest value', () => {
  for (const highest of [1, 6, 9, 14, 23, 31, 60, 99, 154, 187, 240, 260]) {
    const ticks = ticksUpTo(highest);
    expect(ticks[0]).toBe(0);
    expect(ticks.at(-1)).toBeGreaterThanOrEqual(highest);
    expect(ticks.length).toBeLessThanOrEqual(6);
  }
});
