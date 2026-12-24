import { type Bucket, bucketFor, pointsFor } from '@krikbuzz/engine';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Bus } from '../src/live/bus.ts';
import { finishOver } from '../src/predictions/live.ts';
import { leaderboard, settleOvers } from '../src/predictions/store.ts';
import { type PlayedBall, playNextBall } from '../src/simulator/play-ball.ts';
import { createHarness, type Harness, type Json, SECRET } from './harness.ts';
import { Fan, startLiveServer } from './live.harness.ts';

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
  await h.bowl(8);
});
afterAll(() => h.close());

let counter = 0;
async function newFan(name = `Fan ${++counter}`): Promise<{ token: string; id: string }> {
  const email = `p${++counter}@x.dev`;
  const body = { email, password: 'long-enough', name };
  const response = await h.call('POST', '/api/auth/signup', { body });
  return { token: response.body.token, id: response.body.user.id };
}
const detail = async () => (await h.call('GET', '/api/matches/demo')).body.match;
const predict = (token: string | undefined, body: object, match = 'demo') =>
  h.call('POST', `/api/matches/${match}/predictions`, { ...(token && { token }), body });
const board = async (query = '') =>
  (await h.call('GET', `/api/matches/demo/leaderboard${query}`)).body.leaderboard;

/** Bowls until an over ends, and returns what the leader would be told about it. */
async function playToEndOfOver(): Promise<PlayedBall & { runs: number; over: number }> {
  for (;;) {
    const played = await playNextBall(h.sql, SECRET, 'demo', h.memory);
    if (played?.overEnded) return { ...played, ...played.overEnded };
  }
}
/** Moves to part-way through an over, with the next over in the same innings. */
async function midInnings() {
  for (;;) {
    const { nextOver, innings, live } = await detail();
    if (!live?.bowler) {
      await h.bowl(1); // Between overs, or between matches.
      continue;
    }
    const wickets = innings.at(-1)?.wickets ?? 0;
    const chasing = innings.at(-1)?.runsNeeded ?? 999;
    const safe = nextOver && nextOver.over > 0 && nextOver.over < 17 && wickets < 5;
    if (safe && chasing > 60) return nextOver as { innings: number; over: number };
    await playToEndOfOver();
  }
}
const quietBus = { publish: () => {}, onMessage: () => {}, healthy: true, close: async () => {} };

