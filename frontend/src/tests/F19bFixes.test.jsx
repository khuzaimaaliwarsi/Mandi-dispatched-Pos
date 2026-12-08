import { beforeEach, describe, expect, it } from 'vitest';
import { erpService } from '@/services';
import { loadWorkspace, resetWorkspaceToEmpty } from '@/services/mock/storage';
import { addDaysIso, todayKarachi } from '@/domain/dates';
import { buildPartyStatement, getPartyBalances } from '@/domain/parties';
import { getGeneralLedgerReport } from '@/domain/reports';

describe('Batch F19-B — Manual UAT Financial & Inventory Corrections', () => {
  const today = todayKarachi();
  const d5 = addDaysIso(today, -5);

  beforeEach(() => {
    resetWorkspaceToEmpty();
  });

  it('1 & 2. Voided Invoice shows 0.00 due, rejects settlements, and summarizes Gross 5,000 / Returns 5,000 / Net 0 / Gross Rec 2,000 / Refund 2,000 / Net Rec 0', async () => {
    const acc = await erpService.finance.createLiquidityAccount({
      kind: 'Cash',
      name: 'Main Till',
      date: d5,
      amount: '50000.00',
    });
    const bsup = await erpService.parties.create({
      name: 'Bag Vendor',
      type: 'Bardana Vendor',
      phone: '0300-1112233',
    });
    const hassan = await erpService.parties.create({
      name: 'Hassan Ali',
      type: 'Bardana Customer',
      phone: '0321-9988776',
    });

    const pur = await erpService.inventory.purchase({
      date: d5,
      vendorId: bsup.id,
      name: 'Jute Bag',
      capacity: 50,
      qty: 100,
      cost: '40.00',
      retailPrice: '50.00',
      wholesalePrice: '45.00',
      policy: 'FIFO',
      payMode: 'unpaid',
    });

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
      narration: 'Full customer return',
      confirmPhysicalReturn: true,
    });

    const state = loadWorkspace();
    const stmt = buildPartyStatement(hassan, state, { to: today });
    const saleEvent = stmt.events.find((e) => e.source && e.ref === sale.invoice);
    expect(saleEvent.voided).toBe(true);
    expect(saleEvent.currentDue).toBe('0.00');
    expect(stmt.totalCurrentDue).toBe('0.00');

    await expect(
      erpService.settlements.post({
        direction: 'RECEIPT',
        scope: { type: 'SINGLE', obligationId: sale.invoice },
        amount: '1000.00',
        effectiveDate: today,
        cashBankAccount: `${acc.kind} · ${acc.name}`,
      })
    ).rejects.toThrow(/voided/i);

    const bal = getPartyBalances(hassan, state, today);
    expect(bal.grossBilled).toBe('5000.00');
    expect(bal.returnsTotal).toBe('5000.00');
    expect(bal.netBilled).toBe('0.00');
    expect(bal.grossReceived).toBe('2000.00');
    expect(bal.refundPaid).toBe('2000.00');
    expect(bal.totalReceived).toBe('0.00');
    expect(bal.receivable).toBe('0.00');
    expect(bal.payable).toBe('0.00');
    expect(bal.outstandingLabel).toBe('0.00 Balanced');

    const gl = getGeneralLedgerReport(state, { to: today, role: 'Bardana Customer' });
    expect(gl.rows[0].grossBilled).toBe('5000.00');
    expect(gl.rows[0].returnsTotal).toBe('5000.00');
    expect(gl.rows[0].grossReceived).toBe('2000.00');
    expect(gl.rows[0].refundPaid).toBe('2000.00');
    expect(gl.rows[0].totalReceived).toBe('0.00');
  });

  it('3 & 4. Preserves Opening Original Qty (500, not 510) after trip return, labels Customer Sale Return & Exchange Net 0 in movements', async () => {
    const acc = await erpService.finance.createLiquidityAccount({
      kind: 'Cash',
      name: 'Main Till',
      date: d5,
      amount: '50000.00',
    });
    const sup = await erpService.parties.create({
      name: 'Kisan Farm',
      type: 'Supplier',
      phone: '0300-4445566',
    });
    const bsup = await erpService.parties.create({
      name: 'Pak Jute',
      type: 'Bardana Vendor',
      phone: '0300-7778899',
    });
    const hassan = await erpService.parties.create({
      name: 'Hassan Ali',
      type: 'Bardana Customer',
      phone: '0321-9988776',
    });

    const op = await erpService.inventory.opening({
      date: d5,
      name: '50KG Bag',
      capacity: 50,
      qty: 500,
      rate: '40.00',
      retailPrice: '60.00',
      wholesalePrice: '55.00',
    });

    const pur = await erpService.inventory.purchase({
      date: d5,
      vendorId: bsup.id,
      itemId: op.itemId,
      name: '50KG Bag',
      capacity: 50,
      qty: 50,
      cost: '45.00',
      payMode: 'unpaid',
    });

    // Trip issues 100 from opening lot and returns 10
    const trip = await erpService.trips.create({
      date: d5,
      truck: 'LES-1122',
      from: 'Okara',
      to: 'Lahore',
      position: 'At Store',
      storeName: 'Store A',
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
      bardanaItems: [{ itemId: op.itemId, sent: 100, used: 90, back: 10 }],
    });
    expect(trip.id).toBeTruthy();

    // Sale + Void to verify Customer Sale Return batch & movement label
    const sale = await erpService.inventory.sale({
      date: today,
      walkIn: false,
      customerId: hassan.id,
      priceType: 'Retail',
      lines: [{ itemId: op.itemId, qty: 20, rate: '60.00' }],
      payMode: 'full',
      amountReceived: '1200.00',
      cashBankAccount: `${acc.kind} · ${acc.name}`,
    });
    await erpService.inventory.voidSale({
      invoiceId: sale.invoice,
      date: today,
      cashBankAccount: `${acc.kind} · ${acc.name}`,
      narration: 'Returned all 20 bags',
      confirmPhysicalReturn: true,
    });

    // Equal-value supplier exchange of 10 bags
    await erpService.inventory.supplierReturn({
      purchaseId: pur.id,
      date: today,
      qty: 10,
      reason: 'Stitched exchange',
      mode: 'EXCHANGE',
    });

    const items = await erpService.inventory.listItemsWithStock(today);
    const item = items.find((i) => i.id === op.itemId);
    const openingLot = item.lots.find((l) => l.sourceType === 'Opening Stock');
    expect(openingLot.originalQty).toBe(500);

    const custReturnLot = item.lots.find((l) => l.sourceType === 'Customer Sale Return');
    expect(custReturnLot).toBeTruthy();
    expect(custReturnLot.supplier).toBe('Hassan Ali');

    const exchangeLot = item.lots.find((l) => l.sourceType === 'Supplier Exchange');
    expect(exchangeLot).toBeTruthy();
    expect(exchangeLot.supplier).toBe('Pak Jute');

    const movements = await erpService.inventory.getItemMovementHistory(op.itemId);
    expect(movements.some((m) => m.movementType === 'Customer Sale Return (Hassan Ali)')).toBe(
      true
    );
    expect(movements.some((m) => m.movementType === 'Void Restore')).toBe(false);
    const exMove = movements.find((m) => m.movementType === 'Supplier Exchange (Pak Jute)');
    expect(exMove.qtyIn).toBe(10);
    expect(exMove.qtyOut).toBe(10);
    expect(exMove.netQty).toBe(0);
  });
});
