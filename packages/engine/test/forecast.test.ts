import { describe, expect, test } from 'vitest';
import {
  applyDelivery,
  BUCKETS,
  bucketFor,
  createMatch,
  currentInnings,
  type MatchState,
  nextOver,
  overOdds,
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

describe('the odds of the next over', () => {
  test('add up to one, and there are none once the last over has begun', () => {
    const state = playUntil(start(), 3, (now) => currentInnings(now).legalBalls === 50);
    const odds = overOdds(state, 1);
    expect(odds && odds['0-5'] + odds['6-10'] + odds['11+']).toBeCloseTo(1);
    expect(overOdds(state, 1)).toEqual(odds);
    const last = playUntil(
      start(5),
      3,
      (now) => now.innings.length === 2 && nextOver(now) === null,
    );
    expect(overOdds(last, 1)).toBeNull();
  });

  test('agree with playing on properly to the end of that over', () => {
    // One moment in the middle of an innings, and one in its last over, when the chase is next.
    const middle = playUntil(start(), 8, (now) => currentInnings(now).legalBalls === 45);
    const end = playUntil(start(5), 8, (now) => currentInnings(now).legalBalls === 26);
    for (const state of [middle, end]) {
      const next = nextOver(state);
      const seen = { '0-5': 0, '6-10': 0, '11+': 0 };
      const plays = 600;
      let counted = 0;
      for (let seed = 1; seed <= plays; seed++) {
        const after = (now: MatchState) =>
          now.innings[(next?.innings ?? 1) - 1]?.overs.find(({ over }) => over === next?.over);
        const done = playUntil(state, seed, (now) => {
          const coming = nextOver(now);
          return coming === null || coming.innings !== next?.innings || coming.over > next.over + 1;
        });
        const over = after(done);
        if (!over) continue; // The innings ended before it was bowled.
        counted += 1;
        seen[bucketFor(over.runs)] += 1;
      }
      const quick = overOdds(state, 1, 20_000);
      for (const bucket of BUCKETS) {
        const off = Math.abs((quick?.[bucket] ?? 0) - seen[bucket] / counted);
        expect(off, bucket).toBeLessThan(0.08);
      }
    }
  });
});
