import { playerById, zoneFor } from '@krikbuzz/engine';
import type { BallRow } from '../matches/store.ts';
import type { BANK } from './bank.ts';

/**
 * What a line of commentary may mention, by name. Lines are written with gaps, such as "{batter}
 * drives through {zone}", and code fills them in. So whoever writes the line, a person or a model,
 * never handles the facts themselves.
 */
export type Gaps = Partial<Record<string, string>>;

export function gapsFor(ball: BallRow): Gaps {
  const name = (id: string | null) => (id ? playerById(id).name : undefined);
  // The bowler catches it on the pitch, wherever the shot was going, and is already named once.
  const byBowler = ball.wicketKind === 'caught' && ball.fielderId === ball.bowlerId;
  const gaps: Gaps = {
    batter: name(ball.strikerId),
    bowler: name(ball.bowlerId),
    speed: `${ball.speedKph} km/h`,
    out: name(ball.playerOutId),
    fielder: byBowler ? undefined : name(ball.fielderId),
  };
  if (ball.shotAngle !== null && !byBowler) {
    gaps.zone = zoneFor(ball.shotAngle, playerById(ball.strikerId).batHand);
  }
  // Only a six is measured. For anything else the number would mean nothing to a fan.
  if (ball.runsBat === 6) gaps.distance = `${ball.shotDistance} metres`;
  // Only extras need a total. "Two", "four" and "six" are better words for what the bat scores.
  const total = ball.runsBat + ball.extraRuns;
  if (ball.extraType && total > 1) gaps.runs = `${total} runs`;
  return Object.fromEntries(Object.entries(gaps).filter(([, value]) => value !== undefined));
}

/** Puts the facts into the gaps. Null if the line has a gap this ball cannot fill. */
export function fill(line: string, gaps: Gaps): string | null {
  let missing = false;
  const text = line.replace(/\{(\w*)\}/g, (_, gap: string) => {
    const value = gaps[gap];
    if (value === undefined) missing = true;
    return value ?? '';
  });
  return missing ? null : text;
}

/** Which set of lines fits a ball. */
export function kindOf(ball: BallRow): keyof typeof BANK {
  const { wicketKind, bowlerId, fielderId, extraType, extraRuns, runsBat } = ball;
  if (wicketKind === 'caught' && fielderId === bowlerId) return 'caughtAndBowled';
  if (wicketKind) return wicketKind;
  if (extraType === 'wide') return extraRuns > 1 ? 'wides' : 'wide';
  if (extraType === 'noball') return runsBat > 0 ? 'noballRuns' : 'noball';
  if (extraType === 'bye') return extraRuns > 1 ? 'byes' : 'bye';
  if (extraType === 'legbye') return 'legbye';
  return (['dot', 'one', 'two', 'three', 'four', 'four', 'six'] as const)[runsBat] ?? 'dot';
}
