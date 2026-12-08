# F19-D — Financial Transaction Chronology Fix Report (Reopened & Verified)

**Date:** 2026-12-03  
**Batch:** F19-D (Initial + Reopened Legacy Metadata Fix)  
**Scope:** Transaction Chronology Across Journal, Cash & Bank Statements, Cash Book, Party Ledgers, Stock Movement History, and Daily Reports  
**Status:** Resolved and Verified

---

## 1. Root Cause Analysis

1. **Initial Defect (Alphabetical `ref` Sorting):**
   - `buildJournalEntries()` (`frontend/src/domain/accounting.js`) sorted journal entries by `a.date.localeCompare(b.date) || a.ref.localeCompare(b.ref)`, causing `EXP-...` (`Office Rent`) to appear before `VCH-...` (`Ahmed Khan` payment) and `RCT-...` (`Bardana Sale`).
   - `buildDailyReportRecords()` (`frontend/src/domain/reports.js`) similarly sorted same-date records alphabetically by `ref`.
2. **Reopened Legacy UAT Defect (Bilal Ahmed PKR 4,000 Purchase Payment After Trip Payments):**
   - In `extractObligations(state)` (`domain/accounting.js`), **Trips** are iterated before **Inventory Purchases** (`docs`).
   - Existing legacy UAT payments (created before `F19-D` added `recordedAt`/`seq` to `inventory.purchase` and `settlements.post`) lacked `recordedAt` and `seq` on the payment object itself, and `extractObligations()` did not copy `d.seq` / `d.recordedAt` onto purchase/sale obligations.
   - As a result, `buildJournalEntries()` fell back to its sequential `entrySeq` counter, assigning lower `seq` numbers to Trip payments than to earlier Bardana Purchase payments (e.g., Bilal Ahmed's PKR `4,000` purchase payment), putting Trips before Purchases.
   - Meanwhile, `makeId(prefix)` encodes the exact creation millisecond epoch in base-36 (`PREFIX-<epoch36>-<RAND>`), providing reliable historical creation timestamps without fabricating data.

---

## 2. Fixes Applied

- **Canonical Journal Chronology & Legacy Epoch Recovery (`frontend/src/domain/accounting.js`):**
  - Preserved `recordedAt` and `seq` on `Inventory` (`Purchase` & `Sale`) obligations in `extractObligations(state)` and inherited `ob.recordedAt` / `ob.seq` onto `ob.payments` when missing.
  - Added `resolveEntryEpoch(entry)` using:
    1. `Date.parse(entry.recordedAt)` (when present)
    2. Epoch `entry.seq` (`>= 1.5e12`)
    3. `extractBase36Timestamp(entry.ref)` (decodes historical `PREFIX-<base36_epoch>-<RAND>` IDs such as `VCH-...`, `PAY-...`, `EXP-...`, `BPUR-...`, `RCT-...`)
    4. `0` fallback for static demo seed IDs (`BPUR-001`, `EXP-001`, `TRP-00001`).
  - Sorted `buildJournalEntries()` by: `date` → `isOpening` (openings first) → `_epoch` → `seq` → `ref`.
- **Monotonic Sequence & Timestamps (`frontend/src/services/mock/repository.js`):**
  - Added monotonic `nextSeq()` so same-millisecond operations never collide.
  - Attached `recordedAt` and `seq: nextSeq()` to `settlements.post`, `finance.transfer`, `finance.postJournal`, `inventory.purchase`, `inventory.sale`, and all trip/expense mutations.
- **Party Ledgers, Inventory & Reports (`parties.js`, `inventory.js`, `reports.js`):**
  - Set `kindOrder: -1` for `Opening` obligations in `getPartyStatementEvents()`, compared `recordedAt` before `seq` in `collectItemEvents()`, and sorted `buildDailyReportRecords()` by `date`, `recordedAt`, `seq`, and `ref`.

---

## 3. UAT Reference Verification (`F19dFixes.test.jsx`)

1. **Ahmed Khan / Bardana Sale / Office Rent (Timestamped):**
   - Order verified across `buildCashAccountStatement`, `buildCashBook`, and `buildJournalEntries`: `OPEN-ACC-...` → `VCH-...` (Ahmed Khan `-30,000.00`) → `RCT-...` (Bardana Sale `+8,500.00`) → `EXP-...` (Office Rent `-35,000.00`); closing **`443,500.00`**.
2. **Legacy Bilal Ahmed PKR 4,000 Purchase Payment Before Trip Payments (No `recordedAt`, No `seq` on Payments):**
   - Order verified on `Office Cash` Statement: `OPEN-ACC-...` (`500,000.00`) → Bilal Ahmed `VCH-...` (`-4,000.00` → `496,000.00`) → Ahmed Khan trip `VCH-...` (`-26,000.00` → `470,000.00`) → Bardana Sale `RCT-...` (`+8,500.00` → `478,500.00`) → Office Rent `EXP-...` (`-35,000.00` → **`443,500.00`**).

---

## 4. Verification Results

All checks executed after the final edit:

- **ESLint (`npm run lint`):** Passed (`0` errors, `0` warnings).
- **Prettier (`npm run format`):** Passed (`All matched files use Prettier code style!`).
- **Vitest (`npm run test`):** Passed — **21/21 test files, 74/74 tests passed** (`38.40s`), including `F19dFixes.test.jsx` (`2/2`), `F19cFixes.test.jsx` (`1/1`), `F19bFixes.test.jsx` (`2/2`), `F19aFixes.test.jsx` (`3/3`), `FormulaRegression.test.jsx` (all `25` `formula.md` scenarios), and `QaReconciliation.test.jsx` (`0.00` TB/BS/AR/AP/Stock/P&L diff).
- **Production Build (`npm run build`):** Passed (`2.90s`).
- **Playwright E2E (`npm run test:e2e`):** Passed — **17/17 Playwright E2E tests passed** (`41.0s`).
