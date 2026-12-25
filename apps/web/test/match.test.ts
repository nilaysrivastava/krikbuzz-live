import { nextOver } from '@krikbuzz/engine';
import { expect, test } from 'vitest';
import { addBall, type Ball, hasClosed, type MatchView, swingOf } from '../src/lib/match.ts';
import { rebuild } from '../src/lib/saved.ts';
import { serverBalls } from './matches.ts';

const balls = serverBalls();
const follow = (list: Ball[], from: MatchView | null = null) =>
  list.reduce<MatchView | null>((view, ball) => {
    const next = addBall(view, ball, 20);
    if (typeof next === 'string') throw new Error(`${next} at ${ball.seq}`);
    return next;
  }, from);

test('the page works out the same match as the server, through a loop into the next', () => {
  const secondStarts = balls.findIndex((ball) => ball.run === 2);
  const first = follow(balls.slice(0, secondStarts));
  expect(first?.state.status).toBe('complete');
  expect(first?.balls).toHaveLength(secondStarts);

  const both = follow(balls.slice(secondStarts), first);
  expect(both?.run).toBe(2);
  expect(both?.balls).toHaveLength(balls.length - secondStarts);
  expect(both?.state.innings.at(-1)?.runs).toBe(balls.at(-1)?.score.runs);
});

test('a repeated ball is ignored', () => {
  const view = follow(balls.slice(0, 30));
  expect(addBall(view, balls[29] as Ball, 20)).toBe('duplicate');
  expect(addBall(view, balls[3] as Ball, 20)).toBe('duplicate');
});

test('a missing ball, or a score that disagrees, is never papered over', () => {
  const view = follow(balls.slice(0, 30));
  const next = balls[30] as Ball;
  expect(addBall(view, balls[31] as Ball, 20)).toBe('broken');
  const wrong = { ...next, score: { ...next.score, runs: next.score.runs + 1 } };
  expect(addBall(view, wrong, 20)).toBe('broken');
  // Joining part-way through without the earlier balls cannot give a true scorecard either.
  expect(addBall(null, balls[60] as Ball, 20)).toBe('broken');
});

test('an over closes on the page with the same ball that closes it on the server', () => {
  // The server refuses a prediction once its over has begun, or once its innings is over.
  const refused = (offer: { innings: number; over: number } | null, view: MatchView) => {
    const innings = view.state.innings.at(-1);
    return (
      !offer ||
      view.state.status === 'complete' ||
      offer.innings < (innings?.number ?? 1) ||
      (offer.innings === innings?.number && (innings.overs.at(-1)?.over ?? -1) >= offer.over)
    );
  };
  let closed = 0;
  let shown = follow(balls.slice(0, 1)) as MatchView;
  for (const ball of balls.slice(1)) {
    // The page still shows the match without this ball, which is in the air.
    const newest = follow([ball], shown) as MatchView;
    const offer = nextOver(shown.state);
    if (offer && newest.run === shown.run) {
      expect(hasClosed(shown, newest), `ball ${ball.seq}`).toBe(refused(offer, newest));
      if (hasClosed(shown, newest)) closed += 1;
    }
    expect(hasClosed(newest, newest)).toBe(false);
    shown = newest;
  }
  expect(closed).toBeGreaterThan(60);
});

test('a saved match gives the same scorecard, and a damaged one gives none', () => {
  const view = follow(balls.slice(0, 100)) as MatchView;
  const saved = () => JSON.parse(JSON.stringify({ oversPerInnings: 20, balls: view.balls }));
  expect(rebuild(saved())).toEqual(view);

  const missing = saved();
  missing.balls.splice(40, 1);
  expect(rebuild(missing)).toBeNull();
  const changed = saved();
  changed.balls[40].runsBat += 1;
  expect(rebuild(changed)).toBeNull();
  expect(rebuild({ oversPerInnings: 20, balls: [] })).toBeNull();
});

test('says which side a ball helped, and by how much', () => {
  const at = (comets: number | null) =>
    ({ winChance: comets === null ? null : { comets, tuskers: 100 - comets } }) as Ball;
  expect(swingOf([at(50), at(62)], 1)).toEqual({ to: 'comets', by: 12 });
  expect(swingOf([at(50), at(41)], 1)).toEqual({ to: 'tuskers', by: 9 });
  // The first ball of a match, and balls bowled before this existed.
  expect(swingOf([at(50)], 0)).toBeNull();
  expect(swingOf([at(null), at(50)], 1)).toBeNull();
});
