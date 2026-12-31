// Warehouse stock after issuing bags and receiving returned bags.
export function remainingBardana(available, issued, returned) {
  if (available == null || available === '') return null;
  const counts = [available, issued, returned].map(value => Number(value || 0));
  if (counts.some(value => !Number.isSafeInteger(value) || value < 0)) return null;
  const remaining = counts[0] - counts[1] + counts[2];
  return remaining < 0 ? null : remaining;
}

export function remainingBardanaStock(available, rows, itemId) {
  if (available == null || available === '') return null;
  let issued = 0, returned = 0;
  for (const row of rows.filter(row => row.itemId === itemId)) {
    const q = Number(row.quantity || 0), r = Number(row.returnQty || 0);
    if (!Number.isSafeInteger(q) || !Number.isSafeInteger(r) || q < 0 || r < 0 || r > q) return null;
    issued += q;
    returned += r;
  }
  return remainingBardana(available, issued, returned);
}

export function prepareDispatchCosts(expenses, bardana) {
  const validMoney = v => /^\d{1,12}(?:\.\d{1,2})?$/.test(String(v)) && Number(v) > 0;
  const validCount = v => /^\d+$/.test(String(v)) && Number.isSafeInteger(Number(v)) && Number(v) <= 1000000000;
  const result = expenses.map(e => {
    if (!validMoney(e.amount)) throw new Error('Enter a positive amount for every expense.');
    const paid = e.payMode === 'full' ? e.amount : e.payMode === 'unpaid' ? '0' : e.paidAmount;
    if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(String(paid)) || Number(paid) > Number(e.amount) ||
        (e.payMode === 'partial' && (Number(paid) <= 0 || Number(paid) >= Number(e.amount)))) {
      throw new Error('Enter a valid expense payment amount.');
    }
    if (Number(paid) < Number(e.amount) && !e.partyId) throw new Error('Select a party for unpaid or partial expenses.');
    if (Number(paid) > 0 && !e.accountId) throw new Error('Select a cash/bank account for paid expenses.');
    return { expenseType: e.role === 'Transporter' ? 'Truck Rent' : e.role === 'Store' ? 'Store Rent' : e.role, ledgerRole: (e.role === 'Allahu Akbar' || e.role === 'Store') ? 'Other' : e.role,
      partyId: e.partyId || null, amount: e.amount, paidAmount: paid, details: e.details,
      cashBankAccountId: Number(paid) > 0 ? e.accountId : null };
  });
  const items = bardana.map(b => {
    if (!b.itemId || !validCount(b.quantity) || Number(b.quantity) < 1 ||
        !validCount(b.usedQty) || !validCount(b.returnQty) ||
        Number(b.usedQty) + Number(b.returnQty) > Number(b.quantity)) {
      throw new Error('Select Bardana and enter valid whole quantities. Used + returned cannot exceed issued.');
    }
    return { itemId: b.itemId, quantity: Number(b.quantity), usedQty: Number(b.usedQty), returnQty: Number(b.returnQty) };
  });
  return { expenses: result, bardanaItems: items };
}
