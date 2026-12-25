import { nextOver } from './describe.ts';
import { type Bucket, bucketFor } from './predictions.ts';
import { type Random, seededRandom } from './random.ts';
import { BALLS_PER_OVER, currentInnings, MAX_WICKETS, maxOversPerBowler } from './scoring.ts';
import { aggressionAt, OUTCOMES, outcomeWeights } from './simulator.ts';
import { playerById } from './teams.ts';
import type { InningsState, MatchState } from './types.ts';

/**
 * Who is likely to win? We play the rest of the match a thousand times and count.
 *
 * The real simulator remembers every player's figures, which makes it far too slow for that. This
 * one uses the same odds, but keeps only the few numbers that change them.
 */
/** One innings, boiled down. Batters and bowlers are positions in the lists of a `Side`. */
interface Innings {
  runs: number;
  wickets: number;
  balls: number;
  target: number | null;
  striker: number;
  nonStriker: number;
  next: number;
  /** -1 between overs. */
  bowler: number;
  previous: number;
  /** Legal balls each bowler has bowled. */
  bowled: number[];
}

/** The skills on both sides of one innings. */
interface Side {
  batting: number[];
  bowling: number[];
}

/**
 * The chance of each side winning, as whole percentages by team id that add up to 100. A tie counts
 * as half a win for each. The same state and seed always give the same answer.
 */
export function winChance(state: MatchState, seed: number, plays = 1_000): Record<string, number> {
  const [first, second] = state.sides;
  const shares = (percent: number) => ({
    [first.teamId]: percent,
    [second.teamId]: 100 - percent,
  });
  if (state.result?.kind === 'tied') return shares(50);
  if (state.result) return shares(state.result.winnerTeamId === first.teamId ? 100 : 0);

  const random = seededRandom(seed);
  const now = currentInnings(state);
  const sideNow = skillsOf(now.battingOrder, now.bowlingSquad);
  const chasing = skillsOf(second.playerIds, first.playerIds);
  const length = lengthOf(state);

  let wins = 0;
  for (let play = 0; play < plays; play++) {
    let chase = playOut(boilDown(now), sideNow, length, random);
    if (now.number === 1) {
      const target = chase.runs + 1;
      chase = playOut(freshInnings(target, chasing), chasing, length, random);
    }
    // The side batting first wins if the chase falls short of the target by more than one.
    const shortBy = (chase.target ?? 0) - chase.runs;
    if (shortBy > 1) wins += 1;
    else if (shortBy === 1) wins += 0.5;
  }
  // Until it is over, it is never certain.
  return shares(Math.min(99, Math.max(1, Math.round((wins / plays) * 100))));
}

/** Where the innings in progress is heading: its average finish, if played out from here. */
export function projectedScore(
  state: MatchState,
  seed: number,
  plays = 300,
): { runs: number; wickets: number } {
  const random = seededRandom(seed);
  const now = currentInnings(state);
  const side = skillsOf(now.battingOrder, now.bowlingSquad);
  const length = lengthOf(state);
  let runs = 0;
  let wickets = 0;
  for (let play = 0; play < plays; play++) {
    const finished = playOut(boilDown(now), side, length, random);
    runs += finished.runs;
    wickets += finished.wickets;
  }
  return { runs: runs / plays, wickets: wickets / plays };
}

/**
 * How likely each bucket is for the next over fans can predict, from 0 to 1. Plays on from here to
 * the end of that over, over and over, and counts. Null when no over is left.
 */
export function overOdds(
  state: MatchState,
  seed: number,
  plays = 400,
): Record<Bucket, number> | null {
  const next = nextOver(state);
  if (!next) return null;
  const random = seededRandom(seed);
  const now = currentInnings(state);
  const side = skillsOf(now.battingOrder, now.bowlingSquad);
  const length = lengthOf(state);
  const until = (over: number) => ({ ...length, stopAt: over * BALLS_PER_OVER });

  const seen: Record<Bucket, number> = { '0-5': 0, '6-10': 0, '11+': 0 };
  for (let play = 0; play < plays; play++) {
    let innings = boilDown(now);
    if (next.innings === now.number) playOut(innings, side, until(next.over), random);
    else {
      playOut(innings, side, length, random);
      const [first, second] = state.sides;
      const chasing = skillsOf(second.playerIds, first.playerIds);
      innings = freshInnings(innings.runs + 1, chasing);
      seen[bucketFor(playOut(innings, chasing, until(1), random).runs)] += 1;
      continue;
    }
    const before = innings.runs;
    seen[bucketFor(playOut(innings, side, until(next.over + 1), random).runs - before)] += 1;
  }
  return {
    '0-5': seen['0-5'] / plays,
    '6-10': seen['6-10'] / plays,
    '11+': seen['11+'] / plays,
  };
}

const lengthOf = ({ oversPerInnings }: MatchState) => ({
  totalBalls: oversPerInnings * BALLS_PER_OVER,
  quota: maxOversPerBowler(oversPerInnings) * BALLS_PER_OVER,
});

const skillsOf = (batters: string[], bowlers: string[]): Side => ({
  batting: batters.map((id) => playerById(id).batting),
  bowling: bowlers.map((id) => playerById(id).bowling),
});

