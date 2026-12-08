import { expect, test } from '@playwright/test';
import { loginForE2E } from './helpers/auth.js';

test('loads POS & Sales screen from PostgreSQL', async ({ page }) => {
  await loginForE2E(page);
  await page.goto('/bardana/pos');
  await expect(page.getByRole('heading', { name: 'POS & Sales' })).toBeVisible();
});
