import { beforeEach, describe, expect, it } from 'vitest';
import { erpService } from '@/services';
import { loadWorkspace } from '@/services/mock/storage';
import { seedDemoWorkspaceInStorage } from '@/tests/fixtures/demoData';
import { buildJournalEntries, getAccountBalance, getJournalTotalsCheck } from '@/domain/accounting';
import { getTotalInventoryValuation } from '@/domain/inventory';

describe('Batch F07 POS Sales & Full Invoice Void', () => {
  beforeEach(() => {
    window.localStorage.clear();
    seedDemoWorkspaceInStorage();
  });

  it('F-11: POS 100 x 80, discount 500, COGS 5,000, paid 4,000 -> net 7,500, GP 2,500, AR 3,500; rejects walk-in partial', async () => {
    await erpService.inventory.purchase({
      date: '2026-12-01',
      vendorId: 'PTY-BSUP-1',
      name: 'POS Test Bag',
      capacity: 50,
      qty: 100,
      cost: '50.00',
      retailPrice: '80.00',
      wholesalePrice: '75.00',
      policy: 'FIFO',
      payMode: 'unpaid',
    });

    const items = await erpService.inventory.listItemsWithStock('2026-12-02');
    const bag = items.find((i) => i.name === 'POS Test Bag');

    // Walk-in partial must be rejected
    await expect(
      erpService.inventory.sale({
        date: '2026-12-02',
        walkIn: true,
        lines: [{ itemId: bag.id, qty: 100, rate: '80.00', discount: '0' }],
        invoiceDiscount: '500.00',
        amountReceived: '4000.00',
        cashBankAccount: 'Cash · Main Cash Till',
      })
    ).rejects.toThrow(/Walk-in customers must pay the full invoice/i);

    // Named client partial sale succeeds
    const sale = await erpService.inventory.sale({
      date: '2026-12-02',
      customerId: 'PTY-BCLI-1',
      walkIn: false,
      lines: [{ itemId: bag.id, qty: 100, rate: '80.00', discount: '0' }],
      invoiceDiscount: '500.00',
      amountReceived: '4000.00',
      cashBankAccount: 'Cash · Main Cash Till',
    });

    expect(sale.invoiceNet).toBe('7500.00');
    expect(sale.cogs).toBe('5000.00');
    expect(sale.grossProfit).toBe('2500.00');
    expect(sale.due).toBe('3500.00');
    expect(getJournalTotalsCheck(buildJournalEntries(loadWorkspace())).balanced).toBe(true);
  });

  it('prevents overselling when repeated lines of the same item exceed available stock', async () => {
    // Mesh Bag 50KG has 210 pcs available in demo
    await expect(
      erpService.inventory.sale({
        date: '2026-12-02',
        walkIn: true,
        lines: [
          { itemId: 'ITM-JALI-50', qty: 150, rate: '90.00', discount: '0' },
          { itemId: 'ITM-JALI-50', qty: 100, rate: '90.00', discount: '0' },
        ],
        amountReceived: '22500.00',
        cashBankAccount: 'Cash · Main Cash Till',
      })
    ).rejects.toThrow(/Insufficient eligible stock/i);
  });

  it('F-14: Full physical return void reverses revenue (-8,000), refunds cash (5,000), cancels due (3,000), restores COGS (-5,400)', async () => {
    await erpService.inventory.purchase({
      date: '2026-12-01',
      vendorId: 'PTY-BSUP-1',
      name: 'Void Test Bag',
      capacity: 50,
      qty: 100,
      cost: '54.00',
      retailPrice: '80.00',
      policy: 'FIFO',
      payMode: 'unpaid',
    });

    const items = await erpService.inventory.listItemsWithStock('2026-12-02');
    const bag = items.find((i) => i.name === 'Void Test Bag');

    const sale = await erpService.inventory.sale({
      date: '2026-12-02',
      customerId: 'PTY-BCLI-1',
      walkIn: false,
      lines: [{ itemId: bag.id, qty: 100, rate: '80.00', discount: '0' }],
      amountReceived: '5000.00',
      cashBankAccount: 'Cash · Main Cash Till',
    });
    expect(sale.invoiceNet).toBe('8000.00');
    expect(sale.cogs).toBe('5400.00');
    expect(sale.due).toBe('3000.00');

    const beforeVoidVal = getTotalInventoryValuation(loadWorkspace());
    const invRevBefore = getAccountBalance(buildJournalEntries(loadWorkspace()), 'INVREV');

    const voidRes = await erpService.inventory.voidSale({
      invoiceId: sale.invoice,
      date: '2026-12-02',
      cashBankAccount: 'Cash · Main Cash Till',
      narration: 'Customer returned full batch',
      confirmPhysicalReturn: true,
      actor: 'Test Accountant',
    });

    expect(voidRes.amount).toBe('8000.00');
    expect(voidRes.refund).toBe('5000.00');
    expect(voidRes.cancelled).toBe('3000.00');
    expect(voidRes.cogs).toBe('5400.00');

    // Duplicate void must be rejected
    await expect(
      erpService.inventory.voidSale({
        invoiceId: sale.invoice,
        date: '2026-12-02',
        cashBankAccount: 'Cash · Main Cash Till',
        narration: 'Duplicate',
        confirmPhysicalReturn: true,
      })
    ).rejects.toThrow(/already been voided/i);

    const afterState = loadWorkspace();
    const afterVoidVal = getTotalInventoryValuation(afterState);
    expect(Number(afterVoidVal.warehouseValue) - Number(beforeVoidVal.warehouseValue)).toBe(5400);

    const afterJournal = buildJournalEntries(afterState);
    const invRevAfter = getAccountBalance(afterJournal, 'INVREV');
    // INVREV is Credit-normal, so reversing 8,000 increases signed balance by +8,000
    expect(invRevAfter.minus(invRevBefore).toFixed(2)).toBe('8000.00');
    expect(getJournalTotalsCheck(afterJournal).balanced).toBe(true);
  });
});
