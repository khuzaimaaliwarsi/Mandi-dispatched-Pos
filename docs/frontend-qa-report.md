# Mandi Dispatch ERP — Frontend QA & Verification Report (Batch F14)

**Date:** 02 December 2026  
**Scope:** Complete frontend phase verification (`F01`–`F13`) against `prd.md`, `trd.md`, `agent.md`, `skills.md`, `formula.md`, and `reference/Mandi_Dispatch_ERP_V33.html`.  
**Status:** Frontend QA sweep complete; pending separate deep audit before final sign-off and backend phase (`B01/D01`).

---

## 1. Automated Verification Summary

| Check | Command | Exit Code | Result |
|---|---|---|---|
| TypeScript exclusion check | `Get-ChildItem -Path frontend/src, frontend/e2e -Recurse -Include *.ts,*.tsx` | `0` | `0` `.ts`/`.tsx` files found (100% JS/JSX) |
| ESLint | `npm run lint` | `0` | `0` errors, `1` pre-existing React Compiler advisory (`react-hooks/incompatible-library` in `DataTable.jsx`) |
| Unit & Integration (Vitest) | `npm run test` | `0` | `14` test files passed, `57/57` tests passed |
| Production Build (Vite) | `npm run build` | `0` | Built `dist/` cleanly in `2.47s` |
| Browser E2E (Playwright Chromium) | `npm run test:e2e` | `0` | `13/13` specs passed (`33.3s`), `0` console/page errors |

---

## 2. Demo Workspace Financial Reconciliation (`QaReconciliation.test.jsx`)

| Reconciliation Check | Left Side (PKR) | Right Side (PKR) | Difference |
|---|---|---|---|
| Journal Total Debit vs Credit | `5,854,150.00` | `5,854,150.00` | `0.00` |
| Trial Balance Closing Dr vs Cr | `2,493,750.00` | `2,493,750.00` | `0.00` |
| Balance Sheet Assets vs Liabilities + Equity | `1,879,850.00` | `946,250.00 + 933,600.00` | `0.00` |
| `AR` Control vs General Ledger Receivable | `188,500.00` | `188,500.00` | `0.00` |
| `AP` Control vs General Ledger Payable | `726,250.00` | `726,250.00` | `0.00` |
| `STOCK` Control vs FIFO/FEFO Warehouse Lots | `29,100.00` | `29,100.00` | `0.00` |
| `SITE` Control vs Pending Trip Site Allocations | `5,500.00` | `5,500.00` | `0.00` |
| Cash Book Closing vs Dashboard Liquidity | `860,500.00` | `860,500.00` | `0.00` |
| Operating P&L Net Profit vs Daily Recognized (`693,500.00 - 578,900.00 - 35,000.00`) | `79,600.00` | `79,600.00` | `0.00` |

---

## 3. Mandatory `formula.md` Regression Coverage (`FormulaRegression.test.jsx`)

All 25 mandatory regression scenarios (`F-01` through `F-25`) plus Closed Trip Saafi Bikri Void and OOXML `.xlsx` numeric-cell / formula-injection verification passed (`17/17` test cases in `FormulaRegression.test.jsx`), each asserting `Journal diff = 0.00`, `Trial Balance closingDiff = 0.00`, `Balance Sheet difference = 0.00`, `AR/AP` subledger equality, `STOCK/SITE` lot equality, and `Operating P&L` vs `Detailed Income / Detailed Expenses` equality.

---

## 4. Route, Responsive & Document Coverage (`qa-sweep.spec.js`, `documents.spec.js`, `reports.spec.js`, `settings.spec.js`)

- **Approved Routes:** All 39 approved routes (Home, Business Trips, Bardana Management, All Party Ledgers + all 10 role directories, Accounts & Finance, Expense Management, all 8 Reports, Settings, Document Preview) plus unknown route `404` fallback rendered with `0` console/page errors.
- **Responsive Viewports:** Verified `<= 2px` body horizontal overflow at `1440×900`, `1280×800`, `768×1024`, and `390×844` across `/`, `/trips`, `/reports/income-expense`, `/ledgers`, and `/settings`.
- **Exports & Documents:** Verified real numeric OOXML `.xlsx` download (`income-expense.xlsx`), A4 & 80mm thermal HTML previews (`TRP-00001`, `EXP-001`), standalone `.html` download (`TRP-00001-A4.html`), JSON workspace backup, `DELETE ALL DATA` guarded reset with empty persistence across reload, and empty-only demo reload.

---

## 5. Regression Fixes Recorded During F11–F14

1. **Print-only heading accessibility (`ReportPageShell.jsx`):** Replaced duplicate `<h1>` inside `.print-only` header with `<div aria-hidden="true">` so each report page exposes exactly one `<h1>` landmark.
2. **Party role label & filter key (`domain/reports.js`, `GeneralLedgerPage.jsx`):** Built `ROLE_LABELS` from `LEDGER_ROLES` (`internalType -> label`) and fixed the General Ledger role dropdown `value={r.internalType}`.
3. **Closed Trip Void status propagation (`domain/trips.js`):** Returned `tripVoid: tripVoid || null` from `calcTripTotals` so `ViewTripPage` hides `Void Saafi Bikri` and renders the void banner immediately after voiding.
4. **Profile save feedback preservation (`SettingsPage.jsx`):** Removed `key={JSON.stringify(profile)}` on `CompanyProfileSection` so `"Company profile saved."` remains visible after query invalidation.

---

## 6. Known Limitations & Deferred Scope (Pre-Backend / Production)

- **Mock persistence & demo identity:** Frontend runs against browser `localStorage` (`mandi_dispatch_erp_ws_v1`) with simulated local actor attribution; real authentication, RBAC, PostgreSQL row locks, idempotency keys, and server-side posting belong to Phase `B01/D01` onward.
- **Bundle chunk size advisory:** `vite build` reports main JS chunk `1,244.67 kB` (can be code-split via `React.lazy` in optimization if desired).
- **Physical thermal printer QA:** 80mm thermal layout and `@page` sizing are verified in Chromium preview and standalone HTML output; physical 80mm receipt printer hardware QA remains for deployment acceptance.
- **Policy sign-offs pending client/accountant confirmation (`formula.md` §11):** Close-date trip revenue/cost recognition timing, opening equity cutover date, expiry boundary (`date < effectiveDate`), and year-end earnings close policy.
