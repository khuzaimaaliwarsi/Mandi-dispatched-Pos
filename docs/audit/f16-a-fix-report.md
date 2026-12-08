# Batch F16-A — Financial Integrity & Transaction Protection Fix Report

**Date:** 03 December 2026  
**Scope:** Remediation of `FIN-01`, `FIN-02`, `FIN-03`, `FIN-05`, and `SEC-02` from the `F15` audit.

---

## 1. Issue-Wise Fixes & Before/After Evidence

| Issue ID | Severity | Before (Defect) | After (Fix Applied) | Files Changed |
|---|---|---|---|---|
| `FIN-01` | High | `validateAndStageTripData` / `trips.create` / `trips.update` did not check liquidity account balances, allowing single or combined initial payments to overdraw cash/bank below `0.00`. | Added `collectTripOutflows()` + centralized `validateLiquidityPosting()` in `trips.create` & `trips.update` checking aggregated per-account outflows on `paymentDate` and rejecting overdrafts atomically before `saveWorkspace`. | `frontend/src/services/mock/repository.js` |
| `FIN-02` | Medium | `settlements.post` (`RECEIPT`) allowed posting before the bank/cash account opening date, and backdated outflows only checked balance on `effectiveDate` without checking whether later dates went negative. | `validateLiquidityPosting()` enforces `acc.date <= effectiveDate` for all inflows/outflows across `settlements.post`, `finance.transfer`, `expenses.record`, `inventory.purchase`, and `inventory.sale`, and verifies cumulative running liquidity remains `>= 0` across all dates `>= earliestOutDate`. | `frontend/src/services/mock/repository.js` |
| `FIN-03` | Medium | `trips.close` only checked `closedDate >= trip.date`, allowing closure prior to Saafi Bikri or Bardana reconciliation dates; `trips.dispatch` did not bound `dispatchDate >= trip.date`. | `trips.close` now enforces `closedDate >= max(trip.date, dispatchDate, arrivalDate, ...sales.saleDate, ...issueEvents.date)` and `<= todayKarachi()`; `trips.dispatch` enforces `dispatchDate >= trip.date && <= todayKarachi()`. | `frontend/src/services/mock/repository.js` |
| `FIN-05` | Low | `OperatingPLPage.jsx:37` used `(-Number(r.amount)).toFixed(2)` for non-operating `otherExpenses`. | Replaced with `toFixed2(D(r.amount || 0).neg())` from `domain/money.js`. | `frontend/src/features/reports/OperatingPLPage.jsx` |
| `SEC-02` | Medium | `settlements.post` lacked `idempotencyKey` deduplication. | Added persistent `state.idempotencyKeys` check in `settlements.post` (returns original voucher on exact replay, throws on payload conflict) and wired `idempotencyKey` generation per submit session in `SettlementDialog.jsx`. | `frontend/src/services/mock/repository.js`, `frontend/src/features/parties/SettlementDialog.jsx` |

---

## 2. Independent Regression & Verification Results

- **New Regression Suite ([F16aFixes.test.jsx](file:///D:/Software/Mandi%20dispateched%20system/frontend/src/tests/F16aFixes.test.jsx)):** `5/5` tests passed (`310ms`), covering `FIN-01` (combined `60k + 30k + 20k > 100k` atomic rejection), `FIN-02` (pre-opening receipt rejection + backdated outflow driving future date negative rejection), `FIN-03` (closing before `saleDate` rejection + valid close), `FIN-05` (`Decimal.js` negation in `OperatingPLPage`), and `SEC-02` (`idempotencyKey` replay + conflict rejection).
- **TypeScript exclusion check:** `0` `.ts`/`.tsx` files in `frontend/src` and `frontend/e2e`.
- **ESLint (`npm run lint`):** Exited `0` (`0` errors, `1` pre-existing `DataTable.jsx` React Compiler advisory).
- **Unit & Integration (`npm run test`):** `15/15` test files passed, `62/62` tests passed (including all 25 `formula.md` scenarios in `FormulaRegression.test.jsx` and Demo reconciliation in `QaReconciliation.test.jsx` with `0.00` TB/BS/AR/AP/Stock/P&L diff).
- **Production Build (`npm run build`):** Exited `0` (`2.57s`).
- **Playwright E2E (`npm run test:e2e`):** `13/13` specs passed (`25.2s`, `0` console/page errors).

---

## 3. Remaining Limitations (Out of F16-A Scope)
- Remaining `F15` audit items (`SEC-01` IndexedDB bill attachments, `UI-01` void dialog state reset, `UI-02` Prettier formatting, `FIN-04` `gainQty` stock report column, `UI-03` route code-splitting) remain scheduled for subsequent fix batches (`F16-B` / optimization).
- Server-side concurrency locking and production auth/RBAC remain deferred to Phase `B01/D01`.
