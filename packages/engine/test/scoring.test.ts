import { describe, expect, test } from 'vitest';
import {
  applyDelivery,
  createMatch,
  currentInnings,
  type Delivery,
  formatOvers,
  InvalidDelivery,
  type MatchState,
  runRate,
  symbolFor,
} from '../src/index.ts';

const side = (id: string) => ({
  teamId: id,
  playerIds: Array.from({ length: 11 }, (_, i) => `${id}${i + 1}`),
});
const newMatch = (overs = 20) => createMatch([side('a'), side('b')], overs);

const ball = (over: Partial<Delivery> = {}): Delivery => ({
  bowlerId: 'b11',
  runsBat: 0,
  extraType: null,
  extraRuns: 0,
  wicket: null,
  shot: null,
  speedKph: 130,
  ...over,
});
const wicket = (playerOutId: string, kind: 'bowled' | 'runout' | 'stumped' = 'bowled') => ({
  kind,
  playerOutId,
  fielderId: null,
});

function play(state: MatchState, ...deliveries: Partial<Delivery>[]): MatchState {
  return deliveries.reduce((current, next) => applyDelivery(current, ball(next)).state, state);
}
const ends = (state: MatchState) => {
  const { strikerId, nonStrikerId } = currentInnings(state);
  return [strikerId, nonStrikerId];
};

describe('overs and run rate', () => {
  test('overs count legal balls only', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(20)).toBe('3.2');
    expect(formatOvers(120)).toBe('20.0');
  });

  test('run rate uses balls, so 3.3 overs means three and a half', () => {
    expect(runRate(0, 0)).toBe(0);
    expect(runRate(35, 21)).toBe(10);
    expect(runRate(50, 40)).toBe(7.5);
  });

  test('wides and no-balls add runs without using up the over', () => {
    const state = play(
      newMatch(),
      { extraType: 'wide', extraRuns: 1 },
      { extraType: 'noball', extraRuns: 1, runsBat: 4 },
      { runsBat: 1 },
    );
    expect(currentInnings(state)).toMatchObject({ runs: 7, legalBalls: 1 });
  });

  test('a wide shares its ball number with the ball that replaces it', () => {
    const first = applyDelivery(newMatch(), ball({ extraType: 'wide', extraRuns: 1 }));
    const second = applyDelivery(first.state, ball());
    expect([first.ball.over, first.ball.ball]).toEqual([0, 1]);
    expect([second.ball.over, second.ball.ball]).toEqual([0, 1]);
  });
});

describe('strike rotation', () => {
  test('odd runs change ends and even runs do not', () => {
    expect(ends(play(newMatch(), { runsBat: 1 }))).toEqual(['a2', 'a1']);
    expect(ends(play(newMatch(), { runsBat: 2 }))).toEqual(['a1', 'a2']);
    expect(ends(play(newMatch(), { runsBat: 4 }))).toEqual(['a1', 'a2']);
  });

  test('leg byes change ends; the penalty run for a wide does not', () => {
    expect(ends(play(newMatch(), { extraType: 'legbye', extraRuns: 1 }))).toEqual(['a2', 'a1']);
    expect(ends(play(newMatch(), { extraType: 'wide', extraRuns: 1 }))).toEqual(['a1', 'a2']);
    expect(ends(play(newMatch(), { extraType: 'wide', extraRuns: 2 }))).toEqual(['a2', 'a1']);
  });

  test('ends change after an over, so a single off the last ball keeps the strike', () => {
    const dots = Array.from({ length: 5 }, () => ({}));
    expect(ends(play(newMatch(), ...dots, {}))).toEqual(['a2', 'a1']);
    expect(ends(play(newMatch(), ...dots, { runsBat: 1 }))).toEqual(['a1', 'a2']);
  });
});

describe('batting and bowling figures', () => {
  test('a no-ball is a ball faced, a wide is not', () => {
    const state = play(
      newMatch(),
      { extraType: 'wide', extraRuns: 1 },
      { extraType: 'noball', extraRuns: 1, runsBat: 6 },
    );
    expect(currentInnings(state).batters.a1).toMatchObject({ runs: 6, balls: 1, sixes: 1 });
  });

  test('byes and leg byes are not charged to the bowler; wides and no-balls are', () => {
    const state = play(
      newMatch(),
      { extraType: 'bye', extraRuns: 4 },
      { extraType: 'legbye', extraRuns: 1 },
      { extraType: 'wide', extraRuns: 1 },
      { extraType: 'noball', extraRuns: 1 },
      { runsBat: 2 },
    );
    expect(currentInnings(state).bowlers.b11).toMatchObject({ runs: 4, wides: 1, noballs: 1 });
    expect(currentInnings(state).runs).toBe(9);
  });

  test('an over of byes is still a maiden, an over with a wide is not', () => {
    const dots = Array.from({ length: 5 }, () => ({}));
    const byes = play(newMatch(), ...dots, { extraType: 'bye', extraRuns: 4 });
    expect(currentInnings(byes).bowlers.b11?.maidens).toBe(1);
    const wide = play(newMatch(), { extraType: 'wide', extraRuns: 1 }, ...dots, {});
    expect(currentInnings(wide).bowlers.b11?.maidens).toBe(0);
  });

  test('a run out counts as a wicket but not for the bowler', () => {
    const state = play(newMatch(), { wicket: wicket('a2', 'runout') });
    expect(currentInnings(state).wickets).toBe(1);
    expect(currentInnings(state).bowlers.b11?.wickets).toBe(0);
    expect(ends(state)).toEqual(['a1', 'a3']);
  });

  test('the new batter takes the place of the one who is out', () => {
    const state = play(newMatch(), { runsBat: 1 }, { wicket: wicket('a2') });
    expect(ends(state)).toEqual(['a3', 'a1']);
    expect(currentInnings(state).fallOfWickets).toEqual([
      { wicket: 1, runs: 1, overs: '0.2', playerId: 'a2' },
    ]);
  });
});

