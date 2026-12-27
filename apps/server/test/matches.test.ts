import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { tidy } from '../src/db/housekeeping.ts';
import type { Snapshot } from '../src/matches/store.ts';
import { type PlayedBall, playNextBall } from '../src/simulator/play-ball.ts';
import { runSimulator } from '../src/simulator/simulator.ts';
import { ADMIN, buildApp, createHarness, FAN, type Harness, type Json, SECRET } from './harness.ts';

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
});
afterAll(() => h.close());

const balls = async (since: number | string = 0, id = 'demo') =>
  (await h.call('GET', `/api/matches/${id}/balls?since=${since}`)).body.balls;
const detail = async (id = 'demo') => (await h.call('GET', `/api/matches/${id}`)).body.match;
const lastSeq = async () => (await detail()).lastSeq;
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index);

describe('contract', () => {
  test('health is exactly { status: "ok" }', async () => {
    expect(await h.call('GET', '/api/health')).toEqual({ status: 200, body: { status: 'ok' } });
  });

  test('a crowd opening the page never gets a match without its newest ball', async () => {
    for (let i = 0; i < 8; i++) {
      await h.bowl(1);
      const newest = await lastSeq();
      const answers: Json[][] = await Promise.all(Array.from({ length: 25 }, () => balls(0)));
      for (const answer of answers) {
        expect(answer.at(-1)?.seq).toBeGreaterThanOrEqual(newest);
        expect(answer).toEqual(answers[0]);
      }
      // The same balls as asking for them the long way.
      const [first] = answers[0] ?? [];
      expect(answers[0]?.slice(1)).toEqual(await balls(first?.seq));
    }
  });

  test('the match list needs no login and includes the live demo', async () => {
    const { status, body } = await h.call('GET', '/api/matches');
    expect(status).toBe(200);
    expect(body.matches[0]).toMatchObject({ id: 'demo', status: 'live' });
  });

  test('a ball has its type, a whole-number seq and the score after it', async () => {
    await h.bowl(1);
    const [ball] = await balls();
    expect(ball).toMatchObject({ type: 'ball', matchId: 'demo', innings: 1, over: 0 });
    expect(Number.isInteger(ball.seq)).toBe(true);
    expect(ball.score).toHaveProperty('runRate');
  });

  test.each([
    ['GET', '/api/matches/nope', 404],
    ['GET', '/api/matches/nope/balls', 404],
    ['GET', '/api/matches/%00', 404],
    ['GET', '/api/matches/demo%00/chat', 404],
    ['GET', '/api/matches/DEMO', 404],
    ['GET', `/api/matches/${'x'.repeat(90)}`, 404],
    ['GET', "/api/matches/demo'--/balls", 404],
    ['GET', '/api/matches/demo/balls?since=-1', 400],
    ['GET', '/api/matches/demo/balls?since=abc', 400],
    ['GET', '/api/matches/demo/balls?since=1.5', 400],
    ['GET', '/api/nothing-here', 404],
  ] as const)('%s %s gives %i', async (method, url, status) => {
    const response = await h.call(method, url);
    expect(response.status).toBe(status);
    expect(response.body.error.message).toEqual(expect.any(String));
  });
});

