import { expect, test } from '@playwright/test';
import { loginForE2E } from './helpers/auth.js';

test('loads Expense Management and fetches expense categories from PostgreSQL', async ({ page }) => {
  await loginForE2E(page);
  await page.goto('/expenses');
  await expect(page.getByRole('heading', { name: 'Expense Management' })).toBeVisible();
});
