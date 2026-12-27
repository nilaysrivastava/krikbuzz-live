import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { DEMO_LOGIN } from '../src/lib/demo-login.ts';

const file = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');

test('the demo login on the page is the admin that the app creates and the README lists', () => {
  const { email, password } = DEMO_LOGIN;
  const dev = file('scripts/dev.ts');
  expect(dev).toContain(`ADMIN_EMAIL: '${email}'`);
  expect(dev).toContain(`ADMIN_PASSWORD: '${password}'`);
  expect(file('README.md')).toContain(`| Admin | \`${email}\` | \`${password}\` |`);
});
