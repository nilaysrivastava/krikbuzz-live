import { describe, expect, test } from 'vitest';
import {
  applyDelivery,
  BOUNDARY_METRES,
  createMatch,
  currentInnings,
  type MatchState,
  OUTCOMES,
  playerById,
  type ScoredBall,
  seededRandom,
  simulateDelivery,
  TEAMS,
  teamById,
  zoneFor,
} from '../src/index.ts';

const comets = teamById('comets');
const tuskers = teamById('tuskers');
const sideOf = (team: typeof comets) => ({
  teamId: team.id,
  playerIds: team.players.map((player) => player.id),
});

function playMatch(seed: number, overs = 20): { state: MatchState; balls: ScoredBall[] } {
  const random = seededRandom(seed);
  let state = createMatch([sideOf(comets), sideOf(tuskers)], overs);
  const balls: ScoredBall[] = [];
  while (state.status === 'live') {
    const result = applyDelivery(state, simulateDelivery(state, random));
    state = result.state;
    balls.push(result.ball);
  }
  return { state, balls };
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

describe('400 simulated matches', () => {
  // applyDelivery refuses anything illegal, so finishing is itself a check on every ball.
  const matches = Array.from({ length: 400 }, (_, seed) =>
    playMatch(seed, seed % 4 === 0 ? 5 : 20),
  );

  test('the scorecard always matches a separate count of the balls', () => {
    for (const { state, balls } of matches) {
      for (const innings of state.innings) {
        const own = balls.filter((ball) => ball.innings === innings.number);
        const runs = sum(own.map((ball) => ball.runsBat + ball.extraRuns));
        const legal = own.filter((b) => b.extraType !== 'wide' && b.extraType !== 'noball').length;

        expect(innings.runs).toBe(runs);
        expect(innings.legalBalls).toBe(legal);
        expect(innings.wickets).toBe(own.filter((ball) => ball.wicket).length);
        expect(sum(innings.overs.map((over) => over.runs))).toBe(runs);

        const offTheBat = sum(Object.values(innings.batters).map((line) => line.runs));
        const extras = sum(Object.values(innings.extras));
        expect(offTheBat + extras).toBe(runs);

        const conceded = sum(Object.values(innings.bowlers).map((line) => line.runs));
        expect(conceded + innings.extras.bye + innings.extras.legbye).toBe(runs);
        expect(sum(Object.values(innings.bowlers).map((line) => line.legalBalls))).toBe(legal);
      }
    }
  });

  test('every match reaches a result within its overs', () => {
    for (const { state } of matches) {
      expect(state.result).not.toBeNull();
      expect(state.innings).toHaveLength(2);
      for (const innings of state.innings) {
        expect(innings.legalBalls).toBeLessThanOrEqual(state.oversPerInnings * 6);
        expect(innings.wickets).toBeLessThanOrEqual(10);
      }
    }
  });

  test('scores look like T20 cricket and every prediction bucket is worth picking', () => {
    const twenty = matches.filter(({ state }) => state.oversPerInnings === 20);
    const first = twenty.map(({ state }) => state.innings[0]?.runs ?? 0);
    const average = sum(first) / first.length;
    expect(average).toBeGreaterThan(145);
    expect(average).toBeLessThan(190);

    const overs = twenty.flatMap(({ state }) => state.innings.flatMap((i) => i.overs));
    const share = (low: number, high: number) =>
      overs.filter((over) => over.runs >= low && over.runs <= high).length / overs.length;
    expect(share(0, 5)).toBeGreaterThan(0.18);
    expect(share(6, 10)).toBeGreaterThan(0.18);
    expect(share(11, 99)).toBeGreaterThan(0.18);
  });

  test('shots agree with the runs scored', () => {
    for (const ball of matches.flatMap((match) => match.balls)) {
      if (ball.runsBat === 6) expect(ball.shot?.distance).toBeGreaterThan(BOUNDARY_METRES);
      if (ball.runsBat === 4) expect(ball.shot?.distance).toBe(BOUNDARY_METRES);
      if (ball.wicket?.kind === 'caught') {
        expect(ball.shot?.distance).toBeLessThan(BOUNDARY_METRES);
      }
    }
  });
});

test('the same seed replays the same match, and another seed does not', () => {
  expect(playMatch(7).balls).toEqual(playMatch(7).balls);
  expect(playMatch(7).balls).not.toEqual(playMatch(8).balls);
});

test('every outcome an admin can force is legal, even on a free hit', () => {
  const start = createMatch([sideOf(comets), sideOf(tuskers)], 20);
  const random = seededRandom(1);
  const freeHit = applyDelivery(start, simulateDelivery(start, random, 'noball')).state;
  expect(currentInnings(freeHit).freeHit).toBe(true);
  for (const state of [start, freeHit]) {
    for (const outcome of OUTCOMES) {
      for (let seed = 0; seed < 50; seed++) {
        const delivery = simulateDelivery(state, seededRandom(seed), outcome);
        expect(() => applyDelivery(state, delivery)).not.toThrow();
        if (outcome === 'wicket') expect(delivery.wicket).not.toBeNull();
      }
    }
  }
});

test('squads are complete, uniquely named, and can bowl a full innings', () => {
  const players = TEAMS.flatMap((team) => team.players);
  expect(new Set(players.map((player) => player.name)).size).toBe(22);
  for (const team of TEAMS) {
    expect(team.players).toHaveLength(11);
    expect(team.players.filter((player) => player.bowling > 0).length).toBeGreaterThanOrEqual(6);
    expect(team.players.filter((player) => player.role === 'keeper')).toHaveLength(1);
  }
  expect(playerById('tuskers-2').name).toBe("Rohan D'Costa");
});

test('a left-hander has the mirror-image field', () => {
  expect(zoneFor(65, 'right')).toBe('cover');
  expect(zoneFor(295, 'left')).toBe('cover');
  expect(zoneFor(300, 'right')).toBe('midwicket');
  expect(zoneFor(60, 'left')).toBe('midwicket');
});
