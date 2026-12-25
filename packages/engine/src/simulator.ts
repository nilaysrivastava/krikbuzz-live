import { BOUNDARY_METRES } from './field.ts';
import { between, pickWeighted, type Random } from './random.ts';
import { BALLS_PER_OVER, currentInnings, maxOversPerBowler, runRate } from './scoring.ts';
import { playerById, teamById } from './teams.ts';
import type { Delivery, InningsState, MatchState, Player, Shot, Wicket } from './types.ts';

export const OUTCOMES = [
  'dot',
  'one',
  'two',
  'three',
  'four',
  'six',
  'wicket',
  'wide',
  'noball',
  'bye',
  'legbye',
] as const;
export type Outcome = (typeof OUTCOMES)[number];

const SPEED_KPH = { fast: [132, 149], medium: [117, 131], spin: [78, 96] } as const;

/** Decides the next ball. The same state and the same random sequence always give the same ball. */
export function simulateDelivery(state: MatchState, random: Random, forced?: Outcome): Delivery {
  const innings = currentInnings(state);
  const bowler = playerById(
    innings.bowlerId ?? chooseBowler(innings, state.oversPerInnings, random),
  );
  const striker = playerById(innings.strikerId);
  const outcome = forced ?? pickWeighted(random, oddsNow(state, striker, bowler));
  return buildDelivery(outcome, innings, bowler, random);
}

function buildDelivery(
  outcome: Outcome,
  innings: InningsState,
  bowler: Player,
  random: Random,
): Delivery {
  const [slowest, fastest] = SPEED_KPH[bowler.bowlingStyle ?? 'medium'];
  const ball: Delivery = {
    bowlerId: bowler.id,
    runsBat: 0,
    extraType: null,
    extraRuns: 0,
    wicket: null,
    shot: null,
    speedKph: between(random, slowest, fastest),
  };

  switch (outcome) {
    case 'dot':
      return { ...ball, shot: hit(random, 4, 28) };
    case 'one':
      return { ...ball, runsBat: 1, shot: hit(random, 20, 62) };
    case 'two':
      return { ...ball, runsBat: 2, shot: hit(random, 45, 66) };
    case 'three':
      return { ...ball, runsBat: 3, shot: hit(random, 60, BOUNDARY_METRES - 1) };
    case 'four':
      return { ...ball, runsBat: 4, shot: hit(random, BOUNDARY_METRES, BOUNDARY_METRES) };
    case 'six':
      return { ...ball, runsBat: 6, shot: hit(random, BOUNDARY_METRES + 2, 104) };
    case 'wide':
      return { ...ball, extraType: 'wide', extraRuns: random() < 0.06 ? 5 : 1 };
    case 'noball':
      return { ...ball, extraType: 'noball', extraRuns: 1, ...noBallRuns(random) };
    case 'bye':
      return { ...ball, extraType: 'bye', extraRuns: random() < 0.2 ? 4 : 1 };
    case 'legbye':
      return { ...ball, extraType: 'legbye', extraRuns: 1 };
    case 'wicket':
      return { ...ball, ...dismissal(innings, bowler, random) };
  }
}

function hit(random: Random, min: number, max: number): Shot {
  return { angle: between(random, 0, 359), distance: between(random, min, max) };
}

function noBallRuns(random: Random): Pick<Delivery, 'runsBat' | 'shot'> {
  const runs = pickWeighted(random, { none: 45, one: 35, four: 15, six: 5 });
  if (runs === 'none') return { runsBat: 0, shot: null };
  if (runs === 'one') return { runsBat: 1, shot: hit(random, 20, 62) };
  if (runs === 'four') return { runsBat: 4, shot: hit(random, BOUNDARY_METRES, BOUNDARY_METRES) };
  return { runsBat: 6, shot: hit(random, BOUNDARY_METRES + 2, 98) };
}

