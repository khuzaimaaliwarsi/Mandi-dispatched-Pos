# F17 — Final Independent Frontend Re-Audit & Regression Report

**Date:** 2026-12-03  
**Auditor:** Independent Senior Software Architect, QA Engineer, Financial ERP Auditor & UI/UX Reviewer  
**Scope:** Re-audit of all 11 `F15` findings after `F16-A`, `F16-B`, and `F16-C`, plus full regression, security, bundle/network payload, accessibility, and financial reconciliation verification.  
**Status:** **Verification Complete — Pending Manual User Acceptance Testing (UAT)** *(Final frontend approval is intentionally withheld pending manual UAT.)*

---

## 1. Issue-Wise Independent Verification (All 11 Original `F15` Findings)

| ID | Severity | Original Defect | Independent Verification | Status |
|---|---|---|---|---|
| `FIN-01` | High | `trips.create` / `trips.update` allowed overdrawing cash/bank accounts on initial/combined payments. | Verified `collectTripOutflows()` + `validateLiquidityPosting()` in `frontend/src/services/mock/repository.js` (`L80-155`, `L2380-2412`) aggregate all non-reversed goods, broker, and trip expense outflows by `(account, date)` and reject overdrafts atomically before `saveWorkspace`. Verified by `F16aFixes.test.jsx` (`5/5` pass). | **Resolved** |
| `FIN-02` | Medium | `settlements.post` lacked account opening-date guard on receipts; backdated outflows did not verify future running balances. | Verified `validateLiquidityPosting()` (`repository.js:L84-131`) enforces `acc.date <= item.date` for inflows/outflows across `settlements.post`, `finance.transfer`, `expenses.record`, `inventory.purchase`, `inventory.sale`, and `trips`, and checks cumulative running balance `>= 0` for all dates `>= earliestOutDate`. | **Resolved** |
| `FIN-03` | Medium | `trips.close` allowed closing before Saafi Bikri / Bardana reconciliation dates; `dispatch` lacked lower date bound. | Verified `trips.dispatch` (`repository.js:L2440-2449`) enforces `dispatchDate >= trip.date && <= todayKarachi()`, and `trips.close` (`L2481-2501`) enforces `closedDate >= max(trip.date, dispatchDate, arrivalDate, ...sales.saleDate, ...issueEvents.date)`. | **Resolved** |
| `FIN-04` | Low | `BardanaStockReport` omitted positive stock tally gain quantity & valuation (`delta > 0`, `!voidRestore`). | Verified `buildBardanaStockReport()` (`domain/reports.js`) and `BardanaStockReportPage.jsx` expose `gainQty`, `gainValue`, bottom totals, and `.xlsx` export columns. Verified by `F16cFixes.test.jsx` (`1/1` pass). | **Resolved** |
| `FIN-05` | Low | `OperatingPLPage.jsx` used `(-Number(r.amount)).toFixed(2)` for `otherExpenses`. | Verified `OperatingPLPage.jsx:L38` now uses `toFixed2(D(r.amount || 0).neg())` via `Decimal.js`. | **Resolved** |
| `SEC-01` | Medium | `saafiBill` base64 blobs were stored in `localStorage`. | Verified `attachmentsDb.js` stores binary/data-URL blobs in IndexedDB (`mandi_dispatch_attachments_v1`), `repository.js` (`L2589`, `L2646`, `L2665`) migrates legacy inline attachments, rolls back on failure, integrates with `exportBackup`, and clears IndexedDB on reset. Verified by `F16bFixes.test.jsx` and `attachments-and-dialogs.spec.js`. | **Resolved** |
| `SEC-02` | Medium | `settlements.post` lacked `idempotencyKey` deduplication. | Verified `repository.js:L2902-2905` & `L3077-3088` persist `state.idempotencyKeys`, returning original voucher on exact replay and rejecting payload conflicts; `SettlementDialog.jsx` generates a per-submit key. | **Resolved** |
| `UI-01` | Medium | `VoidSaleDialog` and `TripVoidDialog` retained stale form state when reopened for another record. | Verified both `VoidSaleDialog.jsx` and `TripVoidDialog.jsx` wrap keyed `*Inner` components (`if (!open || !...) return null`) so dates, accounts, narration, confirmations, and errors reset cleanly. Verified by `F16bFixes.test.jsx`. | **Resolved** |
| `UI-02` | Medium | Prettier formatting drift across `frontend/src`. | Verified `npm run format` (`prettier --check "src/**/*.{js,jsx,css}"`) exits `0` (`All matched files use Prettier code style!`). | **Resolved** |
| `UI-03` | Low | Single `1,250.76 kB` (`347.61 kB` gzip) JS bundle with no route splitting. | Verified `App.jsx` uses `lazyPage()` (`React.lazy`) + `<Suspense>`, and `vite.config.js` splits `vendor-react`, `vendor-tanstack`, and `vendor-recharts`. Main entry chunk `index-D2ipcpZM.js` is now `219.06 kB` (`68.31 kB` gzip, **-82.49% raw**). | **Resolved** |
| `QA-01` | Low | `DataTable.jsx` emitted `react-hooks/incompatible-library` lint warning. | Verified `DataTable.jsx:L15-17` includes `'use no memo';` and a targeted `// eslint-disable-next-line react-hooks/incompatible-library` on `useReactTable(...)`. `npm run lint` exits `0` with `0` errors and `0` warnings; table sorting/rendering/exports remain intact across all E2E specs. | **Resolved** |

