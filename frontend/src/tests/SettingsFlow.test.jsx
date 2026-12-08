import { beforeEach, describe, expect, it } from 'vitest';
import { erpService } from '@/services';
import { isWorkspaceEmpty, loadWorkspace, resetWorkspaceToEmpty } from '@/services/mock/storage';
import { seedDemoWorkspaceInStorage } from '@/tests/fixtures/demoData';
import { todayKarachi } from '@/domain/dates';
import { buildJournalEntries, getJournalTotalsCheck } from '@/domain/accounting';
import { buildBalanceSheet, buildTrialBalance } from '@/domain/finance';
import { getDashboardMetrics } from '@/domain/reports';
import { calcPurchaseLine } from '@/domain/trips';

describe('Batch F12 — Settings, Units, Backup & Guarded Reset', () => {
  beforeEach(() => {
    resetWorkspaceToEmpty();
  });

  it('updates company profile and rejects unsafe logo types', async () => {
    await expect(
      erpService.settings.updateProfile({
        name: 'Test Co',
        logo: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
      })
    ).rejects.toThrow(/PNG, JPG, or WebP/i);

    const saved = await erpService.settings.updateProfile({
      name: 'Lahore Mandi Dispatch',
      phone: '0300-1234567',
      email: 'info@lahoremandi.pk',
      address: 'Badami Bagh, Lahore',
      logo: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    });
    expect(saved.name).toBe('Lahore Mandi Dispatch');
    const fetched = await erpService.settings.getProfile();
    expect(fetched.phone).toBe('0300-1234567');
  });

  it('configures units and preserves historical trip conversion snapshots when units change', async () => {
    const u = await erpService.settings.createUnit({ name: '40 KG Bag', kgPerUnit: 40 });
    expect(u.kgPerUnit).toBe(40);

    // Protect system KG unit and reject duplicates
    await expect(erpService.settings.deleteUnit('UNIT-KG')).rejects.toThrow();
    await expect(
      erpService.settings.createUnit({ name: '40 kg bag', kgPerUnit: 40 })
    ).rejects.toThrow();

    // Create trip using 40 KG Bag snapshot
    const sup = await erpService.parties.create({
      type: 'Supplier',
      name: 'Unit Sup',
      phone: '03009998887',
    });
    const brk = await erpService.parties.create({
      type: 'Broker',
      name: 'Unit Brk',
      phone: '03009998888',
    });
    const trip = await erpService.trips.create({
      date: todayKarachi(),
      truck: 'U-100',
      from: 'Okara',
      to: 'Lahore',
      position: 'At Store',
      storeName: 'Store 1',
      goods: [
        {
          supplierId: sup.id,
          supplier: sup.name,
          commodity: 'Potato',
          entryQty: 10,
          entryUnit: u.name,
          kgPerUnit: u.kgPerUnit,
          entryRate: '4000',
          brokerId: brk.id,
          broker: brk.name,
          brokerageRatePerKg: '2',
        },
      ],
    });

    // Modify then delete the unit in settings
    await erpService.settings.updateUnit(u.id, { name: '45 KG Bag', kgPerUnit: 45 });
    await erpService.settings.deleteUnit(u.id);

    // Historical trip line snapshot remains 40 KG/unit -> 400 KG, 40,000 purchase, 800 brokerage
    const detail = await erpService.trips.get(trip.id);
    const calc = calcPurchaseLine(detail.goods[0]);
    expect(calc.weightKg).toBe('400');
    expect(calc.purchaseAmount).toBe('40000.00');
    expect(calc.brokerageAmount).toBe('800.00');
  });

  it('guards DELETE ALL DATA, keeps empty after reload, exports backup, and reconciles demo reload', async () => {
    seedDemoWorkspaceInStorage();
    expect(erpService.workspace.loadDemo).toBeUndefined();

    const backup = await erpService.workspace.exportBackup();
    expect(backup.format).toBe('mandi-dispatch-local-backup');
    expect(backup.workspace.trips.length).toBeGreaterThan(0);

    // Reject wrong confirmation phrase
    await expect(
      erpService.workspace.resetToEmpty({ confirmationPhrase: 'delete all data' })
    ).rejects.toThrow();

    // Execute guarded reset
    await erpService.workspace.resetToEmpty({ confirmationPhrase: 'DELETE ALL DATA' });
    const afterReset = loadWorkspace();
    expect(isWorkspaceEmpty(afterReset)).toBe(true);

    const dashZero = getDashboardMetrics(afterReset);
    expect(dashZero.kpis.liquidityTotal).toBe('0.00');
    expect(dashZero.kpis.partyReceivables).toBe('0.00');
    expect(dashZero.kpis.partyPayables).toBe('0.00');
    expect(dashZero.kpis.recognizedProfit).toBe('0.00');
    expect(buildTrialBalance(afterReset, { from: '', to: todayKarachi() }).balanced).toBe(true);
    expect(buildBalanceSheet(afterReset, todayKarachi()).difference).toBe('0.00');

    // Re-seed test fixture into empty workspace & reconcile
    seedDemoWorkspaceInStorage();
    const demoState = loadWorkspace();
    expect(isWorkspaceEmpty(demoState)).toBe(false);
    const jCheck = getJournalTotalsCheck(buildJournalEntries(demoState));
    expect(jCheck.balanced).toBe(true);
    expect(buildTrialBalance(demoState, { from: '', to: todayKarachi() }).closingDiff).toBe('0.00');
    expect(buildBalanceSheet(demoState, todayKarachi()).difference).toBe('0.00');
  });
});
