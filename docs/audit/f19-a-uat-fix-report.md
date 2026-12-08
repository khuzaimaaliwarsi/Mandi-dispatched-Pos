# F19-A — Manual UAT Fixes & Financial Reporting Improvements Report

**Date:** 2026-12-03  
**Batch:** F19-A  
**Scope:** Manual UAT Issues 1–6 + Regression Protection (UAT-01, UAT-07, Responsive/Scroll, Persistence)  
**Status:** Resolved and Verified

---

## 1. Issue-Wise Root Causes, Fixes & Before/After Evidence

### 1. Party Ledger Financial Summary & Statement Ordering
- **Root Cause:** `getPartyBalances()` (`frontend/src/domain/parties.js`) summed all non-opening obligations into `totalBilled`, which mistakenly included supplier return refund-receivable obligations (`ob.refundReturn === true`, e.g. `1,500.00`), inflating `Total Purchases` (`11,500.00` instead of `2,500.00`). Additionally, `getPartyStatementEvents()` sorted same-date events by `!a.source` and alphabetical `ref` rather than posting timestamp/sequence and deterministic event order.
- **Fix Applied:**
  - Updated `getPartyBalances()` (`domain/parties.js`) to track `grossBilled` (excluding `Opening` and `refundReturn`), `returnsTotal` (`ob.credits` + `refundReturn` obligations), and `netBilled` (`grossBilled - returnsTotal`).
  - Updated `PartyDirectoryPage.jsx`, `getGeneralLedgerReport()` (`domain/reports.js`), and `GeneralLedgerPage.jsx` (including bottom totals and `.xlsx` export) to display `Opening Balance`, role-appropriate `Gross Purchases/Billed`, `Returns`, `Net Purchases/Billed`, `Total Paid`, `Total Received`, `Receivable`, `Payable`, and `Net Outstanding` (`Receivable` / `Payable` / `0.00 Balanced`).
  - Updated `getPartyStatementEvents()` (`domain/parties.js`) to sort same-date events by `recordedAt` timestamp, `kindOrder`, and `seq`.
- **Verification (`F19aFixes.test.jsx`):** Purchase `10,000.00`, Paid `4,000.00`, Supplier Return `7,500.00` -> `grossBilled: '10000.00'`, `returnsTotal: '7500.00'`, `netBilled: '2500.00'`, `totalPaid: '4000.00'`, `payable: '0.00'`, `receivable: '1500.00'`, `outstandingLabel: '1,500.00 Receivable'`, and statement `kindOrder` `[0, 1, 2, 2]`.

### 2. Trip Cost Summary (Exact FIFO/FEFO Preview & Overpayment Guard)
- **Root Cause:** `AddTripPage.jsx` estimated Bardana consumption cost using average warehouse value (`warehouseValue / availableQty`) instead of FIFO/FEFO lot allocation, and `due` / `bdue` / `externalPayable` displayed negative payables if a user typed a paid amount exceeding the obligation.
- **Fix Applied:**
  - Added `erpService.inventory.listWarehouseLotsMap(asOfDate)` in `repository.js` and updated `AddTripPage.jsx` `summary` `useMemo` to run `allocateFromLots()` sequentially across staged Bardana lines.
  - Clamped displayed payables at `0.00` and added immediate inline overpayment validation warnings in Steps 1, 2, and 4 of `AddTripPage.jsx`.
- **Verification (`F19aFixes.test.jsx`):** `185` bags @ `40` + `50` bags @ `50` -> `allocateFromLots(..., 100)` yields exact `4,000.00` (not `4,212.77` / `4,285.71`).

### 3. Registration Date Preservation & Asia/Karachi Timezone Consistency
- **Root Cause:** `RefundVoidReportPage.jsx` formatted `recordedAt` using local browser timezone (`toLocaleString('en-PK')` without `timeZone: 'Asia/Karachi'`), `StartTripDialog.jsx` was not keyed per open/trip, and `AddTripPage.jsx` left `Registration Date` editable on post-dispatch edits.
- **Fix Applied:**
  - Added `formatKarachiDateTime(iso)` in `domain/dates.js` (`timeZone: 'Asia/Karachi'`) and applied it in `RefundVoidReportPage.jsx`.
  - Refactored `StartTripDialog.jsx` into keyed `StartTripDialogInner` defaulting `dispatchDate` to `max(todayKarachi(), trip.date)`.
  - Locked `Registration Date` in `AddTripPage.jsx` (`readOnly`/`disabled`) and preserved `existingTrip.date` in `validateAndStageTripData` (`repository.js`) once a trip is `Dispatched`, `Arrived`, or `Closed`.