describe('the ball sequence', () => {
  test('since returns every later ball, in order, with none missing', async () => {
    await h.bowl(30);
    const last = await lastSeq();
    expect((await balls(last - 10)).map((ball: Json) => ball.seq)).toEqual(range(last - 9, last));
    expect(await balls(last)).toEqual([]);
    expect(await balls(last + 1000)).toEqual([]);
  });

  test('says so when the balls asked for are no longer kept', async () => {
    await h.bowl(5);
    const last = await lastSeq();
    const ask = async (since: number) =>
      (await h.call('GET', `/api/matches/demo/balls?since=${since}`)).body.complete;
    expect(await ask(last - 4)).toBe(true);
    expect(await ask(last)).toBe(true);
    await h.sql`delete from balls where match_id = 'demo' and seq <= ${last - 3}`;
    expect(await ask(last - 3)).toBe(true);
    expect(await ask(last - 4)).toBe(false);
    // Put things back to a whole match for the tests that follow.
    await h.sql`update matches set run_first_seq = last_seq + 1, run_no = run_no + 1 where id = 'demo'`;
    h.memory.clear();
  });

  test('stays gapless when many servers bowl at once', async () => {
    const before = await lastSeq();
    await Promise.all(
      Array.from({ length: 25 }, () => playNextBall(h.sql, SECRET, 'demo', new Map())),
    );
    const seqs = (await balls(before)).map((ball: Json) => ball.seq);
    expect(seqs).toEqual(range(before + 1, before + 25));
  });

  test('a failed write leaves nothing behind, and the retry bowls the same ball', async () => {
    const before = await lastSeq();
    await h.sql.unsafe(`
      create function refuse() returns trigger language plpgsql as
        $$ begin raise exception 'disk full'; end $$;
      create trigger refuse before update on matches for each row execute function refuse();`);
    const memory = new Map<string, Snapshot>();
    await expect(playNextBall(h.sql, SECRET, 'demo', memory)).rejects.toThrow('disk full');
    expect(memory.size).toBe(0);
    expect(await lastSeq()).toBe(before);
    expect(await balls(before)).toEqual([]);

    await h.sql.unsafe('drop trigger refuse on matches; drop function refuse;');
    const first = await playNextBall(h.sql, SECRET, 'demo', memory);
    expect(first?.ball.seq).toBe(before + 1);
  });

  test('the same secret gives the same match, and a different secret does not', async () => {
    const other = await createHarness();
    const outcomes = async (secret: string) => {
      await other.sql`delete from balls`;
      await other.sql`
        update matches set run_no = 0, batting_first_id = null, last_seq = 0, run_first_seq = 1
        where id = 'demo'`;
      const memory = new Map<string, Snapshot>();
      for (let i = 0; i < 40; i++) await playNextBall(other.sql, secret, 'demo', memory);
      return (await other.call('GET', '/api/matches/demo/balls')).body.balls.map(
        (ball: Json) => ball.symbol,
      );
    };
    const first = await outcomes(SECRET);
    expect(await outcomes(SECRET)).toEqual(first);
    expect(await outcomes('some-other-secret-that-is-long-too')).not.toEqual(first);
    await other.close();
  });
});

describe('the scorecard', () => {
  test('agrees with a separate count of the balls, through a whole match and into the next', async () => {
    await h.bowl(1);
    const run = (await detail()).run;
    const seen: Json[] = await balls();
    while ((await detail()).run === run) {
      const from = await lastSeq();
      await h.bowl(1);
      const next = (await balls(from)).filter((ball: Json) => ball.run === run);
      seen.push(...next);
      const match = await detail();
      if (match.run !== run) break;

      const latest = seen.at(-1);
      const own = seen.filter((ball) => ball.innings === latest.innings);
      const innings = match.innings[latest.innings - 1];
      const legal = own.filter((ball) => ball.isLegal).length;
      const expected = {
        runs: own.reduce((sum, ball) => sum + ball.runs, 0),
        wickets: own.filter((ball) => ball.wicket).length,
        overs: `${Math.floor(legal / 6)}.${legal % 6}`,
      };
      expect(innings).toMatchObject(expected);
      expect(latest.score).toMatchObject(expected);
      expect(innings.batting.reduce((sum: number, b: Json) => sum + (b.runs ?? 0), 0)).toBe(
        expected.runs - innings.extras.total,
      );
    }

    // The match looped: a new run began, and seq carried straight on.
    const first = (await balls())[0];
    expect(first).toMatchObject({ run: run + 1, innings: 1, over: 0, ball: 1 });
    expect(first.seq).toBe(seen.at(-1).seq + 1);
    expect(new Set(seen.map((ball) => ball.innings))).toEqual(new Set([1, 2]));
  }, 60_000);

  test('shows the total overs as text and each over with its balls', async () => {
    await h.bowl(8);
    const [innings] = (await detail()).innings;
    expect(innings.overs).toMatch(/^\d+\.[0-5]$/);
    expect(innings.overByOver[0].symbols.length).toBeGreaterThan(0);
  });

  test('is the same after a restart, when nothing is remembered', async () => {
    await h.bowl(15);
    const before = await detail();
    const restarted = await buildApp(h.config, h.sql);
    const response = await restarted.inject('/api/matches/demo');
    expect(response.json().match).toEqual(before);
    await restarted.close();
  });
});

describe('simulate', () => {
  test('starts a scheduled match, which plays once and stops', async () => {
    const token = await h.login(ADMIN);
    expect(await detail('super-five')).toMatchObject({ status: 'scheduled', innings: [] });
    await h.bowl(1, 'super-five');
    expect(await balls(0, 'super-five')).toEqual([]);

    await h.call('POST', '/api/matches/super-five/simulate', { token });
    await h.bowl(120, 'super-five');
    const match = await detail('super-five');
    expect(match).toMatchObject({ status: 'completed', live: null });
    expect(match.result).toMatch(/ won by \d+ (run|runs|wicket|wickets)$|^Match tied$/);
    expect(match.innings).toHaveLength(2);
  });

  test('can ask for the next outcome once', async () => {
    const token = await h.login(ADMIN);
    await h.call('POST', '/api/matches/demo/simulate', { token, body: { next: 'six' } });
    const before = await lastSeq();
    await h.bowl(1);
    expect((await balls(before))[0].runsBat).toBe(6);
    const [row] = await h.sql`select next_outcome from matches where id = 'demo'`;
    expect(row?.nextOutcome).toBeNull();
  });

  test('refuses an unknown outcome, and accepts an empty JSON body', async () => {
    const token = await h.login(ADMIN);
    const url = '/api/matches/demo/simulate';
    expect((await h.call('POST', url, { token, body: { next: 'hat-trick' } })).status).toBe(400);
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    expect((await h.app.inject({ method: 'POST', url, headers })).statusCode).toBe(200);
  });
});

