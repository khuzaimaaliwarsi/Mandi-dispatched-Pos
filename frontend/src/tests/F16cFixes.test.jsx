import { beforeEach, describe, expect, it } from 'vitest';
import { erpService } from '@/services';
import { loadWorkspace, resetWorkspaceToEmpty } from '@/services/mock/storage';
import { addDaysIso, todayKarachi } from '@/domain/dates';
import { buildJournalEntries, getAccountBalance, getJournalTotalsCheck } from '@/domain/accounting';
import { getTotalInventoryValuation } from '@/domain/inventory';
import { buildXlsxUint8Array } from '@/lib/exports';

describe('Batch F16-C — Bardana Stock Gain Reporting (FIN-04)', () => {
  const today = todayKarachi();
  const d10 = addDaysIso(today, -10);

  beforeEach(() => {
    resetWorkspaceToEmpty();
  });

  it('FIN-04: reports non-void-restore stock tally gains in gainQty and gainValue and reconciles to STOCK & XLSX', async () => {
    const op = await erpService.inventory.opening({
      date: d10,
      name: 'Gain Test Bag',
      capacity: 50,
      qty: 100,
      rate: '50',
      retailPrice: '80',
      wholesalePrice: '70',
    });

    await erpService.inventory.stockOut({
      itemId: op.itemId,
      date: today,
      reason: 'Damage',
      qty: 5,
      narration: 'Damaged bags',
    });

    await erpService.inventory.tally({
      itemId: op.itemId,
      date: today,
      countedQty: 105,
      rate: '50',
      reason: 'Found extra bundle during physical count',
    });

    const rep = await erpService.reports.bardanaStock({ from: d10, to: today });
    expect(rep.rows.length).toBe(1);
    expect(rep.rows[0].damageQty).toBe(5);
    expect(rep.rows[0].gainQty).toBe(10);
    expect(rep.rows[0].gainValue).toBe('500.00');
    expect(rep.rows[0].availableQty).toBe(105);
    expect(rep.rows[0].stockValue).toBe('5250.00');
    expect(rep.totals.gainQty).toBe(10);
    expect(rep.totals.gainValue).toBe('500.00');

    const state = loadWorkspace();
    const journal = buildJournalEntries(state);
    expect(getJournalTotalsCheck(journal).balanced).toBe(true);
    expect(getAccountBalance(journal, 'STOCK', today).toFixed(2)).toBe('5250.00');
    expect(getTotalInventoryValuation(state, today).warehouseValue).toBe('5250.00');

    const xlsx = buildXlsxUint8Array({
      sheetName: 'Bardana Stock',
      title: 'Bardana Stock Report',
      headers: ['Item', 'Gain Qty', 'Gain Value', 'Available Qty', 'Stock Value'],
      rows: [
        [
          rep.rows[0].name,
          rep.rows[0].gainQty,
          Number(rep.rows[0].gainValue),
          rep.rows[0].availableQty,
          Number(rep.rows[0].stockValue),
        ],
      ],
      totalsRow: [
        'Total',
        rep.totals.gainQty,
        Number(rep.totals.gainValue),
        '',
        Number(rep.totals.stockValue),
      ],
    });
    const decoded = new TextDecoder().decode(xlsx);
    expect(decoded).toContain('500');
    expect(decoded).toContain('5250');
  });
});
