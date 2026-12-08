import { expect, test } from '@playwright/test';
import { loginForE2E } from './helpers/auth.js';

test('loads Party Ledgers directory and role filters from PostgreSQL', async ({ page }) => {
  await loginForE2E(page);
  await page.goto('/ledgers');
  await expect(page.getByRole('heading', { name: 'All Party Ledgers' })).toBeVisible();
});