describe('making a prediction', () => {
  test('is accepted for the next over', async () => {
    const { token } = await newFan();
    const next = await midInnings();
    const { status, body } = await predict(token, { ...next, bucket: '6-10' });
    expect(status).toBe(201);
    expect(body.prediction).toMatchObject({
      ...next,
      bucket: '6-10',
      status: 'open',
      points: null,
    });
  });

  test('is refused for the over being bowled and for overs already finished', async () => {
    const { token } = await newFan();
    const { innings, over } = await midInnings();
    for (const started of [over - 1, 0]) {
      const { status, body } = await predict(token, { innings, over: started, bucket: '0-5' });
      expect([status, body.error.code]).toEqual([409, 'OVER_LOCKED']);
    }
  });

  test('counts once, even when ten requests arrive together', async () => {
    const { token, id } = await newFan();
    const next = await midInnings();
    const results = await Promise.all(
      Array.from({ length: 10 }, () => predict(token, { ...next, bucket: '11+' })),
    );
    const statuses = results.map((result) => result.status).sort();
    expect(statuses).toEqual([201, ...Array(9).fill(409)]);
    const [row] = await h.sql`select count(*)::int as n from predictions where user_id = ${id}`;
    expect(row?.n).toBe(1);
    const again = await predict(token, { ...next, bucket: '0-5' });
    expect(again.body.error.code).toBe('ALREADY_PREDICTED');
  });

  test('that races with the first ball of the over waits for it, and loses', async () => {
    const { token } = await newFan();
    const next = await midInnings();
    let late: Promise<{ status: number; body: Json }> | undefined;
    await h.sql.begin(async (tx) => {
      // The simulator has started bowling this over but has not committed yet.
      await tx`select 1 from matches where id = 'demo' for no key update`;
      await tx`update matches set current_over = ${next.over} where id = 'demo'`;
      late = predict(token, { ...next, bucket: '6-10' });
      const first = await Promise.race([late.then(() => 'answered'), tx`select pg_sleep(0.3)`]);
      expect(first).not.toBe('answered');
    });
    expect((await late)?.body.error.code).toBe('OVER_LOCKED');
    await h.sql`update matches set current_over = ${next.over - 1} where id = 'demo'`;
  });

  test('needs a login, a real match and a sensible over', async () => {
    const { token } = await newFan();
    const next = await midInnings();
    expect((await predict(undefined, { ...next, bucket: '0-5' })).status).toBe(401);
    expect((await predict(token, { ...next, bucket: '0-5' }, 'nope')).status).toBe(404);
    const scheduled = await predict(token, { innings: 1, over: 1, bucket: '0-5' }, 'super-five');
    expect([scheduled.status, scheduled.body.error.code]).toEqual([409, 'MATCH_NOT_LIVE']);
    for (const wrong of [
      { bucket: '7-9' },
      { over: 20 },
      { over: -1 },
      { over: 1.5 },
      { innings: 3 },
      { over: undefined },
    ]) {
      expect((await predict(token, { ...next, bucket: '0-5', ...wrong })).status).toBe(400);
    }
  });

  test('the over the API offers is always one it accepts, through a whole match', async () => {
    const { token } = await newFan();
    const run = (await detail()).run + 1;
    while ((await detail()).run < run) await h.bowl(1);
    const seen: string[] = [];
    for (;;) {
      const match = await detail();
      if (match.run !== run) break;
      const next = match.nextOver;
      const key = next && `${next.innings}.${next.over}`;
      if (next && !seen.includes(key)) {
        expect([key, (await predict(token, { ...next, bucket: '6-10' })).status]).toEqual([
          key,
          201,
        ]);
        seen.push(key);
      }
      await h.bowl(1);
    }
    expect(seen).toContain('2.0');
    expect(seen.length).toBeGreaterThan(20);
  }, 60_000);
});

describe('scoring', () => {
  test('gives each fan the right points, once', async () => {
    const buckets: Bucket[] = ['0-5', '6-10', '11+'];
    const next = await midInnings();
    const fans = await Promise.all(buckets.map(() => newFan()));
    await Promise.all(fans.map((fan, i) => predict(fan.token, { ...next, bucket: buckets[i] })));
    await playToEndOfOver();
    const ended = await playToEndOfOver();
    expect(ended.over).toBe(next.over);

    const through = { run: ended.match.runNo, ...next };
    // Overs left open by earlier tests are settled too, so ours is the last one.
    const results = await settleOvers(h.sql, 'demo', through);
    expect(results.at(-1)).toMatchObject({ over: next.over, runs: ended.runs });
    // A crashed server might do all of this again.
    expect(await settleOvers(h.sql, 'demo', through)).toEqual([]);

    const actual = bucketFor(ended.runs);
    for (const [index, fan] of fans.entries()) {
      const { body } = await h.call('GET', '/api/matches/demo/predictions', { token: fan.token });
      const points = pointsFor(buckets[index] ?? '0-5', actual);
      expect(body.predictions).toEqual([
        { run: through.run, ...next, bucket: buckets[index], status: 'scored', points },
      ]);
    }
  });

  test('catches up on overs a crashed server never scored', async () => {
    const { token } = await newFan();
    const next = await midInnings();
    await predict(token, { ...next, bucket: '6-10' });
    await playToEndOfOver();
    await playToEndOfOver(); // Nobody scored this one.
    const later = await playToEndOfOver();
    await finishOver(h.sql, quietBus, h.app.log, later);
    const { body } = await h.call('GET', '/api/matches/demo/predictions', { token });
    expect(body.predictions[0].status).toBe('scored');
  });

  test('leaves overs that have not finished alone', async () => {
    const { token } = await newFan();
    const next = await midInnings();
    await predict(token, { ...next, bucket: '6-10' });
    const ended = await playToEndOfOver();
    await finishOver(h.sql, quietBus, h.app.log, ended);
    const { body } = await h.call('GET', '/api/matches/demo/predictions', { token });
    expect(body.predictions[0]).toMatchObject({ ...next, status: 'open' });
  });

  test('voids a prediction for an over that was never bowled', async () => {
    const { id, token } = await newFan();
    const { run } = await detail();
    await h.sql`
      insert into predictions (user_id, match_id, run_no, innings, over_no, bucket)
      values (${id}, 'demo', ${run + 50}, 1, 19, '6-10')`;
    await settleOvers(h.sql, 'demo', { run: run + 50, innings: 2, over: 0 });
    const { body } = await h.call('GET', '/api/matches/demo/predictions', { token });
    expect(body.predictions[0]).toMatchObject({ status: 'void', points: null });
    expect((await board()).some((row: Json) => row.userId === id)).toBe(false);
  });
});