describe('free hits', () => {
  test('follow a no-ball, survive a wide, and end with a legal ball', () => {
    const noball = play(newMatch(), { extraType: 'noball', extraRuns: 1 });
    expect(currentInnings(noball).freeHit).toBe(true);
    const wide = play(noball, { extraType: 'wide', extraRuns: 1 });
    expect(currentInnings(wide).freeHit).toBe(true);
    expect(currentInnings(play(wide, {})).freeHit).toBe(false);
  });

  test('protect the batter from everything except a run out', () => {
    const state = play(newMatch(), { extraType: 'noball', extraRuns: 1 });
    expect(() => play(state, { wicket: wicket('a1') })).toThrow(InvalidDelivery);
    expect(currentInnings(play(state, { wicket: wicket('a1', 'runout') })).wickets).toBe(1);
  });
});

describe('ending an innings and a match', () => {
  /** First innings of a one-over match in which side a scores the given runs. */
  const afterFirstInnings = (runs: number[]) =>
    play(newMatch(1), ...runs.map((runsBat) => ({ runsBat })));
  const chase = (runsBat: number) => ({ bowlerId: 'a11', runsBat });

  test('ten wickets end the innings, with the chase set one run higher', () => {
    let state = newMatch();
    for (let i = 0; i < 10; i++) {
      const bowlerId = i < 6 ? 'b11' : 'b10';
      state = play(state, { bowlerId, wicket: wicket(currentInnings(state).strikerId) });
    }
    expect(state.innings[0]).toMatchObject({ wickets: 10, legalBalls: 10, ended: 'all-out' });
    expect(currentInnings(state)).toMatchObject({ number: 2, target: 1, battingTeamId: 'b' });
  });

  test('the chase stops on the ball that reaches the target', () => {
    const start = afterFirstInnings([1, 1, 1, 1, 1, 1]);
    const result = applyDelivery(play(start, chase(6)), ball(chase(4)));
    expect(result.matchEnded).toBe(true);
    expect(result.overEnded).toEqual({ innings: 2, over: 0, runs: 10 });
    expect(result.state.result).toEqual({
      kind: 'won',
      winnerTeamId: 'b',
      by: 'wickets',
      margin: 10,
    });
    expect(() => applyDelivery(result.state, ball(chase(0)))).toThrow('The match is over');
  });

  test('a winning wide counts', () => {
    const start = afterFirstInnings([0, 0, 0, 0, 0, 0]);
    const result = applyDelivery(start, ball({ bowlerId: 'a11', extraType: 'wide', extraRuns: 1 }));
    expect(result.matchEnded).toBe(true);
  });

  test('falling short loses by runs, and level scores tie', () => {
    const start = afterFirstInnings([4, 4, 0, 0, 0, 0]);
    const lost = play(start, ...[1, 0, 0, 0, 0, 0].map(chase));
    expect(lost.result).toEqual({ kind: 'won', winnerTeamId: 'a', by: 'runs', margin: 7 });
    const tied = play(start, ...[4, 4, 0, 0, 0, 0].map(chase));
    expect(tied.result).toEqual({ kind: 'tied' });
  });
});

describe('illegal deliveries are refused', () => {
  const over = Array.from({ length: 6 }, () => ({}));

  test('a bowler cannot bowl two overs in a row or be replaced mid-over', () => {
    expect(() => play(newMatch(), ...over, {})).toThrow('consecutive');
    expect(() => play(newMatch(), {}, { bowlerId: 'b10' })).toThrow('during an over');
  });

  test('a bowler cannot exceed the quota', () => {
    const turns = ['b11', 'b10', 'b11', 'b10', 'b11', 'b10', 'b11', 'b10'];
    const state = play(newMatch(), ...turns.flatMap((bowlerId) => over.map(() => ({ bowlerId }))));
    const other = play(state, ...over.map(() => ({ bowlerId: 'b9' })));
    expect(() => play(other, { bowlerId: 'b11' })).toThrow('no overs left');
  });

  test.each([
    ['runs off a wide', { extraType: 'wide', extraRuns: 1, runsBat: 2 }],
    ['extras with no type', { extraRuns: 1 }],
    ['a batting side bowler', { bowlerId: 'a1' }],
    ['a wicket of someone not batting', { wicket: wicket('a9') }],
    ['the non-striker being bowled', { wicket: wicket('a2') }],
    ['seven off the bat', { runsBat: 7 }],
  ] satisfies [string, Partial<Delivery>][])('%s', (_name, delivery) => {
    expect(() => play(newMatch(), delivery)).toThrow(InvalidDelivery);
  });

  test('a refused ball leaves the score untouched', () => {
    const state = play(newMatch(), { runsBat: 4 });
    const before = structuredClone(state);
    expect(() => play(state, { runsBat: 9 })).toThrow(InvalidDelivery);
    expect(state).toEqual(before);
  });
});

test('over strip symbols', () => {
  expect(symbolFor(ball())).toBe('.');
  expect(symbolFor(ball({ runsBat: 6 }))).toBe('6');
  expect(symbolFor(ball({ extraType: 'wide', extraRuns: 5 }))).toBe('wd+4');
  expect(symbolFor(ball({ extraType: 'noball', extraRuns: 1, runsBat: 4 }))).toBe('nb+4');
  expect(symbolFor(ball({ extraType: 'legbye', extraRuns: 1 }))).toBe('1lb');
  expect(symbolFor(ball({ wicket: wicket('a1') }))).toBe('W');
});