test('the simulator keeps bowling through errors, then stops cleanly', async () => {
  const seqs: number[] = [];
  const stop = new AbortController();
  const options = {
    sql: h.sql,
    secret: SECRET,
    intervalMs: 10,
    log: h.app.log,
    onBall: ({ ball }: PlayedBall) => {
      if (ball.matchId !== 'demo') return;
      seqs.push(ball.seq);
      if (seqs.length === 20) stop.abort();
      // One broken listener must not stop the match.
      if (seqs.length === 5) throw new Error('a listener broke');
    },
  };
  await runSimulator(options, stop.signal);
  const [first = 0] = seqs;
  expect(seqs).toEqual(range(first, first + 19));
  expect(await lastSeq()).toBe(first + 19);
});

test('the database itself refuses balls that make no sense', async () => {
  const change = (sql: string) => h.sql.unsafe(`update balls set ${sql} where seq = 1`);
  await expect(change('runs_bat = 7')).rejects.toThrow('check constraint');
  await expect(change("wicket_kind = 'bowled', player_out_id = null")).rejects.toThrow('check');
  await expect(change("striker_id = 'nobody'")).rejects.toThrow('foreign key');
});

test('a database connection lost in the middle of a ball is an error, not a crash', async () => {
  const cut = h.sql.begin(async (tx) => {
    const [own] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
    await Promise.all([
      tx`select pg_sleep(0.05)`,
      h.sql`select pg_terminate_backend(${own?.pid ?? 0}::int)`,
    ]);
  });
  await expect(cut).rejects.toThrow();
  // The older version of the driver threw where nobody could catch it, one step after this.
  await new Promise((resolve) => setImmediate(() => setImmediate(resolve)));
  expect((await h.call('GET', '/api/matches/demo')).status).toBe(200);
});

test('answers that change are never cached, and the page may use only the microphone', async () => {
  const response = await h.app.inject('/api/matches');
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.headers['permissions-policy']).toContain('camera=()');
});

test('cleaning up removes week-old chat and ended sessions, and keeps the rest', async () => {
  const token = await h.login(FAN);
  await h.call('POST', '/api/matches/demo/chat', { token, body: { text: 'Old news' } });
  await h.sql`update chat_messages set created_at = now() - interval '8 days'`;
  await h.call('POST', '/api/matches/demo/chat', { token, body: { text: 'Fresh' } });
  await h.sql`
    insert into sessions (token_hash, user_id, created_at, expires_at)
    select decode(repeat('ab', 32), 'hex'), id, now() - interval '20 days', now() - interval '1 day'
    from users limit 1`;
  await tidy(h.sql);
  const messages = await h.sql<{ text: string }[]>`select text from chat_messages`;
  expect(messages.map(({ text }) => text)).toEqual(['Fresh']);
  expect(await h.sql`select 1 from sessions where expires_at < now()`).toHaveLength(0);
  expect((await h.call('GET', '/api/auth/me', { token })).status).toBe(200);
});

test('every ball carries each side’s chance of winning, settled by the last one', async () => {
  const h = await createHarness();
  try {
    let ended = false;
    while (!ended) {
      ended = (await h.next())?.matchEnded ?? true;
    }
    const { balls } = (await h.call('GET', '/api/matches/demo/balls?since=0')).body;
    const { match } = (await h.call('GET', '/api/matches/demo')).body;
    for (const { winChance } of balls) {
      expect(Object.keys(winChance).sort()).toEqual(['comets', 'tuskers']);
      expect(winChance.comets + winChance.tuskers).toBe(100);
    }
    const last = balls.at(-1).winChance;
    const [first, second] = match.innings;
    if (first.runs > second.runs) expect(last[first.teamId]).toBe(100);
    else if (first.runs < second.runs) expect(last[second.teamId]).toBe(100);
    else expect(last.comets).toBe(50);
    // It is about the state of play, so it moves.
    expect(new Set(balls.map(({ winChance }: Json) => winChance.comets)).size).toBeGreaterThan(10);
  } finally {
    await h.close();
  }
});
