import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { ADMIN, createHarness, type Harness, type Json } from './harness.ts';

let h: Harness;
const fans: string[] = [];
let heard: Json[] = [];
beforeAll(async () => {
  h = await createHarness();
  h.bus.onMessage((message) => {
    const parsed = JSON.parse(message);
    if (parsed.type === 'chat-removed') heard.push(parsed);
  });
  for (let i = 0; i < 5; i++) {
    const body = { email: `r${i}@x.dev`, password: 'long-enough', name: `Fan ${'ABCDE'[i]}` };
    fans.push((await h.call('POST', '/api/auth/signup', { body })).body.token);
  }
});
afterAll(() => h.close());
beforeEach(() => {
  heard = [];
});

const [author, ...others] = [0, 1, 2, 3, 4];
const chat = '/api/matches/demo/chat';
let count = 0;
async function say(): Promise<string> {
  // Straight into the table, because the chat's own rate limit would get in the way.
  const { body } = await h.call('GET', '/api/auth/me', { token: fans[author ?? 0] ?? '' });
  const [row] = await h.sql<{ id: string }[]>`
    insert into chat_messages (match_id, user_id, text)
    values ('demo', ${body.user.id}, ${`Message ${++count}`}) returning id`;
  return row?.id ?? '';
}
const report = (id: string, fan: number) =>
  h.call('POST', `${chat}/${id}/report`, { token: fans[fan] ?? '' });
const remove = (id: string, token: string) => h.call('DELETE', `${chat}/${id}`, { token });
const isThere = async (id: string) =>
  (await h.call('GET', chat)).body.messages.some((message: Json) => message.id === id);

test('goes after three different fans report it, and everyone is told', async () => {
  const id = await say();
  expect((await report(id, others[0] ?? 1)).body).toEqual({ removed: false });
  // The same fan again does not count twice.
  await report(id, others[0] ?? 1);
  await report(id, others[0] ?? 1);
  expect((await report(id, others[1] ?? 2)).body).toEqual({ removed: false });
  expect(await isThere(id)).toBe(true);
  expect((await report(id, others[2] ?? 3)).body).toEqual({ removed: true });
  expect(await isThere(id)).toBe(false);
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(heard).toEqual([{ type: 'chat-removed', matchId: 'demo', messageId: id }]);
});

test('three reports at the same moment are enough', async () => {
  // Many messages at once, so that the reports really do overlap in the database.
  const ids = await Promise.all(Array.from({ length: 25 }, say));
  const replies = await Promise.all(
    ids.map((id) => Promise.all(others.slice(0, 3).map((fan) => report(id, fan)))),
  );
  for (const three of replies) {
    expect(three.filter(({ body }) => body.removed)).toHaveLength(1);
  }
  for (const id of ids) expect(await isThere(id)).toBe(false);
});

test('you can delete your own message, an admin any, and nobody else’s otherwise', async () => {
  const [mine, theirs] = [await say(), await say()];
  expect((await remove(mine, fans[others[0] ?? 1] ?? '')).status).toBe(403);
  expect((await remove(mine, fans[author ?? 0] ?? '')).status).toBe(204);
  expect((await remove(theirs, await h.login(ADMIN))).status).toBe(204);
  expect(await isThere(mine)).toBe(false);
  expect(await isThere(theirs)).toBe(false);
  expect((await remove(mine, fans[author ?? 0] ?? '')).status).toBe(404);
});

test('needs a login, a message that exists, and somebody else’s message', async () => {
  const id = await say();
  expect((await h.call('POST', `${chat}/${id}/report`)).status).toBe(401);
  expect((await h.call('DELETE', `${chat}/${id}`)).status).toBe(401);
  expect((await report(id, author ?? 0)).status).toBe(400);
  expect((await report('not-an-id', others[0] ?? 1)).status).toBe(400);
  expect((await report('01890000-0000-7000-8000-000000000000', others[0] ?? 1)).status).toBe(404);
  // The right message under the wrong match is not found either.
  const wrong = await h.call('POST', `/api/matches/super-five/chat/${id}/report`, {
    token: fans[others[0] ?? 1] ?? '',
  });
  expect(wrong.status).toBe(404);
});
