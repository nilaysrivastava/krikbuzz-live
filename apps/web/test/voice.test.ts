import { expect, test } from 'vitest';
import { forSpeaking } from '../src/lib/voice.ts';

test.each([
  ['Deccan Comets are 91/3 after 11.2 overs.', 'Deccan Comets are 91 for 3 after 11.2 overs.'],
  [
    'Over 2, bowled by Luv Mahato: 19 runs (6 wd 6 . 1lb W nb+4).',
    'Over 2, bowled by Luv Mahato: 19 runs.',
  ],
  ['The fastest ball was 148 km/h.', 'The fastest ball was 148 kilometres an hour.'],
  ["Out (c Rohan D'Costa b Arnav Lahiri).", "Out (caught Rohan D'Costa bowled Arnav Lahiri)."],
  ['Kabir (34 from 20 balls) is batting.', 'Kabir (34 from 20 balls) is batting.'],
])('is written for reading: %s', (written, spoken) => {
  expect(forSpeaking(written)).toBe(spoken);
});