describe('the leaderboard', () => {
  const score = (userId: string, run: number, over: number, points: number) => h.sql`
    insert into predictions
      (user_id, match_id, run_no, innings, over_no, bucket, status, points, settled_at)
    values (${userId}, 'super-five', ${run}, 1, ${over}, '0-5', 'scored', ${points}, now())`;

  test('adds up points, ranks them, and breaks ties by exact answers', async () => {
    const [a, b, c] = [await newFan('Asha'), await newFan('Bilal'), await newFan('Chen')];
    for (const [over, points] of [3, 3, 3, 3].entries()) await score(a.id, 1, over, points);
    for (const [over, points] of [10, 0].entries()) await score(b.id, 1, over, points);
    for (const [over, points] of [3, 3, 3].entries()) await score(b.id, 2, over, points);
    await score(c.id, 2, 0, 10);
    const rows = (await leaderboard(h.sql, 'super-five')).map((r) => [r.rank, r.name, r.points]);
    expect(rows).toEqual([
      [1, 'Bilal', 19],
      [2, 'Asha', 12],
      [3, 'Chen', 10],
    ]);
    await h.sql`update matches set run_no = 2, batting_first_id = 'comets' where id = 'super-five'`;
    const url = '/api/matches/super-five/leaderboard?scope=match';
    const { body } = await h.call('GET', url);
    expect(body.leaderboard.map((r: Json) => [r.rank, r.name, r.points])).toEqual([
      [1, 'Chen', 10],
      [2, 'Bilal', 9],
    ]);
  });

  test('is public but never shows an email', async () => {
    const { status, body } = await h.call('GET', '/api/matches/super-five/leaderboard');
    expect(status).toBe(200);
    expect(JSON.stringify(body)).not.toContain('@');
    expect((await h.call('GET', '/api/matches/demo/leaderboard?scope=bad')).status).toBe(400);
  });
});

test('fans watching live are told the result and the new leaderboard', async () => {
  const server = await startLiveServer(h);
  const { token, id } = await newFan('Watcher');
  const next = await midInnings();
  await predict(token, { ...next, bucket: '6-10' });
  const { lastSeq } = await detail();
  const fan = await Fan.watch(server, lastSeq);
  await playToEndOfOver();
  const ended = await playToEndOfOver();
  await finishOver(h.sql, server.bus, h.app.log, ended);
  await fan.until(() => fan.messages.some((message) => message.type === 'leaderboard'));
  expect(fan.messages.find((message) => message.type === 'over')).toMatchObject({
    matchId: 'demo',
    over: next.over,
    runs: ended.runs,
    bucket: bucketFor(ended.runs),
  });
  const latest = fan.messages.find((message) => message.type === 'leaderboard');
  expect(latest.leaderboard.length).toBeGreaterThan(0);
  expect((await board()).some((row: Json) => row.userId === id)).toBe(true);
  await fan.leave();
  await server.stop();
});

test('trouble with scoring never reaches the match', async () => {
  const ended = await playToEndOfOver();
  const broken = {
    ...quietBus,
    publish: () => {
      throw new Error('bus broke');
    },
  } as Bus;
  await expect(finishOver(h.sql, broken, h.app.log, ended)).resolves.toBeUndefined();
});
