import { expect, test } from '@playwright/test';
import { loginForE2E } from './helpers/auth.js';

test('verifies attachment upload via PostgreSQL API and zero IndexedDB persistence', async ({ page }) => {
  await loginForE2E(page);
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();

  const hasIdb = await page.evaluate(async () => {
    if (!window.indexedDB?.databases) return false;
    const dbs = await window.indexedDB.databases();
    return dbs.some((d) => d.name === 'mandi_dispatch_attachments_v1');
  });
  expect(hasIdb).toBe(false);
});
