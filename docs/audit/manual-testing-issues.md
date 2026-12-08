# Manual Testing Issues Log

---

## UAT-01 — Bardana Supplier Creation (`Stock Purchase → + Add → Save Bardana Supplier`)

- **Reported Date:** 2026-12-03
- **Status:** **Resolved and Verified**
- **Affected Area:** `Stock Purchase` (`StockPurchasePage.jsx`), `POS & Sales` (`PosSalesPage.jsx`), `PartySelectWithCreate.jsx`, `Dialog` (`components/ui/dialog.jsx`)

### Root Cause
`Dialog` (`frontend/src/components/ui/dialog.jsx`) rendered its modal overlay inline in the React DOM tree without a React Portal (`createPortal(..., document.body)`). Because `StockPurchasePage` (and `PosSalesPage`) wraps its main form inside `<form onSubmit={handleSubmit}>`, opening `<PartySelectWithCreate>`'s Quick Add dialog mounted `<form onSubmit={handleCreateSubmit}>` **inside** the outer `<form>`.

In HTML5, nested `<form>` elements are invalid: the browser ignores/unwraps the inner `<form>`, causing the `Save Bardana Supplier` submit button to trigger the outer `Stock Purchase` form instead of `handleCreateSubmit` in `PartySelectWithCreate`. As a result, `erpService.parties.create` was never called, and the supplier did not appear in the dropdown or `Bardana Supplier Ledger`.

### Fix Applied
1. **Portal Rendering & Safe Close Button (`frontend/src/components/ui/dialog.jsx`):**
   - Rendered `Dialog` via `createPortal(content, document.body)` so modal `<form>` elements are never nested inside parent page `<form>` elements in the DOM.
   - Added `type="button"` to the dialog header `Close` button.
2. **Immediate Query Cache Update (`frontend/src/features/parties/PartySelectWithCreate.jsx`):**
   - Updated `createMutation.onSuccess` to call `queryClient.setQueryData(['parties', role || 'ALL'], ...)` before `queryClient.invalidateQueries({ queryKey: ['parties'] })` and `onChange(created.id, created)`, ensuring the newly created party `<option>` is immediately present and selected in the dropdown on the same render.
   - Kept `e.stopPropagation()` on `handleCreateSubmit` so React synthetic `onSubmit` events do not bubble across the Portal to parent React `<form>` components.
3. **Role Mapping & Persistence Check:**
   - Verified consistent mapping for `Bardana Vendor` (`StockPurchasePage`, `navigation.js` → `/ledgers/type/bardana-supplier`, `PartySelectWithCreate`, `repository.js`) and all other Quick Add roles (`Supplier`, `Broker`, `Labour`, `Receiver` / `RD`, `Bardana Customer`).
   - Preserved existing workspace data without resetting state.

### Verification Evidence
- **New E2E Regression Suite (`frontend/e2e/quick-add-parties.spec.js`):**
  - `Stock Purchase + Add` creates `UAT Jute Mills` (`Bardana Vendor`), auto-selects it in the dropdown, persists across reload, and displays it under `/ledgers/type/bardana-supplier` (`Bardana Supplier Ledger`).
  - `POS & Sales + Add` creates `UAT Mandi Client` (`Bardana Customer`) inside the POS `<form>`, auto-selects it, and displays it under `/ledgers/type/bardana-client`.
  - `Add Trip + Add` creates `Supplier`, `Broker`, `RD`, and `Labour` parties and auto-selects each.
- **`npm run lint`:** Passed (`0` errors, `0` warnings).
- **`npm run format`:** Passed (`All matched files use Prettier code style!`).
- **`npm run test`:** Passed (`17/17` test files, `65/65` tests).
- **`npm run build`:** Passed (`2.11s`).
- **`npm run test:e2e`:** Passed (`17/17` Playwright E2E tests in `38.4s`).

---

## UAT-07 — Party Ledger Summary Improvement

