import { expect, test } from '@playwright/test';
import { loginForE2E } from './helpers/auth.js';

test('loads Accounts & Finance routes from PostgreSQL', async ({ page }) => {
  await loginForE2E(page);
  for (const [path, heading] of [
    ['/finance/chart-of-accounts', 'Chart of Accounts'],
    ['/finance/cash-bank', 'Cash & Bank Accounts'],
    ['/finance/cash-book', 'Cash Book'],
    ['/finance/journals', 'Journal Voucher'],
    ['/finance/trial-balance', 'Trial Balance'],
    ['/finance/balance-sheet', 'Balance Sheet'],
  ]) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: heading, level: 1, exact: true })).toBeVisible();
  }
});
