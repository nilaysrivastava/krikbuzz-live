import { playerById, ZONE_NAMES } from '@krikbuzz/engine';
import { problemWithProse } from '../ai/prose.ts';
import type { BallRow } from '../matches/store.ts';
import { gapsFor } from './lines.ts';

/**
 * Makes sure a line of commentary says what really happened on the ball.
 *
 * Each word below claims something. A line may use it only if the ball's own data agrees.
 */
const CLAIMS = {
  // "Works it out to {zone}" is about the ball. "Is out" is always about the batter.
  wicket:
    /\b(is out|out(?! (to|into|towards?|of|wide|past|through|from)\b)|wicket|gone|dismiss\w*|departs?|walks? back)\b/i,
  bowled: /\b(bowled|timber|castled|stumps)\b/i,
  caught: /\b(caught|catch\w*|holds on)\b/i,
  lbw: /\b(lbw|trapped|plumb)\b/i,
  stumped: /\b(stump|stumped|stumping)\b/i,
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

/** The data says where the ball went and how fast it was bowled, not which shot or delivery it was. */
const SHOT_OR_DELIVERY =
  /\b(sweeps?|swept|sweeping|reverse|pull(s|ed)?(?! off)|hook(s|ed)?|cuts?|cutting|drives?|drove|driven|driving|flick(s|ed)?|glance[sd]?|scoop(s|ed)?|ramp(s|ed)?|slog(s|ged)?|edge[sd]?|nick(s|ed)?|yorker|bouncer|googly|doosra|full toss|volley|long hop|slower|swing(s|ing)?|seam(s|ing)?|short ball|bang(s|ed)? it in|pitch(es|ed)?|dances?|down the (track|pitch|wicket)|off stump|leg stump)\b/i;

/** Only a spinner spins it, and only a fast bowler is quick. */
const SPIN = /\b(spin(s|ner|ning)?|spun|turn|flight(s|ed)?|toss(es|ed) it up|loops?)\b/i;
const PACE =
  /\b(pace|heat|rockets?|thunderbolt|express|fiery|steams?|steaming|charges?|charging|hurried|too quick)\b/i;

/** Each gap already has its unit, so "{runs} runs" would come out as "5 runs runs". */
const UNIT_TWICE = /\{runs\} runs?\b|\{speed\} ?k|\{distance\} met/i;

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
  if (SHOT_OR_DELIVERY.test(line)) return 'names a shot or a delivery by itself';
  const { bowlingStyle } = playerById(ball.bowlerId);
  if (
    (bowlingStyle !== 'spin' && SPIN.test(line)) ||
    (bowlingStyle !== 'fast' && PACE.test(line))
  ) {
    return 'gives the bowler the wrong style';
  }
  if (UNIT_TWICE.test(line)) return 'says a unit twice';
  // One of those runs is the penalty, so "hits it for {runs}" would give the batter too many.
  if (ball.extraType === 'noball' && /\{runs\}(?! in all)/.test(line)) {
    return 'gives the batter the extra run';
  }
  if (/^\{speed\}/.test(line)) return 'starts with the speed';
  // "Rattling in, {bowler} is worked away" says the wrong person is rattling in.
  if (/^\w+ing\b[^.!?]*,/.test(line)) return 'starts with what someone was doing';
  if (ball.wicketKind && !line.includes('{out}')) return 'does not say who is out';
  const true_ = truths(ball);
  // A run out or a stumping breaks the stumps too, so there the word does not mean "bowled".
  const stumpsAreHit = ball.wicketKind === 'runout' || ball.wicketKind === 'stumped';
  const claims = stumpsAreHit ? line.replace(/\bstumps\b/gi, '') : line;
  for (const [claim, words] of Object.entries(CLAIMS) as [Claim, RegExp][]) {
    if (!true_.has(claim) && words.test(claims)) return `claims "${claim}", which did not happen`;
  }
  const main = mainEvent(ball);
  if (main && !CLAIMS[main].test(line)) return `does not say "${main}"`;
  return null;
}
