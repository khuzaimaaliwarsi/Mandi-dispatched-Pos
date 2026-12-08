# Functional & V33 Parity Audit (`F15`)

**Date:** 02 December 2026  
**Auditor:** Independent Functional QA (`F15` — Read-Only Audit)  
**Baseline:** `prd.md`, `agent.md`, `Mandi_Dispatch_ERP_V33.html`

---

## 1. Module-by-Module Functional & V33 Parity Matrix

| Module | Approved Routes | V33 Parity & Status | Gaps / Notes |
|---|---|---|---|
| Home / Dashboard | `/` | Complete | 8 KPIs, 6-mo Recharts trend, status ring, payment/collection progress, alerts, recent trips, quick actions |
| Business Trips | `/trips/new`, `/trips`, `/trips/:id`, `/trips/:id/edit`, `/trips/:id/saafi-bikri` | Complete (1 minor date check gap `FIN-03`) | 6-step wizard, bag conversion snapshots, holding vs direct dispatch, `Start Trip`, `View Trip`, `Close Trip`, `Void Saafi Bikri` |
| Bardana Management | `/bardana/inventory`, `/purchases`, `/movements`, `/trip-issues`, `/pos`, `/invoices/:id` | Complete (`UI-01` dialog reset) | Opening stock, mandatory-supplier purchases, FIFO/FEFO lots, stock-out/return/exchange, trip issue/reconcile, multi-item POS, full void |
| Ledgers | `/ledgers`, `/ledgers/type/:role` (all 10), `/ledgers/party/:partyId` | Complete | All 10 party roles, single statement + balance forward, multi-bank profile, opening balances, oldest-first & manual settlement, `See All Payments` |
| Accounts & Finance | `/finance/chart-of-accounts`, `/cash-bank`, `/cash-bank/:id`, `/cash-book`, `/journals`, `/trial-balance`, `/balance-sheet` | Complete (`FIN-02` date guard) | Protected controls, custom COA, transfers, Cash Book, balanced multi-line JV, Owner Capital/Drawings, TB & BS (`0.00` diff) |
| Expense Management | `/expenses` | Complete | General paid operating expenses only, custom unique categories, controlled reversal (`OPEX` Cr / `L:` Dr) |
| Eight Reports | `/reports/income-expense`, `/detailed-income`, `/detailed-expenses`, `/operating-pl`, `/general-ledger`, `/bardana-stock`, `/trips`, `/refunds` | Complete (`FIN-04` stock gain col) | Clean statement tables, no KPI cards, no Description on Income & Expense, real OOXML `.xlsx` + A4 print |
| Settings & Data | `/settings` | Complete | Company profile + safe logo upload, configurable units (preserving trip snapshots), JSON backup, guarded `DELETE ALL DATA`, empty reload persistence, empty-only demo reload |
| Canonical Documents | `/documents/:kind/:id` | Complete | A4 & 80mm thermal HTML/Print/PDF across trips, bills, Saafi Bikri, POS, expenses, vouchers, returns, voids |

---

## 2. Confirmed Functional Defects

### `FIN-03` — `trips.close` Does Not Enforce `closedDate >= max(saleDate, issueEventDate)` (Medium)
- **Affected module/file:** `frontend/src/services/mock/repository.js:2254-2256`.
- **Root cause:** `trips.close` validates `!closedDate || closedDate < trip.date || closedDate > todayKarachi()`, but does not check `(trip.sales || []).some(s => s.saleDate > closedDate)` or `(issues || []).some(i => i.events.some(e => e.date > closedDate))`.
- **Reproduction:** Create a trip on `2026-12-01`, record Saafi Bikri on `2026-12-03`, then call `trips.close(tripId, { closedDate: '2026-12-02' })`.
- **Expected vs Actual:** Expected rejection (`Closing date cannot precede recorded Saafi Bikri or Bardana event date`); actual succeeds and posts `TRREV`/`TRCOGS` on `2026-12-02` before the `2026-12-03` `DEFER` entry.
- **Recommended fix:** Compute `minCloseDate = max(trip.date, ...sales.saleDate, ...issueEvents.date)` and reject `closedDate < minCloseDate`.
- **Dependencies:** None.
- **Required regression test:** Add unit test in `SaafiBikriFlow.test.jsx` or `TripsFlow.test.jsx` verifying `trips.close` rejects `closedDate < latestSaleDate`.

---

## 3. Untested / Backend-Deferred Functional Areas
- **Production Auth / RBAC (`prd.md` §2):** Mock `"Demo Operator"` attribution only; role-based permissions deferred to `B01`.
- **Physical 80mm Thermal Printer Hardware QA (`prd.md` §12):** Verified in browser preview and standalone HTML; physical printer roll test deferred to deployment.
- **Multi-Tab Concurrent Storage Locking (`trd.md` §5):** Single-browser `localStorage` cannot enforce row locks across concurrent tabs; deferred to PostgreSQL transactions (`B01`).