- **Reported Date:** 2026-12-03
- **Status:** **Resolved and Verified**
- **Affected Area:** `All Party Ledgers`, individual party-type directories (`PartyDirectoryPage.jsx`), and `General Ledger` report (`GeneralLedgerPage.jsx`)

### Root Cause / Gap
Party directory tables (`PartyDirectoryPage.jsx`) previously showed only `Receivable`, `Payable`, and an `Outstanding` label suffixed with `Dr` / `Cr`, without showing `Opening Balance`, `Total Purchases / Billed Amount`, `Total Paid`, or `Total Received`. `GeneralLedgerPage.jsx` showed `Opening Net (Dr - Cr)`, `Period Debit`, and `Period Credit` instead of clear transaction-oriented columns (`Opening Balance`, role-appropriate `Purchases / Billed`, `Total Paid`, `Total Received`, `Receivable`, `Payable`, `Net Outstanding`), and `formatBalanceSide` displayed `Dr` / `Cr` instead of `Receivable` / `Payable`.

### Fix Applied
1. **Centralized Party Summary & Clear Outstanding Labels (`frontend/src/domain/parties.js`):**
   - Added `formatOutstandingLabel(signedAmount)` returning `<amount> Receivable`, `<amount> Payable`, or `0.00 Balanced` (updating `formatBalanceSide` to use it while preserving debit/credit accounting entries in journals and individual party statements).
   - Added `getBilledColumnLabel(internalRole)` returning role-appropriate headers (`Total Purchases` for Suppliers / Bardana Vendors / Direct Vendors, `Total Billed / Sales` for RD / Bardana Clients, `Total Brokerage` for Brokers, `Total Billed` for Labour / Transporter / Selector / Other, and `Purchases / Billed` for All Party Ledgers / General Ledger).
   - Extended `getPartyBalances(party, state, asOfDate, fromDate)` to compute `openingBalance`, `openingLabel`, `totalBilled` (excluding `sourceType === 'Opening'` so opening balances are never counted as new purchases or revenue), `totalPaid`, `totalReceived`, `receivable`, `payable`, `net`, and `outstandingLabel`.
2. **General Ledger Report (`frontend/src/domain/reports.js`, `frontend/src/features/reports/GeneralLedgerPage.jsx`):**
   - Updated `getGeneralLedgerReport()` and `GeneralLedgerPage.jsx` (including bottom totals and `.xlsx` export) to expose `Opening Balance`, role-appropriate `Purchases / Billed`, `Total Paid`, `Total Received`, `Receivable`, `Payable`, and `Net Outstanding`.
3. **All Party Ledgers & Role Directories (`frontend/src/features/parties/PartyDirectoryPage.jsx`):**
   - Added all seven summary columns with accurate bottom totals and updated the Balance Side filter labels from `Receivable (Dr)` / `Payable (Cr)` to `Receivable` / `Payable`.

### Verification Evidence
- **Unit & Reconciliation Test (`frontend/src/tests/PartyLedgersFlow.test.jsx`):** Added `UAT-07` test verifying the Bilal Ahmed scenario (`Purchase 10,000.00`, `Paid 4,000.00` -> `Payable 6,000.00`, `6,000.00 Payable`), verifying that adding a `5,000.00` opening payable updates `openingLabel` to `5,000.00 Payable` and `payable` to `11,000.00` without inflating `totalBilled` (`10,000.00`), and verifying `getGeneralLedgerReport` and `getBilledColumnLabel`.
- **`npm run lint`:** Passed (`0` errors, `0` warnings).
- **`npm run format`:** Passed (`All matched files use Prettier code style!`).
- **`npm run test`:** Passed (`17/17` test files, `66/66` tests, including `QaReconciliation.test.jsx` and `FormulaRegression.test.jsx`).
- **`npm run build`:** Passed (`2.64s`).
- **`npm run test:e2e`:** Passed (`17/17` Playwright E2E tests in `44.5s`).
