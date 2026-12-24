import { createECDH, createPublicKey, randomBytes, verify } from 'node:crypto';
import {
  applyDelivery,
  createMatch,
  playerById,
  seededRandom,
  simulateDelivery,
  TEAMS,
} from '@krikbuzz/engine';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { getVapidHeaders } from 'web-push';
import { alertFor, sendAlerts, WELCOME } from '../src/alerts/live.ts';
import { isPushService, signingKey } from '../src/alerts/push.ts';
import { createLogger } from '../src/log.ts';
import { type PlayedBall, playNextBall } from '../src/simulator/play-ball.ts';
import { ADMIN, createHarness, FAN, type Harness, SECRET } from './harness.ts';

let h: Harness;
let fan: string;
let other: string;
beforeAll(async () => {
  h = await createHarness();
  fan = await h.login(FAN);
  other = await h.login(ADMIN);
});
afterAll(() => h.close());
beforeEach(async () => {
  await h.sql`delete from wicket_alerts`;
  h.push.sent.length = 0;
  h.push.answers.clear();
});

const URL = '/api/matches/demo/alerts';
let count = 0;
function device(endpoint = `https://fcm.googleapis.com/fcm/send/device-${++count}`) {
  const pair = createECDH('prime256v1');
  return {
    endpoint,
    keys: { p256dh: pair.generateKeys('base64url'), auth: randomBytes(16).toString('base64url') },
  };
}
async function turnOn(token = fan, body = device()) {
  const { status } = await h.call('POST', URL, { token, body });
  expect(status).toBe(201);
  return body.endpoint;
}
async function bowl(): Promise<PlayedBall> {
  const played = await playNextBall(h.sql, SECRET, 'demo', h.memory);
  if (!played) throw new Error('No ball');
  await sendAlerts(h.sql, h.push, createLogger(h.config), played);
  return played;
}
async function finishMatch(): Promise<PlayedBall[]> {
  const balls: PlayedBall[] = [];
  do balls.push(await bowl());
  while (!balls.at(-1)?.matchEnded);
  return balls;
}
const kept = async () =>
  (await h.sql<{ endpoint: string }[]>`select endpoint from wicket_alerts`).map((r) => r.endpoint);

test('anyone can read the key, but only a signed-in fan can turn alerts on', async () => {
  expect(await h.call('GET', URL)).toEqual({ status: 200, body: { publicKey: 'test-key' } });
  expect((await h.call('POST', URL, { body: device() })).status).toBe(401);
  expect((await h.call('DELETE', URL, { body: device() })).status).toBe(401);
  expect(await kept()).toEqual([]);
});

test('a fan hears once about every wicket, then the result, and then nothing', async () => {
  await finishMatch();
  await bowl();
  const endpoint = await turnOn();
  expect(h.push.sent).toEqual([{ endpoint, alert: WELCOME }]);
  h.push.sent.length = 0;

  const balls = await finishMatch();
  const wickets = balls.filter(({ ball, matchEnded }) => ball.wicketKind && !matchEnded);
  const titles = h.push.sent.map(({ alert }) => alert.title);
  expect(wickets.length).toBeGreaterThan(3);
  expect(titles).toHaveLength(wickets.length + 1);
  for (const [index, { ball }] of wickets.entries()) {
    expect(titles[index]).toMatch(/^Wicket! .+ \d+ \(\d+\)$/);
    // The score is the one stored with that ball, including when it was the last of the innings.
    expect(h.push.sent[index]?.alert.body).toContain(` ${ball.scoreRuns}/${ball.scoreWickets} `);
  }
  expect(titles.at(-1)).toMatch(/won by|tied/);

  h.push.sent.length = 0;
  await finishMatch();
  expect(h.push.sent).toEqual([]);
  expect(await kept()).toEqual([]);
});

test('alerts asked for between two matches are for the next one', async () => {
  await finishMatch();
  await turnOn();
  h.push.sent.length = 0;
  await finishMatch();
  expect(h.push.sent.at(-1)?.alert.title).toMatch(/won by|tied/);
});

test('the last wicket of an innings is reported with the score of that innings', () => {
  const [home, away] = TEAMS.map(({ id, players }) => ({
    teamId: id,
    playerIds: players.map((player) => player.id),
  }));
  if (!home || !away) throw new Error('Two teams are needed');
  let allOut = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const random = seededRandom(seed);
    let state = createMatch([home, away], 20);
    while (state.innings.length === 1) {
      const result = applyDelivery(state, simulateDelivery(state, random));
      state = result.state;
      const { ball, inningsEnded } = result;
      if (!ball.wicket || !inningsEnded) continue;
      allOut += 1;
      const { runs, wickets } = ball.scoreAfter;
      const played = { ball: { ...ball, playerOutId: ball.wicket.playerOutId }, state };
      const alert = alertFor({ ...played, matchEnded: false } as unknown as PlayedBall);
      expect(alert?.title).toContain(playerById(ball.wicket.playerOutId).name);
      expect(alert?.body).toContain(` ${runs}/${wickets} after`);
    }
  }
  expect(allOut).toBeGreaterThan(2);
});

