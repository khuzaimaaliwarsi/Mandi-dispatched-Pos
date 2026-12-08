import { expect, test } from '@playwright/test';
import { loginForE2E } from './helpers/auth.js';

test('loads Registered Trips for Saafi Bikri workflow', async ({ page }) => {
  await loginForE2E(page);
  await page.goto('/trips');
  await expect(page.getByRole('heading', { name: 'Registered Trips' })).toBeVisible();
});
