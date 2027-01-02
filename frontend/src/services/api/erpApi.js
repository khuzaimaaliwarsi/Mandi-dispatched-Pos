import { apiRequest } from './client';

function qs(params = {}) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      sp.set(k, String(v));
    }
  }
  const str = sp.toString();
  return str ? `?${str}` : '';
}

function asDateParam(arg) {
  if (typeof arg === 'string') return { asOfDate: arg };
  if (arg && typeof arg === 'object' && !Array.isArray(arg)) return arg;
  return {};
}

function mapItem(i) {
  return {
    ...i,
    capacity: Number(i.capacity_kg),
    policy: i.rotation_policy,
    cost: i.current_purchase_cost,
    retailPrice: i.retail_price,
    wholesalePrice: i.wholesale_price,
    availableQty: Number(i.available_qty),
  };
}

function mapUnit(unit) {
  const factor = unit.kg_per_unit ?? unit.kgPerUnit ?? null;
  return { ...unit, kgPerUnit: factor === null ? null : Number(factor) };
}

function partyFilters(filters) {
  return typeof filters === 'string' ? { role: filters } : (filters ?? {});
}

function mapParty(party) {
  return { ...party, type: party.ledger_role ?? party.ledgerRole ?? party.type };
}

function mapCashBankAccount(account) {
  return {
    ...account,
    label: account.name,
    accountKey: account.id,
    bank: account.bank_or_location,
    number: account.account_number,
    openingBalance: account.opening_balance,
    currentBalance: account.balance,
  };
}

function cashBankPayload(payload) {
  const kind = String(payload.kind ?? '').trim().toUpperCase();
  if (kind !== 'CASH' && kind !== 'BANK') throw new Error('Select Cash or Bank.');
  return {
    kind,
    name: payload.name,
    bankOrLocation: payload.bankOrLocation ?? payload.bank ?? '',
    accountNumber: payload.accountNumber ?? payload.number ?? '',
    openingDate: payload.openingDate ?? payload.date,
    openingBalance: payload.openingBalance ?? payload.amount ?? '0.00',
  };
}

function moneyText(value) {
  if (value === null || value === undefined || !/^-?\d+(?:\.\d+)?$/.test(String(value))) return '—';
  return Number(value).toLocaleString('en-PK', {minimumFractionDigits:2,maximumFractionDigits:2});
}
function buildPurchaseDocument(p, profile) {
  const amount = value => `Rs. ${moneyText(value)}`;
  const status = p.due == null ? 'Unknown' : Number(p.due) === 0 ? 'Settled' : Number(p.paid) > 0 || Number(p.credits) > 0 ? 'Partial' : 'Unpaid';
  return {
    kind:'bardana-purchase', id:p.id, title:'Bardana Stock Purchase Invoice', ref:p.displayRef,
    date:p.date, status, partyName:p.supplierName, profile:profile || {},
    metadata:[{label:'Supplier Bill Ref',value:p.reference || '—'}, {label:'Batch / Lot',value:p.batch || '—'}, {label:'Expiry',value:p.expiry || '—'}],
    items:[{name:p.itemName,qty:String(p.qty)+' pcs',rate:moneyText(p.unitCost),discount:'0.00',total:moneyText(p.total)}],
    summary:[{label:'Original Purchase Amount',value:amount(p.total),emphasize:true}, {label:'Net Paid',value:amount(p.paid)}, {label:'Returns / Credits Applied',value:amount(p.credits)}, {label:'Outstanding Payable',value:amount(p.due),emphasize:true}],
    payments:(p.payments || []).map(pm=>({date:pm.date,voucher:pm.voucher,account:pm.account,amount:moneyText(pm.amount)})),
    actor:p.actor || '—',generatedAt:new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Karachi',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())
  };
}
async function getPurchaseDocument(id) {
  const [result, company] = await Promise.all([
    apiRequest(`/api/v1/inventory/purchases/${encodeURIComponent(id)}`),
    apiRequest('/api/v1/settings/profile'),
  ]);
  return buildPurchaseDocument(result.purchase, company.profile);
}

