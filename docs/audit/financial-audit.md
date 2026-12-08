# Financial & Accounting Audit (`F15`)

**Date:** 02 December 2026  
**Auditor:** Independent Financial ERP Auditor (`F15` — Read-Only Audit)  
**Authority:** `formula.md` (Calculations, Chart of Accounts, Posting Matrix, `F-01`–`F-25`)

---

## 1. Investigation: F-19 Reference Figures vs F14 Demo Workspace Figures

**Question:** Why does `formula.md` §10 `F-19` show Revenue `315,700.00` and Net Profit `91,845.00`, while F14 Demo Workspace reports Revenue `693,500.00` and Net Profit `79,600.00`?

**Independent Verification Result: DIFFERENT FIXTURES (NO CALCULATION DEFECT).**

| Metric | `formula.md` `F-19` Fixture | `demoData.js` Demo Fixture | Calculation Check |
|---|---|---|---|
| Trip Revenue (`TRREV`) | `300,000.00` | `685,000.00` (`TRP-00001` Closed; `TRP-00002/3/4` open -> `0.00`) | Exact |
| Bardana Sales (`INVREV`) | `15,700.00` | `8,500.00` (`BINV-001`: `100 × 85.00`) | Exact |
| **Total Operating Revenue** | **`315,700.00`** | **`693,500.00`** | **Exact** |
| Trip Cost (`TRCOGS`) | `188,725.00` | `572,900.00` (`480k + 24k + 55k + 8.5k + 5.4k`) | Exact |
| Bardana COGS (`INVCOGS`) | `10,490.00` | `6,000.00` (`100 × 60.00`) | Exact |
| **Gross Profit** | **`116,485.00`** | **`114,600.00`** | **Exact** |
| Operating Expenses (`OPEX`) | `24,500.00` | `35,000.00` (`EXP-001`: Office Rent) | Exact |
| Stock Damage (`ADJ`) | `140.00` | `0.00` | Exact |
| **Net Profit** | **`91,845.00`** | **`79,600.00`** | **Exact** |

Both datasets pass `FormulaRegression.test.jsx` (`F-19`) and `QaReconciliation.test.jsx` (`F14`) with `0.00` Trial Balance, Balance Sheet, AR/AP, and Inventory valuation differences.

---

## 2. Confirmed Financial Defects & Risks

### `FIN-01` — Missing Liquidity Balance Check on Trip Initial Payments (High)
- **Affected module/file:** `frontend/src/services/mock/repository.js:73-206` (`validateAndStageTripData` used by `trips.create` & `trips.update`).
- **Root cause:** Unlike `inventory.purchase` (`repository.js:1047-1051`), `settlements.post` (`2583-2591`), `expenses.record` (`763-766`), `finance.transfer` (`611-615`), `voidSale` (`1860-1864`), and `saafiBikri.void` (`2451-2457`), `validateAndStageTripData` does **not** check `getAccountBalance(journal, liquidityKey(account), date)` when `paidAmount > 0` or `brokerPaidAmount > 0`.
- **Reproduction:** In a workspace where `Cash · Main Cash Till` has `180,000.00`, create a trip with `paidAmount: '500000.00'` on `Cash · Main Cash Till`.
- **Expected vs Actual:** Expected rejection (`Insufficient balance in Cash · Main Cash Till`); actual saves the trip and drives `Cash · Main Cash Till` to `-320,000.00`.
- **Recommended fix:** Aggregate all outgoing payments by `(paymentAccount, paymentDate)` inside `trips.create` / `trips.update` and validate against `getAccountBalance(journal, liquidityKey(acct), date)` before `saveWorkspace`.
- **Dependencies:** None.
- **Required regression test:** Add negative test in `TripsFlow.test.jsx` verifying `trips.create` rejects overdrawing a cash/bank account.

### `FIN-02` — Missing Account Opening-Date Guard on Receipts & Future-Balance Chronology Check (Medium)
- **Affected module/file:** `frontend/src/services/mock/repository.js:2553-2595` (`settlements.post`), `600-616` (`finance.transfer`), `745-770` (`expenses.record`).
- **Root cause:**
  1. `settlements.post` does not verify `bankAccount.date <= effectiveDate` for `direction === 'RECEIPT'`, allowing a receipt to post before the cash/bank account's opening date.
  2. Outgoing cash checks (`getAccountBalance(..., date)`) verify balance on `date`, but do not verify that a backdated outflow leaves all *later* dates' running balances non-negative.
- **Recommended fix:** Check `acc.date <= effectiveDate` for named liquidity accounts in `settlements.post`, `finance.transfer`, and `inventory.sale`; for backdated outflows, verify minimum running balance across `[date, todayKarachi()]` remains `>= 0`.
- **Dependencies:** None.
- **Required regression test:** Add unit tests in `FinanceFlow.test.jsx` / `PartyLedgersFlow.test.jsx`.

### `FIN-04` — Stock Gain (`delta > 0`) Not Shown as Separate Column in `BardanaStockReport` (Low)
- **Affected module/file:** `frontend/src/domain/reports.js:845-975` (`getBardanaStockReport`), `frontend/src/features/reports/BardanaStockReportPage.jsx`.
- **Root cause:** `availableQty` includes positive `adjustments` (`Tally Gain`) via `buildWarehouseLots`, while the table shows `damageQty` (`delta < 0`) without a `gainQty` column.
- **Recommended fix:** Add `gainQty` (`adjustments` where `delta > 0` and `!voidRestore`) to `getBardanaStockReport` and display if non-zero or as a compact column.
- **Dependencies:** None.
- **Required regression test:** Add assertion in `BardanaStockFlow.test.jsx`.

### `FIN-05` — JS Float Negation in `OperatingPLPage.jsx` Display Mapping (Low)
- **Affected module/file:** `frontend/src/features/reports/OperatingPLPage.jsx:37`.
- **Root cause:** Line 37 uses `(-Number(r.amount)).toFixed(2)` for `otherExpenses` display instead of `toFixed2(D(r.amount).neg())`.
- **Recommended fix:** Replace with `toFixed2(D(r.amount).neg())` from `@/domain/money`.
- **Dependencies:** None.
- **Required regression test:** Verify `OperatingPLPage` renders custom other expense amounts accurately.

---

## 3. Pending Business Policy Decisions (`formula.md` §11)
1. **Trip recognition timing:** V33 close-date recognition (`WIP` / `DEFER` until `Closed`) vs partial recognition — requires accountant sign-off before production.
2. **Opening equity cutover & year-end earnings close:** Retained earnings close process to be confirmed before multi-year production cutover.
3. **Expiry boundary:** Currently `lot.expiry < effectiveDate` (expiry day itself eligible, matching V33). Confirm with client.
