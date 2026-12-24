import { TEAMS } from '@krikbuzz/engine';
import type { Subject } from './answers.ts';
import { fits, TOPIC_NAMES, type TopicName } from './topics.ts';

/** One thing being asked, such as the top scorer for Deccan Comets. */
export interface Asked {
  topic: TopicName;
  subject: Subject;
}

/**
 * Which words point to which topic. `must` lists alternatives: all the words of one of them have to
 * be there. `may` lists words that can also be there without changing the question.
 *
 * Any other word means this is not that question. "Who is the top scorer among left-handers?" is
 * refused, instead of being answered as "Who is the top scorer?".
 */
const RULES: Record<TopicName, { must: string[]; may?: string }> = {
  score: {
    must: [
      'score',
      'total',
      'run',
      'score after OVER',
      'run after OVER',
      'score OVER',
      'after OVER',
    ],
    may: 'total run team make current end',
  },
  chase: {
    must: ['need', 'target', 'chase', 'run left', 'left win'],
    may: 'run win ball more left rate runrate over overs team score current',
  },
  'run-rate': { must: ['runrate', 'score rate'], may: 'current team bat run score' },
  summary: { must: ['summary'], may: 'score current' },
  result: { must: ['win', 'result', 'ahead', 'lead', 'lose'], may: 'team lose current' },
  teams: { must: ['play', 'team', 'bat first', 'venue', 'where play'], may: 'team first' },
  'overs-left': {
    must: ['overs', 'over left', 'ball left', 'ball bowl'],
    may: 'left bowl ball total complete current',
  },
  player: {
    must: ['PLAYER'],
    may:
      'run score ball face bat bowl wicket take out still economy strike rate figure total ' +
      'individual make overs dismiss caught concede current',
  },
  'top-scorer': {
    must: ['most run', 'most score', 'most bat', 'lead score', 'scorer', 'most scorer'],
    may: 'run score bat individual make lead most',
  },
  'top-bowler': {
    must: ['most wicket', 'most bowl', 'lead wicket take', 'lead bowl', 'most figure'],
    may: 'wicket take bowl figure',
  },
  fours: { must: ['four'], may: 'most total hit PLAYER bat make team' },
  sixes: { must: ['six'], may: 'most total hit PLAYER bat make team' },
  'longest-six': { must: ['long six', 'big six', 'long hit', 'big hit'], may: 'hit bat' },
  fifties: { must: ['fifty'], may: 'make reach bat score' },
  'strike-rate': { must: ['most strike rate', 'strike rate'], may: 'bat' },
  economy: { must: ['most economy', 'economy'], may: 'bowl rate' },
  extras: { must: ['extra', 'wide', 'noball', 'bye'], may: 'total bowl run wide noball bye' },
  'wickets-lost': { must: ['wicket', 'bat out'], may: 'lose left total hand team current' },
  'wickets-taken': { must: ['wicket take', 'wicket bowl'], may: 'take bowl total' },
  'last-wicket': {
    must: ['last wicket', 'last out', 'last dismiss'],
    may: 'wicket lose out take bat bowl dismiss',
  },
  'fall-of-wickets': { must: ['when wicket', 'out', 'fow'], may: 'lose' },
  partnership: { must: ['partnership'], may: 'current run bat' },
  'best-partnership': {
    must: ['most partnership', 'big partnership', 'long partnership'],
    may: 'run bat',
  },
  'at-the-crease': { must: ['bat', 'crease', 'strike'], may: 'bat current still team' },
  'bowling-now': { must: ['bowl'], may: 'current team' },
  'yet-to-bat': { must: ['yet bat', 'next', 'next bat', 'left bat', 'next come'], may: 'still' },
  over: { must: ['OVER'], may: 'run happen bowl concede come total take wicket' },
  'this-over': { must: ['over'], may: 'run happen bowl current score' },
  'last-over': { must: ['last over'], may: 'run happen bowl concede come score' },
  'biggest-over': {
    must: ['most over', 'big over', 'expensive over'],
    may: 'run most score concede',
  },
  'last-ball': { must: ['last ball', 'happen'], may: 'happen bowl run' },
  'fastest-ball': { must: ['fast ball', 'fast', 'fast bowl'], may: 'most bowl' },
  'dot-balls': { must: ['dot', 'dot ball'], may: 'total bowl' },
};

