import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const AUTH_STATE_FILE = path.resolve(
  process.cwd(), 'test-results', '.auth-state.json'
);

const guards = new WeakMap();

export function attachStrictGuards(page, { allowAuth401 = false } = {}) {
  if (guards.has(page)) {
    return guards.get(page);
  }

  const state = { allowAuth401 };
  guards.set(page, state);

  page.on('pageerror', (err) => {
    throw new Error(`Uncaught pageerror: ${err.message}`);
  });

  page.on('response', (res) => {
    const url = new URL(res.url());
    const status = res.status();
    const method = res.request().method();

    if (!url.pathname.startsWith('/api/v1/')) return;

    if (
      state.allowAuth401 &&
      method === 'GET' &&
      url.pathname === '/api/v1/auth/me' &&
      status === 401
    ) {
      return;
    }

    if (status >= 400) {
      throw new Error(
        `Unexpected API ${status} on ${method} ${url.pathname}${url.search}`
      );
    }
  });

  return state;
}

export async function loginForE2E(page) {
  const username = process.env.QA_ADMIN_USER || 'admin';
  const password = process.env.QA_ADMIN_PASS;

  if (!password) {
    throw new Error('QA_ADMIN_PASS is required.');
  }

  const isSmoke = path.basename(test.info().file) === 'smoke.spec.js';

  const guard = attachStrictGuards(page, {
    allowAuth401: true,
  });

  guard.allowAuth401 = true;

  if (!isSmoke && fs.existsSync(AUTH_STATE_FILE)) {
    try {
      const saved = JSON.parse(
        fs.readFileSync(AUTH_STATE_FILE, 'utf8')
      );

      if (Array.isArray(saved.cookies)) {
        await page.context().addCookies(saved.cookies);
      }
    } catch {
      // Invalid test session: proceed with real login.
    }
  }

  await page.goto('/');

  const loginHeading = page.getByRole('heading', {
    name: 'Mandi Dispatch ERP',
    exact: true,
  });

  const overview = page.getByRole('heading', {
    name: 'Overview',
    exact: true,
  });

  await expect(loginHeading.or(overview)).toBeVisible();

  if (await loginHeading.isVisible()) {
    await page.getByLabel('Username').fill(username);
    await page.getByLabel('Password').fill(password);

    const [response] = await Promise.all([
      page.waitForResponse(
        (res) =>
          new URL(res.url()).pathname === '/api/v1/auth/login' &&
          res.request().method() === 'POST'
      ),
      page.getByRole('button', { name: 'Sign In' }).click(),
    ]);

    expect(response.status(), 'Login API HTTP status').toBe(200);
  }

  const me = await page.request.get(
    new URL('/api/v1/auth/me', page.url()).href
  );

  expect(me.status(), 'Authenticated session HTTP status').toBe(200);

  guard.allowAuth401 = false;

  if (!isSmoke) {
    fs.mkdirSync(path.dirname(AUTH_STATE_FILE), {
      recursive: true,
    });

    fs.writeFileSync(
      AUTH_STATE_FILE,
      JSON.stringify({
        cookies: await page.context().cookies(),
      })
    );
  }

  await expect(overview).toBeVisible();
}
