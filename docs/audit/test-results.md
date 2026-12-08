# Test Coverage, Quality & Verification Results Audit (`F15`)

**Date:** 02 December 2026  
**Auditor:** Independent QA Engineer (`F15` — Read-Only Audit)

---

## 1. Executed Test & Tooling Matrix (Observed Results)

| Suite / Tool | Scope | Command | Result |
|---|---|---|---|
| ESLint | All `.js`/`.jsx` files | `npm run lint` | Exit `0` (`0` errors, `1` pre-existing warning in `DataTable.jsx:19`) |
| Prettier | Formatting check | `npm run format` | Exit `1` (`58` files with style drift — `UI-02`) |
| `npm audit` | Dependency CVEs | `npm audit --json` | Exit `0` (`0` vulnerabilities) |
| Vitest (`14` files, `57` tests) | Domain engine, `F-01`–`F-25` regressions, flows, docs, reconciliation | `npm run test` | `14/14` files passed, `57/57` tests passed (`22.87s`) |
| Vite Build | Production client bundle | `npm run build` | Exit `0` (`2.47s`; chunk size warning `1,244.67 kB`) |
| Playwright E2E (`13` specs) | All modules, 39 routes, 4 viewports, XLSX/HTML downloads | `npm run test:e2e` | `13/13` passed (`33.3s`), `0` console/page errors |

---

## 2. Test Quality & Coverage Gap Assessment

- **Strong areas:**
  - All 25 mandatory `formula.md` scenarios (`F-01`–`F-25`) are implemented with exact `Decimal.js` assertions AND full cross-module reconciliation (`assertFullReconciliation`: Journal `0.00`, TB `0.00`, BS `0.00`, AR/AP subledgers, `STOCK`/`SITE` lots, P&L vs daily registers) in `FormulaRegression.test.jsx`.
  - E2E suite covers real browser workflows across all modules (`trips`, `saafi`, `bardana`, `pos`, `ledgers`, `finance`, `expenses`, `reports`, `settings`, `documents`, `qa-sweep`).
- **Missing / weak test coverage identified:**
  1. **No negative test for overdrawing cash/bank during `trips.create`** (corresponds to confirmed defect `FIN-01`).
  2. **No negative test for `trips.close` with `closedDate < latestSaleDate`** (corresponds to defect `FIN-03`).
  3. **No test for `VoidSaleDialog` / `TripVoidDialog` state reset between consecutive opens** (corresponds to defect `UI-01`).
  4. **No unit test for `settlements.post` `idempotencyKey` replay** (corresponds to `SEC-02`) or pre-opening-date `RECEIPT` rejection (`FIN-02`).
  5. **No Vitest check on `OperatingPLPage` rendering non-operating `otherExpenses`** (`FIN-05`).
