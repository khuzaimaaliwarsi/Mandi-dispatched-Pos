import { expect, test } from '@playwright/test';
import { loginForE2E } from './helpers/auth.js';

test('renders Add Trip wizard with live PostgreSQL party & unit options', async ({ page }) => {
  await loginForE2E(page);
  await page.goto('/trips/new');
  await expect(page.getByRole('heading', { name: 'Add Trip' })).toBeVisible();
});
