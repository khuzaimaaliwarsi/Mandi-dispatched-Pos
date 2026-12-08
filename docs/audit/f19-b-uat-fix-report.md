# F19-B — Manual UAT Financial & Inventory Corrections Report

**Date:** 2026-12-03  
**Batch:** F19-B  
**Scope:** Voided Invoice Ledger Outstanding, Gross Sales & Returns Summary, Stock Batch Accuracy, and Stock Movement History  
**Status:** Resolved and Verified

---

## 1. Issue-Wise Root Causes, Fixes & Before/After Evidence

### 1. Voided Invoice Ledger Outstanding
- **Root Cause:** `buildPartyStatement()` (`frontend/src/domain/parties.js`) computed `currentDue` and `totalCurrentDue` via `getObligationDue(ob)` without checking `state.voids`. For a voided sale (e.g., Hassan Ali's `PKR 5,000` sale with `PKR 2,000` received and `PKR 3,000` cancelled on void), `currentDue` remained `3,000.00` and `PartyLedgerPage.jsx` rendered an active `Receive` button.
- **Fix Applied:**
  - Added `findVoidRecordForObligation(ob, state)` in `domain/parties.js` and updated `buildPartyStatement()` to mark voided obligations (`voided: true`, `currentDue: '0.00'`) and exclude voided obligations from `totalCurrentDue`.
  - Updated `PartyLedgerPage.jsx` to display `0.00 (Voided)` in `Bill due now` and hide the `Receive` button when `ev.voided` is true.
  - Added an explicit guard in `erpService.settlements.post()` (`repository.js`) rejecting `SINGLE`-scope settlements against voided invoices or trips with `'Cannot post settlement against a voided invoice or trip.'`
- **Verification (`F19bFixes.test.jsx`):** `saleEvent.voided === true`, `saleEvent.currentDue === '0.00'`, `stmt.totalCurrentDue === '0.00'`, and `settlements.post` rejects with `/voided/i`.

### 2. Gross Sales & Returns Summary
- **Root Cause:** `getPartyBalances()` (`domain/parties.js`) previously skipped voided Bardana sales and voided Trip Saafi Bikri obligations entirely (`continue`), causing `Gross Sales` and `Returns` to display `0.00` after a full void.
- **Fix Applied:**
  - Updated `getPartyBalances()` (`domain/parties.js`) to include voided sales/trips in `grossBilled` (`5,000.00`), count the voided amount in `returnsTotal` (`5,000.00`, giving `netBilled: '0.00'`), track `grossReceived` (`2,000.00`), `refundPaid` (`2,000.00`), and `netReceived` / `totalReceived` (`0.00`), while setting `receivable: '0.00'`, `payable: '0.00'`, and `outstandingLabel: '0.00 Balanced'`.
  - Updated `getGeneralLedgerReport()` (`domain/reports.js`), `PartyDirectoryPage.jsx`, and `GeneralLedgerPage.jsx` (including bottom totals and `.xlsx` export) to expose `Gross Received`, `Refund Paid`, and `Net Received`.
- **Verification (`F19bFixes.test.jsx`):** Hassan Ali's summary and General Ledger row report `grossBilled: '5000.00'`, `returnsTotal: '5000.00'`, `netBilled: '0.00'`, `grossReceived: '2000.00'`, `refundPaid: '2000.00'`, `totalReceived: '0.00'`, `receivable: '0.00'`, `payable: '0.00'`, `outstandingLabel: '0.00 Balanced'`.

### 3. Stock Batch Accuracy
- **Root Cause:** In `buildWarehouseLots()` (`frontend/src/domain/inventory.js`), when a trip returned bags to an existing lot (`ev.kind === 'return'`), `addLot()` incremented both `existing.qty` and `existing.origQty`, inflating an opening lot's `originalQty` from `500` to `510`. Lots also lacked explicit `sourceType` and `sourceRef` metadata.
- **Fix Applied:**
  - Parameterized `addLot(src, qty, meta)` with `addToOriginal` (`false` for `Trip Return`, `true` for initial lot creation) so `originalQty` remains immutable (`500`).
  - Tagged every lot with `sourceType` (`Opening Stock`, `Supplier Purchase`, `Tally Gain`, `Supplier Exchange`, `Customer Sale Return`), `sourceRef`, and `supplier` (resolving customer names for legacy and new void-restore adjustments via `resolveVoidRestoreMeta()`).
  - Updated `StockBatchesDialog` in `BardanaInventoryPage.jsx` to display `Source`, `Ref`, `Party / Source`, `Batch`, `Expiry`, `Original Qty`, `Remaining Qty`, `Purchase Cost`, and `Remaining Value`.
- **Verification (`F19bFixes.test.jsx`):** After issuing `100` bags and returning `10` from a trip, `openingLot.originalQty` remains `500`; void-restored bags show `sourceType: 'Customer Sale Return'`, `supplier: 'Hassan Ali'`; exchanges show `sourceType: 'Supplier Exchange'`, `supplier: 'Pak Jute'`.

### 4. Stock Movement History
- **Root Cause:** `buildItemMovementHistory()` (`domain/inventory.js`) showed generic `Void Restore` labels without customer names and emitted two separate rows (`Supplier Exchange (Out)` and `Supplier Exchange (In)`) for equal-value exchanges without a `Net` column.
- **Fix Applied:**
  - Updated `buildItemMovementHistory()` to label void-restored sales as `Customer Sale Return (<Customer Name>)` with invoice reference, combine equal-value supplier exchanges into a single `Supplier Exchange (<Supplier Name>)` row with `qtyOut`, `qtyIn`, and `netQty: 0`, and preserve exact chronological `runningQty` and `runningValue`.
  - Added the `Net` column to `ItemMovementsDialog` in `BardanaInventoryPage.jsx`.
- **Verification (`F19bFixes.test.jsx`):** Movement history contains `Customer Sale Return (Hassan Ali)` (and zero `Void Restore` rows) and `Supplier Exchange (Pak Jute)` with `qtyIn: 10`, `qtyOut: 10`, `netQty: 0`.

---

## 2. Verification Results

All checks executed after the final edit:

- **ESLint (`npm run lint`):** Passed (`0` errors, `0` warnings).
- **Prettier (`npm run format`):** Passed (`All matched files use Prettier code style!`).
- **Vitest (`npm run test`):** Passed — **19/19 test files, 71/71 tests passed** (`41.58s`), including `F19bFixes.test.jsx` (`2/2`), `F19aFixes.test.jsx` (`3/3`), `FormulaRegression.test.jsx` (all `25` `formula.md` scenarios), `QaReconciliation.test.jsx` (`0.00` TB/BS/AR/AP/Stock/P&L diff), `F16aFixes.test.jsx`, `F16bFixes.test.jsx`, `F16cFixes.test.jsx`, and `PartyLedgersFlow.test.jsx`.
- **Production Build (`npm run build`):** Passed (`2.89s`).
- **Playwright E2E (`npm run test:e2e`):** Passed — **17/17 Playwright E2E tests passed** (`51.6s`).
