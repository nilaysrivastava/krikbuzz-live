import { playerById, zoneFor } from '@krikbuzz/engine';
import type { BallRow } from '../matches/store.ts';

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

/** Several ways to say each thing, so the feed does not repeat itself ball after ball. */
export const LINES = {
  dot: [
    'Good ball from {bowler} at {speed}, and there is no run.',
    '{batter} plays it to {zone} and stays put. Dot ball.',
    '{bowler} gives nothing away. No run.',
    'Straight to the fielder at {zone}. {batter} has to wait.',
    '{batter} looks for a gap at {zone}, but the field is in the way. No run.',
    'Tight from {bowler}, and {batter} can only block. Dot ball.',
    '{bowler} sends this one down at {speed}, and {batter} is happy to survive it. No run.',
  ],
  one: [
    '{batter} works it to {zone} for a single.',
    'Pushed towards {zone}, and {batter} takes the single.',
    '{batter} finds {zone} and strolls through for a single.',
    'A quick call, a quick single. {batter} had spotted the space at {zone}.',
    '{bowler} is eased down to {zone}, and that brings a single.',
    'Soft hands from {batter}, and a single to {zone}.',
    'Nicely placed towards {zone}. {batter} jogs a single.',
  ],
  two: [
    '{batter} places it into {zone} and comes back for the second.',
    'Into the gap at {zone}. {batter} runs hard for a couple.',
    'Good running. {batter} turns it to {zone} and they push for two.',
  ],
  three: ['{batter} times it to {zone}. The fielder hauls it in, but not before three are run.'],
  four: [
    '{batter} finds the gap at {zone}, and that is four.',
    'Cracked through {zone}. {batter} has a boundary.',
    'No stopping that one. {batter} beats the field at {zone} for four.',
    '{bowler} offers some width and {batter} sends it to {zone} for four.',
    'Shot! {batter} pierces the field at {zone}, all the way to the rope.',
  ],
  six: [
    '{batter} launches {bowler} over {zone} for six. That went {distance}.',
    'Clean as you like. {batter} clears {zone} by a distance: six, and {distance} of it.',
    'Up, up and over {zone}. A six from {batter}, measured at {distance}.',
    'That is huge. {bowler} can only watch as {batter} hits it {distance} over {zone} for six.',
  ],
  wide: ['{bowler} loses the line, and it is called wide.', 'Too far across. Wide from {bowler}.'],
  wides: ['{bowler} sprays it past everyone. Wide, and it costs {runs}.'],
  noball: ['{bowler} oversteps. No-ball, so a free hit follows.'],
  noballRuns: [
    'No-ball from {bowler}, and {batter} makes the most of it: {runs} in all, with a free hit to come.',
  ],
  bye: ['Past the bat and past the keeper. They steal a bye.'],
  byes: ['It beats everyone and runs away. Byes: {runs}.'],
  legbye: ['Off the pads of {batter}, and they scamper a leg bye.'],
  bowled: [
    'Bowled! {bowler} gets one through {out}.',
    'Timber. {out} misses, {bowler} hits, and the stumps are a mess. Bowled.',
  ],
  lbw: ['Trapped in front. {out} is lbw to {bowler}.', 'Huge appeal, and given! {out} goes lbw.'],
  caught: [
    'In the air towards {zone}, and {fielder} holds on. {out} is caught.',
    '{out} picks out {fielder} at {zone}. Caught, and {bowler} has the wicket.',
  ],
  caughtAndBowled: ['Straight back to {bowler}, who holds on. {out} is caught and bowled.'],
  stumped: ['{out} is drawn forward and {fielder} does the rest. Stumped off {bowler}.'],
  runout: [
    'A mix-up, a sharp throw from {fielder}, and {out} is run out.',
    '{fielder} is quick to it, and {out} is short of the crease. Run out.',
  ],
} as const;

/** Which set of lines fits a ball. */
export function kindOf(ball: BallRow): keyof typeof LINES {
  const { wicketKind, bowlerId, fielderId, extraType, extraRuns, runsBat } = ball;
  if (wicketKind === 'caught' && fielderId === bowlerId) return 'caughtAndBowled';
  if (wicketKind) return wicketKind;
  if (extraType === 'wide') return extraRuns > 1 ? 'wides' : 'wide';
  if (extraType === 'noball') return runsBat > 0 ? 'noballRuns' : 'noball';
  if (extraType === 'bye') return extraRuns > 1 ? 'byes' : 'bye';
  if (extraType === 'legbye') return 'legbye';
  return (['dot', 'one', 'two', 'three', 'four', 'four', 'six'] as const)[runsBat] ?? 'dot';
}

/** Picks one of the lines for a ball, with its gaps still open. The same ball always gets the same. */
export function openLineFor(ball: BallRow): string {
  const lines: readonly string[] = LINES[kindOf(ball)];
  return lines[ball.seq % lines.length] ?? '';
}

/**
 * One line for a ball, written by code. Every ball goes out with one, so there is always
 * commentary, however slow or broken the model is.
 */
export const lineFor = (ball: BallRow): string => fill(openLineFor(ball), gapsFor(ball)) ?? '';
