import type { BallRow } from './store.ts';

export interface Partnership {
  innings: 1 | 2;
  /** 1 for the opening pair. */
  wicket: number;
  batterIds: [string, string];
  runs: number;
  balls: number;
}

/** Every partnership in these balls, oldest first. A new one starts after each wicket. */
export function partnerships(balls: BallRow[]): Partnership[] {
  const all: Partnership[] = [];
  for (const ball of balls) {
    const wicket = ball.scoreWickets + (ball.wicketKind ? 0 : 1);
    let pair = all.at(-1);
    if (pair?.innings !== ball.innings || pair.wicket !== wicket) {
      const batterIds: [string, string] = [ball.strikerId, ball.nonStrikerId];
      pair = { innings: ball.innings, wicket, batterIds, runs: 0, balls: 0 };
      all.push(pair);
    }
    pair.runs += ball.runsBat + ball.extraRuns;
    if (ball.extraType !== 'wide') pair.balls += 1;
  }
  return all;
}

/** Everything that shares the highest value. More than one means a tie. */
export function best<T>(items: T[], rate: (item: T) => number): T[] {
  const top = Math.max(...items.map(rate));
  return items.filter((item) => rate(item) === top);
}
