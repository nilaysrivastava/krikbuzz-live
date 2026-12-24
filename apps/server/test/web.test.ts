import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { buildApp, createHarness, type Harness } from './harness.ts';

let h: Harness;
let app: FastifyInstance;
let root: string;
beforeAll(async () => {
  h = await createHarness();
  root = await mkdtemp(join(tmpdir(), 'krikbuzz-web-'));
  await mkdir(join(root, 'dist/assets'), { recursive: true });
  await writeFile(join(root, 'dist/index.html'), '<title>The page</title>');
  await writeFile(join(root, 'dist/assets/app-abc123.js'), 'console.log(1)');
  await writeFile(join(root, 'secret.txt'), 'outside the web folder');
  app = await buildApp({ ...h.config, WEB_FOLDER: join(root, 'dist') }, h.sql);
});
afterAll(async () => {
  await app.close();
  await h.close();
  await rm(root, { recursive: true });
});

test('the page is served at the root and at any page address, and always checked for updates', async () => {
  for (const url of ['/', '/match/demo', '/?from=chat']) {
    const response = await app.inject(url);
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('The page');
    expect(response.headers['cache-control']).toBe('no-cache');
  }
});

test('built files are kept by the browser for good', async () => {
  const response = await app.inject('/assets/app-abc123.js');
  expect(response.statusCode).toBe(200);
  expect(response.headers['content-type']).toContain('javascript');
  expect(response.headers['cache-control']).toContain('immutable');
});

test('a missing file is a 404, and an unknown API address still answers in JSON', async () => {
  expect((await app.inject('/assets/old-build.js')).statusCode).toBe(404);
  const api = await app.inject('/api/nothing-here');
  expect(api.statusCode).toBe(404);
  expect(api.json().error.code).toBe('NOT_FOUND');
});

test.each([
  '/../secret.txt',
  '/..%2fsecret.txt',
  '/%2e%2e/secret.txt',
  '/assets/..%2f..%2fsecret.txt',
  '/assets/%2e%2e/%2e%2e/secret.txt',
])('nothing outside the web folder can be read with %s', async (url) => {
  const response = await app.inject(url);
  expect(response.body).not.toContain('outside');
});

test('only our own scripts may run, and nobody may frame the page', async () => {
  const policy = String((await app.inject('/')).headers['content-security-policy']);
  expect(policy).toContain("script-src 'self';");
  expect(policy).toContain("frame-ancestors 'none'");
  expect(policy).toContain("object-src 'none'");
});