---

## 2. Independent Financial & Cross-Module Reconciliation Figures

Observed from `QaReconciliation.test.jsx` (`F14_DEMO_RECONCILIATION`) and verified against `FormulaRegression.test.jsx` (all `25` `formula.md` scenarios `F-01`–`F-25`):

| Reconciliation Check | Observed Value (PKR) | Variance / Diff |
|---|---|---|
| Journal Total Debit vs. Credit | `5,854,150.00` vs. `5,854,150.00` | `0.00` |
| Trial Balance Closing Debit vs. Credit | `2,493,750.00` vs. `2,493,750.00` | `0.00` |
| Balance Sheet Assets vs. Liabilities + Equity | `1,879,850.00` vs. `946,250.00 + 933,600.00` | `0.00` |
| AR Control vs. General Ledger Receivable | `188,500.00` vs. `188,500.00` | `0.00` |
| AP Control vs. General Ledger Payable | `726,250.00` vs. `726,250.00` | `0.00` |
| Warehouse Stock Control vs. FIFO/FEFO Valuation | `29,100.00` vs. `29,100.00` | `0.00` |
| Site Stock Control vs. Pending Trip Bardana | `5,500.00` vs. `5,500.00` | `0.00` |
| Liquidity Accounts vs. Cash Book Closing | `860,500.00` vs. `860,500.00` | `0.00` |
| Operating P&L (Revenue − Direct Cost − Opex) | `693,500.00 − 578,900.00 − 35,000.00` = **`79,600.00`** | `0.00` |

---

## 3. Live Preview Probe, PDF Output, Security & Automated Test Evidence

### Automated Suite Results (Executed After All Fixes)
- **TypeScript Exclusion:** `0` `.ts`/`.tsx` files in `frontend/src` and `frontend/e2e`.
- **Static DOM/Code Sink Scan:** `0` matches for `dangerouslySetInnerHTML`, `.innerHTML`, `eval(`, or `new Function(` in `frontend/src`.
- **Dependency Security (`npm audit --omit=dev`):** `found 0 vulnerabilities`.
- **ESLint (`npm run lint`):** Exited `0` (`0` errors, `0` warnings).
- **Prettier (`npm run format`):** Exited `0` (`All matched files use Prettier code style!`).
- **Vitest (`npm run test`):** `17/17` test files passed, `65/65` tests passed (`23.65s`).
- **Production Build (`npm run build`):** Exited `0` (`2.53s`), zero chunk-size warnings (`index-D2ipcpZM.js`: `219.06 kB` / `68.31 kB` gzip; `vendor-react`: `257.18 kB`; `vendor-tanstack`: `81.22 kB`; `vendor-recharts`: `433.20 kB`; largest route chunk `AddTripPage`: `32.31 kB`).
- **Playwright E2E (`npm run test:e2e`):** `14/14` specs passed (`36.5s`), including all `39` approved routes + `404` fallback (`qa-sweep.spec.js`), responsive overflow checks (`1440px`, `1280px`, `768px`, `390px`), all 8 reports + `.xlsx` exports (`reports.spec.js`), A4/80mm documents (`documents.spec.js`), and IndexedDB attachment persistence (`attachments-and-dialogs.spec.js`).

### Live `vite preview` Probe (`http://localhost:4173`)
- **Initial Network Payload on `/` (`DashboardPage`):** `9` JS files loaded (`1,007,369` bytes uncompressed total, including `index-D2ipcpZM.js` `213.9 kB`, `DashboardPage` `11.5 kB`, `vendor-react` `251.2 kB`, `vendor-tanstack` `79.3 kB`, and `vendor-recharts` `423.1 kB` because Dashboard renders charts).
- **Accessibility & Layout Check on `/`:** `hasMain: true`, `hasNav: true`, `hasHeader: true`, `h1Count: 1` (`"Overview"`), `overflowX: false`, `0` console errors, `0` page errors.
- **Actual PDF Generation on `/documents/trip/TRP-00001`:**
  - A4 PDF (`page.pdf({ format: 'A4' })`): `116,781` bytes (valid rendered PDF).
  - 80mm Thermal PDF (`page.pdf({ width: '80mm' })`): `91,207` bytes (valid rendered PDF).

---

## 4. New Findings & Observations

- **No Critical, High, or Medium regressions found.**
- **Minor Observation (`OBS-01` — Low / Informational):** On `/` (`DashboardPage`), `vendor-recharts` (`433.20 kB` raw / `122.44 kB` gzip) is still fetched on initial load because `DashboardPage` renders Recharts visualizations directly. This is expected and non-blocking; non-chart routes do not download `vendor-recharts` on direct entry.

---

## 5. Remaining Limitations (Expected Before Backend & UAT)

1. **Client-Side Mock Persistence Only:** All records remain in browser `localStorage` and `IndexedDB` (`repository.js` / `attachmentsDb.js`); real multi-user concurrency locking, server-side authentication/RBAC, magic-byte file scanning, and production `DELETE ALL DATA` disablement belong to Phases `B01`/`D01`.
2. **Pending Policy Decisions (`formula.md` §11):** Trip close-date revenue recognition vs. partial recognition, year-end retained earnings cutover, and expiry-day eligibility (`lot.expiry < effectiveDate`) still require client/accountant sign-off before production cutover.
3. **Manual UAT Pending:** Final frontend approval is **not** declared in this report; manual user acceptance testing will follow.
