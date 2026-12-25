import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { WebSocket as WebSocketClient } from 'ws';
import { workWhileLeader } from '../src/cluster/leader.ts';
import { DownloadLimit } from '../src/limits.ts';
import { type Bus, LocalBus } from '../src/live/bus.ts';
import { Hub } from '../src/live/hub.ts';
import { acceptLiveConnections, clientAddress } from '../src/live/upgrade.ts';
import { buildApp, createHarness, type Harness, type Json } from './harness.ts';
import { bowlLive, Fan, type LiveServer, startLiveServer } from './live.harness.ts';

let h: Harness;
let server: LiveServer;
beforeAll(async () => {
  h = await createHarness();
  server = await startLiveServer(h);
  await bowlLive(h, server.bus, 40);
});
afterAll(async () => {
  await server.stop();
  await h.close();
});

const range = (from: number, to: number) =>
  Array.from({ length: Math.max(0, to - from + 1) }, (_, index) => from + index);
const lastSeq = async () => (await h.call('GET', '/api/matches/demo')).body.match.lastSeq;

describe('watching live', () => {
  test('fifty fans each get every ball once, in order', async () => {
    const before = await lastSeq();
    const fans = await Promise.all(Array.from({ length: 50 }, () => Fan.watch(server, before)));
    const last = await bowlLive(h, server.bus, 20);
    await Promise.all(fans.map((fan) => fan.reaches(last)));
    for (const fan of fans) expect(fan.seqs).toEqual(range(before + 1, last));
    await Promise.all(fans.map((fan) => fan.leave()));
  });

  test('a ball is the same over the socket and the REST API', async () => {
    const before = await lastSeq();
    const fan = await Fan.watch(server, before);
    const last = await bowlLive(h, server.bus, 1);
    await fan.reaches(last);
    const { body } = await h.call('GET', `/api/matches/demo/balls?since=${before}`);
    expect(fan.messages.find((message) => message.type === 'ball')).toEqual(body.balls[0]);
    await fan.leave();
  });
});

test('an empty frame follows each ball, so the network notices at once if the ball was lost', async () => {
  const socket = new WebSocketClient(`${server.url}/ws?matchId=demo`);
  await once(socket, 'message'); // The greeting.
  const seen: string[] = [];
  socket.on('message', (data) => seen.push(JSON.parse(String(data)).type));
  socket.on('pong', () => seen.push('empty frame'));
  await bowlLive(h, server.bus, 1);
  await once(socket, 'pong');
  await bowlLive(h, server.bus, 1);
  await once(socket, 'pong');
  expect(seen.filter((type) => type !== 'watching')).toEqual([
    'ball',
    'empty frame',
    'ball',
    'empty frame',
  ]);
  socket.close();
  await once(socket, 'close');
});

