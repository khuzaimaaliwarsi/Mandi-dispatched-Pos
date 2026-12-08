import { beforeEach, describe, expect, it } from 'vitest';
import { erpService } from '@/services';
import { loadWorkspace, resetWorkspaceToEmpty, saveWorkspace } from '@/services/mock/storage';
import { todayKarachi } from '@/domain/dates';
import { buildBalanceSheet, buildTrialBalance, ensureUniqueChartCodes } from '@/domain/finance';
import { buildJournalEntries, getJournalTotalsCheck } from '@/domain/accounting';

describe('Batch F19-G — Chart of Accounts Duplicate Code Fix', () => {
  const today = todayKarachi();

  beforeEach(() => {
    resetWorkspaceToEmpty();
  });

  it('generates globally unique group-wise COA codes (Office Equipment gets 1-201, not 1-001) and rejects duplicate codes', async () => {
    const officeEquip = await erpService.finance.createChartAccount({
      name: 'Office Equipment',
      kind: 'Asset',
      group: 'Fixed Assets',
    });
    expect(officeEquip.code).toBe('1-201');

    const currAsset = await erpService.finance.createChartAccount({
      name: 'Prepaid Insurance',
      kind: 'Asset',
      group: 'Current Assets',
    });
    expect(currAsset.code).toBe('1-005');

    const liab = await erpService.finance.createChartAccount({
      name: 'Vehicle Loan',
      kind: 'Liability',
      group: 'Long-Term Liabilities',
    });
    expect(liab.code).toBe('2-201');

    const inc = await erpService.finance.createChartAccount({
      name: 'Scrap Income',
      kind: 'Income',
      group: 'Non-Operating Income',
    });
    expect(inc.code).toBe('3-201');

    const exp = await erpService.finance.createChartAccount({
      name: 'Marketing Expense',
      kind: 'Expense',
      group: 'Operating Expenses',
    });
    expect(exp.code).toBe('5-101');

    const allCoa = await erpService.finance.getChartOfAccounts();
    const codes = allCoa.map((a) => a.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(allCoa.find((a) => a.key === 'WIP').code).toBe('1-001');

    await expect(
      erpService.finance.createChartAccount({
        name: 'Duplicate Code Test',
        kind: 'Asset',
        group: 'Fixed Assets',
        code: '1-001',
      })
    ).rejects.toThrow(/already in use/i);
  });

  it('repairs existing duplicate custom COA codes (1-001) in-place without changing internal IDs, journal vouchers, TB, or BS', async () => {
    await erpService.finance.createLiquidityAccount({
      kind: 'Cash',
      name: 'Main Till',
      date: today,
      amount: '100000.00',
    });

    // Simulate legacy workspace where Office Equipment had duplicate code 1-001 and a posted JV
    const ws = loadWorkspace();
    ws.coa = [
      {
        id: 'GL-LEGACY-OE',
        code: '1-001',
        name: 'Office Equipment',
        kind: 'Asset',
        group: 'Fixed Assets',
      },
    ];
    ws.manualJournals = [
      {
        id: 'JV-LEGACY-1',
        date: today,
        desc: 'Buy printer',
        amount: '15000.00',
        lines: [
          { account: 'GL-LEGACY-OE', debit: '15000.00', credit: '0.00' },
          { account: 'L:Cash · Main Till', debit: '0.00', credit: '15000.00' },
        ],
      },
    ];
    const migrated = ensureUniqueChartCodes(ws);
    saveWorkspace(migrated);

    const state = loadWorkspace();
    const repaired = state.coa.find((c) => c.id === 'GL-LEGACY-OE');
    expect(repaired.id).toBe('GL-LEGACY-OE');
    expect(repaired.code).toBe('1-201');

    const coa = await erpService.finance.getChartOfAccounts();
    const codes = coa.map((a) => a.code);
    expect(new Set(codes).size).toBe(codes.length);

    const journal = buildJournalEntries(state);
    expect(getJournalTotalsCheck(journal).balanced).toBe(true);
    const tb = buildTrialBalance(state, { to: today });
    expect(tb.balanced).toBe(true);
    const bs = buildBalanceSheet(state, today);
    expect(bs.balanced).toBe(true);
    expect(bs.assets.find((a) => a.name === 'Office Equipment').amount).toBe('15000.00');
  });
});