function dismissal(
  innings: InningsState,
  bowler: Player,
  random: Random,
): Pick<Delivery, 'wicket' | 'shot' | 'runsBat'> {
  // On a free hit the batter can only be run out.
  const kind = innings.freeHit
    ? 'runout'
    : pickWeighted(random, {
        caught: 60,
        bowled: 20,
        lbw: 11,
        runout: 6,
        stumped: bowler.bowlingStyle === 'spin' ? 9 : 0,
      });
  const fielders = teamById(innings.bowlingTeamId).players;
  const keeper = fielders.find((player) => player.role === 'keeper') ?? bowler;
  const anyone = fielders[between(random, 0, fielders.length - 1)] ?? bowler;
  const striker = innings.strikerId;
  const out = (fielderId: string | null, playerOutId = striker): Wicket => ({
    kind,
    playerOutId,
    fielderId,
  });

  switch (kind) {
    case 'bowled':
    case 'lbw':
      return { runsBat: 0, shot: null, wicket: out(null) };
    case 'stumped':
      return { runsBat: 0, shot: null, wicket: out(keeper.id) };
    case 'caught':
      return { runsBat: 0, shot: hit(random, 14, BOUNDARY_METRES - 3), wicket: out(anyone.id) };
    case 'runout': {
      const victim = random() < 0.5 ? striker : innings.nonStrikerId;
      const completed = random() < 0.4 ? 1 : 0;
      return { runsBat: completed, shot: hit(random, 20, 60), wicket: out(anyone.id, victim) };
    }
  }
}

function oddsNow(state: MatchState, striker: Player, bowler: Player): Record<Outcome, number> {
  const innings = currentInnings(state);
  const totalBalls = state.oversPerInnings * BALLS_PER_OVER;
  const needed =
    innings.target === null
      ? null
      : runRate(innings.target - innings.runs, totalBalls - innings.legalBalls);
  return outcomeWeights(
    striker.batting - bowler.bowling,
    aggressionAt(innings.legalBalls / totalBalls, needed),
  );
}

/** How hard the batters attack: more at the start and the end, and in a chase as the rate climbs. */
export function aggressionAt(progress: number, neededRate: number | null): number {
  let aggression = 0;
  if (progress < 0.3) aggression += 0.2;
  if (progress >= 0.75) aggression += 0.55;
  if (neededRate !== null) {
    aggression += Math.min(0.7, Math.max(-0.35, (neededRate - 8.5) / 10));
  }
  return aggression;
}

/** The odds of each outcome, given how much better the batter is than the bowler. */
export function outcomeWeights(skillGap: number, aggression: number): Record<Outcome, number> {
  const edge = skillGap / 100;
  const scale = (factor: number) => Math.max(0.15, factor);
  return {
    dot: 33 * scale(1 - 0.35 * aggression - 0.5 * edge),
    one: 38 * scale(1 - 0.15 * aggression),
    two: 7,
    three: 0.5,
    four: 11.5 * scale(1 + 0.45 * aggression + 0.8 * edge),
    six: 4.8 * scale(1 + 1.1 * aggression + edge),
    wicket: 4.4 * scale(1 + 0.55 * aggression - 1.1 * edge),
    wide: 3,
    noball: 0.5,
    bye: 0.5,
    legbye: 1.1,
  };
}

/**
 * Picks who bowls the next over, favouring better bowlers.
 *
 * Someone is always available. Six bowlers with a fifth of the overs each have at least one full
 * quota more than the innings needs, so before any over two or more of them still have overs left,
 * and only one of those can have bowled the previous over.
 */
export function chooseBowler(
  innings: InningsState,
  oversPerInnings: number,
  random: Random,
): string {
  const quota = maxOversPerBowler(oversPerInnings);
  const weights: Record<string, number> = {};
  for (const id of innings.bowlingSquad) {
    const { bowling } = playerById(id);
    const bowled = (innings.bowlers[id]?.legalBalls ?? 0) / BALLS_PER_OVER;
    if (bowling > 0 && bowled < quota && id !== innings.previousBowlerId)
      weights[id] = bowling ** 2;
  }
  return pickWeighted(random, weights);
}
