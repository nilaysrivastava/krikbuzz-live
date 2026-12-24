/** The runs a fan can predict for an over, from fewest to most. */
export const BUCKETS = ['0-5', '6-10', '11+'] as const;
export type Bucket = (typeof BUCKETS)[number];

export function bucketFor(runs: number): Bucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

/** 10 points for the right bucket, 3 for the one beside it, 0 otherwise. */
export function pointsFor(guess: Bucket, actual: Bucket): 0 | 3 | 10 {
  const apart = Math.abs(BUCKETS.indexOf(guess) - BUCKETS.indexOf(actual));
  if (apart === 0) return 10;
  return apart === 1 ? 3 : 0;
}
