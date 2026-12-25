import { teamOf } from '@krikbuzz/engine';
import { type Ball, swingOf } from './match.ts';

/** What the balls of a match say about how it went. Pure sums, so that they can be tested. */

export interface OverLine {
  /** From 1, as people say it. */
  over: number;
  runs: number;
  wickets: number;
  /** The total at the end of the over, or so far. */
  total: number;
  lost: number;
}
export interface Race {
  teamId: string;
  overs: OverLine[];
}

/** Each innings, over by over. */
export function racesOf(balls: Ball[]): Race[] {
  const races: Race[] = [];
  for (const ball of balls) {
    const race = races[ball.innings - 1] ?? { teamId: teamOf(ball.batter.id), overs: [] };
    races[ball.innings - 1] = race;
    let line = race.overs.at(-1);
    if (line?.over !== ball.over + 1) {
      line = { over: ball.over + 1, runs: 0, wickets: 0, total: 0, lost: 0 };
      race.overs.push(line);
    }
    line.runs += ball.runs;
    if (ball.wicket) line.wickets += 1;
    line.total = ball.score.runs;
    line.lost = ball.score.wickets;
  }
  return races;
}

export interface Turn {
  ball: Ball;
  index: number;
  to: string;
  by: number;
}

/** The balls that moved the win chance most, biggest first. Smaller ones are not worth a mention. */
export function turningPoints(balls: Ball[], count = 3, atLeast = 5): Turn[] {
  return balls
    .flatMap((ball, index) => {
      const swing = swingOf(balls, index);
      return swing && swing.by >= atLeast ? [{ ball, index, ...swing }] : [];
    })
    .sort((a, b) => b.by - a.by || a.index - b.index)
    .slice(0, count);
}

export interface Shots {
  batterId: string;
  name: string;
  runs: number;
  /** Every ball that was hit, scored from or not. */
  balls: Ball[];
}

/** Where each batter has hit the ball, the highest scorer first. */
export function shotsByBatter(balls: Ball[]): Shots[] {
  const byId = new Map<string, Shots>();
  for (const ball of balls) {
    const { id, name } = ball.batter;
    const shots = byId.get(id) ?? { batterId: id, name, runs: 0, balls: [] };
    byId.set(id, shots);
    shots.runs += ball.runsBat;
    if (ball.shot) shots.balls.push(ball);
  }
  return [...byId.values()].filter((one) => one.balls.length > 0).sort((a, b) => b.runs - a.runs);
}

/** The part of the ground that brought a batter the most runs. Null if there are none yet. */
export function bestZone(shots: Ball[]): { zone: string; runs: number } | null {
  const runs = new Map<string, number>();
  for (const { shot, runsBat } of shots) {
    if (shot && runsBat > 0) runs.set(shot.zone, (runs.get(shot.zone) ?? 0) + runsBat);
  }
  const [best] = [...runs].sort((a, b) => b[1] - a[1]);
  return best ? { zone: best[0], runs: best[1] } : null;
}

/**
 * The balls to show someone who has just arrived: wickets, sixes, and whatever moved the win chance
 * most. In the order they were bowled, so that they tell the story.
 */
export function keyMoments(balls: Ball[], count = 10): Ball[] {
  return balls
    .map((ball, index) => {
      const worth = (ball.wicket ? 20 : 0) + (ball.runsBat === 6 ? 10 : 0);
      return { ball, index, worth: worth + (swingOf(balls, index)?.by ?? 0) };
    })
    .filter(({ worth }) => worth >= 10)
    .sort((a, b) => b.worth - a.worth || b.index - a.index)
    .slice(0, count)
    .sort((a, b) => a.index - b.index)
    .map(({ ball }) => ball);
}
