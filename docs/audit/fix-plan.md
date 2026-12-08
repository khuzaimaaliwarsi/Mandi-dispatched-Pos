# Prioritized Remediation & Fix Plan (`F15`)

**Date:** 02 December 2026  
**Scope:** Remediation roadmap for all confirmed defects found in `F15` (to be executed only after user approval).

---

## 1. Issue Inventory by Severity

| Severity | Count | Issue IDs |
|---|---|---|
| **Critical** | `0` | — |
| **High** | `1` | `FIN-01` |
| **Medium** | `5` | `FIN-02`, `FIN-03`, `SEC-01`, `SEC-02`, `UI-01`, `UI-02` *(note: 6 medium total — see table below)* |
| **Low** | `4` | `FIN-04`, `FIN-05`, `UI-03`, `QA-01` |

*(Exact count: **0 Critical, 1 High, 6 Medium, 4 Low = 11 total items**.)*

---

## 2. Prioritized Fix Sequence

### Priority 1 — High Severity (Financial Control)
1. **`FIN-01` — Enforce Liquidity Balance Validation on Trip Initial Payments**
   - **Target:** `frontend/src/services/mock/repository.js` (`validateAndStageTripData`, `trips.create`, `trips.update`).
   - **Action:** Sum staged outgoing payments (`goods.paidAmount`, `goods.brokerPaidAmount`, `expenses.paidAmount`) grouped by `(paymentAccount, paymentDate)` and validate each total against `getAccountBalance(journal, liquidityKey(acct), date)` before `saveWorkspace`.
   - **Regression test:** Add overdraw rejection test in `TripsFlow.test.jsx`.

### Priority 2 — Medium Severity (Financial Chronology, Dialog State, Security/Persistence, Style)
2. **`FIN-03` — Enforce `closedDate >= max(saleDate, issueEventDate)` in `trips.close`**
   - **Target:** `frontend/src/services/mock/repository.js:2254-2256`.
   - **Regression test:** Add backdated close rejection test in `SaafiBikriFlow.test.jsx`.
3. **`FIN-02` — Enforce Account Opening Date on Receipts & Chronological Minimum Balance on Backdated Outflows**
   - **Target:** `frontend/src/services/mock/repository.js` (`settlements.post`, `finance.transfer`, `expenses.record`, `inventory.sale`).
   - **Regression test:** Add pre-opening receipt & backdated overdraw tests in `FinanceFlow.test.jsx` / `PartyLedgersFlow.test.jsx`.
4. **`UI-01` — Reset Local Form State in `VoidSaleDialog` & `TripVoidDialog` via Inner Component Pattern**
   - **Target:** `frontend/src/features/bardana/VoidSaleDialog.jsx`, `frontend/src/features/saafi-bikri/TripVoidDialog.jsx`.
   - **Regression test:** Add reopen state-isolation test in `PosVoidFlow.test.jsx`.
5. **`SEC-02` — Add `idempotencyKey` Deduplication in `settlements.post`**
   - **Target:** `frontend/src/services/mock/repository.js:2553`.
   - **Regression test:** Add duplicate-key replay test in `PartyLedgersFlow.test.jsx`.
6. **`SEC-01` — Migrate `saafiBill` Binary Data from `localStorage` to IndexedDB**
   - **Target:** `frontend/src/services/mock/storage.js`, `repository.js:2320-2346`, `SaafiBikriPage.jsx`.
   - **Regression test:** Multi-attachment quota test in `SaafiBikriFlow.test.jsx`.
7. **`UI-02` — Run Prettier Across `frontend/src`**
   - **Action:** Run `npx prettier --write "src/**/*.{js,jsx,css}"` and verify `npm run format` exits `0`.

### Priority 3 — Low Severity (Reporting Polish & Bundle Optimization)
8. **`FIN-05` — Replace `(-Number(r.amount)).toFixed(2)` with `toFixed2(D(r.amount).neg())` in `OperatingPLPage.jsx:37`.**
9. **`FIN-04` — Expose `gainQty` (`delta > 0`, non-void-restore) in `getBardanaStockReport` / `BardanaStockReportPage.jsx`.**
10. **`UI-03` — Code-split Routes with `React.lazy()` in `App.jsx` to bring JS chunks below 500 kB.**
11. **`QA-01` — Document or suppress `react-hooks/incompatible-library` advisory in `DataTable.jsx:19`.**
