import { expect, test } from 'vitest';
import {
  applyDelivery,
  createMatch,
  impactOf,
  type MatchState,
  playerFigures,
  playerOfMatch,
  seededRandom,
  simulateDelivery,
  TEAMS,
} from '../src/index.ts';

function playOut(seed: number): MatchState {
  const [a, b] = TEAMS.map(({ id, players }) => ({
    teamId: id,
    playerIds: players.map((player) => player.id),
  }));
  if (!a || !b) throw new Error('Two teams, please');
  const random = seededRandom(seed);
  let state = createMatch([a, b], 5);
  while (state.status === 'live') {
    state = applyDelivery(state, simulateDelivery(state, random)).state;
  }
  return state;
}

test('everyone has one line, with batting and bowling from the right innings', () => {
  const state = playOut(3);
  const figures = playerFigures(state);
  expect(figures).toHaveLength(22);
  const runs = figures.reduce((sum, { batting }) => sum + (batting?.runs ?? 0), 0);
  const extras = state.innings.flatMap(({ extras }) => Object.values(extras));
  const total = state.innings.reduce((sum, innings) => sum + innings.runs, 0);
  expect(runs + extras.reduce((sum, count) => sum + count, 0)).toBe(total);
});

test('the player of the match did the most, for the side that won', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const state = playOut(seed);
    const best = playerOfMatch(state);
    const winner = state.result?.kind === 'won' ? state.result.winnerTeamId : '';
    expect(best.startsWith(winner)).toBe(true);
    const own = playerFigures(state).filter(({ playerId }) => playerId.startsWith(winner));
    const mine = own.find(({ playerId }) => playerId === best);
    expect(mine && impactOf(mine)).toBe(Math.max(...own.map(impactOf)));
  }
});

test('wickets and runs both count, and an expensive spell counts against a bowler', () => {
  const none = { playerId: 'x', batting: null, bowling: null };
  const spell = (runs: number, wickets: number) => ({
    ...none,
    bowling: { legalBalls: 24, runs, wickets, maidens: 0, wides: 0, noballs: 0 },
  });
  const fifty = { runs: 50, balls: 30, fours: 5, sixes: 2, out: null };
  expect(impactOf(none)).toBe(0);
  expect(impactOf({ ...none, batting: fifty })).toBe(59);
  expect(impactOf(spell(20, 3))).toBeGreaterThan(impactOf({ ...none, batting: fifty }));
  expect(impactOf(spell(50, 0))).toBeLessThan(0);
});