test('a device left over from an earlier match hears nothing, and is cleared', async () => {
  const played = await bowl();
  await turnOn();
  await h.sql`update wicket_alerts set run_no = ${played.match.runNo - 1}`;
  h.push.sent.length = 0;
  await finishMatch();
  expect(h.push.sent).toEqual([]);
  expect(await kept()).toEqual([]);
});

test('a device that has gone is forgotten, and one with a passing problem is not', async () => {
  await bowl();
  const [gone, flaky, fine] = [await turnOn(), await turnOn(), await turnOn()];
  h.push.answers.set(gone, 'gone').set(flaky, 'failed');
  h.push.sent.length = 0;
  let played: PlayedBall;
  do played = await bowl();
  while (!played.ball.wicketKind || played.matchEnded);
  expect(h.push.sent.map((s) => s.endpoint).sort()).toEqual([gone, flaky, fine].sort());
  expect((await kept()).sort()).toEqual([flaky, fine].sort());
});

test('turning alerts on twice keeps one device, and only its owner can turn it off', async () => {
  const body = device();
  await turnOn(fan, body);
  await turnOn(fan, body);
  expect(await kept()).toEqual([body.endpoint]);

  const off = { endpoint: body.endpoint };
  expect((await h.call('DELETE', URL, { token: other, body: off })).status).toBe(204);
  expect(await kept()).toEqual([body.endpoint]);
  expect((await h.call('DELETE', URL, { token: fan, body: off })).status).toBe(204);
  expect((await h.call('DELETE', URL, { token: fan, body: off })).status).toBe(204);
  expect(await kept()).toEqual([]);
});

test('a fan can have five devices, and a sixth replaces the oldest', async () => {
  const theirs = await turnOn(other);
  const mine: string[] = [];
  for (let i = 0; i < 6; i++) mine.push(await turnOn());
  expect((await kept()).sort()).toEqual([theirs, ...mine.slice(1)].sort());
});

test.each([
  'http://fcm.googleapis.com/fcm/send/x',
  'https://169.254.169.254/latest/meta-data',
  'https://localhost/x',
  'https://postgres:5432/',
  'https://fcm.googleapis.com.evil.example/x',
  'https://evilfcm.googleapis.com/x',
  'https://evil.example/fcm.googleapis.com',
  'https://fcm.googleapis.com@evil.example/x',
  'https://evil.example\\@fcm.googleapis.com/x',
  'https://user:pass@fcm.googleapis.com/x',
  'https://fcm.googleapis.com:8443/x',
  'not a url',
])('our server cannot be made to call %s', async (endpoint) => {
  const { status } = await h.call('POST', URL, { token: fan, body: device(endpoint) });
  expect(status).toBe(400);
  expect(h.push.sent).toEqual([]);
});

test('the push services of every main browser are accepted', () => {
  for (const address of [
    'https://fcm.googleapis.com/fcm/send/abc',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://web.push.apple.com/abc',
    'https://wns2-by3p.notify.windows.com/w/?token=abc',
  ]) {
    expect(isPushService(address), address).toBe(true);
  }
});

test('the signing key is the same on every server, differs by secret, and really signs', () => {
  const { publicKey, privateKey } = signingKey(SECRET);
  expect(signingKey(SECRET)).toEqual({ publicKey, privateKey });
  expect(signingKey(`${SECRET}!`).publicKey).not.toBe(publicKey);

  const headers = getVapidHeaders(
    'https://web.push.apple.com',
    'https://example.com',
    publicKey,
    privateKey,
    'aes128gcm',
  );
  const jwt = /t=([^,]+)/.exec(headers.Authorization)?.[1] ?? '';
  const [head, claims, signature] = jwt.split('.');
  const point = Buffer.from(publicKey, 'base64url');
  const key = createPublicKey({
    format: 'jwk',
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: point.subarray(1, 33).toString('base64url'),
      y: point.subarray(33).toString('base64url'),
    },
  });
  const signed = verify(
    'sha256',
    Buffer.from(`${head}.${claims}`),
    { key, dsaEncoding: 'ieee-p1363' },
    Buffer.from(signature ?? '', 'base64url'),
  );
  expect(signed).toBe(true);
});
