import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  getDetailedExpensesReport,
  getDetailedIncomeReport,
  getIncomeExpenseReport,
  getTripReport,
} from '@/domain/reports';
import { ensureDisplayRefs, formatDisplayRef } from '@/domain/references';
import { buildPartyStatement } from '@/domain/parties';
import { renderReportPrintHtml } from '@/lib/reportPrint';
import { createEmptyWorkspace } from '@/mocks/demoData';
import { seedDemoWorkspaceInStorage } from '@/tests/fixtures/demoData';
import { WORKSPACE_STORAGE_KEY } from '@/services/mock/storage';
import App from '@/app/App';

describe('F19-H — Final Reporting Corrections', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('computes Trip Report Purchase Cost, Other Incl. Brokerage, Bardana, Total Cost, Saafi Bikri, and Profit accurately', () => {
    const state = {
      ...createEmptyWorkspace(),
      trips: [
        {
          id: 'TRP-00001',
          truck: 'LEA-1234',
          from: 'Multan',
          to: 'Lahore',
          date: '2026-12-03',
          dispatchDate: '2026-12-03',
          closedDate: '2026-12-03',
          status: 'Closed',
          rd: { id: 'PTY-RD-1', name: 'Lahore RD' },
          goods: [
            {
              id: 'TG-1',
              supplier: 'Farmer A',
              broker: 'Broker B',
              commodity: 'Mango',
              entryQty: 1000,
              kgPerUnit: 10,
              entryRate: 300, // 300,000
              brokerageRatePerKg: 0.7, // 10,000 kg * 0.7 = 7,000
              payments: [],
              bpay: [],
            },
          ],
          expenses: [
            {
              id: 'TE-1',
              category: 'Freight',
              party: 'Transporter',
              amount: 50000, // 50,000 + 7,000 = 57,000 Other Incl. Brokerage
              payments: [],
            },
          ],
          sales: [
            {
              id: 'TS-1',
              saleDate: '2026-12-03',
              gross: 480000,
              net: 465000,
              payments: [],
            },
          ],
        },
      ],
      issues: [
        {
          id: 'ISS-1',
          tripId: 'TRP-00001',
          itemId: 'ITM-1',
          itemName: 'Crate',
          sent: 100,
          used: 100,
          back: 0,
          rate: 40,
          events: [{ date: '2026-12-03', used: 100, usedCost: '4000.00' }],
        },
      ],
      voids: [],
    };

    const report = getTripReport(state, { from: '2026-12-01', to: '2026-12-31' });
    expect(report.rows).toHaveLength(1);
    const row = report.rows[0];
    expect(row.purchaseCost).toBe('300000.00');
    expect(row.otherCost).toBe('57000.00');
    expect(row.bardanaCost).toBe('4000.00');
    expect(row.totalCost).toBe('361000.00');
    expect(row.netSaafiBikri).toBe('465000.00');
    expect(row.profitLoss).toBe('104000.00');

    expect(report.totals.purchaseCost).toBe('300000.00');
    expect(report.totals.otherCost).toBe('57000.00');
    expect(report.totals.bardanaCost).toBe('4000.00');
    expect(report.totals.totalCost).toBe('361000.00');
    expect(report.totals.netSaafiBikri).toBe('465000.00');
    expect(report.totals.profitLoss).toBe('104000.00');
  });

  it('orders Income & Expense, Detailed Income, and Detailed Expenses chronologically using canonical metadata and resolves EREV/SOUT/billRef display refs', () => {
    const rawState = {
      ...createEmptyWorkspace(),
      docs: [
        {
          id: 'BPUR-m8x0001-AAAA',
          invoice: 'BPUR-m8x0001-AAAA',
          kind: 'Purchase',
          date: '2026-12-03',
          partyId: 'PTY-1',
          partyName: 'Bilal Ahmed',
          itemId: 'ITM-1',
          itemName: 'Bags',
          qty: 100,
          rate: 100,
          amount: 10000,
          recordedAt: '2026-12-03T08:00:00.000Z',
          seq: 10,
          payments: [
            {
              id: 'PAY-m8x0002-BBBB',
              voucher: 'VCH-m8x0002-BBBB',
              date: '2026-12-03',
              amount: 4000,
              method: 'Cash · Main Cash Till',
              recordedAt: '2026-12-03T08:30:00.000Z',
              seq: 11,
            },
          ],
        },
        {
          id: 'BSALE-m8x0004-CCCC',
          invoice: 'BINV-m8x0004-CCCC',
          kind: 'Sale',
          date: '2026-12-03',
          partyId: 'PTY-2',
          partyName: 'Hassan Ali',
          itemId: 'ITM-1',
          itemName: 'Bags',
          qty: 50,
          rate: 120,
          amount: 6000,
          cogs: 5000,
          recordedAt: '2026-12-03T10:00:00.000Z',
          seq: 20,
          payments: [
            {
              id: 'PAY-m8x0005-DDDD',
              voucher: 'RCT-m8x0005-DDDD',
              date: '2026-12-03',
              amount: 6000,
              method: 'Cash · Main Cash Till',
              recordedAt: '2026-12-03T10:05:00.000Z',
              seq: 21,
            },
          ],
        },
      ],
      businessExpenses: [
        {
          id: 'EXP-m8x0003-EEEE',
          category: 'Office Rent',
          party: 'Landlord',
          date: '2026-12-03',
          amount: 5000,
          method: 'Cash · Main Cash Till',
          recordedAt: '2026-12-03T09:00:00.000Z',
          seq: 15,
          reversal: {
            id: 'EREV-m8x0006-FFFF',
            date: '2026-12-03',
            reason: 'Posted in error',
            recordedAt: '2026-12-03T11:00:00.000Z',
            seq: 25,
          },
        },
      ],
      adjustments: [
        {
          id: 'SOUT-m8x0007-GGGG',
          itemId: 'ITM-1',
          itemName: 'Bags',
          date: '2026-12-03',
          kind: 'Damage',
          delta: -5,
          cost: '500.00',
          reason: 'Damage: Torn bags',
          recordedAt: '2026-12-03T12:00:00.000Z',
          seq: 30,
        },
      ],
    };

    const state = ensureDisplayRefs(rawState);

    // Stock-out and Expense Reversal short refs
    expect(formatDisplayRef('SOUT-m8x0007-GGGG', state)).toBe('SOUT-00001');
    expect(formatDisplayRef('EREV-m8x0006-FFFF', state)).toBe('EREV-00001');
    expect(formatDisplayRef('BPUR-m8x0001-AAAA', state)).toBe('BPUR-00001');

    const incExp = getIncomeExpenseReport(state, { from: '2026-12-03', to: '2026-12-03' });
    const detIn = getDetailedIncomeReport(state, { from: '2026-12-03', to: '2026-12-03' });
    const detEx = getDetailedExpensesReport(state, { from: '2026-12-03', to: '2026-12-03' });

    // Chronological order: Purchase (08:00) -> Payment (08:30) -> Office Rent (09:00) -> Sale (10:00) -> Receipt (10:05) -> Reversal (11:00)
    const expRowIdx = incExp.rows.findIndex((r) => r.ref === 'EXP-m8x0003-EEEE');
    const payRowIdx = incExp.rows.findIndex((r) => r.ref === 'VCH-m8x0002-BBBB');
    const saleRowIdx = incExp.rows.findIndex((r) => r.ref === 'BINV-m8x0004-CCCC');
    const revRowIdx = incExp.rows.findIndex((r) => r.ref === 'EREV-m8x0006-FFFF');
    expect(payRowIdx).toBeGreaterThan(-1);
    expect(expRowIdx).toBeGreaterThan(payRowIdx);
    expect(saleRowIdx).toBeGreaterThan(expRowIdx);
    expect(revRowIdx).toBeGreaterThan(saleRowIdx);

    // Original bill display ref resolved on settlement and reversal rows
    const payRow = detEx.rows.find((r) => r.ref === 'VCH-m8x0002-BBBB');
    expect(payRow.displayRef).toBe('VCH-00001');
    expect(payRow.displayBillRef).toBe('BPUR-00001');

    const revRow = detEx.rows.find((r) => r.ref === 'EREV-m8x0006-FFFF');
    expect(revRow.displayRef).toBe('EREV-00001');
    expect(revRow.displayBillRef).toBe('EXP-00001');

    // Search by short displayRef works
    const searched = getDetailedExpensesReport(state, {
      from: '2026-12-03',
      to: '2026-12-03',
      search: 'EREV-00001',
    });
    expect(searched.rows).toHaveLength(1);
    expect(searched.rows[0].displayRef).toBe('EREV-00001');

    // Detailed Income ordering
    expect(detIn.rows.map((r) => r.ref)).toEqual(['BINV-m8x0004-CCCC', 'RCT-m8x0005-DDDD']);
  });

  it('hides Recognized Expense in Detailed Income and Recognized Income in Detailed Expenses while keeping Cash Received and Cash Paid', async () => {
    seedDemoWorkspaceInStorage();
    window.history.pushState({}, '', '/reports/detailed-income');
    const { unmount } = render(<App />);
    await screen.findByRole('heading', { name: 'Detailed Income' }, { timeout: 10000 });
    await screen.findByRole('button', { name: 'All dates' });
    screen.getByRole('button', { name: 'All dates' }).click();
    const incomeTable = await screen.findByRole('table', {}, { timeout: 10000 });
    const incomeHeaders = within(incomeTable)
      .getAllByRole('columnheader')
      .map((h) => h.textContent);
    expect(incomeHeaders).toContain('Recognized Income');
    expect(incomeHeaders).not.toContain('Recognized Expense');
    expect(incomeHeaders).toContain('Cash Received');
    expect(incomeHeaders).toContain('Cash Paid');
    unmount();

    window.history.pushState({}, '', '/reports/detailed-expenses');
    render(<App />);
    await screen.findByRole('heading', { name: 'Detailed Expenses' }, { timeout: 10000 });
    await screen.findByRole('button', { name: 'All dates' });
    screen.getByRole('button', { name: 'All dates' }).click();
    const expenseTable = await screen.findByRole('table', {}, { timeout: 10000 });
    const expenseHeaders = within(expenseTable)
      .getAllByRole('columnheader')
      .map((h) => h.textContent);
    expect(expenseHeaders).toContain('Recognized Expense');
    expect(expenseHeaders).not.toContain('Recognized Income');
    expect(expenseHeaders).toContain('Cash Received');
    expect(expenseHeaders).toContain('Cash Paid');
  }, 20000);

  it('orders legacy Saafi Bikri, Trip Closing, and payments without fabricating timestamps and resolves persistent OP-00001 references across search, statements & print', () => {
    const t = (min) => (Date.parse('2026-12-03T08:00:00Z') + min * 60_000).toString(36);
    const opId = `OP-${t(1)}-AAAA`;
    const openVchId = `VCH-${t(2)}-BBBB`;
    const openPayId = `PAY-${t(2)}-BBBB`;
    const trpgId = `TRPG-${t(3)}-CCCC`;
    const tripVchId = `VCH-${t(4)}-DDDD`;
    const tripPayId = `PAY-${t(4)}-DDDD`;
    const expId = `EXP-${t(5)}-EEEE`;
    const sbId = `SB-${t(6)}-FFFF`;
    const rctId = `RCT-${t(7)}-GGGG`;
    const rctPayId = `PAY-${t(7)}-GGGG`;
    const bsaleId = `BSALE-${t(8)}-HHHH`;
    const binvId = `BINV-${t(8)}-HHHH`;

    const rawLegacyState = {
      ...createEmptyWorkspace(),
      parties: [
        { id: 'PTY-1', name: 'Bilal Supplier', type: 'Supplier', active: true, banks: [] },
        { id: 'PTY-2', name: 'Karachi RD', type: 'Receiver', active: true, banks: [] },
      ],
      bankAccounts: [
        {
          id: 'ACC-CASH-1',
          kind: 'Cash',
          name: 'Main Cash Till',
          date: '2026-12-01',
          amount: '500000.00',
        },
      ],
      openParty: [
        {
          id: opId,
          partyId: 'PTY-1',
          party: 'Bilal Supplier',
          type: 'Supplier',
          date: '2026-12-03',
          side: 'Credit — payable',
          receipt: false,
          amount: '10000.00',
          ref: '',
          payments: [
            {
              id: openPayId,
              voucher: openVchId,
              date: '2026-12-03',
              method: 'Cash · Main Cash Till',
              amount: '4000.00',
            },
          ],
        },
      ],
      trips: [
        {
          id: 'TRP-00001',
          date: '2026-12-03',
          closedDate: '2026-12-03',
          truck: 'LES-1111',
          from: 'Multan',
          to: 'Karachi',
          status: 'Closed',
          rd: { id: 'PTY-2', name: 'Karachi RD' },
          goods: [
            {
              id: trpgId,
              date: '2026-12-03',
              supplierId: 'PTY-1',
              supplier: 'Bilal Supplier',
              commodity: 'Potato',
              entryQty: 100,
              kgPerUnit: 50,
              entryRate: '3000.00',
              payments: [
                {
                  id: tripPayId,
                  voucher: tripVchId,
                  date: '2026-12-03',
                  method: 'Cash · Main Cash Till',
                  amount: '100000.00',
                },
              ],
              bpay: [],
            },
          ],
          expenses: [],
          sales: [
            {
              id: sbId,
              saleDate: '2026-12-03',
              net: '465000.00',
              payments: [
                {
                  id: rctPayId,
                  voucher: rctId,
                  date: '2026-12-03',
                  method: 'Cash · Main Cash Till',
                  amount: '200000.00',
                },
              ],
            },
          ],
        },
      ],
      businessExpenses: [
        {
          id: expId,
          category: 'Office Rent',
          party: 'Landlord',
          date: '2026-12-03',
          amount: 5000,
          method: 'Cash · Main Cash Till',
        },
      ],
      docs: [
        {
          id: bsaleId,
          invoice: binvId,
          kind: 'Sale',
          date: '2026-12-03',
          party: 'Walk-in',
          walkIn: true,
          itemId: 'ITM-1',
          itemName: 'Bag',
          qty: 10,
          rate: 100,
          amount: 1000,
          cogs: 700,
          payments: [],
        },
      ],
    };

    const state = ensureDisplayRefs(rawLegacyState);

    // Ensure no timestamps were fabricated on legacy records
    expect(state.trips[0].closedAt).toBeUndefined();
    expect(state.trips[0].sales[0].recordedAt).toBeUndefined();
    expect(state.openParty[0].recordedAt).toBeUndefined();

    // Persistent short OP reference generated
    expect(formatDisplayRef(opId, state)).toBe('OP-00001');

    // Party Statement displays OP-00001 cleanly
    const stmt = buildPartyStatement(state.parties[0], state, {
      from: '2026-12-03',
      to: '2026-12-03',
    });
    const opSrcEvent = stmt.events.find((e) => e.id === `SRC-${opId}`);
    expect(opSrcEvent.displayRef).toBe('OP-00001');
    expect(opSrcEvent.displayDocRef).toBe('OP-00001');

    const incExp = getIncomeExpenseReport(state, { from: '2026-12-03', to: '2026-12-03' });
    const detIn = getDetailedIncomeReport(state, { from: '2026-12-03', to: '2026-12-03' });
    const detEx = getDetailedExpensesReport(state, { from: '2026-12-03', to: '2026-12-03' });

    // Search & linked billRef resolves OP-00001
    const opSearch = getDetailedExpensesReport(state, {
      from: '2026-12-03',
      to: '2026-12-03',
      search: 'OP-00001',
    });
    expect(opSearch.rows).toHaveLength(1);
    expect(opSearch.rows[0].displayBillRef).toBe('OP-00001');

    // Print HTML contains OP-00001, not raw legacy opId
    const printHtml = renderReportPrintHtml(
      {
        title: 'Detailed Expenses',
        headers: ['Date', 'Reference', 'Original Bill'],
        rows: opSearch.rows.map((r) => [r.date, r.displayRef, r.displayBillRef]),
      },
      state.profile
    );
    expect(printHtml).toContain('OP-00001');
    expect(printHtml).not.toContain(opId);

    // Exact legacy chronological order in Income & Expense without assuming subsequent settlements preceded closing:
    // Opening Pay (t+2) -> Trip Goods (t+3) -> Trip Pay (t+4) -> Rent (t+5) -> Saafi Bikri (t+6) -> Trip Close (TRP-00001) -> Receipt (t+7) -> Bardana Sale (t+8)
    const idxOpenPay = incExp.rows.findIndex((r) => r.ref === openVchId);
    const idxGoods = incExp.rows.findIndex((r) => r.ref === 'TRP-00001-G1');
    const idxTripPay = incExp.rows.findIndex((r) => r.ref === tripVchId);
    const idxRent = incExp.rows.findIndex((r) => r.ref === expId);
    const idxSaafi = incExp.rows.findIndex((r) => r.ref === 'TRP-00001-S1');
    const idxCloseRev = incExp.rows.findIndex(
      (r) => r.ref === 'TRP-00001' && r.event === 'Recognition / adjustment' && r.side === 'in'
    );
    const idxRct = incExp.rows.findIndex((r) => r.ref === rctId);
    const idxLaterSale = incExp.rows.findIndex((r) => r.ref === binvId);

    expect(idxOpenPay).toBeGreaterThan(-1);
    expect(idxGoods).toBeGreaterThan(idxOpenPay);
    expect(idxTripPay).toBeGreaterThan(idxGoods);
    expect(idxRent).toBeGreaterThan(idxTripPay);
    expect(idxSaafi).toBeGreaterThan(idxRent);
    expect(idxCloseRev).toBeGreaterThan(idxSaafi);
    expect(idxRct).toBeGreaterThan(idxCloseRev);
    expect(idxLaterSale).toBeGreaterThan(idxRct);

    // Same ordering verified in Detailed Income: Saafi Bikri -> Trip Close -> Receipt -> Later Bardana Sale
    expect(detIn.rows.map((r) => r.ref)).toEqual(['TRP-00001-S1', 'TRP-00001', rctId, binvId]);

    // And Detailed Expenses: Trip Close cost recognition comes after goods, trip pay, and rent
    const exTripPayIdx = detEx.rows.findIndex((r) => r.ref === tripVchId);
    const exRentIdx = detEx.rows.findIndex((r) => r.ref === expId);
    const exCloseIdx = detEx.rows.findIndex(
      (r) => r.ref === 'TRP-00001' && r.event === 'Recognition / adjustment'
    );
    expect(exCloseIdx).toBeGreaterThan(exRentIdx);
    expect(exRentIdx).toBeGreaterThan(exTripPayIdx);
  });

  it('displays Net Stock In and Net Stock Out columns in Bardana Stock Report UI and Print view', async () => {
    seedDemoWorkspaceInStorage();
    window.history.pushState({}, '', '/reports/bardana-stock');
    render(<App />);
    await screen.findByRole('heading', { name: 'Bardana Stock Report' }, { timeout: 10000 });
    await screen.findByRole('button', { name: 'All dates' });
    screen.getByRole('button', { name: 'All dates' }).click();
    const stockTable = await screen.findByRole('table', {}, { timeout: 10000 });
    const stockHeaders = within(stockTable)
      .getAllByRole('columnheader')
      .map((h) => h.textContent);
    expect(stockHeaders).toContain('Net Stock In');
    expect(stockHeaders).toContain('Net Stock Out');
    expect(stockHeaders).not.toContain('Total Stock In');
    expect(stockHeaders).not.toContain('Total Stock Out');
  }, 15000);
});
