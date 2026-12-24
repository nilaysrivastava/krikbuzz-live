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
  if (english.hasMatch(text) || DEVANAGARI.test(text)) return true;

  const plain = text.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '').replace(/’/g, "'");
  if (THREATS.some((threat) => threat.test(plain))) return true;
  if (AIMED.some((insult) => insult.test(plain))) return true;

  const words = plain.split(/\s+/);
  if (words.some((word) => hindi.has(tidy(word)))) return true;
  // Letters spaced out to dodge the check, such as "g a n d u" or "g.a.n.d.u".
  const spacedOut = plain.match(/(?:\b[a-z0-9]\b[\s._*-]*){3,}/g) ?? [];
  return spacedOut.some(
    (run) => hindi.has(tidy(run)) || english.hasMatch(run.replace(/[^a-z]/g, '')),
  );
}
