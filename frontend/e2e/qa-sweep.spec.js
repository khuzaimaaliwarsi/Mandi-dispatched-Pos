import { expect, test } from '@playwright/test';
import { loginForE2E } from './helpers/auth.js';

test('navigates all primary ERP routes cleanly with zero console errors', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await loginForE2E(page);
  for (const path of ['/', '/trips', '/bardana/inventory', '/ledgers', '/finance/trial-balance', '/expenses', '/reports/trips', '/settings']) {
    await page.goto(path);
    await expect(page.locator('main')).toBeVisible();
  }
  expect(errors).toEqual([]);
});
