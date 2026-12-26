// Fixtures for pure domain tests. Never imported by the application.
export function createEmptyWorkspace() {
  return {
    version: 1, mode: 'test', initialized: true,
    profile: { name: '', address: '', phone: '', email: '', logo: '' },
    units: [], parties: [], bankAccounts: [], items: [], openStock: [], openParty: [],
    trips: [], docs: [], issues: [], adjustments: [], returns: [], voids: [],
    businessExpenses: [], expenseCategories: [], transfers: [], manualJournals: [], coa: [],
  };
}
