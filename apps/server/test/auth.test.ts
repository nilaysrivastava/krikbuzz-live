import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { ADMIN, buildApp, createHarness, FAN, type Harness } from './harness.ts';

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
});
afterAll(() => h.close());

let counter = 0;
const newFan = () => ({ email: `fan${++counter}@x.dev`, password: 'long-enough', name: 'Asha' });
const signup = (body: object) => h.call('POST', '/api/auth/signup', { body });
const login = (body: object) => h.call('POST', '/api/auth/login', { body });
const me = (token: string) => h.call('GET', '/api/auth/me', { token });

describe('looking after your own account', () => {
  async function newAccount() {
    const fan = newFan();
    const { token, user } = (await signup(fan)).body;
    return { ...fan, token, id: user.id };
  }
  const change = (token: string, current: string, next: string) =>
    h.call('POST', '/api/auth/password', { token, body: { current, next } });
  const remove = (token: string, password: string) =>
    h.call('DELETE', '/api/auth/me', { token, body: { password } });

  test('a new password replaces the old one, and signs out everyone else', async () => {
    const fan = await newAccount();
    const elsewhere = (await login(fan)).body.token;
    expect((await change(fan.token, fan.password, 'a-better-password')).status).toBe(204);
    expect((await me(fan.token)).status).toBe(200);
    expect((await me(elsewhere)).status).toBe(401);
    expect((await login(fan)).status).toBe(401);
    expect((await login({ ...fan, password: 'a-better-password' })).status).toBe(200);
  });

  test('needs the current password, and a good enough new one', async () => {
    const fan = await newAccount();
    expect((await change(fan.token, 'not-my-password', 'a-better-password')).status).toBe(403);
    expect((await change(fan.token, fan.password, 'short')).status).toBe(400);
    expect((await login(fan)).status).toBe(200);
    expect((await h.call('POST', '/api/auth/password', { body: {} })).status).toBe(401);
  });

  test('guessing here is limited too, together with the login page', async () => {
    const fan = await newAccount();
    const tries = await Promise.all(
      Array.from({ length: 12 }, (_, i) => change(fan.token, `guess-${i}`, 'a-better-password')),
    );
    // Two passwords are checked at a time, so one more than ten can already be on its way.
    const wrong = tries.filter(({ status }) => status === 403).length;
    expect([10, 11]).toContain(wrong);
    expect((await login(fan)).status).toBe(429);
  });

  test('signing out everywhere ends every session', async () => {
    const fan = await newAccount();
    const elsewhere = (await login(fan)).body.token;
    const { status } = await h.call('POST', '/api/auth/logout-everywhere', { token: fan.token });
    expect(status).toBe(204);
    expect((await me(fan.token)).status).toBe(401);
    expect((await me(elsewhere)).status).toBe(401);
  });

  test('deleting an account takes everything with it, and frees the email', async () => {
    const fan = await newAccount();
    await h.bowl(1);
    const { token } = fan;
    await h.call('POST', '/api/matches/demo/chat', { token, body: { text: 'Goodbye all' } });
    await h.call('POST', '/api/matches/demo/predictions', {
      token,
      body: { innings: 1, over: 5, bucket: '0-5' },
    });
    expect((await remove(token, 'not-my-password')).status).toBe(403);
    expect((await remove(token, fan.password)).status).toBe(204);
    expect((await me(token)).status).toBe(401);
    for (const table of ['predictions', 'chat_messages', 'sessions']) {
      expect(await h.sql`select 1 from ${h.sql(table)} where user_id = ${fan.id}`).toHaveLength(0);
    }
    expect((await signup(fan)).status).toBe(201);
  });

  test('nobody can change the shared test logins for everyone else', async () => {
    for (const who of [ADMIN, FAN]) {
      const token = await h.login(who);
      expect((await change(token, who.password, 'mine-now-thanks')).status).toBe(403);
      expect((await remove(token, who.password)).status).toBe(403);
      const everywhere = await h.call('POST', '/api/auth/logout-everywhere', { token });
      expect(everywhere.status).toBe(403);
      expect((await login(who)).status).toBe(200);
      expect((await me(token)).status).toBe(200);
    }
  });
});

