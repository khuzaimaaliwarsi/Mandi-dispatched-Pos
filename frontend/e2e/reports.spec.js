import { expect, test } from '@playwright/test';
import { loginForE2E } from './helpers/auth.js';

test('loads all 8 financial & operational reports from PostgreSQL', async ({ page }) => {
  await loginForE2E(page);
  for (const [path, heading] of [
    ['/reports/income-expense', 'Income & Expense'],
    ['/reports/detailed-income', 'Detailed Income'],
    ['/reports/detailed-expenses', 'Detailed Expenses'],
    ['/reports/operating-pl', 'Operating Profit & Loss'],
    ['/reports/general-ledger', 'General Ledger'],
    ['/reports/bardana-stock', 'Bardana Stock Report'],
    ['/reports/trips', 'Trip Report'],
    ['/reports/refunds', 'Refund / Void Report'],
  ]) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
  }
});
