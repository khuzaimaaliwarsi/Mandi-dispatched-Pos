import { hasWeightInput, resolveWeightPreview } from '../../domain/purchaseByWeight.mjs';
import { brokeragePayloadFields } from '../../domain/tripBrokerage.mjs';

// Convert the trip wizard draft to the validated API contract. Never guess identifiers.
export function buildTripCreatePayload(draft, units, accounts, idempotencyKey) {
  function accountId(value, paid) {
    if (Number(paid) === 0) return null;
    const found = accounts.filter((a) => a.id === value || a.label === value);
    if (found.length !== 1) throw new Error('Select a valid, unambiguous cash/bank account.');
    return found[0].id;
  }
  const position = draft.position === 'Direct Dispatch' ? 'Dispatched' : draft.position;
  if (!['Dispatched', 'At Store'].includes(position)) throw new Error('Invalid trip position.');
  return {
    registeredDate: draft.date,
    truckRegistration: draft.truck,
    originCity: draft.from,
    destinationCity: draft.to,
    driver: draft.driver,
    driverPhone: draft.driverPhone || '',
    notes: draft.notes,
    rdPartyId: draft.rdId || null,
    ...(draft.rdAllocations?.length ? { rdAllocations: draft.rdAllocations.map(({ rdPartyId, quantityKg }) => ({ rdPartyId, quantityKg })) } : {}),
    ...(draft.loadUnitId && draft.loadQuantity ? { tripLoad: { unitId: draft.loadUnitId, quantity: draft.loadQuantity, ...(draft.bagCount ? { bagCount: Number(draft.bagCount) } : {}) } } : {}),
    position,
    dispatchDate: position === 'Dispatched' ? draft.dispatchDate : undefined,
    dispatchTime: position === 'Dispatched' ? draft.dispatchTime : undefined,
    storeHolding: position === 'At Store' ? {
      storeName: draft.storeName, ownerName: draft.storeOwner,
      location: draft.storeLocation, phone: draft.storePhone,
    } : null,
    goods: draft.goods.map((g) => {
      const matched = units.filter((u) => u.active !== false && u.name === g.entryUnit);
      if (matched.length !== 1) throw new Error(`Select a valid unit for ${g.commodity}.`);
      const brokerage = brokeragePayloadFields(g);
      if (hasWeightInput(g)) resolveWeightPreview({...g, ...brokerage, kgPerUnit: matched[0].kgPerUnit});
      if ((brokerage.brokerageManualAmount != null || Number(brokerage.brokerageRatePerKg) > 0) && !g.brokerId) {
        throw new Error('Select a broker for brokerage.');
      }
      return {
        supplierId: g.supplierId || null, commodity: g.commodity, variety: g.variety,
        supplierBillRef: g.billRef, lotNumber: g.lotNumber || '', unitId: matched[0].id,
        ...(hasWeightInput(g) ? { inputWeightKg: g.inputWeightKg } : { entryQty: g.entryQty }),
        entryRate: g.entryRate,
        paidAmount: g.paidAmount, cashBankAccountId: accountId(g.paymentAccount, g.paidAmount),
        brokerId: g.brokerId || null, ...brokerage,
        brokerPaidAmount: g.brokerPaidAmount,
        brokerCashBankAccountId: accountId(g.brokerPaymentAccount, g.brokerPaidAmount),
      };
    }),
    expenses: draft.expenses.map((e) => ({
      expenseType: e.type, ledgerRole: e.role, partyId: e.partyId || null,
      details: e.details, amount: e.amount, paidAmount: e.paidAmount,
      cashBankAccountId: accountId(e.paymentAccount, e.paidAmount),
    })),
    bardanaItems: draft.bardanaItems.filter((b) => b.itemId || Number(b.sent)).map((b) => ({
      itemId: b.itemId, quantity: Number(b.sent), usedQty: Number(b.used || 0), returnQty: Number(b.back || 0),
    })),
    idempotencyKey,
  };
}
