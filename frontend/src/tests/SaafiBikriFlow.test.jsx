import { beforeEach, describe, expect, it } from 'vitest';
import { erpService } from '@/services';
import { loadWorkspace } from '@/services/mock/storage';
import { seedDemoWorkspaceInStorage } from '@/tests/fixtures/demoData';
import { buildJournalEntries, getAccountBalance, getJournalTotalsCheck } from '@/domain/accounting';
import { calcTripTotals } from '@/domain/trips';
import { todayKarachi } from '@/domain/dates';

describe('Batch F05 Saafi Bikri, Scoped Receipts & Trip Closure', () => {
  beforeEach(() => {
    window.localStorage.clear();
    seedDemoWorkspaceInStorage();
  });

  it('F-04 & F-05: Multiple sales, oldest-first partial Receive All (50k) then full (60k), other trips unchanged', async () => {
    const beforeState = loadWorkspace();
    const trp2Before = calcTripTotals(
      beforeState.trips.find((t) => t.id === 'TRP-00002'),
      beforeState.issues,
      beforeState.voids
    );

    const today = todayKarachi();
    // Use TRP-00003 (Dispatched, RD = PTY-RD-1, 0 sales)
    const s1 = await erpService.saafiBikri.append('TRP-00003', {
      effectiveDate: today,
      amount: '100000.00',
      soldKg: 3000,
      confirmArrival: true,
    });
    expect(s1.trip.status).toBe('Arrived');

    await erpService.saafiBikri.append('TRP-00003', {
      effectiveDate: today,
      amount: '95000.00',
      soldKg: null,
      confirmArrival: true,
    });

    // Initial receipt 85,000 (oldest-first clears 85,000 of Sale #1)
    await erpService.settlements.post({
      direction: 'RECEIPT',
      scope: { type: 'TRIP', tripId: 'TRP-00003' },
      mode: 'OLDEST_FIRST',
      amount: '85000.00',
      effectiveDate: today,
      cashBankAccount: 'Cash · Main Cash Till',
    });

    // Receive All edited to 50,000 -> clears remaining 15,000 of Sale #1 + 35,000 of Sale #2
    const r2 = await erpService.settlements.post({
      direction: 'RECEIPT',
      scope: { type: 'TRIP', tripId: 'TRP-00003' },
      mode: 'OLDEST_FIRST',
      amount: '50000.00',
      effectiveDate: today,
      cashBankAccount: 'Bank · Meezan Bank',
    });
    expect(r2.allocations.map((a) => a.allocated)).toEqual(['15000.00', '35000.00']);

    let midTrip = await erpService.trips.get('TRP-00003');
    expect(midTrip.totals.netSaafiBikri).toBe('195000.00');
    expect(midTrip.totals.netRDReceived).toBe('135000.00');
    expect(midTrip.totals.tripReceivable).toBe('60000.00');

    // Receive remaining 60,000
    await erpService.settlements.post({
      direction: 'RECEIPT',
      scope: { type: 'TRIP', tripId: 'TRP-00003' },
      mode: 'OLDEST_FIRST',
      amount: '60000.00',
      effectiveDate: today,
      cashBankAccount: 'Bank · Meezan Bank',
    });

    midTrip = await erpService.trips.get('TRP-00003');
    expect(midTrip.totals.netRDReceived).toBe('195000.00');
    expect(midTrip.totals.tripReceivable).toBe('0.00');

    // Verify TRP-00002 remained untouched
    const afterState = loadWorkspace();
    const trp2After = calcTripTotals(
      afterState.trips.find((t) => t.id === 'TRP-00002'),
      afterState.issues,
      afterState.voids
    );
    expect(trp2After.netRDReceived).toBe(trp2Before.netRDReceived);
    expect(trp2After.tripReceivable).toBe(trp2Before.tripReceivable);

    // Journal balances to 0.00
    const journal = buildJournalEntries(afterState);
    expect(getJournalTotalsCheck(journal).balanced).toBe(true);
  });

  it('blocks Close Trip when pending Bardana exists and recognizes revenue/cost once when closed', async () => {
    const today = todayKarachi();
    // TRP-00002 has 50 pending Jute Bori in demoData
    await expect(erpService.trips.close('TRP-00002', { closedDate: today })).rejects.toThrow(
      /pending Bardana/i
    );

    // TRP-00003 has 0 Bardana issues; post a sale and close it
    await erpService.saafiBikri.append('TRP-00003', {
      effectiveDate: today,
      amount: '280000.00',
      confirmArrival: true,
    });

    const beforeJournal = buildJournalEntries(loadWorkspace());
    const trrevBefore = getAccountBalance(beforeJournal, 'TRREV');

    const closed = await erpService.trips.close('TRP-00003', { closedDate: today });
    expect(closed.status).toBe('Closed');

    const afterState = loadWorkspace();
    const afterJournal = buildJournalEntries(afterState);
    const trrevAfter = getAccountBalance(afterJournal, 'TRREV');
    // TRREV is Credit-normal, so balance decreases by 280,000.00
    expect(trrevBefore.minus(trrevAfter).toFixed(2)).toBe('280000.00');
    expect(getJournalTotalsCheck(afterJournal).balanced).toBe(true);

    // Post-close receipt is still allowed!
    const postCloseReceipt = await erpService.settlements.post({
      direction: 'RECEIPT',
      scope: { type: 'TRIP', tripId: 'TRP-00003' },
      mode: 'OLDEST_FIRST',
      amount: '100000.00',
      effectiveDate: today,
      cashBankAccount: 'Cash · Main Cash Till',
    });
    expect(postCloseReceipt.amount).toBe('100000.00');
  });
});