- **Verification (`F19aFixes.test.jsx`):** Dispatching a trip registered on `d5` preserves `dispatched.date === d5`, and `formatKarachiDateTime('2026-12-04T01:30:00Z')` formats as `04/12/2026` in `Asia/Karachi`.

### 4. Pending Sale Presentation
- **Root Cause:** Trips without recorded Saafi Bikri displayed negative `tripResult` (`-tripCost`) in `ViewTripPage.jsx`, `buildTripDocument` (`domain/documents.js`), and `—` in `TripReportPage.jsx`.
- **Fix Applied:** Exposed `hasSales` in `calcTripTotals()` (`domain/trips.js`) and updated `ViewTripPage.jsx`, `domain/documents.js`, and `TripReportPage.jsx` to display `'Sale Pending'` whenever `!hasSales && !tripVoid`, while preserving all underlying accounting formulas.

### 5. Bardana Inventory & Stock Report Improvements
- **Root Cause:** `BardanaStockReportPage.jsx` lacked quantity column totals, `Damage / Loss Value`, `Total Stock In`, and `Total Stock Out`; `BardanaInventoryPage.jsx` lacked `Next FIFO/FEFO Cost`, `View Batches`, and item-wise `Stock Movement History`.
- **Fix Applied:**
  - Extended `getBardanaStockReport()` (`domain/reports.js`) and `BardanaStockReportPage.jsx` (table, bottom totals, and `.xlsx` export) with `damageValue`, `totalStockInQty`, `totalStockOutQty`, and all quantity totals (`openingQty`, `purchasedQty`, `soldQty`, `tripUsedQty`, `supplierReturnQty`, `damageQty`, `gainQty`, `availableQty`).
  - Extended `buildWarehouseLots()` & added `buildItemMovementHistory()` in `domain/inventory.js`, exposed `nextUnitCost`, `lots`, and `getItemMovementHistory()` in `repository.js`, and added `Next FIFO/FEFO Cost`, `View Batches`, and `History` dialogs in `BardanaInventoryPage.jsx`.
- **Verification (`F19aFixes.test.jsx`):** `185` @ `40` + `50` @ `50` -> `235` pcs, `warehouseValue: '9900.00'`, `avgCost: '42.13'`, `nextUnitCost: '40.00'`, `2` batches, and movement history `runningQty: 235`, `runningValue: '9900.00'`.

### 6. Missing Document Actions
- **Fix Applied:**
  - Added `View / Invoice` action to each row in `StockPurchasePage.jsx` linking to `/documents/bardana-purchase/:id`.
  - Added `View / Print` voucher action to `PartyPaymentsDialog.jsx` and `TripPaymentsDialog.jsx` linking to `/documents/voucher/:voucher`.

---

## 2. Verification Results

All checks executed after the final edit:

- **ESLint (`npm run lint`):** Passed (`0` errors, `0` warnings).
- **Prettier (`npm run format`):** Passed (`All matched files use Prettier code style!`).
- **Vitest (`npm run test`):** Passed — **18/18 test files, 69/69 tests passed** (`41.62s`), including `F19aFixes.test.jsx` (`3/3`), `FormulaRegression.test.jsx` (all `25` `formula.md` scenarios), `QaReconciliation.test.jsx` (`0.00` TB/BS/AR/AP/Stock/P&L diff), `F16aFixes.test.jsx`, `F16bFixes.test.jsx`, `F16cFixes.test.jsx`, and `PartyLedgersFlow.test.jsx`.
- **Production Build (`npm run build`):** Passed (`3.94s`).
- **Playwright E2E (`npm run test:e2e`):** Passed — **17/17 Playwright E2E tests passed** (`48.5s`), including `quick-add-parties.spec.js` (`UAT-01`), `qa-sweep.spec.js` (all `39` routes & responsive viewports), `reports.spec.js`, `documents.spec.js`, `bardana.spec.js`, `ledgers.spec.js`, and `trips.spec.js`.

---

## 3. Remaining Limitations

- All persistence remains client-side (`localStorage` + `IndexedDB`); backend API, multi-user concurrency control, and server-side RBAC belong to Phase `B01`.
