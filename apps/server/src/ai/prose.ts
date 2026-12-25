import { fill, type Gaps } from '../commentary/lines.ts';

/**
 * Checks a sentence the model wrote, before any fan sees it.
 *
 * The model is told to leave gaps such as {batter} and {runs}, which code fills in. So a digit, a
 * number word or a capital letter in the middle of a sentence means it wrote a fact by itself. We do
 * not try to work out whether that fact is right. The sentence is thrown away.
 */
const PLAIN = /^[A-Za-z{} ,.!?:;'’–-]+$/;
const NUMBER_WORDS =
  /\b(zero|five|seven|eight|nine|ten|eleven|twelve|\w+teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|dozen|half|double|triple|twice|thrice|century|fift(y|ies))\b/i;
const NAME_LIKE = /(?<!^|[.!?] )\b[A-Z]/;

/** Null if the sentence is fine, or the reason it is not. */
export function problemWithProse(line: string, gaps: Gaps, maxLength = 180): string | null {
  if (!PLAIN.test(line)) return 'has a digit or symbol';
  if (NUMBER_WORDS.test(line)) return 'has a number in words';
  if (NAME_LIKE.test(line)) return 'has a name';
  const filled = fill(line, gaps);
  if (filled === null) return 'has a gap we cannot fill';
  if (/[{}]/.test(filled)) return 'has a broken gap';
  // "The {batter}" looks right to the model, which does not see that it becomes "The Zubin".
  if (/\b([Tt]he|[Aa]n?) [A-Z]/.test(filled)) return 'puts "the" before a name';
  if (filled.length < 10 || filled.length > maxLength) return 'has the wrong length';
  return null;
}
