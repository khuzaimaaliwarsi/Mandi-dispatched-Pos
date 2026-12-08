# F19-C — Refund / Void Reporting Corrections Report

**Date:** 2026-12-03  
**Batch:** F19-C  
**Scope:** Refund / Void Report (`getRefundVoidReport` & `RefundVoidReportPage.jsx`)  
**Status:** Resolved and Verified

---

## 1. Root Cause & Fixes Applied

### Root Cause
1. `getRefundVoidReport()` (`frontend/src/domain/reports.js`) combined payable cancellations (from supplier returns) and receivable cancellations (from sale/trip voids) into a single `cancelledDue` field, and `RefundVoidReportPage.jsx` did not display **Payable Cancelled** or **Receivable Cancelled** columns or totals at all.
2. Column labels (`Credit / Void`, `Cash Out`, `Cash In`) did not clearly distinguish return/void value from actual cash refunds paid (`Cash Refund (Out)`), supplier refund collections (`Refund Received (In)`), and balance cancellations.
3. Same-date sorting did not enforce a deterministic `kindOrder` (`return` → `sale` → `trip` → `receipt`), and `.xlsx` export lacked `Payable Cancelled`, `Receivable Cancelled`, and `Asia/Karachi` formatted `Recorded At` timestamps.

### Fixes Applied
- **Domain Engine (`frontend/src/domain/reports.js` — `getRefundVoidReport`):**
  - Added separate `payableCancelled` (for supplier returns: `payableCredit ?? amount - refundDue`) and `receivableCancelled` (for Bardana/Trip voids: `cancelled ?? amount - refund`) fields and report `totals`.
  - Resolved party names from `state.docs` / `state.trips` when missing on legacy void records.
  - Enforced deterministic chronological sorting by `effectiveDate`, `recordedAt` timestamp, `kindOrder` (`return: 0, sale: 1, trip: 2, receipt: 3`), `seq`, and `ref`.
- **UI & Export (`frontend/src/features/reports/RefundVoidReportPage.jsx`):**
  - Updated columns to `Return / Void Value`, `Cash Refund (Out)`, `Refund Received (In)`, `Payable Cancelled`, and `Receivable Cancelled` with accurate bottom `totalsRow`.
  - Updated `handleExport()` (`.xlsx`) to include all new columns, bottom totals, `Asia/Karachi` `Recorded At` timestamps, and active filter scope.

---

## 2. Manual UAT Reference Reconciliation (`F19cFixes.test.jsx`)

| Scenario | Return / Void Value | Cash Refund (Out) | Refund Received (In) | Payable Cancelled | Receivable Cancelled |
|---|---|---|---|---|---|
| **Supplier Return** (Purchase 10k, Paid 4k, Return 7.5k + 1.5k collected) | `7,500.00` | `0.00` | `1,500.00` | `6,000.00` | `0.00` |
| **Hassan Ali Sale Void** (Sale 5k, Received 2k, Full Void) | `5,000.00` | `2,000.00` | `0.00` | `0.00` | `3,000.00` |
| **Combined Totals** | **`12,500.00`** | **`2,000.00`** | **`1,500.00`** | **`6,000.00`** | **`3,000.00`** |

- Reconciles with `buildCashBook()` closing balance (`50,000 - 4,000 + 1,500 + 2,000 - 2,000 = 47,500.00`).
- Chronology verified: same-date `Supplier return` precedes `Supplier refund collection`.
- Filtered report (`type: 'sale'`) and `.xlsx` export verified.

---

## 3. Verification Results

All checks executed after the final edit:

- **ESLint (`npm run lint`):** Passed (`0` errors, `0` warnings).
- **Prettier (`npm run format`):** Passed (`All matched files use Prettier code style!`).
- **Vitest (`npm run test`):** Passed — **20/20 test files, 72/72 tests passed** (`37.22s`), including `F19cFixes.test.jsx` (`1/1`), `F19bFixes.test.jsx` (`2/2`), `F19aFixes.test.jsx` (`3/3`), `FormulaRegression.test.jsx` (all `25` `formula.md` scenarios), and `QaReconciliation.test.jsx` (`0.00` TB/BS/AR/AP/Stock/P&L diff).
- **Production Build (`npm run build`):** Passed (`3.10s`).
- **Playwright E2E (`npm run test:e2e`):** Passed — **17/17 Playwright E2E tests passed** (`56.1s`).
