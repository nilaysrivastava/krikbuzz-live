import { afterAll, beforeAll, expect, test } from 'vitest';
import { createLogger } from '../src/log.ts';
import { keepMissedResults, keepResult } from '../src/results/live.ts';
import { keepFinished } from '../src/results/store.ts';
import { type PlayedBall, playNextBall } from '../src/simulator/play-ball.ts';
import { createHarness, type Harness, type Json, SECRET } from './harness.ts';

let h: Harness;
let heard: Json[] = [];
beforeAll(async () => {
  h = await createHarness();
  h.bus.onMessage((message) => heard.push(JSON.parse(message)));
});
afterAll(() => h.close());

const get = async (path: string) => (await h.call('GET', `/api/matches/demo/${path}`)).body;
const keep = (played: PlayedBall) => keepResult(h.sql, h.bus, createLogger(h.config), played);

/** Bowls to the end of the match. `after` runs on every ball, as the leader's own work does. */
async function finishMatch(after: (played: PlayedBall) => Promise<void> = keep): Promise<number> {
  for (;;) {
    const played = await playNextBall(h.sql, SECRET, 'demo', h.memory);
    if (!played) throw new Error('No ball');
    await after(played);
    if (played.matchEnded) return played.match.runNo;
  }
}

test('starts with nothing, and says so without failing', async () => {
  expect(await get('results')).toEqual({ results: [], more: false });
  const { season } = await get('season');
  expect(season).toMatchObject({ played: 0, tied: 0, wins: {} });
  expect(season.tables.every(({ lines }: Json) => lines.length === 0)).toBe(true);
});

test('a finished match is kept as it was, and fans hear about it', async () => {
  heard = [];
  const run = await finishMatch();
  const { balls } = await get('balls?since=0');
  const { results } = await get('results');
  expect(results).toHaveLength(1);
  for (const innings of [1, 2]) {
    const own = balls.filter((ball: Json) => ball.innings === innings);
    expect(results[0].innings[innings - 1]).toMatchObject({
      runs: own.reduce((sum: number, ball: Json) => sum + ball.runs, 0),
      wickets: own.filter((ball: Json) => ball.wicket).length,
      legalBalls: own.filter((ball: Json) => ball.isLegal).length,
    });
  }
  const { state } = await get(`results/${run}`);
  expect(results[0].result).toMatch(/won by|tied/i);
  expect(state.status).toBe('complete');
  expect(heard.filter(({ type }) => type === 'result')).toEqual([
    { type: 'result', matchId: 'demo', run },
  ]);

  // The best player is on the winning side.
  const { winnerId, playerOfMatchId } = results[0];
  if (winnerId) expect(playerOfMatchId.startsWith(`${winnerId}-`)).toBe(true);
});

test('stays when the balls are cleared', async () => {
  const before = await get('results/1');
  await h.sql`delete from balls where run_no = 1`;
  expect(await get('results/1')).toEqual(before);
});

test('records add up to what is on the scorecards', async () => {
  for (let i = 0; i < 4; i++) await finishMatch();
  const { results } = await get('results');
  const cards: Json[] = await Promise.all(
    results.map(async ({ run }: Json) => (await get(`results/${run}`)).state),
  );
  const { season } = await get('season');
  expect(season.played).toBe(results.length);
  const wins = Object.values<number>(season.wins).reduce((sum, count) => sum + count, 0);
  expect(wins + season.tied).toBe(results.length);

  const lines = (part: 'batters' | 'bowlers') =>
    cards.flatMap(({ innings }) => innings.flatMap((one: Json) => Object.entries<Json>(one[part])));
  const sumBy = (entries: [string, Json][], field: string) => {
    const sums = new Map<string, number>();
    for (const [id, line] of entries) sums.set(id, (sums.get(id) ?? 0) + line[field]);
    return sums;
  };
  const table = (id: string) => season.tables.find((one: Json) => one.id === id).lines;
  for (const [id, sums] of [
    ['runs', sumBy(lines('batters'), 'runs')],
    ['sixes', sumBy(lines('batters'), 'sixes')],
    ['wickets', sumBy(lines('bowlers'), 'wickets')],
  ] as const) {
    const best = [...sums.values()].sort((a, b) => b - a).slice(0, 5);
    expect(table(id).map((line: Json) => Number(line.value.replaceAll(',', '')))).toEqual(best);
    expect(table(id)[0].share).toBe(1);
    for (const line of table(id)) expect(sums.get(line.playerId)).toBe(Number(line.value));
  }
  const highest = Math.max(...lines('batters').map(([, line]) => line.runs));
  expect(table('innings')[0].value).toBe(String(highest));
});

test('a match that ended just as a server crashed is picked up by the next leader', async () => {
  const run = await finishMatch(async () => {});
  expect((await get('results')).results[0].run).toBe(run - 1);
  await keepMissedResults(h.sql, createLogger(h.config));
  expect((await get('results')).results[0].run).toBe(run);
});

test('keeps each match once, even when two servers try together', async () => {
  const run = await finishMatch(async () => {});
  const kept = await Promise.all([1, 2, 3].map(() => keepFinished(h.sql, 'demo')));
  expect(kept.reduce((sum, count) => sum + count, 0)).toBe(1);
  const [{ count } = { count: 0 }] = await h.sql<{ count: number }[]>`
    select count(*)::int as count from player_figures where run_no = ${run}`;
  expect(count).toBe(22);
});

test('never keeps a match in progress, or one that has lost some of its balls', async () => {
  const run = await finishMatch(async () => {});
  await h.sql`
    delete from balls where run_no = ${run} and seq in (
      select seq from balls where run_no = ${run} order by seq limit 5)`;
  await h.bowl(10);
  expect(await keepFinished(h.sql, 'demo')).toBe(0);
  expect((await h.call('GET', `/api/matches/demo/results/${run}`)).status).toBe(404);
  expect((await h.call('GET', `/api/matches/demo/results/${run + 1}`)).status).toBe(404);
});

test('older results come a page at a time', async () => {
  // Copies of a real one, because bowling eleven more matches would be slow.
  await h.sql`
    insert into finished_matches
    select match_id, run_no + n, result, winner_id, player_of_match_id, finished_at, state
    from finished_matches, generate_series(100, 110) n where run_no = 1`;
  const first = await get('results');
  expect(first.results).toHaveLength(10);
  expect(first.more).toBe(true);
  const second = await get(`results?before=${first.results.at(-1).run}`);
  expect(second.more).toBe(false);
  const runs = [...first.results, ...second.results].map(({ run }: Json) => run);
  expect(runs).toEqual([...new Set(runs)].sort((a, b) => b - a));
});

test('turns away numbers that make no sense', async () => {
  for (const path of ['results/0', 'results/abc', 'results/99999999999', 'results?before=-1']) {
    expect((await h.call('GET', `/api/matches/demo/${path}`)).status, path).toBe(400);
  }
  expect((await h.call('GET', '/api/matches/nope/results')).status).toBe(404);
});
