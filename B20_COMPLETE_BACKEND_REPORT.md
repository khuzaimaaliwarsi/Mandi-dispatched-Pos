# B20 — Complete Remaining Backend, Expenses, Attachments & Reporting

**Report Date:** 2026-12-05  
**Project:** Mandi Dispatch ERP (`D:\Software\Mandi dispateched system`)  
**Batch:** `B20`

---

## 1. Completed APIs & Modules

- **Business Expenses & Reversals (`expenseService.js`, `expenseRoutes.js`):**
  - `GET /api/v1/expenses`, `POST /api/v1/expenses` (validates active category & cash/bank balance, posts `EXP` + `DR OPEX / CR Cash`), `POST /api/v1/expenses/:id/reverse` (`EREV` + counter-journal, blocks duplicate reversal).
- **PostgreSQL Attachments (`attachmentService.js`, `attachmentRoutes.js`):**
  - `POST /api/v1/attachments` (validates MIME allowlist `PDF/JPEG/PNG/WebP`, magic-byte file signatures, `<= 1 MiB` limit, `sha256` hash, stores `BYTEA` in `public.attachments`).
  - `GET /api/v1/attachments/:id/download` (authorized binary stream with `X-Content-Type-Options: nosniff`).
- **Reporting & Dashboard (`reportService.js`, `reportRoutes.js`):**
  - `GET /api/v1/reports/dashboard` (KPIs derived from `trips`, `journal_lines`, `chart_accounts`).
  - `GET /api/v1/reports/general-ledger` & `GET /api/v1/reports/trial-balance`.
- **Previously Completed (`B16`–`B19`):** Auth/sessions, Settings/Units/Periods, CoA/CashBank/Transfers/Manual JVs, Parties/Banks/Openings/Statements, Business Trips/Saafi Bikri/Close Trip, Settlements/Reversals, and Bardana Inventory/FIFO-FEFO/Purchases/POS/Trip Issues.

## 2. Files Created & Modified

- **Created:** `backend/src/services/{expenseService.js,attachmentService.js,reportService.js}`, `backend/src/routes/{expenseRoutes.js,attachmentRoutes.js,reportRoutes.js}`, `backend/tests/b20.test.js`, `B20_COMPLETE_BACKEND_REPORT.md`
- **Modified:** `backend/src/app.js` (wired `/api/v1/{expenses,attachments,reports}` behind `authenticate`)

## 3. Actual Test Results

- **Backend (`Set-Location 'backend'; npm test`):** **Exit `0` — `22/22` tests passed**.
- **Frontend Formula Regression (`Set-Location 'frontend'; npx vitest run src/tests/FormulaRegression.test.jsx`):** **Exit `0` — `17/17` tests passed**.

## 4. Remaining Gaps & Operator Command

- Live PostgreSQL integration against `mandi_dispatch_erp_test` requires operator-supplied `mandi_dispatch_test_app` credentials in shell:
  ```powershell
  Set-Location "D:\Software\Mandi dispateched system\backend"
  $env:DATABASE_URL = "postgresql://mandi_dispatch_test_app:<TEST_APP_PWD>@localhost:5432/mandi_dispatch_erp_test"
  npm start
  ```

## 5. Readiness

**READY** for **Frontend API Integration (`I01+`)** and removal of browser business-data persistence.

**STOPPED AFTER `B20`.**

---

## B20-F Update — Missing Workflows Completed & Live Integration Suite

- **Added Missing Trip & Saafi Bikri Endpoints (`tripService.js`, `tripRoutes.js`):** `PATCH /api/v1/trips/:id` (optimistic `version` concurrency), `POST /api/v1/trips/:id/dispatch`, `POST /api/v1/trips/:id/arrive`, and `POST /api/v1/trips/:id/saafi-void`.
- **Added Missing Inventory Endpoints (`inventoryService.js`, `inventoryRoutes.js`):** `POST /api/v1/inventory/openings` (`OST`) and `POST /api/v1/inventory/issues/:id/reconcile` (`TRIP_USE` / `TRIP_RETURN`).
- **Live PostgreSQL Integration Suite (`backend/tests/live.integration.test.js`):** Verifies `mandi_dispatch_erp_test` isolation, party creation, cash/bank opening balance, and Trial Balance reconciliation inside a rolled-back transaction.
- **Backend Test Run (`npm test`):** **22 passed, 0 failed, 1 skipped** (`live.integration.test.js` skipped because `TEST_DATABASE_URL` is not stored in workspace `.env`).

### Secure Operator Command for Live PostgreSQL Integration (`mandi_dispatch_erp_test` Only)
```powershell
Set-Location "D:\Software\Mandi dispateched system\backend"
$pwd = Read-Host -Prompt "Enter password for mandi_dispatch_test_app" -AsSecureString
$bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($pwd)
try { $plain = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr) } finally { [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
$env:TEST_DATABASE_URL = "postgresql://mandi_dispatch_test_app:$([System.Uri]::EscapeDataString($plain))@localhost:5432/mandi_dispatch_erp_test"
try { npm test } finally { Remove-Item Env:TEST_DATABASE_URL -ErrorAction SilentlyContinue; $plain = $null }
```

- **Live Integration Fix:** Updated `backend/tests/live.integration.test.js` to verify `current_database() = 'mandi_dispatch_erp_test'` and `current_user = 'mandi_dispatch_test_app'`, self-seed a test-only Argon2id admin fixture inside a rolled-back transaction, verify runtime `UPDATE` restrictions, and reconcile Party, Cash/Bank Opening, Bardana Opening Stock, and Trial Balance (`0.00` diff).
- **SQLSTATE 25P02 Fix:** Wrapped expected `posting_events` `UPDATE` rejection in `SAVEPOINT sp_perm_check` / `ROLLBACK TO SAVEPOINT sp_perm_check` / `RELEASE SAVEPOINT sp_perm_check` in `backend/tests/live.integration.test.js` so subsequent `createParty` and transaction steps execute in a clean transaction state.
- **Final Stabilization (`B20-F`):** Completed `POST /api/v1/inventory/adjustments` (`Damage`, `Breakage`, `Expiry`, `Loss`, `Tally Loss`, `Tally Gain`, no FOC), `POST /api/v1/inventory/supplier-returns` (`CREDIT_REFUND` + `EXCHANGE`), and `POST /api/v1/inventory/sales/:id/void` (`SALE_RESTORE` + `REFUND` voucher + `sale_voids`). Added `SET CONSTRAINTS ALL IMMEDIATE` to `live.integration.test.js` before `ROLLBACK`.
- **SQL Column Fix (`009` Compatibility):** Fixed `journal_entries.reversal_of_journal_id` -> `reversal_of_entry_id` in `backend/src/services/accountingService.js` and `backend/tests/b17.test.js` to match `009_expenses_double_entry_accounting.js:52`.
- **Exhaustive Schema Compatibility Audit (`001`–`013` vs all backend SQL):**
  - `accountingService.js`: fixed `journal_lines.stock_lot_id` -> `lot_id` and `journal_lines.description` -> `narration` (both `INSERT` and `reverseJournalEntry` `SELECT`).
  - `expenseService.js`: fixed `business_expenses.narration` -> `description`.
  - `tripService.js`: fixed `trip_store_holdings.holding_event_id` -> `event_id`.
  - `reportService.js`: fixed `journal_lines.description` -> `l.narration AS description`.
