import { englishDataset, englishRecommendedTransformers, RegExpMatcher } from 'obscenity';

/**
 * The first line of moderation: rules that take well under a millisecond and work with no network.
 *
 * They catch swearing and slurs in English and Hindi, common disguises such as "f.u.c.k" or "ch0d",
 * threats, and insults aimed at someone. Rules cannot follow meaning, so an AI check comes second.
 */
const english = new RegExpMatcher({
  ...englishDataset.build(),
  ...englishRecommendedTransformers,
});

/** Hindi abuse as typed in English letters. Matched as whole words, after tidying. */
const ROMAN_HINDI = [
  ['chutiya', 'chutiye', 'chutiyo', 'chutiyapa', 'chutya', 'choot', 'chut'],
  ['madarchod', 'madarchodh', 'maderchod', 'madarjaat', 'motherchod'],
  ['behenchod', 'bhenchod', 'bahenchod', 'benchod', 'behnchod', 'bhanchod'],
  ['bhosdike', 'bhosadike', 'bhosdi', 'bhosadi', 'bhosda', 'bhosdiwale', 'bsdk'],
  ['gandu', 'gaandu', 'gaand', 'gand', 'lund', 'lauda', 'lavda', 'jhatu', 'jhaatu'],
  ['randi', 'randwa', 'harami', 'haramkhor', 'haramzada', 'haramzade', 'kamina', 'kamine'],
].flat();

const DEVANAGARI =
  /चूतिय|चुतिय|मादरचोद|बहनचोद|बहेनचोद|भोसड़|भोसड|गांडू|गाण्डू|लौड़|लौड|रंडी|रण्डी|हरामी|हरामज़ाद|हरामजाद|कमीन/u;

const DIGITS_AS_LETTERS: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '@': 'a',
  $: 's',
  '!': 'i',
};

/** Letters from other alphabets that look like ours, so a fan reads the word but a rule does not. */
const LOOKALIKES: Record<string, string> = Object.fromEntries(
  Object.entries({
    a: 'аαɑ',
    b: 'вьβ',
    c: 'сϲ',
    d: 'ԁ',
    e: 'еєε',
    g: 'ɡԍ',
    h: 'һнћ',
    i: 'іιı',
    j: 'јϳ',
    k: 'кκ',
    l: 'ӏ',
    m: 'мʍ',
    n: 'пη',
    o: 'оοσ',
    p: 'рρ',
    r: 'гя',
    s: 'ѕ',
    t: 'тτ',
    u: 'уυц',
    v: 'ѵν',
    w: 'ѡω',
    x: 'хχ',
    y: 'ყγ',
    z: 'ᴢ',
  }).flatMap(([letter, others]) => [...others].map((other) => [other, letter])),
);

/** The message as a person reads it: no accents or invisible characters, and only our letters. */
function asRead(text: string): string {
  return text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\p{M}\p{Cf}]/gu, '')
    .replace(/’/g, "'")
    .replace(/[^\p{ASCII}]/gu, (character) => LOOKALIKES[character] ?? character);
}

/** "Chuuut1yaa" and "ch00tiya" both become "chutiya". Applied to the list and messages alike. */
function tidy(word: string): string {
  return word
    .toLowerCase()
    .replace(/[013457@$!]/g, (character) => DIGITS_AS_LETTERS[character] ?? character)
    .replace(/[^a-z]/g, '')
    .replace(/oo+/g, 'u')
    .replace(/(.)\1+/g, '$1');
}
const hindi = new Set(ROMAN_HINDI.map(tidy));

/** Names and cricket words that happen to contain a rude one. Blocking these would be the insult. */
const INNOCENT = new Set(
  (
    'harshit akshit rakshit lakshit dikshit parikshit nishit ashit arshit sushit shital shitij ' +
    'mishit mishits mishitting misshit wankhede cummins cummings dickson dickinson cocks fukuda ' +
    'penistone semenov fagun analika pornima asses titan titans'
  ).split(' '),
);
const withoutInnocent = (text: string) =>
  text.replace(/[\p{L}\p{M}]+/gu, (word) => (INNOCENT.has(asRead(word)) ? '' : word));

const THREATS = [
  /\b(kill|hang|hurt|harm|cut)\s+(yourself|urself|ur\s?self)\b/,
  /\b(kys|go\s+die|drop\s+dead)\b/,
  // The target matters: "he will kill it in the last over" is only about the cricket.
  /\b(i'?ll|i\s+will|i'?m\s+going\s+to|gonna|going\s+to)\s+(find|kill|murder|rape|stab|shoot|hurt)\s+(you|u|ur|your)\b/,
];

/** "Stupid shot" is fair comment on the cricket. "You are stupid" is aimed at a person. */
const INSULT =
  'idiot|idiotic|stupid|moron|moronic|dumb|dumbo|trash|garbage|loser|pathetic|worthless|scum|imbecile|retard|retarded|disgusting|ugly|bewakoof|bewkoof|gadha|gadhe|nalayak';
const AIMED = [
  new RegExp(`\\b(you|u|ya|ur|you'?re|youre|tu|tum|aap)\\b(?:\\s+\\S+){0,4}?\\s+(${INSULT})s?\\b`),
  new RegExp(`\\b(${INSULT})\\s+(you|u|fans?|people|girl|boy|woman|man)\\b`),
  /\bshut\s+(the\s+\S+\s+)?up\b/,
];

export function breaksRules(text: string): boolean {
  // Hindi vowel signs are marks too, so its own script is checked before those are removed.
  if (DEVANAGARI.test(text.replace(/\p{Cf}/gu, ''))) return true;
  const plain = asRead(text);
  if ([text, plain].some((version) => english.hasMatch(withoutInnocent(version)))) return true;
  if (THREATS.some((threat) => threat.test(plain))) return true;
  if (AIMED.some((insult) => insult.test(plain))) return true;

  const words = plain.split(/\s+/);
  if (words.some((word) => hindi.has(tidy(word)))) return true;
  // Letters spaced out to dodge the check, such as "g a n d u", "g.a.n.d.u" or with emoji between.
  const spacedOut = plain.match(/(?:\b[a-z0-9]\b[^a-z0-9]*){3,}/g) ?? [];
  return spacedOut.some(
    (run) => hindi.has(tidy(run)) || english.hasMatch(run.replace(/[^a-z]/g, '')),
  );
}
