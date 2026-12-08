# F19-H — Final Reporting Corrections

## 1. Issues & Root Causes

1. **Trip Report Blank/Zero Purchase Cost & Other Including Brokerage**
   - **Root Cause:** `getTripReport()` in `frontend/src/domain/reports.js` referenced non-existent properties `totals.goodsTotal`, `totals.brokerageTotal`, and `totals.expensesTotal` instead of the canonical fields returned by `calcTripTotals()` in `frontend/src/domain/trips.js` (`totals.goodsCost`, `totals.brokerageCost`, and `totals.otherExpenses`).
2. **Chronological Ordering in Income & Expense, Detailed Income, and Detailed Expenses**
   - **Root Cause:** `buildDailyReportRecords()` in `frontend/src/domain/reports.js` sorted by `recordedAt` and `seq` without populating `recordedAt`, `seq`, or canonical epoch fallback on emitted records, and `buildJournalEntries()` in `frontend/src/domain/accounting.js` omitted `{ recordedAt, seq }` on several `post(...)` calls (including `INVCOGS`, obligations, returns, adjustments, trip close, and voids).
3. **Remaining Long Legacy References**
   - **Root Cause:** `EREV` (expense reversal), `SOUT` (stock-out adjustment), and `OST` (opening stock) were not included in `SEQUENTIAL_PREFIXES` in `frontend/src/domain/references.js`, and `DailyRegisterReport.jsx` rendered and exported raw `r.billRef` instead of `r.displayBillRef || r.billRef`.
4. **Unnecessary Columns in Detailed Income & Detailed Expenses**
   - **Root Cause:** `DailyRegisterReport.jsx` always rendered and exported both `Recognized Income` and `Recognized Expense` regardless of report mode (`income`, `expense`, or `combined`).

---

## 2. Implemented Fixes

1. **Trip Report Cost Mapping (`frontend/src/domain/reports.js`)**
   - Updated `getTripReport()` to map `purchaseCost: totals.goodsCost` and `otherExpenses = round2(add(totals.brokerageCost, totals.otherExpenses))`.
   - Verified with UAT case: Purchase Cost `300000.00`, Other Incl. Brokerage `57000.00`, Bardana Cost `4000.00`, Total Cost `361000.00`, Saafi Bikri `465000.00`, Profit `104000.00`.

2. **Canonical Chronology (`frontend/src/domain/accounting.js`, `frontend/src/domain/reports.js`)**
   - Exported `extractBase36Timestamp` and `resolveCanonicalEpoch` from `frontend/src/domain/accounting.js` and passed `{ recordedAt, seq }` across `post(...)` calls in `buildJournalEntries()`.
   - Updated `buildDailyReportRecords()` to attach `recordedAt`, `seq`, `sourceId`, and `_epoch` across all sections and sort deterministically by `date`, `resolveCanonicalEpoch`, `seq`, `ref`, and `event`.

3. **Legacy Reference Resolution (`frontend/src/domain/references.js`, `frontend/src/domain/reports.js`, `frontend/src/features/reports/DailyRegisterReport.jsx`)**
   - Added `'EREV'`, `'SOUT'`, and `'OST'` to `SEQUENTIAL_PREFIXES` and registered `state.openStock` in `ensureDisplayRefs()`.
   - Added `displayBillRef: r.billRef ? formatDisplayRef(r.billRef, state) : ''` in `buildDailyReportRecords()` and included `r.displayRef` and `r.displayBillRef` in `queryDailyReport()` search filtering.
   - Updated `DailyRegisterReport.jsx` UI (`Bill: {r.displayBillRef || r.billRef}`) and Excel export (`r.displayBillRef || r.billRef || ''`).

4. **Mode-Specific Columns & UI/Excel/Print Reconciliation (`frontend/src/features/reports/DailyRegisterReport.jsx`)**
   - Added `showRecognizedIncome = mode !== 'expense'` and `showRecognizedExpense = mode !== 'income'` across table columns, `totalsRow`, and Excel export (`headers`, `rows`, `xlsxTotals`).
   - Retained `Cash Received` and `Cash Paid` in all modes so customer refunds and supplier/expense refunds remain visible.
   - Verified UI, Print/PDF, and Excel exports consume the same filtered `report.rows` and `report.totals`.

---

## 3. Regression & E2E Tests

