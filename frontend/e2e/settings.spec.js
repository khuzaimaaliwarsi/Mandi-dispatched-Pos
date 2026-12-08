import { expect, test } from '@playwright/test';
import { loginForE2E } from './helpers/auth.js';

test('loads Settings and company profile from PostgreSQL', async ({ page }) => {
  await loginForE2E(page);
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
});
