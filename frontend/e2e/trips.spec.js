import { expect, test } from '@playwright/test';
import { loginForE2E } from './helpers/auth.js';

test('loads Add Trip and Registered Trips from PostgreSQL', async ({ page }) => {
  await loginForE2E(page);
  await page.goto('/trips/new');
  await expect(page.getByRole('heading', { name: 'Add Trip' })).toBeVisible();
  await page.goto('/trips');
  await expect(page.getByRole('heading', { name: 'Registered Trips' })).toBeVisible();
});