function boilDown(innings: InningsState): Innings {
  const at = (id: string | null) => (id === null ? -1 : innings.bowlingSquad.indexOf(id));
  return {
    runs: innings.runs,
    wickets: innings.wickets,
    balls: innings.legalBalls,
    target: innings.target,
    striker: innings.battingOrder.indexOf(innings.strikerId),
    nonStriker: innings.battingOrder.indexOf(innings.nonStrikerId),
    next: innings.nextBatter,
    bowler: at(innings.bowlerId),
    previous: at(innings.previousBowlerId),
    bowled: innings.bowlingSquad.map((id) => innings.bowlers[id]?.legalBalls ?? 0),
  };
}

const freshInnings = (target: number, { bowling }: Side): Innings => ({
  runs: 0,
  wickets: 0,
  balls: 0,
  target,
  striker: 0,
  nonStriker: 1,
  next: 2,
  bowler: -1,
  previous: -1,
  bowled: bowling.map(() => 0),
});

/** Bowls the rest of an innings, or up to a ball. Changes the innings it is given, and returns it. */
function playOut(
  innings: Innings,
  { batting, bowling }: Side,
  { totalBalls, quota, stopAt = totalBalls }: ReturnType<typeof lengthOf> & { stopAt?: number },
  random: Random,
): Innings {
  const { target } = innings;
  const swapEnds = () => {
    const { striker } = innings;
    innings.striker = innings.nonStriker;
    innings.nonStriker = striker;
  };
  while (
    innings.balls < stopAt &&
    innings.wickets < MAX_WICKETS &&
    (target === null || innings.runs < target)
  ) {
    if (innings.bowler < 0) innings.bowler = nextBowler(innings, bowling, quota, random);
    const needed =
      target === null
        ? null
        : ((target - innings.runs) * BALLS_PER_OVER) / (totalBalls - innings.balls);
    const odds = oddsFor(
      (batting[innings.striker] ?? 0) - (bowling[innings.bowler] ?? 0),
      aggressionAt(innings.balls / totalBalls, needed),
    );
    const outcome = pick(odds, random);
    let legal = true;
    switch (outcome) {
      case 'one':
      case 'three':
        innings.runs += outcome === 'one' ? 1 : 3;
        swapEnds();
        break;
      case 'two':
        innings.runs += 2;
        break;
      case 'four':
        innings.runs += 4;
        break;
      case 'six':
        innings.runs += 6;
        break;
      case 'legbye':
        innings.runs += 1;
        swapEnds();
        break;
      case 'bye':
        if (random() < 0.2) innings.runs += 4;
        else {
          innings.runs += 1;
          swapEnds();
        }
        break;
      case 'wide':
        innings.runs += random() < 0.06 ? 5 : 1;
        legal = false;
        break;
      case 'noball': {
        const hit = random();
        innings.runs += hit < 0.45 ? 1 : hit < 0.8 ? 2 : hit < 0.95 ? 5 : 7;
        if (hit >= 0.45 && hit < 0.8) swapEnds();
        legal = false;
        break;
      }
      case 'wicket': {
        // About one in sixteen is a run out, which can take either batter. A free hit would make all
        // of them run outs, but that changes who goes, not how often, so it is left out.
        const runOut = random() < 0.06;
        if (runOut && random() < 0.4) {
          innings.runs += 1;
          swapEnds();
        }
        if (runOut && random() < 0.5) innings.nonStriker = innings.next;
        else innings.striker = innings.next;
        innings.next += 1;
        innings.wickets += 1;
        break;
      }
    }
    if (!legal) continue;
    innings.balls += 1;
    innings.bowled[innings.bowler] = (innings.bowled[innings.bowler] ?? 0) + 1;
    if (innings.balls % BALLS_PER_OVER === 0) {
      innings.previous = innings.bowler;
      innings.bowler = -1;
      swapEnds();
    }
  }
  return innings;
}

/** The same choice as `chooseBowler`, without the names. */
function nextBowler(
  { bowled, previous }: Innings,
  bowling: number[],
  quota: number,
  random: Random,
): number {
  const weight = (skill: number, i: number) =>
    skill > 0 && i !== previous && (bowled[i] ?? 0) < quota ? skill ** 2 : 0;
  let left = 0;
  for (let i = 0; i < bowling.length; i++) left += weight(bowling[i] ?? 0, i);
  left *= random();
  let last = 0;
  for (let i = 0; i < bowling.length; i++) {
    const share = weight(bowling[i] ?? 0, i);
    if (share === 0) continue;
    last = i;
    left -= share;
    if (left < 0) return i;
  }
  return last;
}

/** Odds by skill gap and aggression, running up to 1 so that one number picks an outcome. */
const known = new Map<number, number[]>();

/**
 * Working the odds out for every ball would take most of the time. With aggression rounded to steps
 * of 0.05, only a few thousand different sets of odds exist, so each is worked out once.
 */
function oddsFor(skillGap: number, aggression: number): number[] {
  const step = Math.round(aggression * 20);
  const key = skillGap * 100 + step;
  const found = known.get(key);
  if (found) return found;
  const weights = Object.values(outcomeWeights(skillGap, step / 20));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let sum = 0;
  const odds = weights.map((weight) => {
    sum += weight / total;
    return sum;
  });
  known.set(key, odds);
  return odds;
}

function pick(odds: number[], random: Random): (typeof OUTCOMES)[number] {
  const drawn = random();
  for (let i = 0; i < odds.length; i++) if (drawn < (odds[i] ?? 1)) return OUTCOMES[i] ?? 'dot';
  return 'dot';
}