- **Added `frontend/src/tests/F19hFixes.test.jsx` (3 tests):**
  1. Verifies `getTripReport()` returns `300000.00` Purchase Cost, `57000.00` Other Incl. Brokerage, `4000.00` Bardana Cost, `361000.00` Total Cost, `465000.00` Saafi Bikri, and `104000.00` Profit.
  2. Verifies chronological ordering in `Income & Expense`, `Detailed Income`, and `Detailed Expenses`, plus short display reference resolution for `EREV-00001`, `SOUT-00001`, `BPUR-00001`, and `displayBillRef` search.
  3. Verifies `Detailed Income` omits `Recognized Expense` and `Detailed Expenses` omits `Recognized Income` while retaining `Cash Received` and `Cash Paid`.
- **Updated `frontend/e2e/reports.spec.js`:** Asserted `Detailed Income` omits `Recognized Expense` and `Detailed Expenses` omits `Recognized Income`.

---

## 4. Verification Results

All checks ran cleanly after the final edit:

- **Lint (`npm run lint` / `eslint .`):** Exited `0` (`0` errors, `0` warnings).
- **Format (`npm run format` / `prettier --check "src/**/*.{js,jsx,css}"`):** `All matched files use Prettier code style!`
- **Unit & Reconciliation Tests (`npm run test` / `vitest run`):** `25` test files passed, `83` tests passed (`46.18s`), including:
  - `F19hFixes.test.jsx`: `3/3` passed
  - `FormulaRegression.test.jsx`: `17/17` passed
  - `QaReconciliation.test.jsx`: passed (`journalDiff: "0.00"`, `tbDiff: "0.00"`, `bsDiff: "0.00"`, `arControl: "188500.00"`, `apControl: "726250.00"`, `plNetProfit: "79600.00"`)
- **Production Build (`npm run build` / `vite build`):** Succeeded in `2.45s` (`index-CI5TyYge.js  236.69 kB | gzip: 73.27 kB`).
- **End-to-End Tests (`npm run test:e2e` / `playwright test`):** `17` passed (`44.9s`).

---

## 5. Reopened F19-H — Legacy Chronology, `OP-00001` References & Bardana Stock Net Columns

### 5.1 Additional Root Causes Identified

1. **Legacy Saafi Bikri, Trip Closing, and Payment Chronology**
   - `extractObligations()` in `frontend/src/domain/accounting.js` and `buildDailyReportRecords()` in `frontend/src/domain/reports.js` did not pass `sourceId` (`s.id`, `g.id`, `ex.id`, `p.id`) or `voucher`, so legacy Saafi Bikri entries (`ob.ref: TRP-00001-S1`) could not extract the historical base-36 epoch embedded in `s.id` (`SB-...`).
   - `trips.close()`, `saafiBikri.append()`, `parties.addOpening()`, and `settlements.post()` (`nextDocs` / `nextReturns` paths) in `frontend/src/services/mock/repository.js` did not consistently store posting timestamps (`recordedAt` / `closedAt`) and sequence numbers (`seq` / `closeSeq`).
   - Legacy closed trips without `closedAt` defaulted to `_epoch = 0`, causing `Trip Closing` (`Recognition / adjustment`) to jump ahead of same-day purchases, Saafi Bikri, and payments without respecting historical trip milestone precedence or causal event ordering (`phaseRank`).
2. **Remaining Long Opening Balance References (`OP-...`)**
   - `'OP'` was missing from `SEQUENTIAL_PREFIXES` in `frontend/src/domain/references.js`, and `ensureDisplayRefs()` did not register `op.id` for `state.openParty`.
   - Raw `ob.ref` strings also appeared in `buildJournalEntries()` payment descriptions, `PartyLedgerPage.jsx` settlement subtitles, and `SettlementDialog.jsx` eligible-bill tables.
3. **Bardana Stock Report Column Naming**
   - `BardanaStockReportPage.jsx` displayed and exported `Total Stock In` / `Total Stock Out` headers instead of `Net Stock In` / `Net Stock Out` for `totalStockInQty` and `totalStockOutQty`.

### 5.2 Fixes Implemented