/** Different words for the same thing, in English and in Hindi typed in English letters. */
const SAME = {
  most: 'highest maximum max best top sabse zyada jyada',
  big: 'biggest largest',
  score: 'scored scoring scores',
  scorer: 'scorers topscorer',
  run: 'runs',
  lead: 'leading leader leads',
  wicket: 'wickets wkt wkts',
  four: 'fours 4s boundary boundaries chauka chauke',
  six: 'sixes sixers sixer 6s chakka chakke maximums',
  hit: 'hits hitting lage lagaye maare maara',
  fast: 'fastest quickest quick',
  long: 'longest',
  last: 'latest recent pichla pichli aakhri akhri',
  left: 'remaining remain remains bache baki',
  need: 'needs needed req require required requires chahiye',
  // Whoever is losing, the answer is how the match stands.
  win: 'winning won wins winner winners losing jeet jeeta',
  lose: 'lost fallen fell fall down gir gire',
  take: 'taken took takes taker takers liye',
  extra: 'extras',
  wide: 'wides',
  noball: 'noballs',
  bye: 'byes legbye legbyes',
  partnership: 'partnerships stand',
  ball: 'balls delivery deliveries',
  dot: 'dots',
  fifty: 'fifties half-century century centuries hundred hundreds 50 50s 100 100s',
  bat: 'batting bats batted batter batters batsman batsmen',
  bowl: 'bowling bowls bowled bowler bowlers',
  face: 'faced',
  dismiss: 'dismissed dismissal',
  happen: 'happened happening',
  total: 'count',
  economy: 'economical',
  concede: 'conceded',
  figure: 'figures',
  complete: 'completed gone',
  make: 'made makes banaye banaya',
  reach: 'reached passed',
  team: 'teams side sides',
  play: 'playing plays played',
  come: 'coming comes came',
  current: 'currently',
  summary: 'summarise summarize overview recap update',
};
const reduced = new Map(
  Object.entries(SAME).flatMap(([word, others]) => others.split(' ').map((other) => [other, word])),
);

/** Words that change nothing about what is being asked. */
const FILLER = new Set(
  (
    'a an the is are was were be been has have had did does what whats which who whos whom how many ' +
    'much in on of for to by at from with this that these it its there they them their so far now ' +
    'right me us we you i tell show give say please hey hi can match game today live innings and ' +
    'any anyone get gets got getting just do doing about being off go went number kya hai hain he ka ke ki ko ne kaun kon kisne ' +
    'kitna kitne kitni abhi batao bhai ab tak raha rahi rahe hua hue hui kar'
  ).split(' '),
);

const rules = TOPIC_NAMES.map((topic) => ({
  topic,
  must: RULES[topic].must.map((words) => words.split(' ')),
  may: new Set((RULES[topic].may ?? '').split(' ')),
}));
const known = new Set([
  ...FILLER,
  ...reduced.keys(),
  ...rules.flatMap(({ must, may }) => [...must.flat(), ...may]),
]);

export const MAX_AT_ONCE = 3;

/** Reads a question with rules alone. Null means they are not sure, never a guess. */
export function understand(question: string): Asked[] | null {
  const sentences = question.split(/[?!;]+|\.(?!\d)/).filter((part) => part.trim() !== '');
  const asked = sentences.flatMap((sentence) => {
    const whole = readOne(sentence);
    // "Who is the top scorer and who has the most wickets?" is two questions.
    return whole ? [whole] : sentence.split(/\band\b/i).map(readOne);
  });
  if (asked.length === 0 || asked.length > MAX_AT_ONCE) return null;
  return asked.every((one) => one !== null) ? asked : null;
}

function readOne(question: string): Asked | null {
  const found = findSubject(question);
  if (!found) return null;
  const { subject, words } = found;
  if (words.size === 0) return subject.teamId ? { topic: 'score', subject } : null;

  let topic: TopicName | null = null;
  let strength = 0;
  for (const rule of rules) {
    const matched = rule.must
      .filter((must) => must.every((word) => words.has(word)))
      .filter((must) => [...words].every((word) => must.includes(word) || rule.may.has(word)))
      .map((must) => must.length);
    const best = Math.max(0, ...matched);
    if (best === 0 || best < strength) continue;
    // Two topics that fit equally well means the question is unclear.
    topic = best === strength ? null : rule.topic;
    strength = best;
  }
  return topic && fits(topic, subject) ? { topic, subject } : null;
}

