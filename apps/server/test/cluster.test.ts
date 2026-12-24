import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, inject, test } from 'vitest';
import { SlidingWindow } from '../src/limits.ts';
import { RedisBus } from '../src/live/bus.ts';
import { buildApp, createHarness, FAN, type Harness } from './harness.ts';
import { bowlLive, Fan, type LiveServer, startLiveServer } from './live.harness.ts';

const redisUrl = inject('redisUrl');
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index);

/** Two servers sharing one Postgres and one Redis, as in production. */
describe.skipIf(!redisUrl)('two servers', () => {
  const url = redisUrl ?? '';
  let h: Harness;
  let a: LiveServer;
  let b: LiveServer;
  let control: Redis;

  const ready = async (bus: RedisBus) => {
    while (!bus.healthy) await new Promise((resolve) => setTimeout(resolve, 5));
  };

  beforeAll(async () => {
    h = await createHarness({ REDIS_URL: url });
    const [busA, busB] = [new RedisBus(url, h.app.log), new RedisBus(url, h.app.log)];
    a = await startLiveServer(h, { bus: busA });
    b = await startLiveServer(h, { bus: busB });
    control = new Redis(url);
    await Promise.all([ready(busA), ready(busB)]);
  });
  afterAll(async () => {
    await a.stop();
    await b.stop();
    await h.close();
    control.disconnect();
  });

  test('balls bowled on one server reach fans on both', async () => {
    const before = await bowlLive(h, a.bus, 1);
    const fans = await Promise.all(
      Array.from({ length: 20 }, (_, index) => Fan.watch(index % 2 ? a : b, before)),
    );
    const last = await bowlLive(h, a.bus, 15);
    await Promise.all(fans.map((fan) => fan.reaches(last)));
    for (const fan of fans) expect(fan.seqs).toEqual(range(before + 1, last));
    await Promise.all(fans.map((fan) => fan.leave()));
  });

  test('a fan can move from one server to the other without missing a ball', async () => {
    const before = await bowlLive(h, a.bus, 1);
    const first = await Fan.watch(a, before);
    const seen = await bowlLive(h, a.bus, 4);
    await first.reaches(seen);
    await first.leave();
    await bowlLive(h, a.bus, 4);
    const second = await Fan.watch(b, seen);
    const last = await bowlLive(h, a.bus, 2);
    await second.reaches(last);
    expect([...first.seqs, ...second.seqs]).toEqual(range(before + 1, last));
    await second.leave();
  });

  test('fans on both servers are told how many are watching in all', async () => {
    const fans = await Promise.all([a, a, b].map((server) => Fan.watch(server)));
    const told = (count: number) => (fan: Fan) =>
      fan.until(() => fan.messages.findLast(({ type }) => type === 'watching')?.count === count);
    await Promise.all(fans.map(told(3)));
    const [first, ...rest] = fans;
    await first?.leave();
    await Promise.all(rest.map(told(2)));
    // What servers say to each other stays between them.
    for (const fan of fans) expect(fan.messages.some(({ type }) => type === 'crowd')).toBe(false);
    const late = await Fan.watch(b);
    expect(late.messages[0]).toMatchObject({ type: 'hello', watching: 2 });
    await Promise.all([...rest, late].map((fan) => fan.leave()));
  });

  test('losing Redis for a while loses no balls', async () => {
    const before = await bowlLive(h, a.bus, 1);
    const fan = await Fan.watch(b, before);
    await control.client('KILL', 'TYPE', 'pubsub');
    await bowlLive(h, a.bus, 10);
    await ready(b.bus as RedisBus);
    const last = await bowlLive(h, a.bus, 2);
    await fan.reaches(last);
    expect(fan.seqs).toEqual(range(before + 1, last));
    await fan.leave();
  });

  test('wrong passwords are counted across both servers', async () => {
    const apps = [await buildApp(h.config, h.sql), await buildApp(h.config, h.sql)];
    await new Promise((resolve) => setTimeout(resolve, 100));
    const payload = { ...FAN, password: 'wrong-guess-here' };
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      const response = await apps[i % 2]?.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload,
      });
      statuses.push(response?.statusCode ?? 0);
    }
    expect(statuses.filter((status) => status === 401)).toHaveLength(10);
    expect(statuses.at(-1)).toBe(429);
    await Promise.all(apps.map((app) => app.close()));
  });

  test('six chat messages split across two servers are still six', async () => {
    const apps = [await buildApp(h.config, h.sql), await buildApp(h.config, h.sql)];
    await new Promise((resolve) => setTimeout(resolve, 100));
    const { body } = await h.call('POST', '/api/auth/signup', {
      body: { email: 'chatty@x.dev', password: 'long-enough', name: 'Chatty' },
    });
    const { token } = body;
    const sent = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        apps[i % 2]?.inject({
          method: 'POST',
          url: '/api/matches/demo/chat',
          headers: { authorization: `Bearer ${token}` },
          payload: { text: `Message ${i}` },
        }),
      ),
    );
    expect(sent.filter((response) => response?.statusCode === 201)).toHaveLength(5);
    expect(sent.filter((response) => response?.statusCode === 429)).toHaveLength(7);
    await Promise.all(apps.map((app) => app.close()));
  });

  test('the shared limit is exact, even for actions in the same instant', async () => {
    const options = { redis: control, log: h.app.log, name: 'exact', max: 5, windowMs: 10_000 };
    const [one, two] = [new SlidingWindow(options), new SlidingWindow(options)];
    for (let round = 0; round < 100; round++) {
      const waits = await Promise.all(
        Array.from({ length: 20 }, (_, i) => (i % 2 ? one : two).take(`fan ${round}`)),
      );
      expect(waits.filter((wait) => wait === 0)).toHaveLength(5);
    }
  });
});
