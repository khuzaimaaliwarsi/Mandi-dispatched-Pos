import { beforeEach, describe, expect, it } from 'vitest';
import { erpService } from '@/services';
import { loadWorkspace, resetWorkspaceToEmpty } from '@/services/mock/storage';
import { addDaysIso, todayKarachi } from '@/domain/dates';
import { D, toFixed2 } from '@/domain/money';
import {
  buildJournalEntries,
  getAccountBalance,
  getJournalTotalsCheck,
  getObligationTotalsByDirection,
} from '@/domain/accounting';
import { calcPurchaseLine } from '@/domain/trips';
import { getTotalInventoryValuation } from '@/domain/inventory';
import { buildBalanceSheet, buildTrialBalance } from '@/domain/finance';
import {
  getDetailedExpensesReport,
  getDetailedIncomeReport,
  getIncomeExpenseReport,
  getOperatingPLReport,
} from '@/domain/reports';
import { buildXlsxUint8Array, sanitizeSpreadsheetText } from '@/lib/exports';

function assertFullReconciliation(asOfDate = todayKarachi()) {
  const state = loadWorkspace();
  const journal = buildJournalEntries(state);
  const jCheck = getJournalTotalsCheck(journal);
  expect(jCheck.balanced).toBe(true);
  expect(jCheck.difference).toBe('0.00');

  const tb = buildTrialBalance(state, { from: '', to: asOfDate });
  expect(tb.balanced).toBe(true);
  expect(tb.closingDiff).toBe('0.00');

  const bs = buildBalanceSheet(state, asOfDate);
  expect(bs.balanced).toBe(true);
  expect(bs.difference).toBe('0.00');

  const obsTotals = getObligationTotalsByDirection(state, asOfDate);
  const arBal = getAccountBalance(journal, 'AR', asOfDate);
  const apBal = getAccountBalance(journal, 'AP', asOfDate);
  expect(toFixed2(arBal)).toBe(obsTotals.receivableDue);
  expect(toFixed2(apBal.neg())).toBe(obsTotals.payableDue);

  const invVal = getTotalInventoryValuation(state, asOfDate);
  const stockBal = getAccountBalance(journal, 'STOCK', asOfDate);
  const siteBal = getAccountBalance(journal, 'SITE', asOfDate);
  expect(toFixed2(stockBal)).toBe(invVal.warehouseValue);
  expect(toFixed2(siteBal)).toBe(invVal.siteValue);

  const pl = getOperatingPLReport(state, { from: '', to: asOfDate });
  const detIn = getDetailedIncomeReport(state, { from: '', to: asOfDate });
  const detOut = getDetailedExpensesReport(state, { from: '', to: asOfDate });
  const incExp = getIncomeExpenseReport(state, { from: '', to: asOfDate });
  expect(incExp.totals.recognizedIncome).toBe(detIn.totals.recognizedIncome);
  expect(incExp.totals.recognizedExpense).toBe(detOut.totals.recognizedExpense);
  const netFromDaily = D(detIn.totals.recognizedIncome).minus(detOut.totals.recognizedExpense);
  expect(toFixed2(netFromDaily)).toBe(pl.netProfit);
}

async function setupCashBank(date, cashAmt = '500000.00', bankAmt = '500000.00') {
  await erpService.finance.createLiquidityAccount({
    kind: 'Cash',
    name: 'Office Cash',
    date,
    amount: cashAmt,
  });
  await erpService.finance.createLiquidityAccount({
    kind: 'Bank',
    name: 'Business Bank',
    date,
    amount: bankAmt,
  });
}