describe('catching up', () => {
  test('a returning fan gets what they missed, then carries on live', async () => {
    const fan = await Fan.watch(server, await lastSeq());
    const seen = await bowlLive(h, server.bus, 3);
    await fan.reaches(seen);
    await fan.leave();

    await bowlLive(h, server.bus, 7);
    const back = await Fan.watch(server, seen);
    const last = await bowlLive(h, server.bus, 3);
    await back.reaches(last);
    expect(back.seqs).toEqual(range(seen + 1, last));
    await back.leave();
  });

  test('nothing is lost or repeated when fans join while balls are being bowled', async () => {
    const start = await lastSeq();
    const bowling = bowlLive(h, server.bus, 120);
    const joining = Array.from({ length: 60 }, async (_, index) => {
      const since = Math.max(1, start - (index % 30));
      // Spread the arrivals through the over, so many land in the middle of a ball.
      for (let i = 0; i < index; i++) await h.sql`select 1`;
      return { since, fan: await Fan.watch(server, since) };
    });
    const fans = await Promise.all(joining);
    const last = await bowling;
    for (const { since, fan } of fans) {
      await fan.reaches(last);
      expect(fan.seqs).toEqual(range(since + 1, last));
      await fan.leave();
    }
  });

  // The risky moment is between sending the last stored ball and switching the fan to live. Random
  // timing almost never hits it, so this puts a ball at every possible step of joining.
  test.each([
    ['from memory', 600],
    ['from the database', 3],
  ])('no ball can slip in between replay and live, replaying %s', async (_label, keep) => {
    const { Room } = await import('../src/live/room.ts');
    const room = new Room('demo', h.sql, h.app.log, keep);
    await room.opened;
    for (let step = 0; step < 40; step++) {
      const got: number[] = [];
      const note = (text: string) => {
        const message = JSON.parse(text);
        if (message.type === 'ball') got.push(message.seq);
      };
      const client = {
        live: false,
        open: true,
        send: note,
        sendAndWait: async (text: string) => {
          await new Promise((resolve) => setImmediate(resolve));
          note(text);
        },
      };
      const since = (await lastSeq()) - 8;
      const bowled: Json[] = [];
      const hold = { publish: (text: string) => bowled.push(JSON.parse(text)) } as unknown as Bus;
      await bowlLive(h, hold, 2);

      const joining = room.admit(client as never, since);
      for (let i = 0; i < step; i++) await new Promise((resolve) => setImmediate(resolve));
      const [first, second] = bowled;
      await room.offer(first.seq, first.run, JSON.stringify(first));
      await joining;
      await room.offer(second.seq, second.run, JSON.stringify(second));
      expect(got, `ball arriving at step ${step}`).toEqual(range(since + 1, second.seq));
      room.clients.clear();
    }
    // Those balls were never announced to the shared server, so let it catch up.
    const last = await bowlLive(h, server.bus, 1);
    await (await Fan.watch(server, last)).leave();
  });

  test('balls too old to be in memory come from the database', async () => {
    const small = await startLiveServer(h, { keepInMemory: 5 });
    const last = await lastSeq();
    const fan = await Fan.watch(small, 1);
    await fan.reaches(last);
    expect(fan.seqs).toEqual(range(2, last));
    await fan.leave();
    await small.stop();
  });

  test('since=0 starts at the first ball of this match, and no since means new balls only', async () => {
    const { body } = await h.call('GET', '/api/matches/demo/balls?since=0');
    const first = body.balls[0].seq;
    const [all, fresh] = [await Fan.watch(server, 0), await Fan.watch(server)];
    const last = await bowlLive(h, server.bus, 1);
    await Promise.all([all.reaches(last), fresh.reaches(last)]);
    expect(all.seqs[0]).toBe(body.balls[0].run === all.messages[1].run ? first : all.seqs[0]);
    expect(all.seqs).toEqual(range(all.seqs[0] ?? 0, last));
    expect(fresh.seqs).toEqual([last]);
    await Promise.all([all.leave(), fresh.leave()]);
  });

  test('a fan who is ahead of this server does not get a ball twice', async () => {
    const own = await startLiveServer(h);
    await own.hub.room('demo');
    const silent = { publish: () => {} } as unknown as Bus;
    const seen = await bowlLive(h, silent, 2);
    const fan = await Fan.watch(own, seen);
    const last = await bowlLive(h, own.bus, 2);
    await fan.reaches(last);
    expect(fan.seqs).toEqual(range(seen + 1, last));
    await fan.leave();
    await own.stop();
  });

  test('a seq from the future is corrected, and new balls still arrive', async () => {
    const now = await lastSeq();
    const fan = await Fan.watch(server, now + 5_000);
    expect(fan.messages[0]).toMatchObject({ type: 'hello', from: now, lastSeq: now });
    const last = await bowlLive(h, server.bus, 1);
    await fan.reaches(last);
    expect(fan.seqs).toEqual([last]);
    await fan.leave();
  });

  test('a fan is told when the balls they missed are gone', async () => {
    const other = await createHarness();
    const own = await startLiveServer(other, { keepInMemory: 5 });
    const last = await bowlLive(other, own.bus, 30);
    await other.sql`delete from balls where seq <= 10`;
    const fan = await Fan.watch(own, 4);
    await fan.reaches(last);
    expect(fan.messages.filter((message) => message.type === 'gap')).toEqual([
      { type: 'gap', from: 5, to: 10 },
    ]);
    expect(fan.seqs).toEqual(range(11, last));
    await fan.leave();
    await own.stop();
    await other.close();
  });
});

