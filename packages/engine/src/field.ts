import type { BatHand } from './types.ts';

/** Distance from the bat to the rope. Sixes land beyond it. */
export const BOUNDARY_METRES = 70;

/**
 * Fielding zones for a right-hander, clockwise from straight past the bowler.
 * The off side is 0 to 180 and the leg side 180 to 360.
 */
const ZONES: readonly { until: number; name: string }[] = [
  { until: 20, name: 'long off' },
  { until: 50, name: 'extra cover' },
  { until: 80, name: 'cover' },
  { until: 110, name: 'point' },
  { until: 145, name: 'backward point' },
  { until: 180, name: 'third man' },
  { until: 215, name: 'fine leg' },
  { until: 250, name: 'backward square leg' },
  { until: 280, name: 'square leg' },
  { until: 325, name: 'midwicket' },
  { until: 360, name: 'long on' },
];

export const ZONE_NAMES: readonly string[] = ZONES.map((zone) => zone.name);

/** Names the part of the ground a shot went to. A left-hander's field is the mirror image. */
export function zoneFor(angle: number, hand: BatHand): string {
  const normalised = ((angle % 360) + 360) % 360;
  const asRightHander = hand === 'right' ? normalised : (360 - normalised) % 360;
  return ZONES.find((zone) => asRightHander < zone.until)?.name ?? 'long on';
}
