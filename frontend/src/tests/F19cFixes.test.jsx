import { beforeEach, describe, expect, it } from 'vitest';
import { erpService } from '@/services';
import { loadWorkspace, resetWorkspaceToEmpty } from '@/services/mock/storage';
import { addDaysIso, todayKarachi } from '@/domain/dates';
import { getRefundVoidReport } from '@/domain/reports';
import { buildCashBook } from '@/domain/finance';
import { buildXlsxUint8Array } from '@/lib/exports';

describe('Batch F19-C — Refund / Void Reporting Corrections', () => {
  const today = todayKarachi();
  const d5 = addDaysIso(today, -5);

  beforeEach(() => {
    resetWorkspaceToEmpty();
  });

  it('reports separate Payable Cancelled & Receivable Cancelled, exact Cash Out / Cash In, chronology, and reconciles with Cash Book', async () => {
    const acc = await erpService.finance.createLiquidityAccount({
      kind: 'Cash',
      name: 'Main Till',
      date: d5,
      amount: '50000.00',
    });
    const bsup = await erpService.parties.create({
      name: 'Bilal Supplier',
      type: 'Bardana Vendor',
      phone: '0300-1234567',
    });
    const hassan = await erpService.parties.create({
      name: 'Hassan Ali',
      type: 'Bardana Customer',
      phone: '0321-9988776',
    });

    // 1) Supplier Return reference: Purchase 10,000, Paid 4,000, Return 7,500 -> Payable Cancelled 6,000, Refund Received 1,500
    const pur = await erpService.inventory.purchase({
      date: d5,
      vendorId: bsup.id,
      name: 'Mesh Bag',
      capacity: 50,
      qty: 200,
      cost: '50.00',
      retailPrice: '60.00',
      wholesalePrice: '55.00',
      policy: 'FIFO',
      payMode: 'partial',
      paidAmount: '4000.00',
      paymentAccount: `${acc.kind} · ${acc.name}`,
    });

    const ret = await erpService.inventory.supplierReturn({
      purchaseId: pur.id,
      date: today,
      qty: 150,
      reason: 'Damaged batch return',
      mode: 'CREDIT_REFUND',
    });

    await erpService.settlements.post({
      direction: 'RECEIPT',
      scope: { type: 'SINGLE', obligationId: ret.id },
      amount: '1500.00',
      effectiveDate: today,
      cashBankAccount: `${acc.kind} · ${acc.name}`,
    });

    // 2) Hassan Ali Sale Void reference: Sale 5,000, Received 2,000, Void -> Cash Refund 2,000, Receivable Cancelled 3,000
    const pur2 = await erpService.inventory.purchase({
      date: today,
      vendorId: bsup.id,
      itemId: pur.itemId,
      name: 'Mesh Bag',
      capacity: 50,
      qty: 100,
      cost: '40.00',
      payMode: 'unpaid',
    });
    expect(pur2.id).toBeTruthy();

    const sale = await erpService.inventory.sale({
      date: today,
      walkIn: false,
      customerId: hassan.id,
      priceType: 'Retail',
      lines: [{ itemId: pur.itemId, qty: 100, rate: '50.00' }],
      payMode: 'partial',
      amountReceived: '2000.00',
      cashBankAccount: `${acc.kind} · ${acc.name}`,
    });

    await erpService.inventory.voidSale({
      invoiceId: sale.invoice,
      date: today,
      cashBankAccount: `${acc.kind} · ${acc.name}`,
      narration: 'Full void Hassan Ali',
      confirmPhysicalReturn: true,
    });

    const state = loadWorkspace();
    const rep = getRefundVoidReport(state, { from: d5, to: today });
    expect(rep.rows.length).toBe(3);

    const retRow = rep.rows.find((r) => r.kind === 'return');
    const rcptRow = rep.rows.find((r) => r.kind === 'receipt');
    const voidRow = rep.rows.find((r) => r.kind === 'sale');

    expect(retRow.creditVoidAmount).toBe('7500.00');
    expect(retRow.payableCancelled).toBe('6000.00');
    expect(retRow.receivableCancelled).toBe('0.00');

    expect(rcptRow.cashIn).toBe('1500.00');
    expect(rcptRow.creditVoidAmount).toBe('0.00');

    expect(voidRow.party).toBe('Hassan Ali');
    expect(voidRow.creditVoidAmount).toBe('5000.00');
    expect(voidRow.cashOut).toBe('2000.00');
    expect(voidRow.receivableCancelled).toBe('3000.00');
    expect(voidRow.payableCancelled).toBe('0.00');

    expect(rep.totals.creditVoidAmount).toBe('12500.00');
    expect(rep.totals.cashOut).toBe('2000.00');
    expect(rep.totals.cashIn).toBe('1500.00');
    expect(rep.totals.payableCancelled).toBe('6000.00');
    expect(rep.totals.receivableCancelled).toBe('3000.00');

    // Chronology: Supplier return precedes refund collection on same date
    const retIdx = rep.rows.findIndex((r) => r.kind === 'return');
    const rcptIdx = rep.rows.findIndex((r) => r.kind === 'receipt');
    expect(retIdx).toBeLessThan(rcptIdx);

    // Cash Book reconciliation: opening 50,000 - 4,000 (pur) + 1,500 (refund in) + 2,000 (sale) - 2,000 (void out) = 47,500
    const cb = buildCashBook(state, { from: d5, to: today });
    expect(cb.closing).toBe('47500.00');

    // Filtered report & XLSX export
    const filteredSale = getRefundVoidReport(state, { from: d5, to: today, type: 'sale' });
    expect(filteredSale.rows.length).toBe(1);
    expect(filteredSale.totals.receivableCancelled).toBe('3000.00');
    const xlsx = buildXlsxUint8Array({
      sheetName: 'Refund & Void',
      title: 'Refund / Void Report',
      headers: [
        'Date',
        'Ref',
        'Return / Void',
        'Cash Out',
        'Cash In',
        'Payable Cancelled',
        'Receivable Cancelled',
      ],
      rows: filteredSale.rows.map((r) => [
        r.effectiveDate,
        r.ref,
        Number(r.creditVoidAmount),
        Number(r.cashOut),
        Number(r.cashIn),
        Number(r.payableCancelled),
        Number(r.receivableCancelled),
      ]),
    });
    expect(xlsx.byteLength).toBeGreaterThan(200);
  });
});
