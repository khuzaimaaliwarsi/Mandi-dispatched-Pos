import { beforeEach, describe, expect, it } from 'vitest';
import { erpService } from '@/services';
import { loadWorkspace, resetWorkspaceToEmpty, saveWorkspace } from '@/services/mock/storage';
import { todayKarachi } from '@/domain/dates';
import { buildCashAccountStatement, buildCashBook } from '@/domain/finance';
import { buildJournalEntries, liquidityKey } from '@/domain/accounting';
import { getDetailedExpensesReport, getDetailedIncomeReport } from '@/domain/reports';

describe('Batch F19-D — Financial Transaction Chronology Fix', () => {
  const today = todayKarachi();

  beforeEach(() => {
    resetWorkspaceToEmpty();
  });

  it('orders same-date Opening -> Ahmed Khan Payment -> Bardana Sale -> Office Rent chronologically with closing PKR 443,500.00', async () => {
    const acc = await erpService.finance.createLiquidityAccount({
      kind: 'Cash',
      name: 'Office Cash',
      date: today,
      amount: '500000.00',
    });
    const accountLabel = `${acc.kind} · ${acc.name}`;

    const ahmed = await erpService.parties.create({
      name: 'Ahmed Khan',
      type: 'Supplier',
      phone: '0300-1112233',
    });
    const bsup = await erpService.parties.create({
      name: 'Bag Vendor',
      type: 'Bardana Vendor',
      phone: '0300-4445566',
    });

    const pur = await erpService.inventory.purchase({
      date: today,
      vendorId: bsup.id,
      name: 'Jute Bag',
      capacity: 50,
      qty: 100,
      cost: '40.00',
      retailPrice: '85.00',
      wholesalePrice: '80.00',
      policy: 'FIFO',
      payMode: 'unpaid',
    });

    // Unpaid trip from Ahmed Khan (50,000), then settle 30,000 FIRST
    await erpService.trips.create({
      date: today,
      truck: 'LES-100',
      from: 'Okara',
      to: 'Lahore',
      position: 'At Store',
      storeName: 'Main Store',
      goods: [
        {
          supplierId: ahmed.id,
          commodity: 'Potato',
          entryUnit: 'KG',
          kgPerUnit: 1,
          entryQty: 1000,
          entryRate: '50.00',
          payMode: 'unpaid',
        },
      ],
    });

    const ahmedPay = await erpService.settlements.post({
      direction: 'PAY',
      scope: { type: 'PARTY', partyId: ahmed.id },
      amount: '30000.00',
      effectiveDate: today,
      cashBankAccount: accountLabel,
    });

    // Bardana sale SECOND (100 * 85 = 8,500)
    await erpService.inventory.sale({
      date: today,
      walkIn: true,
      priceType: 'Retail',
      lines: [{ itemId: pur.itemId, qty: 100, rate: '85.00' }],
      payMode: 'full',
      amountReceived: '8500.00',
      cashBankAccount: accountLabel,
    });

    // Office Rent THIRD (35,000) -> 500,000 - 30,000 + 8,500 - 35,000 = 443,500.00
    const exp = await erpService.expenses.record({
      date: today,
      category: 'Office Rent',
      amount: '35000.00',
      cashBankAccount: accountLabel,
      narration: 'Monthly rent',
    });

    // Assign deterministic strictly-increasing timestamps/seq even if executed within same millisecond
    const ws = loadWorkspace();
    ws.trips[0].goods[0].payments[0].recordedAt = '2026-12-03T09:00:00.000Z';
    ws.trips[0].goods[0].payments[0].seq = 10;
    ws.docs.find((d) => d.kind === 'Sale').recordedAt = '2026-12-03T10:00:00.000Z';
    ws.docs.find((d) => d.kind === 'Sale').seq = 20;
    ws.docs.find((d) => d.kind === 'Sale').payments[0].recordedAt = '2026-12-03T10:00:00.000Z';
    ws.docs.find((d) => d.kind === 'Sale').payments[0].seq = 20;
    ws.businessExpenses[0].recordedAt = '2026-12-03T11:00:00.000Z';
    ws.businessExpenses[0].seq = 30;
    saveWorkspace(ws);

    const state = loadWorkspace();
    const saleVoucher = state.docs.find((d) => d.kind === 'Sale').payments[0].voucher;
    const stmt = buildCashAccountStatement(liquidityKey(accountLabel), state, {
      from: '',
      to: today,
    });
    expect(stmt.closing).toBe('443500.00');
    expect(stmt.rows.map((r) => r.ref)).toEqual([
      `OPEN-${acc.id}`,
      ahmedPay.voucher,
      saleVoucher,
      exp.id,
    ]);
    expect(stmt.rows.map((r) => r.running)).toEqual([
      '500000.00',
      '470000.00',
      '478500.00',
      '443500.00',
    ]);

    const cashBook = buildCashBook(state, { from: '', to: today });
    expect(cashBook.closing).toBe('443500.00');
    expect(cashBook.rows.map((r) => r.ref)).toEqual([
      `OPEN-${acc.id}`,
      ahmedPay.voucher,
      saleVoucher,
      exp.id,
    ]);

    const journal = buildJournalEntries(state);
    const liqJournalRefs = journal
      .filter((j) => j.account === liquidityKey(accountLabel))
      .map((j) => j.ref);
    expect(liqJournalRefs).toEqual([`OPEN-${acc.id}`, ahmedPay.voucher, saleVoucher, exp.id]);

    const detIn = getDetailedIncomeReport(state, { from: today, to: today });
    const detEx = getDetailedExpensesReport(state, { from: today, to: today });
    expect(detIn.rows.length).toBeGreaterThanOrEqual(1);
    expect(detEx.rows.length).toBeGreaterThanOrEqual(1);
  });

  it('orders legacy Bilal Ahmed PKR 4,000 purchase payment BEFORE later trip payments using base-36 ID epoch without recordedAt or seq, preserving PKR 443,500.00', async () => {
    const acc = await erpService.finance.createLiquidityAccount({
      kind: 'Cash',
      name: 'Office Cash',
      date: today,
      amount: '500000.00',
    });
    const accountLabel = `${acc.kind} · ${acc.name}`;

    const bilal = await erpService.parties.create({
      name: 'Bilal Ahmed',
      type: 'Bardana Vendor',
      phone: '0300-1234567',
    });
    const ahmed = await erpService.parties.create({
      name: 'Ahmed Khan',
      type: 'Supplier',
      phone: '0300-7654321',
    });

    // Simulate legacy workspace records (no recordedAt, no seq on payments) where Bilal's purchase (t=1764750000000) preceded Ahmed's trip payment (t=1764753600000)
    const bilalEpoch36 = (1764750000000).toString(36);
    const ahmedEpoch36 = (1764753600000).toString(36);
    const saleEpoch36 = (1764757200000).toString(36);
    const expEpoch36 = (1764760800000).toString(36);

    const bilalVch = `VCH-${bilalEpoch36}-B1L4`;
    const ahmedVch = `VCH-${ahmedEpoch36}-AHM1`;
    const saleRct = `RCT-${saleEpoch36}-SAL1`;
    const expId = `EXP-${expEpoch36}-RNT1`;

    // 500,000 - 4,000 (Bilal) - 26,000 (Ahmed trip) + 8,500 (Bardana sale) - 35,000 (Office Rent) = 443,500.00
    const ws = loadWorkspace();
    ws.items = [
      {
        id: 'ITM-1',
        name: 'Jute Bag',
        capacity: 50,
        unit: 'Piece',
        policy: 'FIFO',
        cost: '50.00',
        retailPrice: '85.00',
        wholesalePrice: '80.00',
        active: true,
      },
    ];
    ws.docs = [
      {
        id: `BPUR-${bilalEpoch36}-B1L4`,
        kind: 'Purchase',
        date: today,
        itemId: 'ITM-1',
        itemName: 'Jute Bag',
        partyId: bilal.id,
        party: bilal.name,
        qty: 200,
        rate: '50.00',
        total: '10000.00',
        payments: [
          {
            id: `PAY-${bilalEpoch36}-B1L4`,
            voucher: bilalVch,
            date: today,
            method: accountLabel,
            amount: '4000.00',
            ref: 'Bilal advance',
          },
        ],
      },
      {
        id: `BINV-${saleEpoch36}-SAL1`,
        invoice: `BINV-${saleEpoch36}-SAL1`,
        kind: 'Sale',
        date: today,
        itemId: 'ITM-1',
        itemName: 'Jute Bag',
        party: 'Walk-in Customer',
        walkIn: true,
        qty: 100,
        rate: '85.00',
        total: '8500.00',
        invoiceNet: '8500.00',
        cogs: '5000.00',
        payments: [
          {
            id: `PAY-${saleEpoch36}-SAL1`,
            voucher: saleRct,
            date: today,
            method: accountLabel,
            amount: '8500.00',
            ref: '',
          },
        ],
      },
    ];
    ws.trips = [
      {
        id: 'TRP-00001',
        date: today,
        truck: 'LES-100',
        from: 'Okara',
        to: 'Lahore',
        status: 'At Store',
        goods: [
          {
            id: 'TRP-00001-GOODS-0',
            supplierId: ahmed.id,
            supplier: ahmed.name,
            commodity: 'Potato',
            entryUnit: 'KG',
            kgPerUnit: 1,
            entryQty: 1000,
            entryRate: '50.00',
            weightKg: '1000.00',
            purchaseAmount: '50000.00',
            payments: [
              {
                id: `PAY-${ahmedEpoch36}-AHM1`,
                voucher: ahmedVch,
                date: today,
                method: accountLabel,
                amount: '26000.00',
                ref: 'Ahmed trip payment',
              },
            ],
          },
        ],
        expenses: [],
        sales: [],
      },
    ];
    ws.businessExpenses = [
      {
        id: expId,
        date: today,
        category: 'Office Rent',
        amount: '35000.00',
        method: accountLabel,
        narration: 'Rent',
      },
    ];
    saveWorkspace(ws);

    const state = loadWorkspace();
    const stmt = buildCashAccountStatement(liquidityKey(accountLabel), state, {
      from: '',
      to: today,
    });
    expect(stmt.closing).toBe('443500.00');
    expect(stmt.rows.map((r) => r.ref)).toEqual([
      `OPEN-${acc.id}`,
      bilalVch,
      ahmedVch,
      saleRct,
      expId,
    ]);
    expect(stmt.rows.map((r) => r.running)).toEqual([
      '500000.00',
      '496000.00',
      '470000.00',
      '478500.00',
      '443500.00',
    ]);
  });
});
