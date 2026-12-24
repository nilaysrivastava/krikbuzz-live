import { expect, test } from 'vitest';
import { bucketFor, pointsFor } from '../src/index.ts';

test('runs fall into the right bucket at every edge', () => {
  expect([0, 5, 6, 10, 11, 36].map(bucketFor)).toEqual([
    '0-5',
    '0-5',
    '6-10',
    '6-10',
    '11+',
    '11+',
  ]);
});

test('10 for the right bucket, 3 for the one beside it, 0 for the far one', () => {
  expect(pointsFor('0-5', '0-5')).toBe(10);
  expect(pointsFor('0-5', '6-10')).toBe(3);
  expect(pointsFor('0-5', '11+')).toBe(0);
  expect(pointsFor('6-10', '0-5')).toBe(3);
  expect(pointsFor('6-10', '11+')).toBe(3);
  expect(pointsFor('11+', '0-5')).toBe(0);
});
