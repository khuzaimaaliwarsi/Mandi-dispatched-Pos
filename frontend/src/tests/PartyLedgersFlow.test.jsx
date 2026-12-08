import { beforeEach, describe, expect, it } from 'vitest';
import { erpService } from '@/services';
import { loadWorkspace } from '@/services/mock/storage';
import { seedDemoWorkspaceInStorage } from '@/tests/fixtures/demoData';
import { buildJournalEntries, getAccountBalance, getJournalTotalsCheck } from '@/domain/accounting';
import { getBilledColumnLabel, getPartyBalances } from '@/domain/parties';
import { getGeneralLedgerReport } from '@/domain/reports';
import { D, add } from '@/domain/money';

describe('Batch F08 Party Ledgers, Openings, Statements & AR/AP Reconciliation', () => {
  beforeEach(() => {
    window.localStorage.clear();
    seedDemoWorkspaceInStorage();
  });

  it('F-24: Prior balance credit 25,000, purchase 120,000, payment 40,000 -> net payable 105,000 & clean date-filtered balance forward', async () => {
    const vendor = await erpService.parties.create({
      name: 'F24 Vendor',
      business: 'F24 Bags',
      phone: '0300-1110000',
      type: 'Bardana Vendor',
    });

    await erpService.parties.addOpeningBalance({
      partyId: vendor.id,
      date: '2026-11-01',
      side: 'CREDIT',
      amount: '25000.00',
      ref: 'CUTOVER-01',
    });

    await erpService.inventory.purchase({
      date: '2026-12-01',
      vendorId: vendor.id,
      name: 'F24 Bori',
      capacity: 50,
      qty: 1000,
      cost: '120.00',
      payMode: 'partial',
      paidAmount: '40000.00',
      paymentAccount: 'Bank · Meezan Bank',
    });

    const fullStmt = await erpService.parties.getStatement(vendor.id, {
      from: '',
      to: '2026-12-02',
    });
    expect(fullStmt.balancesAsOfTo.payable).toBe('105000.00');
    expect(fullStmt.closingBalance).toBe('-105000.00');

    // Filtered to December only: balance forward must be -25,000.00 (25,000 Cr), period credit 120,000, period debit 40,000
    const decStmt = await erpService.parties.getStatement(vendor.id, {
      from: '2026-12-01',
      to: '2026-12-02',
    });
    expect(decStmt.balanceForward).toBe('-25000.00');
    expect(decStmt.periodCredit).toBe('120000.00');
    expect(decStmt.periodDebit).toBe('40000.00');
    expect(decStmt.closingBalance).toBe('-105000.00');
    expect(decStmt.carriedCount).toBe(1);
  });

  it('reconciles total party receivables and payables against AR and AP control accounts', async () => {
    const dir = await erpService.parties.listWithBalances({ asOfDate: '9999-12-31' });
    const sumReceivable = dir.reduce((acc, p) => add(acc, p.receivable), D(0));
    const sumPayable = dir.reduce((acc, p) => add(acc, p.payable), D(0));

    const journal = buildJournalEntries(loadWorkspace());
    const arControl = getAccountBalance(journal, 'AR');
    const apControl = getAccountBalance(journal, 'AP'); // credit-normal (negative signed)

    expect(sumReceivable.toFixed(2)).toBe(arControl.toFixed(2));
    expect(sumPayable.toFixed(2)).toBe(apControl.abs().toFixed(2));
    expect(getJournalTotalsCheck(journal).balanced).toBe(true);
  });

  it('updates party profile with multiple bank accounts and settles overall balance via Pay All', async () => {
    const updated = await erpService.parties.updateProfile('PTY-TRN-1', {
      name: 'Iqbal Goods',
      business: 'Iqbal Transport Co.',
      phone: '0302-5558899',
      address: 'Lahore',
      banks: [
        {
          bank: 'HBL',
          branch: 'Badami Bagh',
          title: 'Iqbal Transport',
          iban: 'PK11HABB0001234567',
        },
      ],
    });
    expect(updated.banks.length).toBe(1);

    // Pay All on PTY-TRN-1 (38,000.00 from TRP-00002)
    const res = await erpService.settlements.post({
      direction: 'PAY',
      scope: { type: 'PARTY', partyId: 'PTY-TRN-1' },
      mode: 'OLDEST_FIRST',
      amount: '38000.00',
      effectiveDate: '2026-12-02',
      cashBankAccount: 'Bank · Meezan Bank',
    });
    expect(res.amount).toBe('38000.00');

    const history = await erpService.parties.getPaymentHistory('PTY-TRN-1');
    expect(history.length).toBeGreaterThanOrEqual(2);
    expect(getJournalTotalsCheck(buildJournalEntries(loadWorkspace())).balanced).toBe(true);
  });

  it('UAT-07: computes Opening Balance, Purchases/Billed, Paid, Received, Receivable, Payable, and Payable/Receivable Net Outstanding without counting opening as new purchases', async () => {
    const supplier = await erpService.parties.create({
      name: 'Bilal Ahmed',
      type: 'Bardana Vendor',
      phone: '0300-1122334',
    });

    await erpService.inventory.purchase({
      date: '2026-12-02',
      vendorId: supplier.id,
      name: 'UAT-07 Bag',
      capacity: 50,
      qty: 100,
      cost: '100.00',
      retailPrice: '130.00',
      wholesalePrice: '120.00',
      policy: 'FIFO',
      payMode: 'partial',
      paidAmount: '4000.00',
      paymentAccount: 'Cash · Main Cash Till',
    });

    const state = loadWorkspace();
    const bal = getPartyBalances(supplier, state, '2026-12-02');
    expect(bal.openingBalance).toBe('0.00');
    expect(bal.totalBilled).toBe('10000.00');
    expect(bal.totalPaid).toBe('4000.00');
    expect(bal.totalReceived).toBe('0.00');
    expect(bal.receivable).toBe('0.00');
    expect(bal.payable).toBe('6000.00');
    expect(bal.outstandingLabel).toBe('6,000.00 Payable');

    // Add an opening payable on the same supplier and verify it does NOT inflate totalBilled
    await erpService.parties.addOpeningBalance({
      partyId: supplier.id,
      date: '2026-12-01',
      side: 'CREDIT',
      amount: '5000.00',
      ref: 'OP-BILAL',
    });
    const withOpening = loadWorkspace();
    const balWithOp = getPartyBalances(supplier, withOpening, '2026-12-02');
    expect(balWithOp.openingLabel).toBe('5,000.00 Payable');
    expect(balWithOp.totalBilled).toBe('10000.00');
    expect(balWithOp.payable).toBe('11000.00');
    expect(balWithOp.outstandingLabel).toBe('11,000.00 Payable');

    const gl = getGeneralLedgerReport(withOpening, { to: '2026-12-02', role: 'Bardana Vendor' });
    const row = gl.rows.find((r) => r.id === supplier.id);
    expect(row.totalBilled).toBe('10000.00');
    expect(row.totalPaid).toBe('4000.00');
    expect(row.outstandingLabel).toBe('11,000.00 Payable');

    expect(getBilledColumnLabel('Bardana Vendor')).toBe('Total Purchases');
    expect(getBilledColumnLabel('Receiver')).toBe('Total Billed / Sales');
    expect(getBilledColumnLabel('Broker')).toBe('Total Brokerage');
    expect(getBilledColumnLabel('')).toBe('Purchases / Billed');
  });
});
