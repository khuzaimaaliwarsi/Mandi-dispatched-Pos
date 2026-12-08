# B18 — Business Trips, Saafi Bikri & Settlement APIs

**Report Date:** 2026-12-05  
**Project:** Mandi Dispatch ERP (`D:\Software\Mandi dispateched system`)  
**Batch:** `B18`

---

## 1. Implemented Endpoints & Financial Rules

- **Settlements & Obligations (`settlementService.js`, `settlementRoutes.js`):**
  - `GET /api/v1/settlements/obligations` (filters: `partyId`, `direction`, `scopeType`, `tripId`; computes live `due_amount` from `obligations - net_settlements - net_credits`, ordered oldest-first).
  - `POST /api/v1/settlements/preview` (`OLDEST_FIRST` vs `MANUAL` allocation preview; blocks overpayment).
  - `POST /api/v1/settlements` (locks `cash_bank_accounts` + `obligations` `FOR UPDATE`, enforces sufficient cash/bank balance on `PAYMENT`, posts single `VCH`/`RCT` voucher + `voucher_allocations` + balanced `DR AP / CR Cash` or `DR Cash / CR AR` journal + idempotency).
  - `POST /api/v1/settlements/:id/reverse` (creates `REV` reversal voucher, `REVERSAL` allocations, and counter-journal via `reverseJournalEntry`; blocks double reversal).
- **Business Trips, Saafi Bikri & Trip Closure (`tripService.js`, `tripRoutes.js`):**
  - `GET /api/v1/trips`, `GET /api/v1/trips/:id`
  - `POST /api/v1/trips` (supports `At Store` holding or direct `Dispatched`, `trip_purchase_lines` with `weight_kg = entry_qty * kg_per_unit` and `purchase_amount = entry_qty * entry_rate`, optional `trip_brokerage` with `rate_per_kg > 0`, `trip_expenses`, independent `SUPPLIER_PURCHASE`/`BROKERAGE`/`TRIP_EXPENSE` `AP` obligations, `WIP` journal, and immediate settlement for anonymous cash or initial `paidAmount`).
  - `POST /api/v1/trips/:id/saafi-bikri` (optional arrival confirmation `Dispatched -> Arrived`, append-only `rd_sale_updates` `${tripCode}-S#`, `AR` obligation, `DR AR / CR DEFER` journal).
  - `POST /api/v1/trips/:id/close` (verifies `Arrived`, `>= 1` sale, **zero pending Bardana** `SUM(issued) <= SUM(used + returned)`, posts **one** recognition journal: `DR DEFER / CR TRREV` and `DR TRCOGS / CR WIP`).

## 2. Files Created & Modified

- **Created:** `backend/src/services/{settlementService.js,tripService.js}`, `backend/src/routes/{settlementRoutes.js,tripRoutes.js}`, `backend/tests/b18.test.js`, `B18_TRIPS_SAAFI_BIKRI_SETTLEMENTS_REPORT.md`
- **Modified:** `backend/src/utils/money.js` (added `minD`, `maxD`), `backend/src/app.js` (wired `/api/v1/trips` & `/api/v1/settlements`), `docs/implementation-status.md`
- **Migrations:** None added (`001`–`013` preserved).

## 3. Actual Test Results

- **Backend (`Set-Location 'backend'; npm test`):** **Exit `0` — `16/16` tests passed** (including `previewSettlement` oldest-first & overpayment rejection, `closeTrip` pending-Bardana block, plus all 14 `B16`/`B17` tests).
- **Frontend Formula Regression (`Set-Location 'frontend'; npx vitest run src/tests/FormulaRegression.test.jsx`):** **Exit `0` — `17/17` tests passed**.

## 4. Blockers & Operator Command

- Live PostgreSQL API integration against `mandi_dispatch_erp_test` requires operator-supplied `mandi_dispatch_test_app` credentials in shell:
  ```powershell
  Set-Location "D:\Software\Mandi dispateched system\backend"
  $env:DATABASE_URL = "postgresql://mandi_dispatch_test_app:<TEST_APP_PWD>@localhost:5432/mandi_dispatch_erp_test"
  npm start
  ```

## 5. Readiness

**READY** for **Bardana Inventory, FIFO/FEFO, POS, and Returns (`B19`)**.

**STOPPED AFTER `B18`.**
