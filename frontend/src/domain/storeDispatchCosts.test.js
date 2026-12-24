import { describe, expect, it } from 'vitest';
import { prepareDispatchCosts, remainingBardanaStock } from './storeDispatchCosts.mjs';

const expense = { role: 'Labour', partyId: 'party', amount: '5000', payMode: 'unpaid', paidAmount: '', accountId: '', details: '' };
describe('store dispatch costs', () => {
  it('prepares new truck expenses and Bardana quantities', () => {
    const result = prepareDispatchCosts([expense], [{ itemId: 'item', quantity: '100', usedQty: '20', returnQty: '5' }]);
    expect(result.expenses[0]).toMatchObject({ ledgerRole: 'Labour', amount: '5000', paidAmount: '0', cashBankAccountId: null });
    expect(result.bardanaItems[0]).toEqual({ itemId: 'item', quantity: 100, usedQty: 20, returnQty: 5 });
  });
  it('requires a party for unpaid expenses and an account for payments', () => {
    expect(() => prepareDispatchCosts([{ ...expense, partyId: '' }], [])).toThrow();
    expect(() => prepareDispatchCosts([{ ...expense, payMode: 'full' }], [])).toThrow();
    expect(prepareDispatchCosts([{ ...expense, partyId: '', payMode: 'full', accountId: 'bank' }], []).expenses[0].paidAmount).toBe('5000');
  });
  it('rejects invalid Bardana reconciliation and overpayments', () => {
    expect(() => prepareDispatchCosts([], [{ itemId: 'item', quantity: '10', usedQty: '9', returnQty: '2' }])).toThrow();
    expect(() => prepareDispatchCosts([{ ...expense, payMode: 'partial', paidAmount: '6000', accountId: 'bank' }], [])).toThrow();
  });
});

describe('Bardana store remaining', () => {
  it('subtracts issued and adds returned stock across rows', () => {
    expect(remainingBardanaStock('117', [{ itemId: 'a', quantity: '5', returnQty: '0' }], 'a')).toBe(112);
    expect(remainingBardanaStock(117, [
      { itemId: 'a', quantity: '10', returnQty: '2' },
      { itemId: 'a', quantity: '5', returnQty: '0' },
      { itemId: 'b', quantity: '50', returnQty: '0' },
    ], 'a')).toBe(104);
  });
  it('rejects invalid stock quantities', () => {
    expect(remainingBardanaStock(5, [{ itemId: 'a', quantity: '6', returnQty: '0' }], 'a')).toBeNull();
    expect(remainingBardanaStock(null, [], 'a')).toBeNull();
  });
});

it('posts Allahu Akbar as an Other expense with its own type', () => {
  const result = prepareDispatchCosts([{ ...expense, role: 'Allahu Akbar' }], []);
  expect(result.expenses[0]).toMatchObject({ expenseType: 'Allahu Akbar', ledgerRole: 'Other' });
});