export const erpApi = {
  auth: {
    me: () => apiRequest('/api/v1/auth/me'),
    getBranding: async () => (await apiRequest('/api/v1/auth/branding')).branding,
    login: (payload) => apiRequest('/api/v1/auth/login', { method: 'POST', body: payload }),
    verifyCredentials: (payload) =>
      apiRequest('/api/v1/auth/verify-credentials', { method: 'POST', body: payload }),
    logout: () => apiRequest('/api/v1/auth/logout', { method: 'POST' }),
    updateProfile: (payload) =>
      apiRequest('/api/v1/auth/profile', { method: 'PATCH', body: payload }),
    changePassword: (payload) =>
      apiRequest('/api/v1/auth/change-password', { method: 'POST', body: payload }),
  },
  dashboard: {
    getMetrics: (asOfDate) =>
      apiRequest(`/api/v1/reports/dashboard-metrics${qs(asDateParam(asOfDate))}`),
  },
  documents: {
    get: (kind, id) => {
      if (kind === 'bardana-purchase' || (kind === 'auto' && /^BPUR-/i.test(id || ''))) return getPurchaseDocument(id);
      const reference = id ?? kind;
      return apiRequest(`/api/v1/documents/${encodeURIComponent(reference)}`).then((r) => {
        if (!r?.document?.kind) throw new Error('Invalid business document response');
        if (r.document.kind === 'bardana-purchase') return getPurchaseDocument(r.document.id);
        return r.document;
      });
    },
  },
  stores: {
    confirmBags: (storeId, receiptId, payload) => apiRequest(`/api/v1/stores/${encodeURIComponent(storeId)}/receipts/${encodeURIComponent(receiptId)}/confirm-bags`, { method: 'POST', body: payload }).then(r => r.count),
    list: () => apiRequest('/api/v1/stores').then((r) => r.stores),
    create: (payload) => apiRequest('/api/v1/stores', { method: 'POST', body: payload }).then((r) => r.store),
    heldTrips: (id) => apiRequest(`/api/v1/stores/${encodeURIComponent(id)}/held-trips`).then((r) => r.trips),
    receipts: (id) => apiRequest(`/api/v1/stores/${encodeURIComponent(id)}/receipts`).then((r) => r.receipts),
    ledger: (id) => apiRequest(`/api/v1/stores/${encodeURIComponent(id)}/ledger`).then((r) => r.movements),
    dispatches: (id) => apiRequest(`/api/v1/stores/${encodeURIComponent(id)}/dispatches`).then((r) => r.dispatches),
    dispatch: (id, payload) => apiRequest(`/api/v1/stores/${encodeURIComponent(id)}/dispatches`, {method: 'POST', body: payload}).then((r) => r.dispatch),
    linkTrip: (id, dispatchId) => apiRequest(`/api/v1/stores/${encodeURIComponent(id)}/dispatches/${encodeURIComponent(dispatchId)}/link-trip`, {method: 'POST'}).then((r) => r.trip),
  },
  settings: {
    getProfile: () => apiRequest('/api/v1/settings/profile').then((r) => r.profile),
    updateProfile: (payload) =>
      apiRequest('/api/v1/settings/profile', { method: 'PATCH', body: payload }).then(
        (r) => r.profile
      ),
    getUnits: (filters = {}) =>
      apiRequest(`/api/v1/settings/units${qs(filters)}`).then((r) => r.units.map(mapUnit)),
    createUnit: (payload) =>
      apiRequest('/api/v1/settings/units', {
        method: 'POST',
        body: { name: payload.name.trim(), kgPerUnit: Number(payload.kgPerUnit) },
      }).then((r) => mapUnit(r.unit)),
    updateUnit: (id, payload) =>
      apiRequest(`/api/v1/settings/units/${id}`, {
        method: 'PATCH',
        body: {
          ...payload,
          ...(payload.name !== undefined ? { name: payload.name.trim() } : {}),
          ...(payload.kgPerUnit !== undefined ? { kgPerUnit: Number(payload.kgPerUnit) } : {}),
        },
      }).then((r) => mapUnit(r.unit)),
    deleteUnit: (id) =>
      apiRequest(`/api/v1/settings/units/${id}`, {
        method: 'PATCH',
        body: { active: false },
      }).then((r) => r.unit),
    getExpenseCategories: () =>
      apiRequest('/api/v1/settings/expense-categories').then((r) => r.categories),
    createExpenseCategory: (payload) =>
      apiRequest('/api/v1/settings/expense-categories', { method: 'POST', body: payload }).then(
        (r) => r.category
      ),
    getAccountingPeriods: () =>
      apiRequest('/api/v1/settings/accounting-periods').then((r) => r.periods),
    createAccountingPeriod: (payload) =>
      apiRequest('/api/v1/settings/accounting-periods', { method: 'POST', body: payload }).then(
        (r) => r.period
      ),
    lockAccountingPeriod: (id) =>
      apiRequest(`/api/v1/settings/accounting-periods/${id}/lock`, { method: 'POST' }).then(
        (r) => r.period
      ),
  },
  parties: {
    list: (filters = {}) =>
      apiRequest(`/api/v1/parties${qs(partyFilters(filters))}`).then((r) => r.parties.map(mapParty)),
    listWithBalances: (filters = {}) =>
      apiRequest(`/api/v1/parties/balances${qs(partyFilters(filters))}`).then((r) => r.parties.map(mapParty)),
    create: (payload) =>
      apiRequest('/api/v1/parties', {
        method: 'POST',
        body: {
          name: payload.name,
          business: payload.business,
          phone: payload.phone,
          address: payload.address,
          ledgerRole: payload.ledgerRole ?? payload.type,
        },
      }).then((r) => mapParty(r.party)),
    update: (id, payload) =>
      apiRequest(`/api/v1/parties/${id}`, { method: 'PATCH', body: payload }).then((r) => mapParty(r.party)),
    updateProfile: (id, payload) =>
      apiRequest(`/api/v1/parties/${id}`, { method: 'PATCH', body: payload }).then((r) => mapParty(r.party)),
    listBanks: (id) => apiRequest(`/api/v1/parties/${id}/banks`).then((r) => r.banks),
    createBank: (id, payload) =>
      apiRequest(`/api/v1/parties/${id}/banks`, { method: 'POST', body: payload }).then(
        (r) => r.bank
      ),
    addOpeningBalance: (payload) =>
      apiRequest(`/api/v1/parties/${payload.partyId}/openings`, { method: 'POST', body: { effectiveDate: payload.date, side: payload.side, amount: payload.amount, reference: payload.ref } }).then(
        (r) => r.opening
      ),
    getStatement: (id, filters = {}) =>
      apiRequest(`/api/v1/parties/${id}/statement${qs(filters)}`).then((r) => r.statement),
    getPaymentHistory: (id, filters = {}) =>
      apiRequest(`/api/v1/parties/${id}/payments${qs(filters)}`).then((r) => r.vouchers),
  },
  trips: {
    getNextId: () => Promise.resolve('AUTO'),
    list: (filters = {}) => apiRequest(`/api/v1/trips${qs(filters)}`).then((r) => r.trips),
    get: (id) => {
      if (!id || id === 'undefined') return Promise.reject(new Error('Invalid trip ID'));
      return apiRequest(`/api/v1/trips/${id}`).then((r) => r.trip);
    },
    storeStock: (id) => apiRequest(`/api/v1/trips/${encodeURIComponent(id)}/store-stock`).then((r) => r.lots),
    startFromStore: (id, payload) => apiRequest(`/api/v1/trips/${encodeURIComponent(id)}/start-from-store`, {
      method: 'POST', body: payload,
    }).then((r) => r.dispatch),
    create: (payload) =>
      apiRequest('/api/v1/trips', { method: 'POST', body: payload }).then((r) => r.trip),
    update: (id, payload) => {
      if (!id || id === 'undefined') return Promise.reject(new Error('Invalid trip ID'));
      return apiRequest(`/api/v1/trips/${id}`, { method: 'PATCH', body: payload }).then(
        (r) => r.trip
      );
    },
    revise: (id, payload) => {
      if (!id || id === 'undefined') return Promise.reject(new Error('Invalid trip ID'));
      return apiRequest(`/api/v1/trips/${id}/revisions`, { method: 'POST', body: payload });
    },
    dispatch: (id, payload) => {
      if (!id || id === 'undefined') return Promise.reject(new Error('Invalid trip ID'));
      return apiRequest(`/api/v1/trips/${id}/dispatch`, { method: 'POST', body: payload }).then(
        (r) => r.trip
      );
    },
    arrive: (id, payload) =>
      apiRequest(`/api/v1/trips/${id}/arrive`, { method: 'POST', body: payload }).then(
        (r) => r.trip
      ),
    close: (id, payload) =>
      apiRequest(`/api/v1/trips/${id}/close`, { method: 'POST', body: payload }).then(
        (r) => r.trip
      ),
  },
  saafiBikri: {
    append: (tripId, payload) =>
      apiRequest(`/api/v1/trips/${tripId}/saafi-bikri`, { method: 'POST', body: { ...payload, netAmount: payload.netAmount ?? payload.amount } }).then(
        (r) => r.sale
      ),
    void: (tripIdOrPayload, maybePayload) => {
      const id =
        typeof tripIdOrPayload === 'object' && tripIdOrPayload !== null
          ? tripIdOrPayload.tripId || tripIdOrPayload.id
          : tripIdOrPayload;
      const raw =
        typeof tripIdOrPayload === 'object' && tripIdOrPayload !== null
          ? tripIdOrPayload
          : maybePayload || {};
      const body = {
        ...raw,
        effectiveDate: raw.effectiveDate || raw.date,
        reason: raw.reason || raw.narration || raw.details,
        cashBankAccountId:
          raw.cashBankAccountId ||
          raw.cashBankAccount ||
          raw.refundAccountId ||
          raw.refundAccount ||
          raw.accountId,
      };
      return apiRequest(`/api/v1/trips/${id}/saafi-void`, { method: 'POST', body }).then(
        (r) => r.void
      );
    },
    attachBill: (tripId, payload) =>
      apiRequest(`/api/v1/attachments/trip/${tripId}`, { method: 'POST', body: { fileName: payload.name, mimeType: payload.type, base64Data: payload.data } }).then(
        (r) => r.attachment
      ),
    getBill: (id) => apiRequest(`/api/v1/attachments/${id}`).then((r) => r.attachment ?? r),
    getPayments: (tripId) =>
      apiRequest(`/api/v1/trips/${encodeURIComponent(tripId)}/payments`).then((r) => {
        if (!Array.isArray(r?.vouchers)) throw new Error('Invalid trip payment history response');
        return r.vouchers;
      }),
    removeBill: (id) => apiRequest(`/api/v1/attachments/trip/${id}`, { method: 'DELETE' }),
  },
  inventory: {
    listItems: (asOfDate) =>
      apiRequest(`/api/v1/inventory/items${qs(asDateParam(asOfDate))}`).then((r) =>
        r.items.map(mapItem)
      ),
    listItemsWithStock: (asOfDate) =>
      apiRequest(`/api/v1/inventory/items${qs(asDateParam(asOfDate))}`).then((r) =>
        r.items.map(mapItem)
      ),
    updateItem: (id, payload) =>
      apiRequest(`/api/v1/inventory/items/${id}`, { method: 'PATCH', body: payload }).then((r) =>
        mapItem(r.item)
      ),
    opening: (payload) =>
      apiRequest('/api/v1/inventory/openings', { method: 'POST', body: payload }).then(
        (r) => r.opening
      ),
    purchase: (payload) =>
      apiRequest('/api/v1/inventory/purchases', {
        method: 'POST',
        body: {
          ...payload,
          supplierPartyId: payload.supplierPartyId ?? payload.vendorId,
          effectiveDate: payload.effectiveDate ?? payload.date,
          quantity: payload.quantity ?? payload.qty,
          unitCost: payload.unitCost ?? payload.cost,
          expiryDate: payload.expiryDate ?? (payload.expiry || null),
          supplierBillRef: payload.supplierBillRef ?? payload.reference,
          cashBankAccountId: payload.cashBankAccountId ?? (payload.paymentAccount || null),
        },
      }).then((r) => r.purchase),
    sale: (payload) =>
      apiRequest('/api/v1/inventory/sales', { method: 'POST', body: payload }).then((r) => r.sale),
    voidSale: (invoiceId, payload) =>
      apiRequest(`/api/v1/inventory/sales/${invoiceId}/void`, {
        method: 'POST',
        body: payload,
      }).then((r) => r.void),
    issue: (payload) =>
      apiRequest('/api/v1/inventory/issues', {
        method: 'POST',
        body: {
          ...payload,
          effectiveDate: payload.effectiveDate ?? payload.date,
          quantity: payload.quantity ?? payload.qty,
        },
      }).then((r) => r.issue),
    issueToTrip: (payload) =>
      apiRequest('/api/v1/inventory/issues', {
        method: 'POST',
        body: {
          ...payload,
          effectiveDate: payload.effectiveDate ?? payload.date,
          quantity: payload.quantity ?? payload.qty,
        },
      }).then((r) => r.issue),
    reconcileIssue: (issueIdOrPayload, maybePayload) => {
      const id =
        typeof issueIdOrPayload === 'object' && issueIdOrPayload !== null
          ? issueIdOrPayload.issueId || issueIdOrPayload.id
          : issueIdOrPayload;
      const body =
        typeof issueIdOrPayload === 'object' && issueIdOrPayload !== null
          ? issueIdOrPayload
          : maybePayload;
      return apiRequest(`/api/v1/inventory/issues/${id}/reconcile`, {
        method: 'POST',
        body,
      }).then((r) => r.reconciliation);
    },
    reconcileTripIssue: (issueIdOrPayload, maybePayload) => {
      const id =
        typeof issueIdOrPayload === 'object' && issueIdOrPayload !== null
          ? issueIdOrPayload.issueId || issueIdOrPayload.id
          : issueIdOrPayload;
      const body =
        typeof issueIdOrPayload === 'object' && issueIdOrPayload !== null
          ? issueIdOrPayload
          : maybePayload;
      return apiRequest(`/api/v1/inventory/issues/${id}/reconcile`, {
        method: 'POST',
        body,
      }).then((r) => r.reconciliation);
    },
    adjust: (payload) =>
      apiRequest('/api/v1/inventory/adjustments', { method: 'POST', body: payload }).then(
        (r) => r.adjustment
      ),
    stockOut: (payload) =>
      apiRequest('/api/v1/inventory/adjustments', { method: 'POST', body: payload }).then(
        (r) => r.adjustment
      ),
    tally: (payload) =>
      apiRequest('/api/v1/inventory/adjustments', { method: 'POST', body: payload }).then(
        (r) => r.adjustment
      ),
    supplierReturn: (payload) =>
      apiRequest('/api/v1/inventory/supplier-returns', {
        method: 'POST',
        body: {
          ...payload,
          effectiveDate: payload.effectiveDate ?? payload.date,
          quantity: payload.quantity ?? payload.qty,
          exchangeExpiry: payload.exchangeExpiry || null,
        },
      }).then((r) => r.return),
    listMovements: (filters = {}) =>
      apiRequest(`/api/v1/inventory/movements${qs(filters)}`).then((r) => r.movements),
    listPurchases: () => apiRequest('/api/v1/inventory/purchases').then((r) => r.purchases),
    listSalesInvoices: (filters = {}) =>
      apiRequest(`/api/v1/inventory/sales${qs(filters)}`).then((r) => r.sales),
    listTripIssues: (filters = {}) =>
      apiRequest(`/api/v1/inventory/issues${qs(filters)}`).then((r) => r.issues),
    listWarehouseLotsMap: (asOfDate) =>
      apiRequest(`/api/v1/inventory/lots${qs(asDateParam(asOfDate))}`).then((r) => {
        const map = {};
        for (const lot of r.lots || []) {
          if (!map[lot.itemId]) map[lot.itemId] = { lots: [] };
          map[lot.itemId].lots.push(lot);
        }
        return map;
      }),
    listEligibleSupplierReturnLots: (itemId) =>
      apiRequest(`/api/v1/inventory/supplier-return-lots${qs({ itemId })}`).then((r) => r.lots),
    getInvoice: (id) => apiRequest(`/api/v1/inventory/sales/${id}`).then((r) => r.invoice),
    getSaleInvoice: (id) => apiRequest(`/api/v1/inventory/sales/${id}`).then((r) => r.invoice),
    getItemMovementHistory: (id) =>
      apiRequest(`/api/v1/inventory/items/${id}/movements`).then((r) => r.movements),
  },
  settlements: {
    listObligations: (filters = {}) =>
      apiRequest(`/api/v1/settlements/obligations${qs(filters)}`).then((r) => r.obligations),
    getEligible: ({ direction, scope, effectiveDate }) => {
      if (!scope || !['SINGLE', 'PARTY', 'TRIP'].includes(scope.type)) throw new Error('Select a valid settlement scope.');
      if (scope.type === 'PARTY' && !scope.partyId) throw new Error('Missing party identifier.');
      if (scope.type === 'TRIP' && !scope.tripId) throw new Error('Missing trip identifier.');
      if (scope.type === 'SINGLE' && !scope.obligationId && !scope.sourceDocumentId) throw new Error('Missing bill identifier.');
      return apiRequest(`/api/v1/settlements/obligations${qs({
        direction: direction === 'RECEIPT' ? 'AR' : 'AP',
        scopeType: scope.type === 'PARTY' ? 'ALL' : scope.type,
        partyId: scope.partyId, tripId: scope.tripId, obligationId: scope.obligationId,
        sourceDocumentId: scope.sourceDocumentId, effectiveDate,
      })}`).then((r) => r.obligations.map((o) => ({
        ...o, partyId: o.party_id, date: String(o.effective_date).slice(0, 10),
        ref: o.display_code, displayRef: o.display_code, desc: o.obligation_kind,
        seq: Number(o.posting_seq), due: o.due_amount, amount: o.due_amount,
        payments: [], credits: [],
      })));
    },
    previewAllocation: (payload) =>
      apiRequest('/api/v1/settlements/preview', { method: 'POST', body: payload }),
    post: (payload) =>
      apiRequest('/api/v1/settlements', { method: 'POST', body: payload }).then((r) => r.voucher),
    applyAdvances: (payload) => apiRequest('/api/v1/settlements/apply-advances', { method: 'POST', body: payload }),
    reverse: (id, payload) =>
      apiRequest(`/api/v1/settlements/${id}/reverse`, { method: 'POST', body: payload }).then(
        (r) => r.reversal
      ),
  },
  finance: {
    chart: () => apiRequest('/api/v1/finance/chart-accounts').then((r) => r.accounts),
    getChartOfAccounts: () => apiRequest('/api/v1/finance/chart-accounts').then((r) => r.accounts),
    createChartAccount: (payload) =>
      apiRequest('/api/v1/finance/chart-accounts', { method: 'POST', body: payload }).then(
        (r) => r.account
      ),
    accounts: (asOfDate) =>
      apiRequest(`/api/v1/finance/cash-bank${qs(asDateParam(asOfDate))}`).then((r) =>
        r.accounts.map(mapCashBankAccount)
      ),
    listLiquidityAccounts: (asOfDate) =>
      apiRequest(`/api/v1/finance/cash-bank${qs(asDateParam(asOfDate))}`).then((r) =>
        r.accounts.map(mapCashBankAccount).filter((a) => a.active !== false)
      ),
    listCashBankDetails: (asOfDate) =>
      apiRequest(`/api/v1/finance/cash-bank${qs(asDateParam(asOfDate))}`).then((r) =>
        r.accounts.map(mapCashBankAccount)
      ),
    createLiquidity: async (payload) =>
      apiRequest('/api/v1/finance/cash-bank', { method: 'POST', body: cashBankPayload(payload) }).then(
        (r) => mapCashBankAccount(r.account)
      ),
    createLiquidityAccount: async (payload) =>
      apiRequest('/api/v1/finance/cash-bank', { method: 'POST', body: cashBankPayload(payload) }).then(
        (r) => mapCashBankAccount(r.account)
      ),
    transfer: (payload) =>
      apiRequest('/api/v1/finance/transfers', {
        method: 'POST',
        body: {
          fromAccountId: payload.fromAccountId ?? payload.fromAccount,
          toAccountId: payload.toAccountId ?? payload.toAccount,
          effectiveDate: payload.effectiveDate ?? payload.date,
          amount: payload.amount,
          reference: payload.reference,
          narration: payload.narration,
          idempotencyKey: payload.idempotencyKey,
        },
      }).then((r) => r.transfer),
    postJournal: (payload) =>
      apiRequest('/api/v1/finance/journals', { method: 'POST', body: payload }).then(
        (r) => r.journal
      ),
    listJournals: () =>
      apiRequest('/api/v1/finance/journals').then((r) => r.journals),
    getAccountStatement: (accountId, filters = {}) =>
      apiRequest(`/api/v1/finance/cash-bank/${encodeURIComponent(accountId)}/statement${qs(filters)}`),
    getBalanceSheet: (asOfDate) =>
      apiRequest(`/api/v1/reports/balance-sheet${qs(asDateParam(asOfDate))}`),
    getCashBook: (filters = {}) => apiRequest(`/api/v1/finance/cash-book${qs(filters)}`),
    trialBalance: (asOfDate) =>
      apiRequest(`/api/v1/finance/trial-balance${qs(asDateParam(asOfDate))}`),
    getTrialBalance: (range = {}) =>
      apiRequest(`/api/v1/finance/trial-balance-period${qs(typeof range === 'string' ? { to: range } : { from: range.from, to: range.to ?? range.asOfDate })}`),
  },
  expenses: {
    list: ({ category, account, ...filters } = {}) =>
      apiRequest(
        `/api/v1/expenses${qs({ ...filters, categoryId: category, cashBankAccountId: account })}`
      ).then((r) =>
        r.expenses.map((e) => ({
          ...e,
          date: String(e.effective_date).slice(0, 10),
          displayRef: e.display_code,
          category: e.category_name_snapshot,
          party: e.payee,
          method: e.account_name,
          description: e.narration,
          reversal: e.reversed,
        }))
      ),
    listCategories: () =>
      apiRequest('/api/v1/settings/expense-categories').then((r) => r.categories),
    createCategory: (payload) =>
      apiRequest('/api/v1/settings/expense-categories', {
        method: 'POST',
        body: typeof payload === 'string' ? { name: payload } : payload,
      }).then((r) => r.category),
    record: (payload) =>
      apiRequest('/api/v1/expenses', { method: 'POST', body: payload }).then((r) => r.expense),
    reverse: (id, payload) =>
      apiRequest(`/api/v1/expenses/${id}/reverse`, { method: 'POST', body: payload }).then(
        (r) => r.reversal
      ),
  },
  reports: {
    dashboard: (asOfDate) => apiRequest(`/api/v1/reports/dashboard${qs(asDateParam(asOfDate))}`),
    generalLedger: (filters = {}) =>
      apiRequest(`/api/v1/reports/party-general-ledger${qs(filters)}`).then(r => {
        if (!Array.isArray(r?.rows) || !r.totals || r.rows.some(row => !row.id || !row.name || row.receivable == null || row.payable == null)) throw new Error('Invalid party ledger response');
        return r;
      }),
    trialBalance: (asOfDate) =>
      apiRequest(`/api/v1/reports/trial-balance${qs(asDateParam(asOfDate))}`),
    bardanaStock: (asOfDate) =>
      apiRequest(`/api/v1/reports/bardana-stock${qs(asDateParam(asOfDate))}`),
    detailedExpenses: (filters = {}) =>
      apiRequest(`/api/v1/reports/detailed-expenses${qs(filters)}`),
    detailedIncome: (filters = {}) => apiRequest(`/api/v1/reports/detailed-income${qs(filters)}`),
    incomeExpense: (filters = {}) => apiRequest(`/api/v1/reports/income-expense${qs(filters)}`),
    operatingPL: (filters = {}) => apiRequest(`/api/v1/reports/operating-pl${qs(filters)}`),
    refunds: (filters = {}) => apiRequest(`/api/v1/reports/refunds${qs(filters)}`),
    trips: (filters = {}) => apiRequest(`/api/v1/reports/trips${qs(filters)}`),
  },
  attachments: {
    upload: (payload) =>
      apiRequest('/api/v1/attachments', { method: 'POST', body: payload }).then(
        (r) => r.attachment
      ),
    downloadUrl: (id) => `/api/v1/attachments/${id}/download`,
  },
  workspace: {
    getStatus: () =>
      apiRequest('/api/v1/settings/workspace-status'),
    exportBackup: () => Promise.reject(new Error('Backup export is managed server-side.')),
    previewBackup: () => Promise.reject(new Error('Backup preview is managed server-side.')),
    restoreBackup: () => Promise.reject(new Error('Backup restore is managed server-side.')),
    resetToEmpty: () =>
      Promise.reject(new Error('Workspace reset is disabled in production mode.')),
  },
};
