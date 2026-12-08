import { expect, test } from '@playwright/test';
import { loginForE2E } from './helpers/auth.js';

test('renders corporate Print/PDF report views with authenticated data', async ({ page }) => {
  await loginForE2E(page);
  await page.goto('/reports/bardana-stock');
  await expect(page.getByRole('heading', { name: 'Bardana Stock Report' })).toBeVisible();
});
