import { TEAMS } from '@krikbuzz/engine';
import { expect, test } from 'vitest';
import { hindiLine, hindiScore } from '../src/lib/hindi.ts';
import type { Ball } from '../src/lib/match.ts';
import { whatToSay } from '../src/lib/what-to-say.ts';
import { serverBalls } from './matches.ts';

const balls = [1, 2, 3, 4].flatMap((seed) => serverBalls(seed, 1));

test('every ball has a line in Hindi, with nothing left in English and no empty gap', () => {
  for (const ball of balls) {
    const line = hindiLine(ball);
    expect(line, JSON.stringify(ball)).toMatch(/[ऀ-ॿ]{2}/);
    expect(line).not.toMatch(/[A-Za-z{}]|undefined/);
    expect(line).toMatch(/[।!]$/);
  }
});

test('names every player, including those who hardly ever bat', () => {
  const [template] = balls.filter((ball) => ball.runsBat === 6);
  if (!template) throw new Error('No six in four matches');
  const lines = TEAMS.flatMap((team) => team.players).flatMap(({ id, name }) =>
    // Every line for a six, so that at least one of them names the batter.
    Array.from({ length: 6 }, (_, seq) => hindiLine({ ...template, seq, batter: { id, name } })),
  );
  const named = new Set(lines.filter((line) => line.startsWith('छक्का! ')));
  expect(named.size).toBe(22);
});

test('says what happened: a wicket is out, a six is a six', () => {
  const words: [string, (ball: Ball) => boolean][] = [
    ['चौका|चार रन', ({ runsBat, wicket, extras }) => runsBat === 4 && !wicket && !extras],
    ['छक्का|छह रन', ({ runsBat, wicket, extras }) => runsBat === 6 && !wicket && !extras],
    ['वाइड', ({ extras }) => extras?.type === 'wide'],
    ['नो बॉल', ({ extras }) => extras?.type === 'noball'],
    ['रन आउट', ({ wicket }) => wicket?.kind === 'runout'],
    ['बोल्ड|स्टंप', ({ wicket }) => wicket?.kind === 'bowled'],
    ['कैच|हाथों|ग़लती', ({ wicket }) => wicket?.kind === 'caught'],
  ];
  for (const [word, fits] of words) {
    const own = balls.filter(fits);
    expect(own.length, word).toBeGreaterThan(0);
    for (const ball of own) expect(hindiLine(ball)).toMatch(new RegExp(word));
    // And the big words are never said of an ordinary ball.
    if (/छक्का|चौका/.test(word)) {
      for (const ball of balls.filter((one) => !fits(one) && one.runsBat < 4)) {
        expect(hindiLine(ball)).not.toMatch(/छक्का|चौका/);
      }
    }
  }
});

test('a catch is given to whoever took it', () => {
  const caught = balls.filter(({ wicket }) => wicket?.kind === 'caught');
  const own = caught.filter(({ wicket, bowler }) => wicket?.fielder?.id === bowler.id);
  const others = caught.filter((ball) => !own.includes(ball));
  expect(own.length).toBeGreaterThan(0);
  for (const ball of own) expect(hindiLine(ball)).toContain('अपनी ही गेंद पर');
  for (const ball of others) expect(hindiLine(ball)).not.toContain('अपनी ही गेंद पर');
});

test('reads the score, and what is needed in a chase', () => {
  const score = {
    teamId: 'comets',
    over: '7',
    overEnded: true,
    runs: 52,
    wickets: 2,
    needed: null,
  };
  expect(hindiScore(score)).toBe('ओवर 7 समाप्त। डेक्कन कॉमेट्स, 52 रन, 2 विकेट।');
  expect(hindiScore({ ...score, over: '6.3', overEnded: false })).toBe(
    'डेक्कन कॉमेट्स, 6.3 ओवर में 52 रन, 2 विकेट।',
  );
  expect(hindiScore({ ...score, needed: { runs: 40, balls: 30 } })).toContain(
    '30 गेंदों में 40 रन चाहिए',
  );
  expect(hindiScore({ ...score, needed: { runs: 0, balls: 9 } })).not.toContain('चाहिए');
});

test('the radio keeps talking through ordinary balls, but breaks off for big ones', () => {
  const ball = (more: Partial<Ball>) =>
    ({ wicket: null, runsBat: 1, isLegal: true, ball: 3, ...more }) as Ball;
  expect(whatToSay(ball({}), false)).toEqual({ line: true, interrupt: false, score: false });
  expect(whatToSay(ball({}), true)).toEqual({ line: false, interrupt: false, score: false });
  expect(whatToSay(ball({ runsBat: 6 }), true)).toEqual({
    line: true,
    interrupt: true,
    score: false,
  });
  // The end of an over is always worth a word, but a wide on the sixth ball does not end it.
  expect(whatToSay(ball({ ball: 6 }), true).score).toBe(true);
  expect(whatToSay(ball({ ball: 6, isLegal: false }), true).score).toBe(false);
});
