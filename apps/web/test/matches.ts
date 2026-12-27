import {
  applyDelivery,
  createMatch,
  seededRandom,
  simulateDelivery,
  TEAMS,
  winChance,
} from '@krikbuzz/engine';
import type { BallRow } from '../../server/src/matches/store.ts';
import { ballView } from '../../server/src/matches/views.ts';
import type { Ball } from '../src/lib/match.ts';

/**
 * Balls exactly as the server would send them, for two matches in a row unless told otherwise. The win chance takes most of
 * the time, so tests that do not look at it ask for a rough one.
 */
export function serverBalls(seed = 5, plays = 40, runs = [1, 2]): Ball[] {
  const random = seededRandom(seed);
  const sides = TEAMS.map(({ id, players }) => ({
    teamId: id,
    playerIds: players.map((p) => p.id),
  }));
  const [home, away] = sides as [(typeof sides)[0], (typeof sides)[0]];
  const balls: Ball[] = [];
  for (const run of runs) {
    let state = createMatch(run === 1 ? [home, away] : [away, home], 20);
    while (state.status === 'live') {
      const { ball, state: next } = applyDelivery(state, simulateDelivery(state, random));
      state = next;
      balls.push(
        ballView({
          ...ball,
          matchId: 'demo',
          seq: balls.length + 1,
          runNo: run,
          overNo: ball.over,
          ballNo: ball.ball,
          wicketKind: ball.wicket?.kind ?? null,
          playerOutId: ball.wicket?.playerOutId ?? null,
          fielderId: ball.wicket?.fielderId ?? null,
          shotAngle: ball.shot?.angle ?? null,
          shotDistance: ball.shot?.distance ?? null,
          scoreRuns: ball.scoreAfter.runs,
          scoreWickets: ball.scoreAfter.wickets,
          scoreLegalBalls: ball.scoreAfter.legalBalls,
          // Seeded with the ball's own number, as on the server.
          winChance: winChance(state, balls.length + 1, plays)[state.sides[0].teamId] ?? 50,
          createdAt: new Date(0),
        } as BallRow),
      );
    }
  }
  return JSON.parse(JSON.stringify(balls));
}
