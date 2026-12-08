import { beforeEach, describe, expect, it } from 'vitest';
import { erpService } from '@/services';
import { loadWorkspace, resetWorkspaceToEmpty } from '@/services/mock/storage';
import { formatIsoDate, todayKarachi } from '@/domain/dates';
import { ensureDisplayRefs, formatDisplayRef, resolveInternalRef } from '@/domain/references';
import { resolveCanonicalDocument } from '@/domain/documents';
import { buildCashAccountStatement, buildCashBook } from '@/domain/finance';
import { buildJournalEntries, liquidityKey } from '@/domain/accounting';
import { getRefundVoidReport } from '@/domain/reports';

describe('Batch F19-E — Global Date, Reference Number & Table UI Standardization', () => {
  const today = todayKarachi();

  beforeEach(() => {
    resetWorkspaceToEmpty();
  });

  it('formats dates consistently to YYYY-MM-DD in Asia/Karachi', () => {
    expect(formatIsoDate('2026-12-04')).toBe('2026-12-04');
    expect(formatIsoDate('2026-12-04T01:30:00Z')).toBe('2026-12-04');
    expect(formatIsoDate('')).toBe('—');
  });

  it('assigns persistent sequential displayRefs (VCH-00001, BPUR-00001, BINV-00001, RCT-00001, EXP-00001, JV-00001, RET-00001, TRF-00001) while preserving Trip IDs & internal IDs', async () => {
    const acc = await erpService.finance.createLiquidityAccount({
      kind: 'Cash',
      name: 'Main Till',
      date: today,
      amount: '100000.00',
    });
    const acc2 = await erpService.finance.createLiquidityAccount({
      kind: 'Bank',
      name: 'Meezan',
      date: today,
      amount: '50000.00',
    });
    const accountLabel = `${acc.kind} · ${acc.name}`;
    const bankLabel = `${acc2.kind} · ${acc2.name}`;

    const sup = await erpService.parties.create({
      name: 'Supplier A',
      type: 'Supplier',
      phone: '0300-1111111',
    });
    const bsup = await erpService.parties.create({
      name: 'Bag Sup',
      type: 'Bardana Vendor',
      phone: '0300-2222222',
    });

    const pur = await erpService.inventory.purchase({
      date: today,
      vendorId: bsup.id,
      name: 'Bag 50KG',
      capacity: 50,
      qty: 100,
      cost: '40.00',
      retailPrice: '60.00',
      wholesalePrice: '55.00',
      policy: 'FIFO',
      payMode: 'partial',
      paidAmount: '1000.00',
      paymentAccount: accountLabel,
    });

    await erpService.inventory.supplierReturn({
      purchaseId: pur.id,
      date: today,
      qty: 10,
      reason: 'Damaged',
      mode: 'CREDIT_REFUND',
    });

    await erpService.inventory.sale({
      date: today,
      walkIn: true,
      priceType: 'Retail',
      lines: [{ itemId: pur.itemId, qty: 10, rate: '60.00' }],
      payMode: 'full',
      amountReceived: '600.00',
      cashBankAccount: accountLabel,
    });

    const exp = await erpService.expenses.record({
      date: today,
      category: 'Office Rent',
      amount: '5000.00',
      cashBankAccount: accountLabel,
      narration: 'Rent',
    });

    const trf = await erpService.finance.transfer({
      date: today,
      fromAccount: accountLabel,
      toAccount: bankLabel,
      amount: '2000.00',
      reference: 'Deposit',
    });

    const jv = await erpService.finance.postJournal({
      date: today,
      desc: 'Owner Capital',
      lines: [
        { account: liquidityKey(accountLabel), debit: '1000.00', credit: '0.00' },
        { account: 'OWNCAP', debit: '0.00', credit: '1000.00' },
      ],
    });

    const trip = await erpService.trips.create({
      date: today,
      truck: 'LES-111',
      from: 'Okara',
      to: 'Lahore',
      position: 'At Store',
      storeName: 'Store 1',
      goods: [
        {
          supplierId: sup.id,
          commodity: 'Potato',
          entryUnit: 'KG',
          kgPerUnit: 1,
          entryQty: 100,
          entryRate: '50.00',
          payMode: 'unpaid',
        },
      ],
    });

    const state = loadWorkspace();
    expect(formatDisplayRef(pur.id, state)).toBe('BPUR-00001');
    expect(formatDisplayRef(exp.id, state)).toBe('EXP-00001');
    expect(formatDisplayRef(trf.id, state)).toBe('TRF-00001');
    expect(formatDisplayRef(jv.id, state)).toBe('JV-00001');
    expect(formatDisplayRef(trip.id, state)).toBe('TRP-00001');
    expect(formatDisplayRef(`${trip.id}-GOODS-0`, state)).toBe(`${trip.id}-GOODS-0`);

    const allDisplayVals = Object.values(state.displayRefs || {});
    expect(new Set(allDisplayVals).size).toBe(allDisplayVals.length);

    // Idempotent re-run preserves exact mappings
    const state2 = ensureDisplayRefs(state);
    expect(state2.displayRefs).toEqual(state.displayRefs);

    // Document lookup works via both internal ID and displayRef
    expect(resolveInternalRef('EXP-00001', state)).toBe(exp.id);
    const docByInternal = resolveCanonicalDocument('expense', exp.id, state);
    const docByDisplay = resolveCanonicalDocument('expense', 'EXP-00001', state);
    expect(docByInternal.ref).toBe('EXP-00001');
    expect(docByDisplay.ref).toBe('EXP-00001');
    expect(docByInternal.date).toBe(today);

    // Propagates cleanly to Journal, Cash Statement, Cash Book, and Refund/Void Report
    const journal = buildJournalEntries(state);
    expect(journal.some((j) => j.displayRef === 'EXP-00001')).toBe(true);

    const stmt = buildCashAccountStatement(liquidityKey(accountLabel), state, {
      from: '',
      to: today,
    });
    expect(stmt.rows.some((r) => r.displayRef === 'EXP-00001')).toBe(true);

    const cb = buildCashBook(state, { from: '', to: today });
    expect(cb.rows.some((r) => r.displayRef === 'TRF-00001')).toBe(true);

    const rv = getRefundVoidReport(state, { from: '', to: today });
    expect(rv.rows[0].displayRef).toBe('RET-00001');
    expect(rv.rows[0].displayOriginalBill).toBe('BPUR-00001');
  });
});
