import { expect, test } from '@playwright/test';
import { loginForE2E } from './helpers/auth.js';

test('verifies Settings page loads without localStorage business workspace', async ({ page }) => {
  await loginForE2E(page);
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();

  const hasWs = await page.evaluate(() => Boolean(window.localStorage.getItem('mandi_dispatch_erp_ws_v1')));
  expect(hasWs).toBe(false);
});
