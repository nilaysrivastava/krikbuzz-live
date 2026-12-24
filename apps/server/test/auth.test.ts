import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { ADMIN, createHarness, FAN, type Harness } from './harness.ts';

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

  test('slows down repeated guesses at one account without affecting others', async () => {
    const fan = newFan();
    await signup(fan);
    const guesses = await Promise.all(
      Array.from({ length: 31 }, () => login({ ...fan, password: 'guess-guess' })),
    );
    expect(guesses.filter((guess) => guess.status === 429)).toHaveLength(1);
    expect((await login(FAN)).status).toBe(200);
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
  const { buildApp } = await import('../src/app.ts');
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
  const { buildApp } = await import('../src/app.ts');
  const app = await buildApp(h.config, h.sql);
  expect(() => app.get('/api/oops', async () => 'open to everyone')).toThrow('config.access');
  await app.close();
});
