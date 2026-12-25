import { describe, expect, test } from 'vitest';
import {
  applyDelivery,
  createMatch,
  currentInnings,
  type MatchState,
  projectedScore,
  seededRandom,
  simulateDelivery,
  TEAMS,
  winChance,
} from '../src/index.ts';

const [comets, tuskers] = TEAMS.map(({ id, players }) => ({
  teamId: id,
  playerIds: players.map((player) => player.id),
})) as [{ teamId: string; playerIds: string[] }, { teamId: string; playerIds: string[] }];
const start = (overs = 20) => createMatch([comets, tuskers], overs);
const chanceOf = (state: MatchState, seed = 1) => winChance(state, seed).comets ?? -1;

/** Plays on with the real simulator until `done`, or until the match ends. */
function playUntil(state: MatchState, seed: number, done: (state: MatchState) => boolean) {
  const random = seededRandom(seed);
  let now = state;
  while (now.status === 'live' && !done(now)) {
    now = applyDelivery(now, simulateDelivery(now, random)).state;
  }
  return now;
}
/** A chase that needs `runs` with `balls` left and `wickets` in hand. */
function chase(runs: number, balls: number, wickets: number): MatchState {
  const state = playUntil(start(), 7, ({ innings }) => innings.length === 2);
  const innings = currentInnings(state);
  innings.legalBalls = 120 - balls;
  innings.wickets = 10 - wickets;
  innings.nextBatter = Math.min(11, 12 - wickets);
  innings.strikerId = innings.battingOrder[Math.min(9, 10 - wickets)] ?? '';
  innings.nonStrikerId = innings.battingOrder[Math.min(10, 11 - wickets)] ?? '';
  innings.target = innings.runs + runs;
  return state;
}

describe('the chance of winning', () => {
  test('adds up to 100, and is the same every time for the same ball', () => {
    const state = playUntil(start(), 3, (now) => currentInnings(now).legalBalls === 50);
    const chances = winChance(state, 42);
    expect((chances.comets ?? 0) + (chances.tuskers ?? 0)).toBe(100);
    expect(winChance(state, 42)).toEqual(chances);
  });

  test('does not change the match it looks at', () => {
    const state = playUntil(start(), 3, (now) => currentInnings(now).legalBalls === 50);
    const before = structuredClone(state);
    winChance(state, 1);
    expect(state).toEqual(before);
  });

  test('is close to certain when it should be, but never says so before the end', () => {
    // Comets batted first, so an easy chase is bad for them.
    expect(chanceOf(chase(1, 60, 9))).toBe(1);
    expect(chanceOf(chase(60, 6, 9))).toBe(99);
    expect(chanceOf(chase(90, 60, 1))).toBeGreaterThanOrEqual(97);
  });

  test('moves the right way with runs, balls and wickets', () => {
    const even = chanceOf(chase(50, 36, 7));
    expect(even).toBeGreaterThan(10);
    expect(even).toBeLessThan(90);
    expect(chanceOf(chase(70, 36, 7))).toBeGreaterThan(even + 10);
    expect(chanceOf(chase(50, 24, 7))).toBeGreaterThan(even + 10);
    expect(chanceOf(chase(50, 36, 3))).toBeGreaterThan(even + 10);
  });

  test('is settled once the match is', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const state = playUntil(start(5), seed, () => false);
      const won = state.result?.kind === 'won' && state.result.winnerTeamId === 'comets';
      if (state.result?.kind === 'won') expect(chanceOf(state)).toBe(won ? 100 : 0);
    }
    const tied = { ...start(), status: 'complete', result: { kind: 'tied' } } as MatchState;
    expect(chanceOf(tied)).toBe(50);
  });

  // The quick simulator is a second version of the first. These two tests keep them the same.
  test('agrees with playing the match out properly', () => {
    // One over a side is over quickly and often close, so a mistake of one run shows.
    const state = start(1);
    const plays = 3_000;
    let wins = 0;
    for (let seed = 1; seed <= plays; seed++) {
      const { result } = playUntil(state, seed, () => false);
      if (result?.kind === 'tied') wins += 0.5;
      else if (result?.winnerTeamId === 'comets') wins += 1;
    }
    const quick = winChance(state, 1, 30_000).comets ?? 0;
    expect(Math.abs(quick - (wins / plays) * 100)).toBeLessThan(2.5);
  });

  test('scores as many runs and loses as many wickets as the real simulator', () => {
    const state = start(5);
    const plays = 500;
    let runs = 0;
    let wickets = 0;
    for (let seed = 1; seed <= plays; seed++) {
      const [first] = playUntil(state, seed, ({ innings }) => innings.length === 2).innings;
      runs += first?.runs ?? 0;
      wickets += first?.wickets ?? 0;
    }
    const quick = projectedScore(state, 1, 10_000);
    expect(Math.abs(quick.runs - runs / plays)).toBeLessThan(1.5);
    expect(Math.abs(quick.wickets - wickets / plays)).toBeLessThan(0.2);
  });
});
