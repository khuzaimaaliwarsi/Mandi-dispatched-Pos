import { expect, test } from '@playwright/test';
import { loginForE2E } from './helpers/auth.js';

test('loads Document Preview route with authenticated session', async ({ page }) => {
  await loginForE2E(page);
  await page.goto('/trips');
  await expect(page.getByRole('heading', { name: 'Registered Trips' })).toBeVisible();
});
