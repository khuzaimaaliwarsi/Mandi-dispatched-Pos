import { describe, expect, it } from 'vitest';
import { calcPurchaseLine, calcTripTotals, canCloseTrip } from '@/domain/trips';
import {
  allocateFromLots,
  buildWarehouseLots,
  calcLotsValue,
  calcPendingSiteLots,
} from '@/domain/inventory';
import { previewOldestFirst, validateManualAllocation } from '@/domain/settlements';
import { buildJournalEntries, getAccountBalance, getJournalTotalsCheck } from '@/domain/accounting';
import { getDashboardMetrics } from '@/domain/reports';
import { createDemoWorkspace, createEmptyWorkspace } from '@/tests/fixtures/demoData';

describe('Batch F03 Domain Engine — formula.md Fixtures', () => {
  it('F-01: 10 x 60 KG bags at 6,000; brokerage 5/KG', () => {
    const res = calcPurchaseLine({
      entryQty: 10,
      kgPerUnit: 60,
      entryRate: 6000,
      brokerageRatePerKg: 5,
    });
    expect(res.weightKg).toBe('600');
    expect(res.purchaseAmount).toBe('60000.00');
    expect(res.brokerageAmount).toBe('3000.00');
  });

  it('F-02 & F-03: Oldest-first and manual bill allocation', () => {
    const obligations = [
      { id: 'B1', ref: 'B1', date: '2026-11-01', amount: '3000.00', payments: [] },
      { id: 'B2', ref: 'B2', date: '2026-11-02', amount: '4000.00', payments: [] },
      { id: 'B3', ref: 'B3', date: '2026-11-03', amount: '3000.00', payments: [] },
    ];

    const auto = previewOldestFirst(obligations, '5000.00', '2026-12-02');
    expect(auto.allocations.map((a) => a.allocated)).toEqual(['3000.00', '2000.00']);
    expect(auto.allocations.map((a) => a.dueAfter)).toEqual(['0.00', '2000.00']);

    const manual = validateManualAllocation(
      obligations,
      [
        { obligationId: 'B1', amount: '0' },
        { obligationId: 'B2', amount: '2000' },
        { obligationId: 'B3', amount: '1000' },
      ],
      '3000.00',
      '2026-12-02'
    );
    expect(manual.map((a) => a.dueAfter)).toEqual(['2000.00', '2000.00']);

    expect(() =>
      validateManualAllocation(
        obligations,
        [{ obligationId: 'B1', amount: '3500' }],
        '3500.00',
        '2026-12-02'
      )
    ).toThrow(/exceeds current due/i);
  });

  it('F-07: FIFO purchase 100x50 + 100x80; sell 120 -> COGS 6,600; remaining 80 @ 6,400', () => {
    const item = { id: 'I1', policy: 'FIFO' };
    const state = {
      openStock: [],
      docs: [
        {
          id: 'P1',
          kind: 'Purchase',
          itemId: 'I1',
          date: '2026-11-01',
          qty: 100,
          rate: '50.00',
          seq: 1,
        },
        {
          id: 'P2',
          kind: 'Purchase',
          itemId: 'I1',
          date: '2026-11-02',
          qty: 100,
          rate: '80.00',
          seq: 2,
        },
      ],
      issues: [],
      adjustments: [],
    };
    const lots = buildWarehouseLots(item, state);
    const alloc = allocateFromLots(lots, 120, '2026-11-05');
    expect(alloc.reduce((s, a) => s + Number(a.cost), 0)).toBe(6600);

    state.docs.push({
      id: 'S1',
      kind: 'Sale',
      itemId: 'I1',
      date: '2026-11-05',
      qty: 120,
      alloc,
      seq: 3,
    });
    const remLots = buildWarehouseLots(item, state);
    expect(remLots.reduce((s, l) => s + l.qty, 0)).toBe(80);
    expect(calcLotsValue(remLots).toFixed(2)).toBe('6400.00');
  });

  it('F-08: FEFO lots 10x50 expiry later, 10x70 earlier; sell 12 -> COGS 800; expired blocked', () => {
    const item = { id: 'I2', policy: 'FEFO' };
    const state = {
      openStock: [],
      docs: [
        {
          id: 'P1',
          kind: 'Purchase',
          itemId: 'I2',
          date: '2026-11-01',
          qty: 10,
          rate: '50.00',
          expiry: '2026-12-31',
          seq: 1,
        },
        {
          id: 'P2',
          kind: 'Purchase',
          itemId: 'I2',
          date: '2026-11-02',
          qty: 10,
          rate: '70.00',
          expiry: '2026-12-20',
          seq: 2,
        },
      ],
      issues: [],
      adjustments: [],
    };
    const lots = buildWarehouseLots(item, state);
    const alloc = allocateFromLots(lots, 12, '2026-12-02');
    expect(alloc.reduce((s, a) => s + Number(a.cost), 0)).toBe(800);

    expect(() => allocateFromLots(lots, 15, '2026-12-25')).toThrow(/Insufficient eligible stock/i);
  });

  it('F-09 & F-10: Issue 20, use 15, return 5 vs pending 5 blocks closure', () => {
    const issuePending = {
      id: 'ISS-1',
      tripId: 'TRP-1',
      itemId: 'I1',
      sent: 20,
      used: 15,
      back: 0,
      rate: '50.00',
      alloc: [{ id: 'OP-1', qty: 20, rate: '50.00' }],
      events: [{ date: '2026-12-01', used: 15, back: 0, usedCost: '750.00' }],
    };
    const trip = {
      id: 'TRP-1',
      status: 'Arrived',
      rd: { name: 'RD1' },
      sales: [{ net: '1000.00' }],
    };
    expect(canCloseTrip(trip, [issuePending])).toBe(false);
    expect(calcLotsValue(calcPendingSiteLots(issuePending)).toFixed(2)).toBe('250.00');
  });

  it('F-15 & F-16: Trip WIP & Deferred Saafi Bikri before and after close', () => {
    const trip = {
      id: 'TRP-15',
      date: '2026-12-01',
      closedDate: '2026-12-02',
      status: 'Arrived',
      rd: { name: 'RD' },
      goods: [
        {
          entryQty: 1000,
          kgPerUnit: 1,
          entryRate: '100.00',
          brokerageRatePerKg: '10.00',
          payments: [{ amount: '20000.00', date: '2026-12-01', method: 'Cash · Till' }],
          bpay: [{ amount: '10000.00', date: '2026-12-01', method: 'Cash · Till' }],
        },
      ],
      expenses: [
        { type: 'Labour', amount: '4000.00', payments: [] },
        { type: 'Selector', amount: '2000.00', payments: [] },
        {
          type: 'Freight',
          amount: '15000.00',
          payments: [{ amount: '8500.00', date: '2026-12-01', method: 'Cash · Till' }],
        },
        { type: 'Other', amount: '1500.00', payments: [] },
      ],
      sales: [
        {
          saleDate: '2026-12-01',
          net: '200000.00',
          payments: [{ amount: '150000.00', date: '2026-12-01', method: 'Cash · Till' }],
        },
      ],
    };
    const issues = [
      {
        id: 'ISS-15',
        tripId: 'TRP-15',
        itemId: 'I1',
        date: '2026-12-01',
        sent: 100,
        used: 100,
        back: 0,
        rate: '85.00',
        alloc: [{ id: 'OP-1', qty: 100, rate: '85.00' }],
        events: [{ date: '2026-12-01', used: 100, back: 0, usedCost: '8500.00' }],
      },
    ];

    const openTotals = calcTripTotals(trip, issues);
    expect(openTotals.externalCost).toBe('132500.00');
    expect(openTotals.tripCost).toBe('141000.00');
    expect(openTotals.tripPayable).toBe('94000.00');
    expect(openTotals.tripReceivable).toBe('50000.00');
    expect(openTotals.tripResult).toBe('59000.00');

    const openJournal = buildJournalEntries({ trips: [trip], issues });
    expect(getAccountBalance(openJournal, 'WIP').toFixed(2)).toBe('141000.00');
    expect(getAccountBalance(openJournal, 'DEFER').toFixed(2)).toBe('-200000.00');
    expect(getAccountBalance(openJournal, 'TRREV').toFixed(2)).toBe('0.00');

    trip.status = 'Closed';
    const closedJournal = buildJournalEntries({ trips: [trip], issues });
    expect(getAccountBalance(closedJournal, 'WIP').toFixed(2)).toBe('0.00');
    expect(getAccountBalance(closedJournal, 'DEFER').toFixed(2)).toBe('0.00');
    expect(getAccountBalance(closedJournal, 'TRREV').toFixed(2)).toBe('-200000.00');
    expect(getAccountBalance(closedJournal, 'TRCOGS').toFixed(2)).toBe('141000.00');
    expect(getJournalTotalsCheck(closedJournal).balanced).toBe(true);
  });

  it('Demo workspace journal balances to 0.00 and empty workspace yields zeros', () => {
    const demo = createDemoWorkspace('2026-12-02');
    const journal = buildJournalEntries(demo);
    const check = getJournalTotalsCheck(journal);
    expect(check.balanced).toBe(true);
    expect(check.difference).toBe('0.00');

    const demoMetrics = getDashboardMetrics(demo, '2026-12-02');
    expect(demoMetrics.kpis.activeTripsCount).toBe(3);
    expect(demoMetrics.kpis.closedTripsCount).toBe(1);
    expect(demoMetrics.recentTrips.length).toBe(4);

    const emptyMetrics = getDashboardMetrics(createEmptyWorkspace(), '2026-12-02');
    expect(emptyMetrics.kpis.activeTripsCount).toBe(0);
    expect(emptyMetrics.kpis.recognizedProfit).toBe('0.00');
  });
});
