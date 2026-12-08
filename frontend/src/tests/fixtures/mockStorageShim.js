export const WORKSPACE_STORAGE_KEY = 'mandi_dispatch_erp_ws_v1';

let memoryWorkspace = {
  version: 1,
  mode: 'empty',
  initialized: true,
  parties: [],
  trips: [],
  saafiBikri: [],
  bardanaItems: [],
  stockLots: [],
  stockMovements: [],
  purchases: [],
  salesInvoices: [],
  tripIssues: [],
  adjustments: [],
  bankAccounts: [],
  coa: [],
  journals: [],
  settlements: [],
  businessExpenses: [],
  expenseCategories: ['Office Rent', 'Staff Salaries', 'Utilities', 'Other'],
  docs: [],
  displayRefs: {},
  settings: {
    companyName: 'Mandi Dispatch ERP',
    currency: 'PKR',
    units: ['kg', 'mann', 'bag', 'crate'],
  },
};

export function loadWorkspace() {
  return structuredClone(memoryWorkspace);
}

export function saveWorkspace(ws) {
  memoryWorkspace = structuredClone(ws);
}

export function resetWorkspaceToEmpty() {
  memoryWorkspace = {
    ...memoryWorkspace,
    mode: 'empty',
    parties: [],
    trips: [],
    saafiBikri: [],
    bardanaItems: [],
    stockLots: [],
    stockMovements: [],
    purchases: [],
    salesInvoices: [],
    tripIssues: [],
    adjustments: [],
    bankAccounts: [],
    journals: [],
    settlements: [],
    businessExpenses: [],
    docs: [],
    displayRefs: {},
  };
  return loadWorkspace();
}

export function isWorkspaceEmpty() {
  return (
    memoryWorkspace.parties.length === 0 &&
    memoryWorkspace.trips.length === 0 &&
    memoryWorkspace.journals.length === 0
  );
}
