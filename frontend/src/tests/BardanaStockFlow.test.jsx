import { beforeEach, describe, expect, it } from 'vitest';
import { erpService } from '@/services';
import { loadWorkspace } from '@/services/mock/storage';
import { seedDemoWorkspaceInStorage } from '@/tests/fixtures/demoData';
import { buildJournalEntries, getAccountBalance, getJournalTotalsCheck } from '@/domain/accounting';
import { getTotalInventoryValuation } from '@/domain/inventory';
import { todayKarachi } from '@/domain/dates';

describe('Batch F06 Bardana Inventory, Purchases, Returns & Trip Issues', () => {
  beforeEach(() => {
    window.localStorage.clear();
    seedDemoWorkspaceInStorage();
  });

  it('F-12: Purchase 5,000, pay 4,500, return 1,000 -> AP 0, AR refund 500, warehouse 4,000, collect 500', async () => {
    const pur = await erpService.inventory.purchase({
      date: '2026-12-02',
      vendorId: 'PTY-BSUP-1',
      name: 'Test Bori F12',
      capacity: 50,
      qty: 100,
      cost: '50.00',
      retailPrice: '70.00',
      wholesalePrice: '65.00',
      policy: 'FIFO',
      payMode: 'partial',
      paidAmount: '4500.00',
      paymentAccount: 'Cash · Main Cash Till',
    });

    const ret = await erpService.inventory.supplierReturn({
      purchaseId: pur.id,
      date: '2026-12-02',
      qty: 20,
      reason: 'Damaged stitching on arrival',
      mode: 'CREDIT_REFUND',
    });

    expect(ret.payableCredit).toBe('500.00');
    expect(ret.refundDue).toBe('500.00');

    const purchases = await erpService.inventory.listPurchases();
    const updatedPur = purchases.find((p) => p.id === pur.id);
    expect(updatedPur.due).toBe('0.00');

    const items = await erpService.inventory.listItemsWithStock('2026-12-02');
    const createdItem = items.find((i) => i.name === 'Test Bori F12');
    expect(createdItem.availableQty).toBe(80);
    expect(createdItem.warehouseValue).toBe('4000.00');

    const beforeCollect = buildJournalEntries(loadWorkspace());
    const cashBefore = getAccountBalance(beforeCollect, 'L:Cash · Main Cash Till');

    await erpService.settlements.post({
      direction: 'RECEIPT',
      scope: { type: 'SINGLE', obligationId: ret.id },
      mode: 'OLDEST_FIRST',
      amount: '500.00',
      effectiveDate: '2026-12-02',
      cashBankAccount: 'Cash · Main Cash Till',
    });

    const afterState = loadWorkspace();
    const afterJournal = buildJournalEntries(afterState);
    const cashAfter = getAccountBalance(afterJournal, 'L:Cash · Main Cash Till');
    expect(cashAfter.minus(cashBefore).toFixed(2)).toBe('500.00');
    expect(getJournalTotalsCheck(afterJournal).balanced).toBe(true);
  });

  it('F-13: Equal-value 10 pcs exchange preserves qty, value, and balanced journal', async () => {
    const beforeState = loadWorkspace();
    const beforeVal = getTotalInventoryValuation(beforeState);

    const ret = await erpService.inventory.supplierReturn({
      purchaseId: 'BPUR-001',
      date: '2026-12-02',
      qty: 10,
      reason: 'Equal-value replacement for torn batch',
      mode: 'EXCHANGE',
      exchangeBatch: 'JB-01-EX',
      exchangeExpiry: '2027-06-01',
    });
    expect(ret.exchange).toBe(true);

    const afterState = loadWorkspace();
    const afterVal = getTotalInventoryValuation(afterState);
    expect(afterVal.warehouseQty).toBe(beforeVal.warehouseQty);
    expect(afterVal.warehouseValue).toBe(beforeVal.warehouseValue);
    expect(getJournalTotalsCheck(buildJournalEntries(afterState)).balanced).toBe(true);
  });

  it('rejects Bardana purchase without named supplier even when paid in full', async () => {
    await expect(
      erpService.inventory.purchase({
        date: '2026-12-02',
        vendorId: '',
        name: 'No Supplier Bag',
        qty: 10,
        cost: '50.00',
        payMode: 'full',
        paymentAccount: 'Cash · Main Cash Till',
      })
    ).rejects.toThrow(/Bardana Supplier/i);
  });

  it('reconciles pending Trip Issue and unblocks trip closure', async () => {
    const today = todayKarachi();
    // TRP-00002 has ISS-002 with 50 pending Jute Bori
    await erpService.inventory.reconcileTripIssue({
      issueId: 'ISS-002',
      date: today,
      usedQty: 40,
      returnQty: 10,
    });

    const closed = await erpService.trips.close('TRP-00002', { closedDate: today });
    expect(closed.status).toBe('Closed');
    expect(getJournalTotalsCheck(buildJournalEntries(loadWorkspace())).balanced).toBe(true);
  });
});
