import { expect, test } from 'vitest';
import { linkTo, matchIn } from '../src/lib/which.ts';

test('the page is about the match in its address, and otherwise the demo', () => {
  expect(matchIn('')).toBe('demo');
  expect(matchIn('?match=super-five')).toBe('super-five');
  expect(matchIn(linkTo('super-five').slice(1))).toBe('super-five');
  expect(linkTo('demo')).toBe('/');
});

test('an address cannot point the page at another part of the API', () => {
  for (const trick of [
    '../auth/me',
    'demo/chat',
    'demo?x=1',
    'DEMO',
    '',
    '%2e%2e',
    'a'.repeat(41),
  ]) {
    expect(matchIn(`?match=${encodeURIComponent(trick)}`)).toBe('demo');
  }
});
