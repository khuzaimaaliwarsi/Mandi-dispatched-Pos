import { beforeEach, describe, expect, it } from 'vitest';
import { erpService } from '@/services';
import { loadWorkspace } from '@/services/mock/storage';
import { seedDemoWorkspaceInStorage } from '@/tests/fixtures/demoData';
import { buildJournalEntries, getAccountBalance, getJournalTotalsCheck } from '@/domain/accounting';
import { todayKarachi } from '@/domain/dates';

describe('Batch F10 Expense Management', () => {
  beforeEach(() => {
    window.localStorage.clear();
    seedDemoWorkspaceInStorage();
  });

  it('creates custom unique category, records paid expense, deducts cash, and reverses cleanly', async () => {
    const cat = await erpService.expenses.createCategory('Generator Fuel');
    expect(cat).toBe('Generator Fuel');

    await expect(erpService.expenses.createCategory('generator fuel')).rejects.toThrow(
      /already exists/i
    );

    const beforeJournal = buildJournalEntries(loadWorkspace());
    const cashBefore = getAccountBalance(beforeJournal, 'L:Cash · Main Cash Till');
    const opexBefore = getAccountBalance(beforeJournal, 'OPEX');

    const exp = await erpService.expenses.record({
      date: todayKarachi(),
      category: 'Generator Fuel',
      payee: 'PSO Pump',
      amount: '12500.00',
      cashBankAccount: 'Cash · Main Cash Till',
      reference: 'PSO-88',
      narration: 'Diesel for office generator',
      actor: 'Accountant Ali',
    });
    expect(exp.amount).toBe('12500.00');

    const midJournal = buildJournalEntries(loadWorkspace());
    expect(
      cashBefore.minus(getAccountBalance(midJournal, 'L:Cash · Main Cash Till')).toFixed(2)
    ).toBe('12500.00');
    expect(getAccountBalance(midJournal, 'OPEX').minus(opexBefore).toFixed(2)).toBe('12500.00');
    expect(getJournalTotalsCheck(midJournal).balanced).toBe(true);

    // Insufficient balance check
    await expect(
      erpService.expenses.record({
        date: todayKarachi(),
        category: 'Office Rent',
        amount: '9999999.00',
        cashBankAccount: 'Cash · Main Cash Till',
      })
    ).rejects.toThrow(/Insufficient balance/i);

    // Controlled reversal restores cash and OPEX
    const rev = await erpService.expenses.reverse(exp.id, {
      date: todayKarachi(),
      reason: 'Entered on wrong account',
      actor: 'Accountant Ali',
    });
    expect(rev.reversal).toBeTruthy();

    const afterJournal = buildJournalEntries(loadWorkspace());
    expect(getAccountBalance(afterJournal, 'L:Cash · Main Cash Till').toFixed(2)).toBe(
      cashBefore.toFixed(2)
    );
    expect(getAccountBalance(afterJournal, 'OPEX').toFixed(2)).toBe(opexBefore.toFixed(2));
    expect(getJournalTotalsCheck(afterJournal).balanced).toBe(true);
  });
});