1. **Legacy & Causal Chronology (`frontend/src/domain/accounting.js`, `frontend/src/domain/reports.js`, `frontend/src/domain/parties.js`, `frontend/src/services/mock/repository.js`)**
   - Extended `resolveCanonicalEpoch()` in `frontend/src/domain/accounting.js` to check `recordedAt || closedAt || createdAt`, epoch-scale `seq`, and base-36 timestamps on `ref`, `sourceId`, `billRef`, and `voucher` without fabricating or modifying persisted timestamps.
   - Passed `sourceId`, `voucher`, and causal `phaseRank` across `extractObligations()`, `buildJournalEntries()`, `buildDailyReportRecords()`, and `getPartyStatementEvents()`.
   - For legacy closed trips lacking `closedAt` and `closeSeq`, derived an in-memory sort epoch (`closeEpoch`) from the maximum historical milestone epoch across that trip's `goods`, `expenses`, `issues`, `sales`, and `payments` on or before `closedDate`, ordered with `phaseRank: 60`.
   - Updated `repository.js` (`trips.close`, `saafiBikri.append`, `parties.addOpening`, `normalizeTripInput`, and `settlements.post` on `nextDocs`/`nextReturns`) so newly created/settled records capture genuine `recordedAt`/`closedAt` and `seq`/`closeSeq` metadata.
2. **Persistent `OP-00001` Display References (`frontend/src/domain/references.js`, `frontend/src/domain/accounting.js`, `frontend/src/domain/parties.js`, `frontend/src/domain/reports.js`, `frontend/src/services/mock/repository.js`, `frontend/src/features/parties/PartyLedgerPage.jsx`, `frontend/src/features/parties/SettlementDialog.jsx`)**
   - Added `'OP'` to `SEQUENTIAL_PREFIXES` and registered `op.id` in `ensureDisplayRefs()`.
   - Normalized `ob.ref` through `formatDisplayRef(..., state)` in journal payment descriptions, daily register descriptions, party statement credits, `settlements.getEligible`, `SettlementDialog.jsx`, and `PartyLedgerPage.jsx`, propagating `OP-00001` consistently to search, Excel exports, and F19-I Print/PDF outputs.
3. **Bardana Stock Report Column Rename (`frontend/src/features/reports/BardanaStockReportPage.jsx`)**
   - Renamed UI table headers, Excel export headers, and Print/PDF headers from `Total Stock In` / `Total Stock Out` to **Net Stock In** / **Net Stock Out** while preserving `totalStockInQty` and `totalStockOutQty` calculations and F19-I Print/PDF layout improvements.

### 5.3 Reopened Verification Results

- **Added 2 regression tests in `frontend/src/tests/F19hFixes.test.jsx` (`5/5` passed):**
  - Verified legacy workspace data (zero persisted `recordedAt`/`closedAt`/`seq` fields, real base-36 IDs) preserves unfabricated state (`closedAt`/`recordedAt` remain `undefined`), resolves `OP-00001` across party statements, daily register search, and `renderReportPrintHtml()`, and orders `VCH` (opening settlement) → Trip Goods (`TRP-00001-G1`) → Trip Payment (`VCH`) → Office Rent (`EXP`) → Saafi Bikri (`TRP-00001-S1`) → RD Receipt (`RCT`) → Trip Closing (`TRP-00001`) → Later Bardana Sale (`BINV`) in `Income & Expense`, `Detailed Income`, and `Detailed Expenses`.
  - Verified `Net Stock In` and `Net Stock Out` columns render in `BardanaStockReportPage` and updated `frontend/e2e/reports.spec.js`.
- **Lint (`npm run lint` / `eslint .`):** Exited `0` (`0` errors, `0` warnings).
- **Format (`npm run format` / `prettier --check "src/**/*.{js,jsx,css}"`):** `All matched files use Prettier code style!`
- **Unit & Reconciliation Tests (`npm run test` / `vitest run`):** `26` test files passed, `88` tests passed (`45.99s`), including `F19hFixes.test.jsx` (`5/5`), `FormulaRegression.test.jsx` (`17/17`), `F19iFixes.test.jsx` (`3/3`), and `QaReconciliation.test.jsx` (`journalDiff: "0.00"`, `tbDiff: "0.00"`, `bsDiff: "0.00"`).
- **Production Build (`npm run build` / `vite build`):** Succeeded in `2.71s` (`index-DG2isH_E.js  256.23 kB | gzip: 78.64 kB`).
- **End-to-End Tests (`npm run test:e2e` / `playwright test`):** `18` passed (`52.1s`), including `reports.spec.js` and `f19i-print.spec.js`.
