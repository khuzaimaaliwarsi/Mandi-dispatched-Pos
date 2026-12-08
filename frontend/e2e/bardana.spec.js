import { expect, test } from '@playwright/test';
import { loginForE2E } from './helpers/auth.js';

test('loads Bardana Inventory, Stock Purchase, Movements, and Trip Issues from PostgreSQL', async ({ page }) => {
  await loginForE2E(page);
  for (const [path, heading] of [
    ['/bardana/inventory', 'Bardana Inventory'],
    ['/bardana/purchases', 'Stock Purchase'],
    ['/bardana/movements', 'Stock Out / Return History'],
    ['/bardana/trip-issues', 'Trip Issue / Return'],
  ]) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: heading, level: 1, exact: true })).toBeVisible();
  }
});
