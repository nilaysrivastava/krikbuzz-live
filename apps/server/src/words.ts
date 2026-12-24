import { BALLS_PER_OVER, formatOvers } from '@krikbuzz/engine';
import { z } from 'zod';

/** Control characters, and marks that reverse the direction of text and can disguise it. */
const HIDDEN = /[\p{Cc}\u202A-\u202E\u2066-\u2069\uFEFF]+/gu;

/** One line that a fan typed: tidied, not empty and not too long. */
export const typedText = (ifEmpty: string) =>
  z
    .string()
    .max(2_000)
    .transform((text) => text.replace(HIDDEN, ' ').replace(/\s+/g, ' ').trim())
    .pipe(z.string().min(1, ifEmpty).max(300, 'Keep it under 300 characters'));

// Small helpers for writing sentences from numbers.

export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "3.2 overs", "4 overs" or "1 over". */
export function oversText(legalBalls: number): string {
  if (legalBalls % BALLS_PER_OVER === 0) return count(legalBalls / BALLS_PER_OVER, 'over');
  return `${formatOvers(legalBalls)} overs`;
}

/** "A", "A and B", "A, B and C". */
export function listOf(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}