describe('sign up', () => {
  test('returns a working token and the user, without the password hash', async () => {
    const { status, body } = await signup(newFan());
    expect(status).toBe(201);
    expect(Object.keys(body.user).sort()).toEqual(['email', 'id', 'name', 'role']);
    expect((await me(body.token)).body.user).toEqual(body.user);
  });

  test('ignores a role sent by the caller', async () => {
    const { body } = await signup({ ...newFan(), role: 'admin', isAdmin: true });
    expect(body.user.role).toBe('fan');
    const [row] = await h.sql`select role from users where id = ${body.user.id}`;
    expect(row?.role).toBe('fan');
  });

  test('treats an email as the same whatever its case', async () => {
    const fan = newFan();
    await signup(fan);
    const again = await signup({ ...fan, email: ` ${fan.email.toUpperCase()} ` });
    expect([again.status, again.body.error.code]).toEqual([409, 'EMAIL_TAKEN']);
  });

  test('lets only one of ten simultaneous signups have the email', async () => {
    const fan = newFan();
    const results = await Promise.all(Array.from({ length: 10 }, () => signup(fan)));
    const statuses = results.map((result) => result.status).sort();
    expect(statuses).toEqual([201, ...Array(9).fill(409)]);
  });

  test.each([
    ['a short password', { password: 'short' }],
    ['a huge password', { password: 'x'.repeat(129) }],
    ['a bad email', { email: 'not-an-email' }],
    ['a blank name', { name: '  \n ' }],
    ['a missing name', { name: undefined }],
    ['a non-text email', { email: { $ne: null } }],
  ])('refuses %s', async (_label, change) => {
    const { status, body } = await signup({ ...newFan(), ...change });
    expect([status, body.error.code]).toEqual([400, 'INVALID_INPUT']);
  });
});

describe('log in', () => {
  test('gives the same answer for a wrong password and an unknown email', async () => {
    const wrong = await login({ ...FAN, password: 'not-the-password' });
    const unknown = await login({ email: 'nobody@x.dev', password: 'not-the-password' });
    expect(wrong.status).toBe(401);
    expect(unknown).toEqual(wrong);
  });

  /** Logs in as a caller at some address. The harness trusts one proxy, which reports it. */
  const loginFrom = async (address: string, who: { email: string; password: string }) => {
    const headers = { 'x-forwarded-for': address };
    const response = await proxied.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers,
      payload: who,
    });
    return response.statusCode;
  };
  let proxied: FastifyInstance;
  beforeAll(async () => {
    proxied = await buildApp({ ...h.config, TRUST_PROXY_HOPS: 1 }, h.sql);
  });
  afterAll(() => proxied.close());
  const wrong = (email: string) => ({ email, password: 'guess-guess' });

  test('fifty people can use one test login at the same moment', async () => {
    const codes = await Promise.all(Array.from({ length: 50 }, () => loginFrom('1.1.1.1', FAN)));
    expect(codes.every((code) => code === 200)).toBe(true);
  });

  test('guessing from one address stops after ten wrong passwords, even all sent at once', async () => {
    const fan = newFan();
    await signup(fan);
    const codes = await Promise.all(
      Array.from({ length: 40 }, () => loginFrom('2.2.2.2', wrong(fan.email))),
    );
    // Two are checked at a time, so one more can already be on its way.
    const tried = codes.filter((code) => code === 401).length;
    expect(tried).toBeGreaterThanOrEqual(10);
    expect(tried).toBeLessThanOrEqual(11);
    expect(await loginFrom('2.2.2.2', fan)).toBe(429);
    // Other accounts at that address, and this account elsewhere, are not affected.
    expect(await loginFrom('2.2.2.2', FAN)).toBe(200);
    expect(await loginFrom('3.3.3.3', fan)).toBe(200);
  });

  test('an attack from many addresses is slowed, but cannot lock the owner out', async () => {
    const fan = newFan();
    await signup(fan);
    const guesses = Array.from({ length: 100 }, (_, i) =>
      loginFrom(`4.4.${i % 25}.4`, wrong(fan.email)),
    );
    await Promise.all(guesses);
    // Every address that has guessed wrong must now wait. A new one gets a single guess.
    expect(await loginFrom('4.4.1.4', fan)).toBe(429);
    expect(await loginFrom('5.5.5.5', wrong(fan.email))).toBe(401);
    expect(await loginFrom('5.5.5.5', wrong(fan.email))).toBe(429);
    expect(await loginFrom('6.6.6.6', fan)).toBe(200);
  });

  test('a name must follow the chat rules', async () => {
    for (const name of ['madarchod', 'f u c k', 'You are an idiot']) {
      expect((await signup({ ...newFan(), name })).status).toBe(400);
    }
    for (const name of ['Asha Rao', "Rohan D'Costa", 'Dickson', 'आशा', 'Zoë', 'Test User 1']) {
      expect((await signup({ ...newFan(), name })).status, name).toBe(201);
    }
  });
});

