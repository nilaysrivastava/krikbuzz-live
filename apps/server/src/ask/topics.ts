import type { Facts, Subject } from './answers.ts';
import * as say from './answers.ts';

type Part = keyof Subject;

interface Topic {
  /** What the topic covers. The model reads this when it picks one. */
  covers: string;
  /** What a question on this topic may be about. Anything else means it is a different question. */
  takes: readonly Part[];
  needs?: Part;
  /** Whether a team is asked about as the one batting or the one bowling. Batting if not given. */
  side?: 'bowling';
  answer: (facts: Facts, subject: Subject) => string;
}

/**
 * Every question the match can answer. This list is the whole vocabulary: a question either lands
 * on one of these, or it is refused.
 */
export const TOPICS = {
  score: {
    covers: 'The score now, or of one side, or after a given over',
    takes: ['teamId', 'innings', 'over'],
    answer: say.score,
  },
  summary: {
    covers: 'How the match stands: the score, top scorer and best bowler together',
    takes: [],
    answer: (facts) =>
      [say.score, say.topScorer, say.topBowler].map((part) => part(facts, {})).join(' '),
  },
  chase: {
    covers: 'The target, runs needed, balls left and required rate',
    takes: ['teamId'],
    answer: ({ state }) => say.chase(state),
  },
  'run-rate': {
    covers: 'The current run rate',
    takes: ['teamId', 'innings'],
    answer: say.rates,
  },
  result: { covers: 'Who won, or who is winning now', takes: ['teamId'], answer: say.result },
  teams: { covers: 'Who is playing, where, and who batted first', takes: [], answer: say.teams },
  'overs-left': { covers: 'Overs bowled and overs left', takes: [], answer: say.oversLeft },
  player: {
    covers: "One named player's runs, balls, dismissal, wickets and economy",
    takes: ['playerId'],
    needs: 'playerId',
    answer: say.player,
  },
  'top-scorer': {
    covers: 'Who has scored the most runs',
    takes: ['teamId', 'innings'],
    answer: say.topScorer,
  },
  'top-bowler': {
    covers: 'Which bowler has taken the most wickets',
    takes: ['teamId', 'innings'],
    side: 'bowling',
    answer: say.topBowler,
  },
  fours: {
    covers: 'How many fours, and who has hit the most',
    takes: ['teamId', 'innings', 'playerId'],
    answer: (facts, subject) => say.hits(facts, subject, 'fours'),
  },
  sixes: {
    covers: 'How many sixes, and who has hit the most',
    takes: ['teamId', 'innings', 'playerId'],
    answer: (facts, subject) => say.hits(facts, subject, 'sixes'),
  },
  'longest-six': {
    covers: 'The longest six',
    takes: ['teamId', 'innings'],
    answer: say.longestSix,
  },
  fifties: {
    covers: 'Who has made fifty or a hundred',
    takes: ['teamId', 'innings'],
    answer: say.fifties,
  },
  'strike-rate': {
    covers: 'Which batter has the best strike rate',
    takes: ['teamId', 'innings'],
    answer: say.bestStrikeRate,
  },
  economy: {
    covers: 'Which bowler has the best economy rate',
    takes: ['teamId', 'innings'],
    side: 'bowling',
    answer: say.bestEconomy,
  },
  extras: {
    covers: 'Extras: wides, no-balls, byes and leg byes',
    takes: ['teamId', 'innings'],
    answer: say.extras,
  },
  'wickets-lost': {
    covers: 'How many wickets have fallen',
    takes: ['teamId', 'innings'],
    answer: say.wicketsLost,
  },
  'wickets-taken': {
    covers: 'How many wickets each bowler has taken',
    takes: ['teamId', 'innings'],
    side: 'bowling',
    answer: say.wicketsTaken,
  },
  'last-wicket': {
    covers: 'Who was out last, and how',
    takes: ['teamId', 'innings'],
    answer: say.lastWicket,
  },
  'fall-of-wickets': {
    covers: 'The score at which every wicket fell',
    takes: ['teamId', 'innings'],
    answer: say.fallOfWickets,
  },
  partnership: {
    covers: 'The partnership at the crease now',
    takes: [],
    answer: say.partnership,
  },
  'best-partnership': {
    covers: 'The biggest partnership',
    takes: ['teamId', 'innings'],
    answer: say.bestPartnership,
  },
  'at-the-crease': { covers: 'Who is batting now', takes: ['teamId'], answer: say.atTheCrease },
  'bowling-now': { covers: 'Who is bowling now', takes: ['teamId'], answer: say.bowlingNow },
  'yet-to-bat': {
    covers: 'Who is still to bat, or next in',
    takes: ['teamId'],
    answer: say.yetToBat,
  },
  over: {
    covers: 'What happened in one numbered over',
    takes: ['over', 'teamId', 'innings'],
    needs: 'over',
    answer: say.overs,
  },
  'this-over': { covers: 'The over being bowled now', takes: [], answer: say.thisOver },
  'last-over': { covers: 'The last completed over', takes: [], answer: say.lastOver },
  'biggest-over': {
    covers: 'The over with the most runs',
    takes: ['teamId', 'innings'],
    answer: say.biggestOver,
  },
  'last-ball': { covers: 'What happened on the last ball', takes: [], answer: say.lastBall },
  'fastest-ball': {
    covers: 'The fastest ball',
    takes: ['teamId', 'innings'],
    side: 'bowling',
    answer: say.fastestBall,
  },
  'dot-balls': {
    covers: 'How many dot balls',
    takes: ['teamId', 'innings'],
    answer: say.dotBalls,
  },
} as const satisfies Record<string, Topic>;

export type TopicName = keyof typeof TOPICS;
export const TOPIC_NAMES = Object.keys(TOPICS) as [TopicName, ...TopicName[]];

/** False if the question names something the topic cannot take into account. */
export function fits(name: TopicName, subject: Subject): boolean {
  const topic: Topic = TOPICS[name];
  const given = (Object.keys(subject) as Part[]).filter((part) => subject[part] !== undefined);
  return (
    given.every((part) => topic.takes.includes(part)) &&
    (!topic.needs || subject[topic.needs] !== undefined)
  );
}
export function answerTo(name: TopicName, facts: Facts, subject: Subject): string {
  const topic: Topic = TOPICS[name];
  // The others are about this moment, such as who is bowling now.
  const aboutAnInnings = topic.takes.includes('innings');
  const reason = aboutAnInnings && say.notYet(facts, subject, topic.side ?? 'batting');
  return reason || topic.answer(facts, subject);
}
