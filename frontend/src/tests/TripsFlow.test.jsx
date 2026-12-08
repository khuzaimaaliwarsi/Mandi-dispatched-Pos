import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { erpService } from '@/services';
import { loadWorkspace } from '@/services/mock/storage';
import { seedDemoWorkspaceInStorage } from '@/tests/fixtures/demoData';
import { buildJournalEntries, getJournalTotalsCheck } from '@/domain/accounting';
import { getTotalInventoryValuation } from '@/domain/inventory';
import { calcTripTotals } from '@/domain/trips';
import App from '@/app/App';

describe('Batch F04 Business Trips Service & Wizard', () => {
  beforeEach(() => {
    window.localStorage.clear();
    seedDemoWorkspaceInStorage();
    window.history.pushState({}, '', '/');
  });

  it('creates At Store holding trip with partial payment and Bardana, then dispatches via Start Trip', async () => {
    const beforeState = loadWorkspace();
    const beforeStock = getTotalInventoryValuation(beforeState);

    const created = await erpService.trips.create({
      date: '2026-12-02',
      truck: 'AJK-1122',
      from: 'Multan',
      to: 'Lahore',
      driver: 'Akram',
      position: 'At Store',
      storeName: 'Multan Cold Store',
      rdId: 'PTY-RD-1',
      goods: [
        {
          supplierId: 'PTY-SUP-1',
          commodity: 'Potato',
          entryQty: 10,
          entryUnit: '60 KG Bag',
          kgPerUnit: 60,
          entryRate: '6000.00',
          paidAmount: '20000.00',
          paymentAccount: 'Cash · Main Cash Till',
          brokerId: 'PTY-BRK-1',
          brokerageRatePerKg: '5',
          brokerPaidAmount: '0.00',
        },
      ],
      expenses: [
        {
          role: 'Labour',
          type: 'Labour',
          partyId: 'PTY-LAB-1',
          amount: '2000.00',
          paidAmount: '2000.00',
          paymentAccount: 'Cash · Main Cash Till',
        },
      ],
      bardanaItems: [{ itemId: 'ITM-JALI-50', sent: 20, used: 15, back: 5 }],
    });

    expect(created.status).toBe('At Store');
    expect(created.storeName).toBe('Multan Cold Store');

    const afterState = loadWorkspace();
    const totals = calcTripTotals(created, afterState.issues, afterState.voids);
    // 60,000 goods + 3,000 broker + 2,000 labour + (15 * 60 = 900) bardana = 65,900
    expect(totals.goodsCost).toBe('60000.00');
    expect(totals.brokerageCost).toBe('3000.00');
    expect(totals.otherExpenses).toBe('2000.00');
    expect(totals.internalBardanaCost).toBe('900.00');
    expect(totals.tripCost).toBe('65900.00');
    expect(totals.externalPaid).toBe('22000.00');
    expect(totals.tripPayable).toBe('43000.00');

    // Warehouse inventory reduced by 15 consumed pcs * 60 = 900.00
    const afterStock = getTotalInventoryValuation(afterState);
    expect(Number(beforeStock.warehouseValue) - Number(afterStock.warehouseValue)).toBe(900);

    // Journal balances to 0.00
    const journal = buildJournalEntries(afterState);
    expect(getJournalTotalsCheck(journal).balanced).toBe(true);

    // Start Trip transitions At Store -> Dispatched while retaining storeName
    const dispatched = await erpService.trips.dispatch(created.id, {
      dispatchDate: '2026-12-02',
      dispatchTime: '14:30',
    });
    expect(dispatched.status).toBe('Dispatched');
    expect(dispatched.storeName).toBe('Multan Cold Store');
    expect(dispatched.dispatchAt).toBe('2026-12-02T14:30');
  });

  it('rejects unpaid trip line without named party', async () => {
    await expect(
      erpService.trips.create({
        date: '2026-12-02',
        truck: 'LHR-99',
        from: 'Okara',
        to: 'Multan',
        position: 'Direct Dispatch',
        dispatchDate: '2026-12-02',
        dispatchTime: '10:00',
        goods: [
          {
            supplierId: '',
            commodity: 'Onion',
            entryQty: 100,
            entryUnit: 'KG',
            kgPerUnit: 1,
            entryRate: '100',
            paidAmount: '0.00',
          },
        ],
      })
    ).rejects.toThrow(/Named supplier is required/i);
  });

  it('allows cancelling AddTripPage draft without mutating trips or warehouse stock', async () => {
    const before = loadWorkspace();
    window.history.pushState({}, '', '/trips/new');
    render(<App />);

    expect(await screen.findByText('01 — Supplier & Commodity Purchase')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByText('Cancel trip draft?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Discard Draft' }));

    expect(await screen.findByRole('heading', { name: 'Registered Trips' })).toBeInTheDocument();
    const after = loadWorkspace();
    expect(after.trips.length).toBe(before.trips.length);
    expect(after.issues.length).toBe(before.issues.length);
  });
});
