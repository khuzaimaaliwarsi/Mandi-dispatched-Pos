import { beforeEach, describe, expect, it } from 'vitest';
import { erpService } from '@/services';
import { loadWorkspace, resetWorkspaceToEmpty } from '@/services/mock/storage';
import { addDaysIso, formatKarachiDateTime, todayKarachi } from '@/domain/dates';
import { getPartyBalances, getPartyStatementEvents } from '@/domain/parties';
import { allocateFromLots } from '@/domain/inventory';
import { calcTripTotals } from '@/domain/trips';
import { resolveCanonicalDocument } from '@/domain/documents';
import { getBardanaStockReport } from '@/domain/reports';

describe('Batch F19-A — Manual UAT Fixes & Financial Reporting Improvements', () => {
  const today = todayKarachi();
  const d5 = addDaysIso(today, -5);

  beforeEach(() => {
    resetWorkspaceToEmpty();
  });

  it('1. Party Ledger Summary: Gross 10,000 - Returns 7,500 = Net 2,500, Paid 4,000 -> Receivable 1,500 & ordered statement', async () => {
    const acc = await erpService.finance.createLiquidityAccount({
      kind: 'Cash',
      name: 'UAT Till',
      date: d5,
      amount: '50000.00',
    });
    const sup = await erpService.parties.create({
      name: 'Bilal Supplier',
      type: 'Bardana Vendor',
      phone: '0300-1234567',
    });

    const pur = await erpService.inventory.purchase({
      date: today,
      vendorId: sup.id,
      name: 'Mesh Bag',
      capacity: 50,
      qty: 200,
      cost: '50.00',
      retailPrice: '70.00',
      wholesalePrice: '65.00',
      policy: 'FIFO',
      payMode: 'partial',
      paidAmount: '4000.00',
      paymentAccount: `${acc.kind} · ${acc.name}`,
    });

    await erpService.inventory.supplierReturn({
      purchaseId: pur.id,
      date: today,
      qty: 150,
      reason: 'Damaged batch return',
      mode: 'CREDIT_REFUND',
    });

    const state = loadWorkspace();
    const bal = getPartyBalances(sup, state, today);
    expect(bal.grossBilled).toBe('10000.00');
    expect(bal.returnsTotal).toBe('7500.00');
    expect(bal.netBilled).toBe('2500.00');
    expect(bal.totalPaid).toBe('4000.00');
    expect(bal.totalReceived).toBe('0.00');
    expect(bal.payable).toBe('0.00');
    expect(bal.receivable).toBe('1500.00');
    expect(bal.outstandingLabel).toBe('1,500.00 Receivable');

    const events = getPartyStatementEvents(sup, state);
    expect(events.map((e) => e.kindOrder)).toEqual([0, 1, 2, 2]);
  });

  it('2 & 5. Bardana Next FIFO Cost, Average Cost, Stock Batches, Movements, Exact FIFO Allocation & Stock Report Totals', async () => {
    const sup = await erpService.parties.create({
      name: 'Lot Supplier',
      type: 'Bardana Vendor',
      phone: '0300-2223344',
    });

    const p1 = await erpService.inventory.purchase({
      date: d5,
      vendorId: sup.id,
      name: 'Jute Bag 50',
      capacity: 50,
      qty: 185,
      cost: '40.00',
      retailPrice: '60.00',
      wholesalePrice: '55.00',
      policy: 'FIFO',
      payMode: 'unpaid',
    });

    await erpService.inventory.purchase({
      date: today,
      vendorId: sup.id,
      name: 'Jute Bag 50',
      itemId: p1.itemId,
      capacity: 50,
      qty: 50,
      cost: '50.00',
      retailPrice: '60.00',
      wholesalePrice: '55.00',
      policy: 'FIFO',
      payMode: 'unpaid',
    });

    const items = await erpService.inventory.listItemsWithStock(today);
    expect(items[0].availableQty).toBe(235);
    expect(items[0].warehouseValue).toBe('9900.00');
    expect(items[0].avgCost).toBe('42.13');
    expect(items[0].nextUnitCost).toBe('40.00');
    expect(items[0].lots.length).toBe(2);

    const lotsMap = await erpService.inventory.listWarehouseLotsMap(today);
    const alloc = allocateFromLots(lotsMap[p1.itemId].lots, 100, today);
    const fifoCost = alloc.reduce((s, a) => s + Number(a.cost), 0);
    expect(fifoCost).toBe(4000);

    const movements = await erpService.inventory.getItemMovementHistory(p1.itemId);
    expect(movements.length).toBe(2);
    expect(movements[1].runningQty).toBe(235);
    expect(movements[1].runningValue).toBe('9900.00');

    const report = getBardanaStockReport(loadWorkspace(), { from: d5, to: today });
    expect(report.totals.openingQty).toBe(0);
    expect(report.totals.totalStockInQty).toBe(235);
    expect(report.totals.totalStockOutQty).toBe(0);
    expect(report.totals.damageValue).toBe('0.00');
    expect(report.totals.availableQty).toBe(235);
  });

  it('3, 4 & 6. Preserves Registration Date after Dispatch, Shows Sale Pending, and Resolves Purchase & Voucher Docs', async () => {
    const acc = await erpService.finance.createLiquidityAccount({
      kind: 'Cash',
      name: 'Main Till',
      date: d5,
      amount: '100000.00',
    });
    const sup = await erpService.parties.create({
      name: 'Farm Sup',
      type: 'Supplier',
      phone: '0300-7778899',
    });
    const bsup = await erpService.parties.create({
      name: 'Bag Sup',
      type: 'Bardana Vendor',
      phone: '0300-5554433',
    });

    const pur = await erpService.inventory.purchase({
      date: d5,
      vendorId: bsup.id,
      name: 'Bori',
      capacity: 50,
      qty: 10,
      cost: '100.00',
      payMode: 'full',
      paidAmount: '1000.00',
      paymentAccount: `${acc.kind} · ${acc.name}`,
    });

    const trip = await erpService.trips.create({
      date: d5,
      truck: 'LES-9988',
      from: 'Okara',
      to: 'Karachi',
      position: 'At Store',
      storeName: 'Okara Store',
      goods: [
        {
          supplierId: sup.id,
          commodity: 'Potato',
          entryUnit: 'KG',
          kgPerUnit: 1,
          entryQty: 100,
          entryRate: '50.00',
          payMode: 'partial',
          paidAmount: '2000.00',
          paymentAccount: `${acc.kind} · ${acc.name}`,
        },
      ],
    });

    const dispatched = await erpService.trips.dispatch(trip.id, {
      dispatchDate: today,
      dispatchTime: '10:30',
    });
    expect(dispatched.date).toBe(d5);

    const state = loadWorkspace();
    const totals = calcTripTotals(dispatched, state.issues, state.voids);
    expect(totals.hasSales).toBe(false);
    expect(totals.resultLabel).toBe('Sale pending');

    const tripDoc = resolveCanonicalDocument('trip', dispatched.id, state);
    const resultRow = tripDoc.summary.find((s) => s.label.startsWith('Trip Result'));
    expect(resultRow.value).toBe('Sale Pending');

    const purDoc = resolveCanonicalDocument('bardana-purchase', pur.id, state);
    expect(purDoc).not.toBeNull();
    expect(purDoc.ref).toBe('BPUR-00001');
    expect(purDoc.rawRef).toBe(pur.id);

    const voucherId = state.trips[0].goods[0].payments[0].voucher;
    const vDoc = resolveCanonicalDocument('voucher', voucherId, state);
    expect(vDoc).not.toBeNull();

    expect(formatKarachiDateTime('2026-12-04T01:30:00Z')).toContain('04/12/2026');
  });
});
