import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { beforeEach, expect, test } from 'vitest';

/** Runs the real service worker file against a pretend browser, server and storage. */
const source = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
const ORIGIN = 'https://krikbuzz.test';
const page = (...files: string[]) =>
  files.map((file) => `<script src="/assets/${file}"></script>`).join('');

class FakeCache {
  readonly files = new Map<string, Response>();
  private readonly fetch: (path: string) => Promise<Response>;
  constructor(fetch: (path: string) => Promise<Response>) {
    this.fetch = fetch;
  }
  match = async (path: string) => this.files.get(path)?.clone();
  put = async (path: string, response: Response) => void this.files.set(path, response);
  delete = async (path: string) => this.files.delete(path);
  keys = async () => [...this.files.keys()].map((path) => ({ url: ORIGIN + path }));
  /** As in a browser: all of them, or none. */
  addAll = async (paths: string[]) => {
    const responses = await Promise.all(paths.map(this.fetch));
    if (responses.some((response) => !response.ok)) throw new TypeError('A file is missing');
    for (const [index, path] of paths.entries()) await this.put(path, responses[index] as Response);
  };
}

let server: Record<string, string> | null;
let cache: FakeCache;
// biome-ignore lint/suspicious/noExplicitAny: browser events, reduced to what the file uses
let handlers: Record<string, (event: any) => void>;

beforeEach(() => {
  server = {};
  handlers = {};
  const fetch = async (request: string | { url: string }) => {
    const path = typeof request === 'string' ? request : request.url.replace(ORIGIN, '');
    if (!server) throw new TypeError('Failed to fetch');
    return new Response(server[path] ?? '', { status: path in server ? 200 : 404 });
  };
  cache = new FakeCache(fetch);
  runInNewContext(source, {
    URL,
    Promise,
    setTimeout,
    fetch,
    location: { origin: ORIGIN },
    caches: {
      open: async () => cache,
      match: async (request: string | { url: string }) =>
        cache.match(typeof request === 'string' ? request : request.url.replace(ORIGIN, '')),
    },
    self: {
      skipWaiting: async () => {},
      clients: { claim: async () => {} },
      // biome-ignore lint/suspicious/noExplicitAny: as above
      addEventListener: (type: string, handler: (event: any) => void) => {
        handlers[type] = handler;
      },
    },
  });
});

/** Fires an event and waits for all the work it started. */
async function fire(type: string, more = {}): Promise<string | null> {
  const work: Promise<unknown>[] = [];
  let answer: Promise<Response> | null = null;
  handlers[type]?.({
    waitUntil: (promise: Promise<unknown>) => work.push(promise),
    respondWith: (promise: Promise<Response>) => {
      answer = promise;
    },
    ...more,
  });
  const response = (await answer) as Response | null;
  await Promise.all(work);
  return response ? `${response.status} ${await response.text()}` : null;
}
const get = (path: string, mode = 'navigate', method = 'GET') =>
  fire('fetch', { request: { url: ORIGIN + path, mode, method } });
const kept = () => [...cache.files.keys()].sort();

const V1 = { '/': page('app-1.js', 'lib.js'), '/assets/app-1.js': 'one', '/assets/lib.js': 'lib' };
const V2 = { '/': page('app-2.js', 'lib.js'), '/assets/app-2.js': 'two', '/assets/lib.js': 'lib' };

test('after one visit the page and all its files open without a connection', async () => {
  server = V1;
  await fire('install');
  server = null;
  expect(await get('/')).toBe(`200 ${V1['/']}`);
  expect(await get('/match/demo')).toBe(`200 ${V1['/']}`);
  expect(await get('/assets/app-1.js', 'cors')).toBe('200 one');
});

test('a new version is shown at once, and takes the place of the old one', async () => {
  server = V1;
  await fire('install');
  server = V2;
  expect(await get('/')).toBe(`200 ${V2['/']}`);
  expect(kept()).toEqual(['/', '/assets/app-2.js', '/assets/lib.js']);
});

test('if a new version arrives only in part, the old one still opens', async () => {
  server = V1;
  await fire('install');
  server = { '/': V2['/'], '/assets/lib.js': 'lib' };
  await get('/');
  server = null;
  expect(await get('/')).toBe(`200 ${V1['/']}`);
  expect(await get('/assets/app-1.js', 'cors')).toBe('200 one');
});

test('a server error shows the copy instead', async () => {
  server = V1;
  await fire('install');
  server = {};
  expect(await get('/')).toBe(`200 ${V1['/']}`);
});

test('scores and anything that sends data never go through the copy', async () => {
  server = V1;
  await fire('install');
  expect(await get('/api/matches/demo', 'cors')).toBeNull();
  expect(await get('/api/matches/demo/chat', 'cors', 'POST')).toBeNull();
  expect(kept()).toEqual(['/', '/assets/app-1.js', '/assets/lib.js']);
});
