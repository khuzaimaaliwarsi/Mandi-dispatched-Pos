import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { erpService } from '@/services';
import { loadWorkspace, resetWorkspaceToEmpty } from '@/services/mock/storage';
import { addDaysIso, todayKarachi } from '@/domain/dates';
import { buildJournalEntries, getAccountBalance, getJournalTotalsCheck } from '@/domain/accounting';
import { OperatingPLPage } from '@/features/reports/OperatingPLPage';

describe('Batch F16-A — Financial Integrity & Transaction Protection Regression', () => {
  const today = todayKarachi();
  const d20 = addDaysIso(today, -20);
  const d10 = addDaysIso(today, -10);
  const d5 = addDaysIso(today, -5);

  beforeEach(() => {
    resetWorkspaceToEmpty();
  });

  it('FIN-01: rejects trip creation when single or combined payments exceed cash/bank balance without mutating state', async () => {
    await erpService.finance.createLiquidityAccount({
      kind: 'Cash',
      name: 'Office Cash',
      date: d20,
      amount: '100000.00',
    });
    const sup = await erpService.parties.create({
      type: 'Supplier',
      name: 'Sup A',
      phone: '03001',
    });
    const brk = await erpService.parties.create({ type: 'Broker', name: 'Brk A', phone: '03002' });
    const lab = await erpService.parties.create({ type: 'Labour', name: 'Lab A', phone: '03003' });
    const op = await erpService.inventory.opening({
      date: d20,
      name: 'Test Bag',
      capacity: 50,
      qty: 50,
      rate: '50',
    });

    // Combined: 60,000 goods + 30,000 broker + 20,000 expense = 110,000 > 100,000
    await expect(
      erpService.trips.create({
        date: today,
        truck: 'FIN01-TRK',
        from: 'Okara',
        to: 'Lahore',
        position: 'At Store',
        storeName: 'Store 1',
        goods: [
          {
            supplierId: sup.id,
            supplier: sup.name,
            commodity: 'Potato',
            entryQty: 1000,
            entryUnit: 'KG',
            kgPerUnit: 1,
            entryRate: '80',
            paidAmount: '60000',
            paymentAccount: 'Cash · Office Cash',
            brokerId: brk.id,
            broker: brk.name,
            brokerageRatePerKg: '30',
            brokerPaidAmount: '30000',
            brokerPaymentAccount: 'Cash · Office Cash',
          },
        ],
        expenses: [
          {
            type: 'Labour',
            role: 'Labour',
            partyId: lab.id,
            party: lab.name,
            amount: '20000',
            paidAmount: '20000',
            paymentAccount: 'Cash · Office Cash',
          },
        ],
        bardanaItems: [{ itemId: op.itemId, sent: 10, used: 0, back: 0 }],
      })
    ).rejects.toThrow(/Insufficient balance/i);

    // Verify atomic rejection: 0 trips, 0 issues, cash still 100,000
    const state = loadWorkspace();
    expect(state.trips.length).toBe(0);
    expect(state.issues.length).toBe(0);
    const bal = getAccountBalance(buildJournalEntries(state), 'L:Cash · Office Cash', today);
    expect(bal.toFixed(2)).toBe('100000.00');
  });

  it('FIN-02: blocks pre-opening receipt and backdated outflow that causes a future negative balance', async () => {
    await erpService.finance.createLiquidityAccount({
      kind: 'Bank',
      name: 'HBL',
      date: d10,
      amount: '50000.00',
    });
    const sup = await erpService.parties.create({
      type: 'Bardana Vendor',
      name: 'V1',
      phone: '03004',
    });
    const rd = await erpService.parties.create({ type: 'Receiver', name: 'RD1', phone: '03005' });

    await erpService.parties.addOpeningBalance({
      partyId: rd.id,
      date: d20,
      side: 'DEBIT',
      amount: '10000',
    });
    await erpService.parties.addOpeningBalance({
      partyId: sup.id,
      date: d20,
      side: 'CREDIT',
      amount: '80000',
    });

    // Receipt before bank opening date (d10) must fail
    await expect(
      erpService.settlements.post({
        direction: 'RECEIPT',
        scope: { type: 'PARTY', partyId: rd.id },
        mode: 'OLDEST_FIRST',
        amount: '5000',
        effectiveDate: addDaysIso(d10, -2),
        cashBankAccount: 'Bank · HBL',
      })
    ).rejects.toThrow(/precedes opening date/i);

    // Spend 40,000 on today (leaving 10,000)
    await erpService.expenses.record({
      date: today,
      category: 'Office Rent',
      payee: 'Landlord',
      amount: '40000',
      cashBankAccount: 'Bank · HBL',
      narration: 'Rent',
    });

    // Now backdated payment of 20,000 on d5 would leave d5 at +30,000, but today at -10,000! Must reject.
    await expect(
      erpService.settlements.post({
        direction: 'PAY',
        scope: { type: 'PARTY', partyId: sup.id },
        mode: 'OLDEST_FIRST',
        amount: '20000',
        effectiveDate: d5,
        cashBankAccount: 'Bank · HBL',
      })
    ).rejects.toThrow(/negative balance/i);

    const balToday = getAccountBalance(buildJournalEntries(loadWorkspace()), 'L:Bank · HBL', today);
    expect(balToday.toFixed(2)).toBe('10000.00');
  });

  it('FIN-03: rejects closing a trip before its Saafi Bikri or Bardana reconciliation date', async () => {
    const sup = await erpService.parties.create({ type: 'Supplier', name: 'S1', phone: '03006' });
    const rd = await erpService.parties.create({ type: 'Receiver', name: 'R1', phone: '03007' });

    const trip = await erpService.trips.create({
      date: d20,
      truck: 'FIN03-TRK',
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
          commodity: 'Potato',
          entryQty: 100,
          entryUnit: 'KG',
          kgPerUnit: 1,
          entryRate: '50',
          brokerageRatePerKg: '0',
        },
      ],
    });

    await erpService.saafiBikri.append(trip.id, {
      effectiveDate: d5,
      amount: '10000',
      confirmArrival: true,
    });

    // Attempt close on d10 (before d5 saleDate)
    await expect(erpService.trips.close(trip.id, { closedDate: d10 })).rejects.toThrow(
      /Closing date must be between/i
    );

    // Valid close on d5 succeeds
    const closed = await erpService.trips.close(trip.id, { closedDate: d5 });
    expect(closed.status).toBe('Closed');
  });

  it('FIN-05: OperatingPLPage renders non-operating otherExpenses using exact Decimal formatting', async () => {
    await erpService.finance.createLiquidityAccount({
      kind: 'Cash',
      name: 'Till',
      date: d20,
      amount: '50000',
    });
    const customExp = await erpService.finance.createChartAccount({
      name: 'Bank Charges',
      kind: 'Expense',
      group: 'Finance & Other Expenses',
    });
    await erpService.finance.postJournal({
      date: today,
      desc: 'Bank fee',
      lines: [
        { account: customExp.id, debit: '1234.56', credit: '0' },
        { account: 'L:Cash · Till', debit: '0', credit: '1234.56' },
      ],
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <OperatingPLPage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByText('Bank Charges')).toBeInTheDocument();
    expect(screen.getAllByText('-1,234.56').length).toBeGreaterThanOrEqual(2);
  });

  it('SEC-02: deduplicates repeated settlement submissions with same idempotencyKey and rejects payload conflicts', async () => {
    await erpService.finance.createLiquidityAccount({
      kind: 'Cash',
      name: 'Till',
      date: d20,
      amount: '100000',
    });
    const sup = await erpService.parties.create({
      type: 'Supplier',
      name: 'Idem Sup',
      phone: '03008',
    });
    await erpService.parties.addOpeningBalance({
      partyId: sup.id,
      date: d10,
      side: 'CREDIT',
      amount: '10000',
    });

    const payload = {
      direction: 'PAY',
      scope: { type: 'PARTY', partyId: sup.id },
      mode: 'OLDEST_FIRST',
      amount: '4000',
      effectiveDate: today,
      cashBankAccount: 'Cash · Till',
      idempotencyKey: 'IDEM-TEST-001',
    };

    const first = await erpService.settlements.post(payload);
    const second = await erpService.settlements.post(payload);
    expect(second.voucher).toBe(first.voucher);

    // Conflicting payload with same key must throw
    await expect(erpService.settlements.post({ ...payload, amount: '5000' })).rejects.toThrow(
      /idempotency key/i
    );

    const stmt = await erpService.parties.getStatement(sup.id, { from: '', to: today });
    expect(stmt.balancesAsOfTo.payable).toBe('6000.00');
    const jCheck = getJournalTotalsCheck(buildJournalEntries(loadWorkspace()));
    expect(jCheck.balanced).toBe(true);
  });
});