describe('sessions', () => {
  test('log out ends that session only', async () => {
    const [first, second] = [await h.login(FAN), await h.login(FAN)];
    expect((await h.call('POST', '/api/auth/logout', { token: first })).status).toBe(204);
    expect((await me(first)).status).toBe(401);
    expect((await me(second)).status).toBe(200);
  });

  test('stop working once they expire', async () => {
    const { body } = await signup(newFan());
    await h.sql`
      update sessions set created_at = now() - interval '2 days', expires_at = now() - interval '1 second'
      where user_id = ${body.user.id}`;
    expect((await me(body.token)).status).toBe(401);
  });

  test('are stored as a hash, never as the token itself', async () => {
    const token = await h.login(FAN);
    const [found] = await h.sql`
      select 1 from sessions where encode(token_hash, 'escape') like ${`%${token.slice(3, 20)}%`}`;
    expect(found).toBeUndefined();
  });

  test.each(['', 'Bearer', 'Bearer nonsense', 'Basic abc', `Bearer kb_${'A'.repeat(43)}`])(
    'refuse the header "%s"',
    async (authorization) => {
      const response = await h.app.inject({ url: '/api/auth/me', headers: { authorization } });
      expect(response.statusCode).toBe(401);
    },
  );
});

describe('roles', () => {
  const simulate = (token?: string) =>
    h.call('POST', '/api/matches/demo/simulate', token ? { token } : {});

  test('simulate is refused without a login, refused for fans and allowed for admins', async () => {
    expect((await simulate()).status).toBe(401);
    expect((await simulate(await h.login(FAN))).status).toBe(403);
    expect((await simulate(await h.login(ADMIN))).status).toBe(200);
  });

  test('taking away admin works at once, on a session that is already open', async () => {
    const { body } = await signup(newFan());
    await h.sql`update users set role = 'admin' where id = ${body.user.id}`;
    expect((await simulate(body.token)).status).toBe(200);
    await h.sql`update users set role = 'fan' where id = ${body.user.id}`;
    expect((await simulate(body.token)).status).toBe(403);
  });
});

test('the public development secret is refused in production', async () => {
  const { loadConfig } = await import('../src/config.ts');
  const env = {
    NODE_ENV: 'production',
    DATABASE_URL: 'postgres://db/x',
    SIM_SECRET: 'local-development-secret-not-for-production',
  };
  expect(() => loadConfig(env)).toThrow('development value');
  expect(loadConfig({ ...env, SIM_SECRET: 'x'.repeat(40) }).NODE_ENV).toBe('production');
});

test('a flood of requests is cut off before the login is even looked up', async () => {
  const app = await buildApp(h.config, h.sql);
  const headers = { authorization: `Bearer kb_${'B'.repeat(43)}` };
  let last = 0;
  for (let i = 0; i < 3_001; i++) {
    last = (await app.inject({ url: '/api/auth/me', headers })).statusCode;
  }
  expect(last).toBe(429);
  await app.close();
});

test('a route that does not say who may use it cannot be added', async () => {
  const app = await buildApp(h.config, h.sql);
  expect(() => app.get('/api/oops', async () => 'open to everyone')).toThrow('config.access');
  await app.close();
});
