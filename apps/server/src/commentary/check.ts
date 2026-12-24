import { ZONE_NAMES } from '@krikbuzz/engine';
import { problemWithProse } from '../ai/prose.ts';
import type { BallRow } from '../matches/store.ts';
import { gapsFor } from './lines.ts';

/**
 * Makes sure a line of commentary says what really happened on the ball.
 *
 * Each word below claims something. A line may use it only if the ball's own data agrees.
 */
const CLAIMS = {
  wicket: /\b(out|wicket|gone|dismiss\w*|departs?|walks? back)\b/i,
  bowled: /\b(bowled|timber|castled|stumps)\b/i,
  caught: /\b(caught|catch\w*|holds on)\b/i,
  lbw: /\b(lbw|trapped|plumb)\b/i,
  stumped: /\b(stumped|stumping)\b/i,
  runout: /\brun[ -]out\b/i,
  six: /\b(six|maximum|stands)\b/i,
  four: /\b(four|boundary|rope|fence)\b/i,
  three: /\b(three|third)\b/i,
  two: /\b(two|couple|brace|second)\b/i,
  one: /\b(one run|single)\b/i,
  dot: /\b(dot|no run)\b/i,
  wide: /\bwide\b/i,
  noball: /\b(no[ -]ball|oversteps?|free hit)\b/i,
  bye: /\bbyes?\b/i,
  legbye: /\bleg[ -]byes?\b/i,
} as const;
type Claim = keyof typeof CLAIMS;

/** Things the ball's data says nothing about, such as earlier balls, records and umpires. */
const NOT_IN_THE_DATA =
  /\b(again|another|back[ -]to[ -]back|consecutive|successive|first|last|maiden|debut|record|hat[ -]trick|milestone|drop(s|ped)|misfield\w*|overthrows?|review\w*|umpires?|injur\w*|rain|dew|target|chase|win(s|ning)?|needs?|crowd)\b/i;

const FIELD_POSITION = new RegExp(
  `\\b(${ZONE_NAMES.join('|')}|mid[ -]?o(n|ff)|mid[ -]?wicket|slips?|gully|covers?|leg side|off side)\\b`,
  'i',
);

function truths(ball: BallRow): Set<Claim> {
  const { wicketKind, extraType, runsBat, bowlerId, fielderId } = ball;
  const true_ = new Set<Claim>();
  if (wicketKind) true_.add('wicket').add(wicketKind);
  // "Caught and bowled" is one way of being out.
  if (wicketKind === 'caught' && fielderId === bowlerId) true_.add('bowled');
  if (extraType === 'legbye') true_.add('legbye').add('bye');
  else if (extraType) true_.add(extraType);
  const runs = (['dot', 'one', 'two', 'three', 'four', null, 'six'] as const)[runsBat];
  if (runs && (runs !== 'dot' || (!wicketKind && !extraType))) true_.add(runs);
  return true_;
}

/** The thing a fan most needs to hear. A line about a wicket that never says so is a bad line. */
function mainEvent(ball: BallRow): Claim | null {
  if (ball.wicketKind) return ball.wicketKind;
  if (ball.extraType) return ball.extraType;
  if (ball.runsBat === 6) return 'six';
  return ball.runsBat === 4 ? 'four' : null;
}

/** Null if the line can be published, or the reason it cannot. */
export function problemWith(line: string, ball: BallRow): string | null {
  const prose = problemWithProse(line, gapsFor(ball));
  if (prose) return prose;
  if (NOT_IN_THE_DATA.test(line)) return 'mentions something the ball does not tell us';
  if (FIELD_POSITION.test(line)) return 'names a field position by itself';
  const true_ = truths(ball);
  for (const [claim, words] of Object.entries(CLAIMS) as [Claim, RegExp][]) {
    if (!true_.has(claim) && words.test(line)) return `claims "${claim}", which did not happen`;
  }
  const main = mainEvent(ball);
  if (main && !CLAIMS[main].test(line)) return `does not say "${main}"`;
  return null;
}
