# F19-F — Receipt & Payment Voucher UI Correction Report

**Date:** 2026-12-03  
**Batch:** F19-F  
**Scope:** Canonical Receipt & Payment Voucher DTOs and A4 / 80mm Thermal Templates  
**Status:** Resolved and Verified

---

## 1. Root Cause & Fixes Applied

### Root Cause
`buildVoucherDocument()` (`frontend/src/domain/documents.js`) previously formatted settlement allocations as generic `items` (`qty: '1'`, `rate: ob.amount`, `discount: '0.00'`), causing `renderDocumentHtml()` (`frontend/src/lib/documentHtml.js`) to render `Line Items` with `Qty`, `Rate`, and `Discount` columns instead of bill-wise settlement details, and lacked historical settlement snapshots (previously paid/received before the voucher).

### Fixes Applied
- **Canonical Voucher Snapshot Engine (`frontend/src/domain/documents.js` — `buildVoucherDocument`):**
  - Replaced `items` on `kind: 'voucher'` documents with structured `settlements` rows containing:
    - `billRef` (F19-E short sequential reference, e.g. `BPUR-00001`, `BINV-00001`, or preserved trip-linked reference)
    - `originalAmount` (Original Bill Amount)
    - `previouslySettled` (sum of chronologically earlier payments and credits `<= voucher.date`, ensuring later payments never retroactively change previously issued vouchers)
    - `currentPayment` (Current Payment / Receipt)
    - `remainingOutstanding` (Remaining Outstanding after this voucher)
  - Distinguished `Total Payment Paid` (Payment Voucher) vs. `Total Payment Received` (Receipt Voucher) in `summary` alongside `Original Bill(s) Total`, `Previously Paid / Received`, and `Remaining Outstanding`.
  - Applied F19-E short sequential `ref` and `YYYY-MM-DD` `date`.
- **A4 & 80mm Thermal Templates (`frontend/src/lib/documentHtml.js`):**
  - **A4 (`Bill-Wise Settlement Details`):** Renders `Bill Reference`, `Original Amount`, `Previously Paid/Received`, `Current Payment/Receipt`, and `Remaining` with `white-space: nowrap` monetary cells.
  - **80mm Thermal (`Bill-Wise Settlement`):** Renders compact 2-column rows (`Bill Ref` + `Orig / Prev / Rem` breakdown on left; `Paid/Received` amount on right), omitting `Qty`, `Rate`, `Discount`, and `Line Items`.

---

## 2. Verification Results

All checks executed after the final edit:

- **Targeted Regression (`frontend/src/tests/F19fFixes.test.jsx`):** `2/2` tests passed:
  - Verified single-bill Payment Voucher (`VCH-00001`: Orig `10,000.00`, Prev `0.00`, Paid `4,000.00`, Rem `6,000.00`), subsequent Payment Voucher (`VCH-00002`: Prev `4,000.00`, Paid `2,500.00`, Rem `3,500.00`), and confirmed `VCH-00001`'s historical snapshot remained unchanged (`Prev: 0.00`, `Rem: 6,000.00`).
  - Verified multi-bill Receipt Voucher (`BINV-00001` + `BINV-00002` -> `Total Payment Received: Rs. 3,500.00`).
  - Verified both A4 and 80mm HTML output omit `Qty`, `Discount`, and `Line Items`.
- **ESLint (`npm run lint`):** Passed (`0` errors, `0` warnings).
- **Prettier (`npm run format`):** Passed (`All matched files use Prettier code style!`).
- **Vitest (`npm run test`):** Passed — **23/23 test files, 78/78 tests passed** (`42.46s`), including `FormulaRegression.test.jsx` (all `25` `formula.md` scenarios) and `QaReconciliation.test.jsx` (`0.00` TB/BS/AR/AP/Stock/P&L diff).
- **Production Build (`npm run build`):** Passed (`2.21s`).
- **Playwright E2E (`npm run test:e2e`):** Passed — **17/17 Playwright E2E tests passed** (`41.8s`).
