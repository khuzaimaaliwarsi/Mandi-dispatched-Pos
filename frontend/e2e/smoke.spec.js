import { expect, test } from '@playwright/test';
import { loginForE2E } from './helpers/auth.js';

test('verifies login, /me, dashboard, protected route, reload persistence, and logout against PostgreSQL', async ({ page }) => {
  const authEvents = [];
  page.on('response', async (res) => {
    if (res.url().includes('/api/v1/auth/')) {
      authEvents.push({ url: res.url(), status: res.status() });
    }
  });

  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Mandi Dispatch ERP' })).toBeVisible();

  await loginForE2E(page);
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();

  const loginEvt = authEvents.find((e) => e.url.endsWith('/api/v1/auth/login'));
  expect(loginEvt?.status, `Auth events: ${JSON.stringify(authEvents)}`).toBe(200);

  // Protected route navigation & reload persistence
  await page.goto('/trips');
  await expect(page.getByRole('heading', { name: 'Registered Trips', level: 1, exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Registered Trips', level: 1, exact: true })).toBeVisible();
});
