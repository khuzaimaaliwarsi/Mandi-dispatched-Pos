import { beforeEach, describe, expect, it } from 'vitest';
import { erpService } from '@/services';
import { resetWorkspaceToEmpty } from '@/services/mock/storage';
import { todayKarachi } from '@/domain/dates';

describe('Batch F09 Accounts & Finance — formula.md Fixtures', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('F-17: Cash opening 100k, bank 250k, transfer 25k -> cash 75k, bank 275k, total 350k, zero P&L impact', async () => {
    resetWorkspaceToEmpty();
    await erpService.finance.createLiquidityAccount({
      kind: 'Cash',
      name: 'Main Till',
      date: '2026-12-01',
      amount: '100000.00',
    });
    await erpService.finance.createLiquidityAccount({
      kind: 'Bank',
      name: 'HBL',
      date: '2026-12-01',
      amount: '250000.00',
    });

    await erpService.finance.transfer({
      date: '2026-12-02',
      fromAccount: 'Cash · Main Till',
      toAccount: 'Bank · HBL',
      amount: '25000.00',
      reference: 'DEP-01',
    });

    const details = await erpService.finance.listCashBankDetails('2026-12-02');
    expect(
      details.find((d) => d.name === 'Main Till' || d.label === 'Cash · Main Till')?.currentBalance
    ).toBe('75000.00');
    expect(details.find((d) => d.label === 'Bank · HBL')?.currentBalance).toBe('275000.00');

    const bs = await erpService.finance.getBalanceSheet('2026-12-02');
    expect(bs.totalAssets).toBe('350000.00');
    expect(bs.accumulatedResult).toBe('0.00');
    expect(bs.difference).toBe('0.00');
  });

  it('F-18: Opening cash 100k + bank 500k + stock 300k + AR 200k; AP 400k -> Assets 1.1M, Liab 400k, Equity 700k, TB 1.1M, diff 0', async () => {
    resetWorkspaceToEmpty();
    await erpService.finance.createLiquidityAccount({
      kind: 'Cash',
      name: 'Till',
      date: '2026-12-01',
      amount: '100000.00',
    });
    await erpService.finance.createLiquidityAccount({
      kind: 'Bank',
      name: 'Meezan',
      date: '2026-12-01',
      amount: '500000.00',
    });
    await erpService.inventory.opening({
      date: '2026-12-01',
      name: 'Cutover Bag',
      qty: 1000,
      rate: '300.00',
      policy: 'FIFO',
    });
    const cust = await erpService.parties.create({
      name: 'Cutover Client',
      type: 'Bardana Customer',
    });
    await erpService.parties.addOpeningBalance({
      partyId: cust.id,
      date: '2026-12-01',
      side: 'DEBIT',
      amount: '200000.00',
    });
    const sup = await erpService.parties.create({ name: 'Cutover Supplier', type: 'Supplier' });
    await erpService.parties.addOpeningBalance({
      partyId: sup.id,
      date: '2026-12-01',
      side: 'CREDIT',
      amount: '400000.00',
    });

    const bs = await erpService.finance.getBalanceSheet('2026-12-02');
    expect(bs.totalAssets).toBe('1100000.00');
    expect(bs.totalLiabilities).toBe('400000.00');
    expect(bs.totalEquity).toBe('700000.00');
    expect(bs.difference).toBe('0.00');

    const tb = await erpService.finance.getTrialBalance({ from: '', to: '2026-12-02' });
    expect(tb.totals.closingDr).toBe('1100000.00');
    expect(tb.totals.closingCr).toBe('1100000.00');
    expect(tb.balanced).toBe(true);
  });

  it('F-20: Owner contributes 100,000 and draws 30,000 via JV -> liquidity/equity +70,000, profit unchanged; blocks control accounts', async () => {
    // Reject control account posting
    await expect(
      erpService.finance.postJournal({
        date: todayKarachi(),
        desc: 'Invalid control JV',
        lines: [
          { account: 'AR', debit: '1000', credit: '0' },
          { account: 'OWNCAP', debit: '0', credit: '1000' },
        ],
      })
    ).rejects.toThrow(/protected/i);

    const beforeBs = await erpService.finance.getBalanceSheet(todayKarachi());

    await erpService.finance.postJournal({
      date: todayKarachi(),
      desc: 'Owner capital contribution',
      lines: [
        { account: 'L:Cash · Main Cash Till', debit: '100000.00', credit: '0' },
        { account: 'OWNCAP', debit: '0', credit: '100000.00' },
      ],
    });

    await erpService.finance.postJournal({
      date: todayKarachi(),
      desc: 'Owner drawings',
      lines: [
        { account: 'DRAW', debit: '30000.00', credit: '0' },
        { account: 'L:Cash · Main Cash Till', debit: '0', credit: '30000.00' },
      ],
    });

    const afterBs = await erpService.finance.getBalanceSheet(todayKarachi());
    expect(afterBs.accumulatedResult).toBe(beforeBs.accumulatedResult);
    expect(Number(afterBs.totalEquity) - Number(beforeBs.totalEquity)).toBe(70000);
    expect(afterBs.balanced).toBe(true);
    expect(afterBs.difference).toBe('0.00');

    const tb = await erpService.finance.getTrialBalance({ from: '', to: todayKarachi() });
    expect(tb.balanced).toBe(true);
  });
});