/** Every way to say each player and team, such as "Aarush Nambiar", "Nambiar" or "Comets". */
const names = new Map<string, { playerId: string } | { teamId: string }>();
for (const team of TEAMS) {
  for (const word of [...plain(team.name), ...plain(team.shortName)]) {
    names.set(word, { teamId: team.id });
    names.set(word.replace(/s$/, ''), { teamId: team.id });
  }
  for (const player of team.players) {
    for (const word of plain(player.name)) names.set(word, { playerId: player.id });
  }
}

const NUMBERS = (
  'first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth ' +
  'fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth'
).split(' ');

/**
 * Finds the player, team, innings and over in a question, and the words left once they are gone.
 *
 * Null if it names two different players or teams, because no topic compares them. For the same
 * reason, a second innings or over leaves behind a word that no topic knows.
 */
export function findSubject(question: string): { subject: Subject; words: Set<string> } | null {
  // The rules only know the English alphabet, so they must not half-read anything else.
  if (/[^\p{Script=Latin}\P{L}]/u.test(question)) return null;
  const subject: Subject = {};
  const setInnings = (innings: NonNullable<Subject['innings']>) => {
    if (subject.innings && subject.innings !== innings) return 'twoinnings';
    subject.innings = innings;
    return '';
  };
  let text = plain(question).join(' ');

  text = text
    .replace(/\brrr\b/g, 'need runrate')
    .replace(/\b(run rate|rr|crr|per over)\b/g, 'runrate')
    .replace(/\bis (it|this) the last over\b/g, 'overs left')
    // "Is the match over?" has nothing to do with overs.
    .replace(/\b(match|game) (over|finished|done|ended)\b/g, 'result')
    .replace(/\bno balls?\b/g, 'noball')
    .replace(/\bleg byes?\b/g, 'bye')
    .replace(/\bhalf centur(y|ies)\b/g, 'fifty')
    .replace(/\bfall of wickets?\b/g, 'fow')
    // Only this match is stored, so asking about another one must not look like asking about this.
    .replace(/\b(last|previous|next|other|another|every|all) (match|game)(es|s)?\b/g, 'othermatch')
    .replace(/\b(first|1st) innings?\b/g, () => setInnings(1))
    .replace(/\b(second|2nd) innings?\b/g, () => setInnings(2))
    .replace(/\b(this|current) innings?\b/g, () => setInnings('current'));

  const setOver = (_: string, number: string) => {
    const over = Number(number) || NUMBERS.indexOf(number) + 1;
    if (over === 0) return 'nosuchover';
    subject.over = over;
    return 'OVER';
  };
  text = text
    .replace(/\bover (?:number )?(\d{1,2})\b/, setOver)
    .replace(/\b(\d{1,2})(?:st|nd|rd|th) over\b/, setOver)
    .replace(new RegExp(`\\b(${NUMBERS.join('|')}) over\\b`), setOver)
    .replace(/\b(\d{1,2}) overs?\b/, setOver);

  const words = new Set<string>();
  for (const word of text.split(' ').filter(Boolean)) {
    const name = names.get(word) ?? (known.has(word) ? undefined : closestName(word));
    if (name) {
      const [[part, id] = []] = Object.entries(name) as ['playerId' | 'teamId', string][];
      if (!part || !id || (subject[part] && subject[part] !== id)) return null;
      subject[part] = id;
      if (part === 'playerId') words.add('PLAYER');
    } else if (!FILLER.has(word)) words.add(reduced.get(word) ?? word);
  }
  // A player already says which side it is about.
  if (subject.playerId) delete subject.teamId;
  return { subject, words };
}

function plain(text: string): string[] {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[’']s\b/g, '')
    .replace(/[’']/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** Forgives a small slip in a name, which spoken questions often have. Never a guess between two. */
function closestName(word: string): { playerId: string } | { teamId: string } | undefined {
  if (word.length < 4) return undefined;
  const allowed = word.length >= 7 ? 2 : 1;
  const close = [...names].filter(([name]) => name.length >= 4 && distance(word, name) <= allowed);
  const ids = new Set(close.map(([, who]) => Object.values(who)[0]));
  return ids.size === 1 ? close[0]?.[1] : undefined;
}

/** How many letters must be added, removed or changed to turn one word into the other. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      const change = (row[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1);
      next.push(Math.min(change, (row[j] ?? 0) + 1, (next[j - 1] ?? 0) + 1));
    }
    row = next;
  }
  return row[b.length] ?? 0;
}
