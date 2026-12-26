import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { type Bus, LocalBus } from '../src/live/bus.ts';
import { Crowd } from '../src/live/crowd.ts';
import { createLogger } from '../src/log.ts';
import type { PlayedBall } from '../src/simulator/play-ball.ts';
import { summariseInnings } from '../src/summary/live.ts';
import { aiWith, createHarness, type Harness, type Json } from './harness.ts';

let h: Harness;
let heard: Json[];
let crowd: Crowd;
beforeAll(async () => {
  // More than any test needs, so that the time of day does not matter.
  h = await createHarness({ AI_CALLS_PER_DAY: '100000' }, { withModel: true });
  h.bus.onMessage((message) => heard.push(JSON.parse(message)));
});
afterAll(() => h.close());
beforeEach(() => {
  heard = [];
  h.model.reply = () => null;
  h.model.requests.length = 0;
  crowd = new Crowd(new LocalBus());
  crowd.visit('demo');
});

const summarise = (played: PlayedBall, bus: Bus = h.bus) => {
  const ai = aiWith(h.model, h.sql, h.config);
  return summariseInnings({ sql: h.sql, bus, log: createLogger(h.config), ai, crowd }, played);
};
async function finishInnings(): Promise<PlayedBall> {
  for (;;) {
    const played = await h.next();
    if (!played) throw new Error('No ball');
    await summarise(played);
    if (played.inningsEnded) return played;
  }
}
const latest = async () => (await h.call('GET', '/api/matches/demo/summaries')).body.summaries;

test('an innings ends with three highlights that match the stored balls', async () => {
  expect(await latest()).toEqual([]);
  // Several innings, so that different stories get picked.
  for (let i = 0; i < 6; i++) {
    const { ball, state } = await finishInnings();
    const [summary] = await latest();
    expect(summary).toMatchObject({ run: ball.runNo, innings: ball.innings, writtenBy: 'code' });
    expect(summary.highlights).toHaveLength(3);
    for (const { label, figure, text } of summary.highlights) {
      expect(label).toBeTruthy();
      expect(figure).toMatch(/\d/);
      expect(text).toMatch(/^[A-Z0-9].{12,}\.$/);
      expect(text).not.toMatch(/\{|undefined|NaN/);
    }

    const { balls } = (await h.call('GET', '/api/matches/demo/balls?since=0')).body;
    const own = balls.filter((one: Json) => one.innings === ball.innings);
    const runs = new Map<string, number>();
    for (const one of own)
      runs.set(one.batter.name, (runs.get(one.batter.name) ?? 0) + one.runsBat);
    const top = Math.max(...runs.values());
    expect(summary.highlights[0].figure).toBe(String(top));
    const hero = [...runs].filter(([, n]) => n === top).map(([name]) => name);
    expect(hero.some((name) => summary.highlights[0].text.includes(name))).toBe(true);

    if (ball.innings === 1) {
      const { score } = own.at(-1);
      expect(summary.headline).toContain(`need ${score.runs + 1} to win`);
    } else {
      expect(state.result).not.toBeNull();
      expect(summary.headline).toMatch(/won by|tied/i);
    }
  }
});

test('fans get it live, straight away and once', async () => {
  await finishInnings();
  const summaries = heard.filter(({ type }) => type === 'summary');
  expect(summaries).toHaveLength(1);
  expect(summaries[0]).toMatchObject({ matchId: 'demo', writtenBy: 'code' });
  expect((await latest())[0]).toMatchObject({ headline: summaries[0].headline });
});

test('the model can reword it, with every figure still written by code', async () => {
  h.model.reply = (input) => ({
    lines: input.map(({ line }: Json) => `What a story this was. ${line}`),
  });
  await finishInnings();
  const [first, second] = heard.filter(({ type }) => type === 'summary');
  expect(first.writtenBy).toBe('code');
  expect(second.writtenBy).toBe('ai');
  expect(second.headline).toBe(first.headline);
  for (const i of [0, 1, 2]) {
    expect(second.highlights[i]).toEqual({
      ...first.highlights[i],
      text: `What a story this was. ${first.highlights[i].text}`,
    });
  }
  expect((await latest())[0].writtenBy).toBe('ai');
  // It never saw a name or a number.
  const input = h.model.requests.at(-1)?.input ?? '';
  expect(
    JSON.parse(input)
      .map(({ line }: Json) => line)
      .join(),
  ).not.toMatch(/\d|Nambiar|Dhillon/);
});

test.each<[string, (line: string) => string]>([
  ['adds a number', (line) => `${line} That is 100 in all.`],
  ['adds a name', (line) => `${line} Just like Kohli.`],
  ['drops a fact', (line) => line.replace(/\{runs\}|\{sixes\}/, 'plenty')],
  ['puts "the" before a name', (line) => line.replace(/^\{(batter|bowler)\}/, 'The {$1}')],
  ['repeats a fact', (line) => `${line} ${line}`],
])('the wording by code stays if the model %s', async (_, spoil) => {
  h.model.reply = (input) => ({ lines: input.map(({ line }: Json) => spoil(line)) });
  await finishInnings();
  expect(heard.filter(({ type }) => type === 'summary')).toHaveLength(1);
  expect((await latest())[0].writtenBy).toBe('code');
});

test('with nobody watching, the wording by code is enough and costs nothing', async () => {
  crowd = new Crowd(new LocalBus());
  h.model.reply = (input) => ({ lines: input.map(({ line }: Json) => `Well now. ${line}`) });
  await finishInnings();
  expect(h.model.requests).toHaveLength(0);
  expect((await latest())[0]).toMatchObject({ writtenBy: 'code' });
});

test('old matches are cleared', async () => {
  const [{ run } = { run: 0 }] = await latest();
  await h.sql`insert into innings_summaries (match_id, run_no, innings, headline, highlights)
    select 'demo', ${run + 20}, 1, 'x', highlights from innings_summaries limit 1`;
  await h.sql`update matches set run_no = ${run + 20} where id = 'demo'`;
  h.memory.clear();
  await finishInnings();
  const runs = await h.sql<{ runNo: number }[]>`select distinct run_no from innings_summaries`;
  expect(runs.every(({ runNo }) => runNo > run)).toBe(true);
});