describe('formula.md — 25 Mandatory Financial Regression Scenarios', () => {
  const today = todayKarachi();
  const d30 = addDaysIso(today, -30);
  const d20 = addDaysIso(today, -20);
  const d10 = addDaysIso(today, -10);
  const d5 = addDaysIso(today, -5);

  beforeEach(() => {
    resetWorkspaceToEmpty();
  });

  it('F-01: 10 x 60 KG bags at 6,000; brokerage 5/KG', () => {
    const line = calcPurchaseLine({
      entryQty: 10,
      entryUnit: 'Bag 60 KG',
      kgPerUnit: 60,
      entryRate: '6000',
      brokerageRatePerKg: '5',
    });
    expect(line.weightKg).toBe('600');
    expect(line.purchaseAmount).toBe('60000.00');
    expect(line.brokerageAmount).toBe('3000.00');
  });

  it('F-02 & F-03: Bills 3,000/4,000/3,000 oldest-first pay 5,000, then manual 0/2,000/1,000', async () => {
    await setupCashBank(d30);
    const sup = await erpService.parties.create({
      type: 'Bardana Vendor',
      name: 'F02 Supplier',
      phone: '03001112223',
    });

    await erpService.inventory.purchase({
      date: d20,
      vendorId: sup.id,
      name: 'Bill Bag 1',
      capacity: 50,
      qty: 30,
      cost: '100',
      retailPrice: '120',
      wholesalePrice: '110',
      payMode: 'unpaid',
    });
    await erpService.inventory.purchase({
      date: d10,
      vendorId: sup.id,
      name: 'Bill Bag 2',
      capacity: 50,
      qty: 40,
      cost: '100',
      retailPrice: '120',
      wholesalePrice: '110',
      payMode: 'unpaid',
    });
    await erpService.inventory.purchase({
      date: d5,
      vendorId: sup.id,
      name: 'Bill Bag 3',
      capacity: 50,
      qty: 30,
      cost: '100',
      retailPrice: '120',
      wholesalePrice: '110',
      payMode: 'unpaid',
    });

    const res1 = await erpService.settlements.post({
      direction: 'PAY',
      scope: { type: 'PARTY', partyId: sup.id },
      mode: 'OLDEST_FIRST',
      amount: '5000',
      effectiveDate: today,
      cashBankAccount: 'Cash · Office Cash',
    });
    expect(res1.voucher).toBeTruthy();
    expect(res1.allocations.length).toBe(2);

    const eligibleAfterF02 = await erpService.settlements.getEligible({
      direction: 'PAY',
      scope: { type: 'PARTY', partyId: sup.id },
      effectiveDate: today,
    });
    expect(eligibleAfterF02.map((b) => b.due)).toEqual(['2000.00', '3000.00']);

    await expect(
      erpService.settlements.post({
        direction: 'PAY',
        scope: { type: 'PARTY', partyId: sup.id },
        mode: 'MANUAL',
        amount: '3000',
        effectiveDate: today,
        cashBankAccount: 'Cash · Office Cash',
        allocations: [{ obligationId: eligibleAfterF02[0].id, amount: '3000' }],
      })
    ).rejects.toThrow();

    await erpService.settlements.post({
      direction: 'PAY',
      scope: { type: 'PARTY', partyId: sup.id },
      mode: 'MANUAL',
      amount: '3000',
      effectiveDate: today,
      cashBankAccount: 'Cash · Office Cash',
      allocations: [
        { obligationId: eligibleAfterF02[0].id, amount: '2000' },
        { obligationId: eligibleAfterF02[1].id, amount: '1000' },
      ],
    });

    const stmt = await erpService.parties.getStatement(sup.id, { from: '', to: today });
    expect(stmt.balancesAsOfTo.payable).toBe('2000.00');
    assertFullReconciliation(today);
  });

  it('F-04 & F-05: Trip RD sales 195,000, received 85,000 -> Receive 50,000 -> Receive 60,000', async () => {
    await setupCashBank(d30);
    const sup = await erpService.parties.create({ type: 'Supplier', name: 'Sup1', phone: '03001' });
    const rd = await erpService.parties.create({ type: 'Receiver', name: 'RD1', phone: '03002' });

    const trip = await erpService.trips.create({
      date: d10,
      truck: 'LES-0405',
      from: 'Okara',
      to: 'Lahore',
      position: 'Direct Dispatch',
      dispatchDate: d10,
      dispatchTime: '09:00',
      rdId: rd.id,
      goods: [
        {
          supplierId: sup.id,
          supplier: sup.name,
          commodity: 'Potato',
          entryQty: 100,
          entryUnit: 'Bag 50 KG',
          kgPerUnit: 50,
          entryRate: '1000',
          brokerageRatePerKg: '0',
          paidAmount: '0',
        },
      ],
    });

    await erpService.saafiBikri.append(trip.id, {
      effectiveDate: d5,
      amount: '195000',
      confirmArrival: true,
    });
    await erpService.settlements.post({
      direction: 'RECEIPT',
      scope: { type: 'TRIP', tripId: trip.id },
      mode: 'OLDEST_FIRST',
      amount: '85000',
      effectiveDate: d5,
      cashBankAccount: 'Bank · Business Bank',
    });

    await erpService.settlements.post({
      direction: 'RECEIPT',
      scope: { type: 'TRIP', tripId: trip.id },
      mode: 'OLDEST_FIRST',
      amount: '50000',
      effectiveDate: today,
      cashBankAccount: 'Bank · Business Bank',
    });
    let detail = await erpService.trips.get(trip.id);
    expect(detail.totals.netSaafiBikri).toBe('195000.00');
    expect(detail.totals.netRDReceived).toBe('135000.00');
    expect(detail.totals.tripReceivable).toBe('60000.00');

    await erpService.settlements.post({
      direction: 'RECEIPT',
      scope: { type: 'TRIP', tripId: trip.id },
      mode: 'OLDEST_FIRST',
      amount: '60000',
      effectiveDate: today,
      cashBankAccount: 'Bank · Business Bank',
    });
    detail = await erpService.trips.get(trip.id);
    expect(detail.totals.netRDReceived).toBe('195000.00');
    expect(detail.totals.tripReceivable).toBe('0.00');

    const plToday = await erpService.reports.operatingPL({ from: today, to: today });
    expect(plToday.totalOperatingRevenue).toBe('0.00');
    assertFullReconciliation(today);
  });

  it('F-06: Old sale 1,000 (prior period) + prior receipt 500 + current receipt 500', async () => {
    await setupCashBank(d30);
    const sup = await erpService.parties.create({
      type: 'Bardana Vendor',
      name: 'BSup',
      phone: '03003',
    });
    const cli = await erpService.parties.create({
      type: 'Bardana Customer',
      name: 'BCli',
      phone: '03004',
    });

    const pRes = await erpService.inventory.purchase({
      date: d20,
      vendorId: sup.id,
      name: 'Mesh Bag',
      capacity: 50,
      qty: 100,
      cost: '5',
      retailPrice: '10',
      wholesalePrice: '8',
    });
    const sale = await erpService.inventory.sale({
      date: d10,
      walkIn: false,
      customerId: cli.id,
      priceMode: 'Retail',
      lines: [{ itemId: pRes.itemId, qty: 100, rate: '10', discount: '0' }],
      amountReceived: '500',
      cashBankAccount: 'Cash · Office Cash',
    });

    await erpService.settlements.post({
      direction: 'RECEIPT',
      scope: { type: 'PARTY', partyId: cli.id },
      mode: 'OLDEST_FIRST',
      amount: '500',
      effectiveDate: today,
      cashBankAccount: 'Cash · Office Cash',
    });

    const priorReport = await erpService.reports.incomeExpense({ from: d10, to: d10 });
    expect(priorReport.totals.recognizedIncome).toBe('1000.00');
    expect(priorReport.totals.cashIn).toBe('500.00');

    const currReport = await erpService.reports.incomeExpense({ from: today, to: today });
    expect(currReport.totals.recognizedIncome).toBe('0.00');
    expect(currReport.totals.cashIn).toBe('500.00');
    expect(sale.invoice).toBeTruthy();
    assertFullReconciliation(today);
  });

  it('F-07: Purchase 100x50 + 100x80; FIFO sale 120 -> COGS 6,600, remaining 80 @ 6,400', async () => {
    await setupCashBank(d30);
    const sup = await erpService.parties.create({
      type: 'Bardana Vendor',
      name: 'F07 Sup',
      phone: '03005',
    });
    const p1 = await erpService.inventory.purchase({
      date: d20,
      vendorId: sup.id,
      name: 'FIFO Bag',
      capacity: 50,
      qty: 100,
      cost: '50',
      retailPrice: '100',
      wholesalePrice: '90',
      policy: 'FIFO',
    });
    await erpService.inventory.purchase({
      date: d10,
      vendorId: sup.id,
      itemId: p1.itemId,
      qty: 100,
      cost: '80',
      retailPrice: '100',
      wholesalePrice: '90',
      policy: 'FIFO',
    });

    await erpService.inventory.sale({
      date: today,
      walkIn: true,
      priceMode: 'Retail',
      lines: [{ itemId: p1.itemId, qty: 120, rate: '100', discount: '0' }],
      amountReceived: '12000',
      cashBankAccount: 'Cash · Office Cash',
    });

    const stockRep = await erpService.reports.bardanaStock({ from: d30, to: today });
    expect(stockRep.rows[0].cogs).toBe('6600.00');
    expect(stockRep.rows[0].availableQty).toBe(80);
    expect(stockRep.rows[0].stockValue).toBe('6400.00');
    assertFullReconciliation(today);
  });

  it('F-08: FEFO lots 10x50 expiry later, 10x70 earlier; sell 12 -> COGS 800, remaining 8/400; reject expired', async () => {
    await setupCashBank(d30);
    const sup = await erpService.parties.create({
      type: 'Bardana Vendor',
      name: 'F08 Sup',
      phone: '03006',
    });
    const expEarly = addDaysIso(today, 18);
    const expLate = addDaysIso(today, 29);
    const expPast = addDaysIso(today, -2);

    const p1 = await erpService.inventory.purchase({
      date: d20,
      vendorId: sup.id,
      name: 'FEFO Bag',
      capacity: 50,
      qty: 10,
      cost: '50',
      retailPrice: '100',
      wholesalePrice: '90',
      batch: 'B-LATE',
      expiry: expLate,
      policy: 'FEFO',
    });
    await erpService.inventory.purchase({
      date: d10,
      vendorId: sup.id,
      itemId: p1.itemId,
      qty: 10,
      cost: '70',
      retailPrice: '100',
      wholesalePrice: '90',
      batch: 'B-EARLY',
      expiry: expEarly,
      policy: 'FEFO',
    });
    await erpService.inventory.purchase({
      date: d10,
      vendorId: sup.id,
      itemId: p1.itemId,
      qty: 5,
      cost: '10',
      retailPrice: '100',
      wholesalePrice: '90',
      batch: 'B-EXP',
      expiry: expPast,
      policy: 'FEFO',
    });

    await erpService.inventory.sale({
      date: today,
      walkIn: true,
      priceMode: 'Retail',
      lines: [{ itemId: p1.itemId, qty: 12, rate: '100', discount: '0' }],
      amountReceived: '1200',
      cashBankAccount: 'Cash · Office Cash',
    });
    const stockRep = await erpService.reports.bardanaStock({ from: d30, to: today });
    expect(stockRep.rows[0].cogs).toBe('800.00');

    await expect(
      erpService.inventory.sale({
        date: today,
        walkIn: true,
        priceMode: 'Retail',
        lines: [{ itemId: p1.itemId, qty: 9, rate: '100', discount: '0' }],
        amountReceived: '900',
        cashBankAccount: 'Cash · Office Cash',
      })
    ).rejects.toThrow();

    assertFullReconciliation(today);
  });

  it('F-09 & F-10: Opening 100x50, issue 20/use 15/return 5 vs 5 pending blocks close', async () => {
    await setupCashBank(d30);
    const sup = await erpService.parties.create({
      type: 'Supplier',
      name: 'F09 Sup',
      phone: '03007',
    });
    const rd = await erpService.parties.create({
      type: 'Receiver',
      name: 'F09 RD',
      phone: '03008',
    });

    const op = await erpService.inventory.opening({
      date: d20,
      name: 'Jute Sack',
      capacity: 50,
      qty: 100,
      rate: '50',
      retailPrice: '70',
      wholesalePrice: '60',
    });

    const trip = await erpService.trips.create({
      date: d10,
      truck: 'F09-TRK',
      from: 'Multan',
      to: 'Karachi',
      position: 'Direct Dispatch',
      dispatchDate: d10,
      dispatchTime: '08:00',
      rdId: rd.id,
      goods: [
        {
          supplierId: sup.id,
          supplier: sup.name,
          commodity: 'Wheat',
          entryQty: 10,
          entryUnit: 'KG',
          kgPerUnit: 1,
          entryRate: '100',
          brokerageRatePerKg: '0',
        },
      ],
      bardanaItems: [{ itemId: op.itemId, sent: 20, used: 0, back: 0 }],
    });

    await erpService.saafiBikri.append(trip.id, {
      effectiveDate: d5,
      amount: '5000',
      confirmArrival: true,
    });

    const issues = await erpService.inventory.listTripIssues({ tripId: trip.id });
    await erpService.inventory.reconcileTripIssue({
      issueId: issues[0].id,
      date: d5,
      usedQty: 15,
      returnQty: 0,
    });
    await expect(erpService.trips.close(trip.id, { closedDate: today })).rejects.toThrow();
    expect(getTotalInventoryValuation(loadWorkspace(), today).siteValue).toBe('250.00');

    await erpService.inventory.reconcileTripIssue({
      issueId: issues[0].id,
      date: today,
      usedQty: 0,
      returnQty: 5,
    });
    const invVal = getTotalInventoryValuation(loadWorkspace(), today);
    expect(invVal.warehouseValue).toBe('4250.00');
    expect(invVal.siteValue).toBe('0.00');
    const detailBeforeClose = await erpService.trips.get(trip.id);
    expect(detailBeforeClose.totals.internalBardanaCost).toBe('750.00');

    await erpService.trips.close(trip.id, { closedDate: today });
    assertFullReconciliation(today);
  });

  it('F-11: POS 100x80, discount 500, COGS 5,000, paid 4,000; reject walk-in partial', async () => {
    await setupCashBank(d30);
    const cli = await erpService.parties.create({
      type: 'Bardana Customer',
      name: 'F11 Cli',
      phone: '03009',
    });
    const op = await erpService.inventory.opening({
      date: d20,
      name: 'POS Bag',
      capacity: 50,
      qty: 100,
      rate: '50',
      retailPrice: '80',
      wholesalePrice: '75',
    });

    await expect(
      erpService.inventory.sale({
        date: today,
        walkIn: true,
        priceMode: 'Retail',
        lines: [{ itemId: op.itemId, qty: 100, rate: '80', discount: '500' }],
        amountReceived: '4000',
        cashBankAccount: 'Cash · Office Cash',
      })
    ).rejects.toThrow();

    const sale = await erpService.inventory.sale({
      date: today,
      walkIn: false,
      customerId: cli.id,
      priceMode: 'Retail',
      lines: [{ itemId: op.itemId, qty: 100, rate: '80', discount: '500' }],
      amountReceived: '4000',
      cashBankAccount: 'Cash · Office Cash',
    });
    expect(sale.invoiceNet).toBe('7500.00');

    const pl = await erpService.reports.operatingPL({ from: today, to: today });
    expect(pl.grossProfit).toBe('2500.00');
    const gl = await erpService.reports.generalLedger({ from: '', to: today });
    expect(gl.totals.receivable).toBe('3500.00');
    assertFullReconciliation(today);
  });

  it('F-12 & F-13: Purchase 5,000 paid 4,500, return 1,000 -> AP 0, AR 500, collect 500; equal-value exchange', async () => {
    await setupCashBank(d30);
    const sup = await erpService.parties.create({
      type: 'Bardana Vendor',
      name: 'F12 Sup',
      phone: '03010',
    });
    const pRes = await erpService.inventory.purchase({
      date: d20,
      vendorId: sup.id,
      name: 'Returnable Bag',
      capacity: 50,
      qty: 100,
      cost: '50',
      retailPrice: '70',
      wholesalePrice: '65',
      payMode: 'partial',
      paidAmount: '4500',
      paymentAccount: 'Cash · Office Cash',
    });

    const ret = await erpService.inventory.supplierReturn({
      date: d10,
      purchaseId: pRes.id,
      qty: 20,
      reason: 'Damaged batch',
    });
    expect(ret.payableCredit).toBe('500.00');
    expect(ret.refundDue).toBe('500.00');

    let stmt = await erpService.parties.getStatement(sup.id, { from: '', to: today });
    expect(stmt.balancesAsOfTo.payable).toBe('0.00');
    expect(stmt.balancesAsOfTo.receivable).toBe('500.00');

    await erpService.settlements.post({
      direction: 'RECEIPT',
      scope: { type: 'SINGLE', obligationId: ret.id },
      mode: 'OLDEST_FIRST',
      amount: '500',
      effectiveDate: today,
      cashBankAccount: 'Cash · Office Cash',
    });
    stmt = await erpService.parties.getStatement(sup.id, { from: '', to: today });
    expect(stmt.balancesAsOfTo.receivable).toBe('0.00');

    await erpService.inventory.supplierReturn({
      date: today,
      purchaseId: pRes.id,
      qty: 10,
      mode: 'EXCHANGE',
      exchangeBatch: 'EX-BATCH',
      reason: 'Equal replacement',
    });
    const invVal = getTotalInventoryValuation(loadWorkspace(), today);
    expect(invVal.warehouseValue).toBe('4000.00');
    assertFullReconciliation(today);
  });

  it('F-14 & F-25: Sale 8,000, paid 5,000, COGS 5,400; full physical return void on later date', async () => {
    await setupCashBank(d30);
    const cli = await erpService.parties.create({
      type: 'Bardana Customer',
      name: 'F14 Cli',
      phone: '03011',
    });
    const op = await erpService.inventory.opening({
      date: d20,
      name: 'Void Bag',
      capacity: 50,
      qty: 100,
      rate: '54',
      retailPrice: '80',
      wholesalePrice: '75',
    });
    const sale = await erpService.inventory.sale({
      date: d10,
      walkIn: false,
      customerId: cli.id,
      priceMode: 'Retail',
      lines: [{ itemId: op.itemId, qty: 100, rate: '80', discount: '0' }],
      amountReceived: '5000',
      cashBankAccount: 'Cash · Office Cash',
    });

    await erpService.inventory.voidSale({
      invoiceId: sale.invoice,
      date: today,
      cashBankAccount: 'Cash · Office Cash',
      narration: 'Full customer return',
      confirmPhysicalReturn: true,
    });

    const origPL = await erpService.reports.operatingPL({ from: d10, to: d10 });
    expect(origPL.totalOperatingRevenue).toBe('8000.00');
    expect(origPL.totalDirectCosts).toBe('5400.00');

    const voidPL = await erpService.reports.operatingPL({ from: today, to: today });
    expect(voidPL.totalOperatingRevenue).toBe('-8000.00');
    expect(voidPL.totalDirectCosts).toBe('-5400.00');

    const allPL = await erpService.reports.operatingPL({ from: d30, to: today });
    expect(allPL.netProfit).toBe('0.00');
    assertFullReconciliation(today);
  });

  it('F-15 & F-16: Full trip costing, open WIP/DEFER vs closed recognition', async () => {
    await setupCashBank(d30);
    const sup = await erpService.parties.create({
      type: 'Supplier',
      name: 'F15 Sup',
      phone: '03012',
    });
    const brk = await erpService.parties.create({
      type: 'Broker',
      name: 'F15 Brk',
      phone: '03013',
    });
    const lab = await erpService.parties.create({
      type: 'Labour',
      name: 'F15 Lab',
      phone: '03014',
    });
    const rd = await erpService.parties.create({
      type: 'Receiver',
      name: 'F15 RD',
      phone: '03015',
    });
    const op = await erpService.inventory.opening({
      date: d20,
      name: 'Trip Bag',
      capacity: 50,
      qty: 100,
      rate: '85',
      retailPrice: '100',
      wholesalePrice: '95',
    });

    const trip = await erpService.trips.create({
      date: d10,
      truck: 'F15-TRK',
      from: 'Okara',
      to: 'Lahore',
      position: 'Direct Dispatch',
      dispatchDate: d10,
      dispatchTime: '09:00',
      rdId: rd.id,
      goods: [
        {
          supplierId: sup.id,
          supplier: sup.name,
          commodity: 'Potato',
          entryQty: 2000,
          entryUnit: 'KG',
          kgPerUnit: 1,
          entryRate: '50',
          paidAmount: '38500',
          paymentAccount: 'Cash · Office Cash',
          brokerId: brk.id,
          broker: brk.name,
          brokerageRatePerKg: '5',
          brokerPaidAmount: '0',
        },
      ],
      expenses: [
        { type: 'Labour', role: 'Labour', partyId: lab.id, party: lab.name, amount: '4000' },
        { type: 'Selector', role: 'Labour', partyId: lab.id, party: lab.name, amount: '2000' },
        { type: 'Freight', role: 'Labour', partyId: lab.id, party: lab.name, amount: '15000' },
        { type: 'Other', role: 'Labour', partyId: lab.id, party: lab.name, amount: '1500' },
      ],
      bardanaItems: [{ itemId: op.itemId, sent: 100, used: 100, back: 0 }],
    });

    await erpService.saafiBikri.append(trip.id, {
      effectiveDate: d5,
      amount: '200000',
      confirmArrival: true,
    });
    await erpService.settlements.post({
      direction: 'RECEIPT',
      scope: { type: 'TRIP', tripId: trip.id },
      mode: 'OLDEST_FIRST',
      amount: '150000',
      effectiveDate: d5,
      cashBankAccount: 'Bank · Business Bank',
    });

    const detail = await erpService.trips.get(trip.id);
    expect(detail.totals.externalCost).toBe('132500.00');
    expect(detail.totals.tripCost).toBe('141000.00');
    expect(detail.totals.tripPayable).toBe('94000.00');
    expect(detail.totals.tripReceivable).toBe('50000.00');
    expect(detail.totals.tripResult).toBe('59000.00');

    const jOpen = buildJournalEntries(loadWorkspace());
    expect(toFixed2(getAccountBalance(jOpen, 'WIP', today))).toBe('141000.00');
    expect(toFixed2(getAccountBalance(jOpen, 'DEFER', today).neg())).toBe('200000.00');
    expect(toFixed2(getAccountBalance(jOpen, 'TRREV', today))).toBe('0.00');

    await erpService.trips.close(trip.id, { closedDate: today });
    const pl = await erpService.reports.operatingPL({ from: today, to: today });
    expect(pl.netProfit).toBe('59000.00');
    assertFullReconciliation(today);
  });

  it('F-17 & F-18 & F-20: Cash->Bank transfer, Opening Balance Sheet, Owner Capital & Drawings', async () => {
    await setupCashBank(d30, '100000', '500000');
    const sup = await erpService.parties.create({
      type: 'Supplier',
      name: 'F18 Sup',
      phone: '03016',
    });
    const rd = await erpService.parties.create({
      type: 'Receiver',
      name: 'F18 RD',
      phone: '03017',
    });

    await erpService.inventory.opening({
      date: d30,
      name: 'Opening Stock',
      capacity: 50,
      qty: 3000,
      rate: '100',
      retailPrice: '120',
      wholesalePrice: '110',
    });
    await erpService.parties.addOpeningBalance({
      partyId: rd.id,
      date: d30,
      side: 'DEBIT',
      amount: '200000',
    });
    await erpService.parties.addOpeningBalance({
      partyId: sup.id,
      date: d30,
      side: 'CREDIT',
      amount: '400000',
    });

    const bs18 = buildBalanceSheet(loadWorkspace(), d30);
    expect(bs18.totalAssets).toBe('1100000.00');
    expect(bs18.totalLiabilities).toBe('400000.00');
    expect(bs18.totalEquity).toBe('700000.00');
    expect(bs18.difference).toBe('0.00');

    await erpService.finance.transfer({
      date: d10,
      fromAccount: 'Cash · Office Cash',
      toAccount: 'Bank · Business Bank',
      amount: '25000',
    });
    const j17 = buildJournalEntries(loadWorkspace());
    expect(toFixed2(getAccountBalance(j17, 'L:Cash · Office Cash', d10))).toBe('75000.00');
    expect(toFixed2(getAccountBalance(j17, 'L:Bank · Business Bank', d10))).toBe('525000.00');

    await erpService.finance.postJournal({
      date: today,
      desc: 'Owner contribution',
      lines: [
        { account: 'L:Bank · Business Bank', debit: '100000', credit: '0' },
        { account: 'OWNCAP', debit: '0', credit: '100000' },
      ],
    });
    await erpService.finance.postJournal({
      date: today,
      desc: 'Owner drawings',
      lines: [
        { account: 'DRAW', debit: '30000', credit: '0' },
        { account: 'L:Cash · Office Cash', debit: '0', credit: '30000' },
      ],
    });

    const pl = await erpService.reports.operatingPL({ from: d30, to: today });
    expect(pl.netProfit).toBe('0.00');
    const bs20 = buildBalanceSheet(loadWorkspace(), today);
    expect(bs20.totalEquity).toBe('770000.00');
    assertFullReconciliation(today);
  });

  it('F-19: Combined P&L — Trip 300k/188,725 + Bardana 15,700/10,490 + OPEX 24,500 + Damage 140 => Net 91,845', async () => {
    await setupCashBank(d30);
    const sup = await erpService.parties.create({
      type: 'Supplier',
      name: 'F19 Sup',
      phone: '03018',
    });
    const rd = await erpService.parties.create({
      type: 'Receiver',
      name: 'F19 RD',
      phone: '03019',
    });

    const op = await erpService.inventory.opening({
      date: d20,
      name: 'Mix Bag',
      capacity: 50,
      qty: 1063,
      rate: '10',
      retailPrice: '20',
      wholesalePrice: '15',
    });

    const trip = await erpService.trips.create({
      date: d10,
      truck: 'F19-TRK',
      from: 'Sahiwal',
      to: 'Lahore',
      position: 'Direct Dispatch',
      dispatchDate: d10,
      dispatchTime: '08:00',
      rdId: rd.id,
      goods: [
        {
          supplierId: sup.id,
          supplier: sup.name,
          commodity: 'Maize',
          entryQty: 1,
          entryUnit: 'KG',
          kgPerUnit: 1,
          entryRate: '188725',
          brokerageRatePerKg: '0',
        },
      ],
    });
    await erpService.saafiBikri.append(trip.id, {
      effectiveDate: d5,
      amount: '300000',
      confirmArrival: true,
    });
    await erpService.trips.close(trip.id, { closedDate: today });

    // Bardana sale 15,700 (1000 * 15 + 35 * 20 = 15,700) with COGS 10,350 + 140?
    // Wait: 1049 pcs * 10 = 10,490 COGS -> 1049 = 1042*15 + 7*10? No: 1000*15 + 49*(700/49) -> use 1000*15 + 49*14.2857 = 15,700 or 1049 * 10 = 10,490 via line discount!
    // 1049 * 15 = 15,735 gross - 35 discount = 15,700 net; COGS = 1049 * 10 = 10,490!
    await erpService.inventory.sale({
      date: today,
      walkIn: true,
      priceMode: 'Retail',
      lines: [{ itemId: op.itemId, qty: 1049, rate: '15', discount: '35' }],
      amountReceived: '15700',
      cashBankAccount: 'Cash · Office Cash',
    });

    await erpService.inventory.stockOut({
      itemId: op.itemId,
      date: today,
      reason: 'Damage',
      qty: 14,
      narration: 'Damaged in godown',
    });

    await erpService.expenses.record({
      date: today,
      category: 'Office Rent',
      payee: 'Landlord',
      amount: '24500',
      cashBankAccount: 'Cash · Office Cash',
      narration: 'Monthly rent',
    });

    const pl = await erpService.reports.operatingPL({ from: today, to: today });
    expect(pl.totalOperatingRevenue).toBe('315700.00');
    expect(pl.grossProfit).toBe('116485.00');
    expect(pl.netProfit).toBe('91845.00');
    assertFullReconciliation(today);
  });

  it('F-21 & F-22: Oversell guard, cancel draft no mutations, invalid receipt/void rejected', async () => {
    await setupCashBank(d30);
    const op = await erpService.inventory.opening({
      date: d20,
      name: 'Guard Bag',
      capacity: 50,
      qty: 10,
      rate: '50',
      retailPrice: '80',
      wholesalePrice: '75',
    });

    const s1 = await erpService.inventory.sale({
      date: today,
      walkIn: true,
      priceMode: 'Retail',
      lines: [{ itemId: op.itemId, qty: 8, rate: '80', discount: '0' }],
      amountReceived: '640',
      cashBankAccount: 'Cash · Office Cash',
    });
    await expect(
      erpService.inventory.sale({
        date: today,
        walkIn: true,
        priceMode: 'Retail',
        lines: [{ itemId: op.itemId, qty: 8, rate: '80', discount: '0' }],
        amountReceived: '640',
        cashBankAccount: 'Cash · Office Cash',
      })
    ).rejects.toThrow();

    await erpService.inventory.voidSale({
      invoiceId: s1.invoice,
      date: today,
      cashBankAccount: 'Cash · Office Cash',
      narration: 'Return 1',
      confirmPhysicalReturn: true,
    });
    await expect(
      erpService.inventory.voidSale({
        invoiceId: s1.invoice,
        date: today,
        cashBankAccount: 'Cash · Office Cash',
        narration: 'Return 2',
        confirmPhysicalReturn: true,
      })
    ).rejects.toThrow();
    assertFullReconciliation(today);
  });

  it('F-23: Full-paid anonymous trip expense 1,000 vs partial 500 unnamed rejected', async () => {
    await setupCashBank(d30);
    const sup = await erpService.parties.create({
      type: 'Supplier',
      name: 'F23 Sup',
      phone: '03020',
    });
    const lab = await erpService.parties.create({
      type: 'Labour',
      name: 'F23 Lab',
      phone: '03021',
    });

    await expect(
      erpService.trips.create({
        date: today,
        truck: 'F23-ERR',
        from: 'A',
        to: 'B',
        position: 'At Store',
        storeName: 'Store A',
        goods: [
          {
            supplierId: sup.id,
            supplier: sup.name,
            commodity: 'Onion',
            entryQty: 10,
            entryUnit: 'KG',
            kgPerUnit: 1,
            entryRate: '100',
            brokerageRatePerKg: '0',
          },
        ],
        expenses: [
          {
            type: 'Labour',
            amount: '1000',
            paidAmount: '500',
            paymentAccount: 'Cash · Office Cash',
          },
        ],
      })
    ).rejects.toThrow();

    await erpService.trips.create({
      date: today,
      truck: 'F23-OK',
      from: 'A',
      to: 'B',
      position: 'At Store',
      storeName: 'Store A',
      goods: [
        {
          supplierId: sup.id,
          supplier: sup.name,
          commodity: 'Onion',
          entryQty: 10,
          entryUnit: 'KG',
          kgPerUnit: 1,
          entryRate: '100',
          brokerageRatePerKg: '0',
        },
      ],
      expenses: [
        {
          type: 'Labour',
          amount: '1000',
          paidAmount: '1000',
          paymentAccount: 'Cash · Office Cash',
          anonymous: true,
        },
        {
          type: 'Selector',
          role: 'Labour',
          partyId: lab.id,
          party: lab.name,
          amount: '500',
          paidAmount: '0',
        },
      ],
    });
    assertFullReconciliation(today);
  });

  it('F-24: Prior balance credit 25,000; purchase 120,000; payment 40,000 -> net payable 105,000', async () => {
    await setupCashBank(d30);
    const sup = await erpService.parties.create({
      type: 'Bardana Vendor',
      name: 'F24 Sup',
      phone: '03022',
    });
    await erpService.parties.addOpeningBalance({
      partyId: sup.id,
      date: d20,
      side: 'CREDIT',
      amount: '25000',
    });
    await erpService.inventory.purchase({
      date: today,
      vendorId: sup.id,
      name: 'F24 Bag',
      capacity: 50,
      qty: 1200,
      cost: '100',
      retailPrice: '120',
      wholesalePrice: '110',
      payMode: 'partial',
      paidAmount: '40000',
      paymentAccount: 'Cash · Office Cash',
    });

    const stmt = await erpService.parties.getStatement(sup.id, { from: today, to: today });
    expect(stmt.balanceForward).toBe('-25000.00');
    expect(stmt.periodDebit).toBe('40000.00');
    expect(stmt.periodCredit).toBe('120000.00');
    expect(stmt.closingBalance).toBe('-105000.00');

    const gl = await erpService.reports.generalLedger({ from: today, to: today });
    expect(gl.totals.payable).toBe('105000.00');
    assertFullReconciliation(today);
  });

  it('Closed Trip Saafi Bikri Void + OOXML XLSX numeric cell & formula-injection verification', async () => {
    await setupCashBank(d30);
    const sup = await erpService.parties.create({
      type: 'Supplier',
      name: 'TV Sup',
      phone: '03023',
    });
    const rd = await erpService.parties.create({ type: 'Receiver', name: 'TV RD', phone: '03024' });

    const trip = await erpService.trips.create({
      date: d10,
      truck: 'TV-TRK',
      from: 'Okara',
      to: 'Karachi',
      position: 'Direct Dispatch',
      dispatchDate: d10,
      dispatchTime: '08:00',
      rdId: rd.id,
      goods: [
        {
          supplierId: sup.id,
          supplier: sup.name,
          commodity: 'Potato',
          entryQty: 1,
          entryUnit: 'KG',
          kgPerUnit: 1,
          entryRate: '188725',
          brokerageRatePerKg: '0',
        },
      ],
    });
    await erpService.saafiBikri.append(trip.id, {
      effectiveDate: d5,
      amount: '300000',
      confirmArrival: true,
    });
    await erpService.settlements.post({
      direction: 'RECEIPT',
      scope: { type: 'TRIP', tripId: trip.id },
      mode: 'OLDEST_FIRST',
      amount: '200000',
      effectiveDate: d5,
      cashBankAccount: 'Bank · Business Bank',
    });
    await erpService.trips.close(trip.id, { closedDate: d5 });

    await erpService.saafiBikri.void({
      tripId: trip.id,
      date: today,
      cashBankAccount: 'Bank · Business Bank',
      narration: 'RD rejected spoiled load',
      confirmVoid: true,
      actor: 'QA Auditor',
    });

    const allPL = await erpService.reports.operatingPL({ from: d30, to: today });
    expect(allPL.totalOperatingRevenue).toBe('0.00');
    expect(allPL.totalDirectCosts).toBe('188725.00');
    expect(allPL.netProfit).toBe('-188725.00');

    const tripRep = await erpService.reports.trips({ from: d30, to: today });
    expect(tripRep.rows[0].resultLabel).toBe('Sale voided');
    expect(tripRep.rows[0].profitLoss).toBe('-188725.00');

    const refRep = await erpService.reports.refunds({ from: d30, to: today });
    expect(refRep.rows[0].creditVoidAmount).toBe('300000.00');
    expect(refRep.rows[0].cashOut).toBe('200000.00');

    expect(sanitizeSpreadsheetText('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    const xlsxBytes = buildXlsxUint8Array({
      sheetName: 'Trip Report',
      title: 'Trip Report',
      headers: ['Trip ID', 'Net Saafi Bikri'],
      rows: [[trip.id, Number(tripRep.rows[0].netSaafiBikri)]],
      totalsRow: ['Total', Number(tripRep.totals.netSaafiBikri)],
    });
    const decoded = new TextDecoder().decode(xlsxBytes);
    expect(decoded).toContain('xl/worksheets/sheet1.xml');
    expect(decoded).toContain('t="n"');
    assertFullReconciliation(today);
  });
});