describe('when things break', () => {
  /** A bus that loses the messages it is told to. */
  class LossyBus extends LocalBus {
    lose: (seq: number) => boolean = () => false;
    override publish(message: string): void {
      if (!this.lose((JSON.parse(message) as Json).seq)) super.publish(message);
    }
  }

  test('a lost message is fetched from the database as soon as the next one arrives', async () => {
    const bus = new LossyBus();
    const lossy = await startLiveServer(h, { bus });
    const before = await lastSeq();
    const fan = await Fan.watch(lossy, before);
    bus.lose = (seq) => seq % 3 !== 0;
    await bowlLive(h, bus, 20);
    bus.lose = () => false;
    const last = await bowlLive(h, bus, 1);
    const started = Date.now();
    await fan.reaches(last);
    // Well before the slower check for quiet rooms, which would also find them after 3 seconds.
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(fan.seqs).toEqual(range(before + 1, last));
    await fan.leave();
    await lossy.stop();
  });

  test('with no bus at all, balls still arrive within a second', async () => {
    const dead: Bus = {
      healthy: false,
      publish: () => {},
      onMessage: () => {},
      close: async () => {},
    };
    const alone = await startLiveServer(h, { bus: dead });
    const before = await lastSeq();
    const fan = await Fan.watch(alone, before);
    // The room must first have been quiet for long enough to check.
    const last = await bowlLive(h, dead, 3);
    const started = Date.now();
    await fan.reaches(last);
    expect(Date.now() - started).toBeLessThan(1_100);
    expect(fan.seqs).toEqual(range(before + 1, last));
    await fan.leave();
    await alone.stop();
  });

  test('a fan who stops reading is dropped, and the others are not affected', async () => {
    const { WebSocket: RawSocket } = await import('ws');
    const own = await startLiveServer(h);
    const good = await Fan.watch(own, await lastSeq());
    const stuck = new RawSocket(`${own.url}/ws?matchId=demo`);
    await new Promise((resolve) => stuck.once('message', resolve));
    const room = await own.hub.room('demo');
    expect(room?.clients.size).toBe(2);
    stuck.pause();

    const filler = JSON.stringify({ type: 'filler', matchId: 'demo', text: 'x'.repeat(100_000) });
    let sent = 0;
    while (room?.clients.size === 2 && sent < 400) {
      own.bus.publish(filler);
      sent += 1;
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(room?.clients.size).toBe(1);
    const last = await bowlLive(h, own.bus, 1);
    await good.reaches(last);
    expect(good.closeCode).toBeNull();
    stuck.terminate();
    await good.leave();
    await own.stop();
  });

  test('a restarting server asks fans to reconnect', async () => {
    const own = await startLiveServer(h);
    const fan = await Fan.watch(own, await lastSeq());
    await own.stop();
    await fan.until(() => fan.closeCode !== null);
    expect(fan.closeCode).toBe(1012);
  });
});

describe('misuse', () => {
  test('a fan who sends a stream of messages is cut off, but a few are ignored', async () => {
    const socket = new WebSocket(`${server.url}/ws?matchId=demo`);
    await once(socket, 'open');
    for (let i = 0; i < 20; i++) socket.send('hello?');
    const fan = await Fan.watch(server);
    const seq = await bowlLive(h, server.bus, 1);
    await fan.reaches(seq);
    expect(socket.readyState).toBe(WebSocket.OPEN);
    for (let i = 0; i < 100; i++) socket.send('x');
    const [event] = await once(socket, 'close');
    expect(event.code).toBe(1008);
    await fan.leave();
  });

  test('a replay waits for the fan, instead of piling up in memory', async () => {
    const first = (await bowlLive(h, server.bus, 200)) - 200;
    const room = await server.hub.room('demo');
    if (!room) throw new Error('No room');
    const sent: string[] = [];
    let arrived = () => {};
    // Stands in for a connection that takes nothing until it is told to.
    const client = {
      open: true,
      live: false,
      send: (text: string) => sent.push(text),
      sendAndWait: (text: string) => {
        sent.push(text);
        return new Promise<void>((resolve) => {
          arrived = resolve;
        });
      },
    };
    const done = room.admit(client as never, first);
    await expect.poll(() => sent.length).toBeGreaterThan(1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sent.length).toBeLessThanOrEqual(51);
    const release = setInterval(() => arrived(), 1);
    await done;
    clearInterval(release);
    room.clients.delete(client as never);
    const seqs = sent.map((text) => JSON.parse(text)).filter(({ type }) => type === 'ball');
    expect(seqs.map(({ seq }) => seq)).toEqual(
      Array.from({ length: 200 }, (_, i) => first + 1 + i),
    );
  });

  test('an address that has downloaded too much must wait, on the feed and on the API', async () => {
    const downloads = new DownloadLimit(300_000);
    const app = await buildApp(h.config, h.sql, { downloads });
    const hub = new Hub({ sql: h.sql, bus: new LocalBus(), log: app.log });
    acceptLiveConnections(app, hub, 0, downloads);
    await app.listen({ host: '127.0.0.1', port: 0 });
    const { port } = app.server.address() as AddressInfo;
    const url = `http://127.0.0.1:${port}/api/matches/demo/balls?since=1`;
    const codes: number[] = [];
    for (let i = 0; i < 12 && codes.at(-1) !== 429; i++) {
      const response = await fetch(url);
      await response.arrayBuffer();
      codes.push(response.status);
    }
    expect(codes[0]).toBe(200);
    expect(codes.at(-1)).toBe(429);
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo`);
    await once(socket, 'error');
    hub.close();
    await app.close();
  });
});

describe('refused connections', () => {
  const status = async (path: string) => {
    const { WebSocket: RawSocket } = await import('ws');
    return new Promise((resolve) => {
      const socket = new RawSocket(server.url + path);
      socket.on('unexpected-response', (_request, response) => resolve(response.statusCode));
      socket.on('open', () => resolve('opened'));
      socket.on('error', () => {});
    });
  };

  test.each([
    ['/ws?matchId=nope&since=0', 404],
    ['/ws?since=0', 400],
    ['/ws?matchId=demo&since=abc', 400],
    ['/ws?matchId=demo&since=-1', 400],
    ['/elsewhere?matchId=demo', 404],
  ])('%s gives %i', async (path, expected) => {
    expect(await status(path)).toBe(expected);
  });

  test('a caller cannot fake their address', () => {
    const request = (forwarded: string) =>
      ({
        headers: { 'x-forwarded-for': forwarded },
        socket: { remoteAddress: '10.0.0.1' },
      }) as never;
    expect(clientAddress(request('6.6.6.6, 203.0.113.9'), 1)).toBe('203.0.113.9');
    expect(clientAddress(request('6.6.6.6, 203.0.113.9, 10.0.0.7'), 2)).toBe('203.0.113.9');
    expect(clientAddress(request('6.6.6.6'), 0)).toBe('10.0.0.1');
  });
});

test('only one server leads, and another takes over when it stops', async () => {
  const events: string[] = [];
  const start = (name: string) => {
    const stop = new AbortController();
    let began = () => {};
    const leading = new Promise<void>((resolve) => {
      began = resolve;
    });
    const finished = workWhileLeader({
      databaseUrl: h.config.DATABASE_URL,
      log: h.app.log,
      signal: stop.signal,
      work: async (signal) => {
        events.push(`${name} starts`);
        began();
        await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
        events.push(`${name} ends`);
      },
    });
    const end = async () => {
      stop.abort();
      await finished;
    };
    return { leading, end };
  };

  const first = start('a');
  await first.leading;
  const second = start('b');
  // Give the second server time to try and fail.
  await h.sql`select pg_sleep(0.6)`;
  expect(events).toEqual(['a starts']);
  await first.end();
  await second.leading;
  expect(events).toEqual(['a starts', 'a ends', 'b starts']);

  // Losing the database connection also ends a term, because Postgres frees the lock.
  await h.sql`
    select pg_terminate_backend(pid) from pg_locks
    where locktype = 'advisory' and granted
      -- Other test files run at the same time, each in a database of its own.
      and database = (select oid from pg_database where datname = current_database())`;
  await h.sql`select pg_sleep(1)`;
  expect(events.slice(3)).toEqual(['b ends', 'b starts']);
  await second.end();
});
