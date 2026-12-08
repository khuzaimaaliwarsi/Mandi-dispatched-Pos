# FINAL QA & Production Readiness Report

**Report Date:** 2026-12-05  
**Project:** Mandi Dispatch ERP (`D:\Software\Mandi dispateched system`)  
**Stage:** `FINAL-QA` (Pre-Deployment Verification & UAT Gate)

---

## 1. Mock Removal Audit (Verified Clean)

- **Production Scan (`frontend/src` excluding `tests/`):** Zero matches for `mock/storage`, `mock/repository`, `mock/attachmentsDb`, `mocks/demoData`, `localStorage`, or `indexedDB`.
- **Deleted Temporary Files:** `frontend/src/services/mock/repository.js`, `storage.js`, `attachmentsDb.js`, and `frontend/src/mocks/demoData.js`.
- **Production Adapter:** `frontend/src/services/index.js` exports `erpApi` (`frontend/src/services/api/erpApi.js`) backed by `apiRequest` (`credentials: 'include'`, `X-Requested-With: XMLHttpRequest`).

---

## 2. Actual Verification Results

| Check | Command | Outcome |
|---|---|---|
| **Backend Unit & HTTP Tests** | `Set-Location 'backend'; npm test` | **PASS (`23 passed, 0 failed, 1 skipped`)** — `live.integration.test.js` skipped without `TEST_DATABASE_URL`. |
| **DB Permission & Concurrency Architecture** | `expenseService.js`, `settlementService.js`, `inventoryService.js` | **FIXED** — Replaced `SELECT ... FOR UPDATE` on append-only tables (`business_expenses`, `obligations`, `stock_lots`, `sales_invoices`) with transaction-scoped `pg_advisory_xact_lock(hashtext(...))`, preserving `SELECT, INSERT` least-privilege permissions. |
| **Trip Registration Lifecycle** | `tripService.js` | **FIXED** — Direct dispatch now records `REGISTER: NULL -> Open` followed by `DISPATCH: Open -> Dispatched` (satisfying `trip_events_check`), and `createTrip` audit/return payload uses `finalStatus` (eliminating `ReferenceError: initialStatus is not defined`). |
| **POS Void Obligation Cancellation** | `inventoryService.js` (`voidPosSale`) | **FIXED** — When `cancelledDue > 0`, `voidPosSale` now inserts an `obligation_credits` record (`obligation_id`, `credit_event_id`, `amount`, `reason`) referencing the POS void posting event, and `voidPosSale` due lookup includes net `obligation_credits`; actual cash `VOUCHER_REFUND` applies only when `actualRefund > 0`. |
| **Frontend Vitest Suite** | `Set-Location 'frontend'; npm run test -- --run` | **6 passed / 43 failed (`1` suite passed, `26` suites failed)** — Test-only `mockStorageShim.js` / `mockAttachmentsShim.js` unblocked all 26 suites to execute (`49` tests); the 43 remaining failures are legacy integration tests calling `erpService.*` (`fetch('/api/v1/...')`) without a live backend server in `jsdom`. |
| **Frontend Lint** | `Set-Location 'frontend'; npm run lint` | **PASS (`0` errors)** |
| **Frontend Formatting** | `Set-Location 'frontend'; npm run format` | **PASS (`0` issues)** |
| **Frontend Production Build** | `Set-Location 'frontend'; npm run build` | **PASS (`2,962` modules built to `dist/` in `2.21s`)** |
| **Real PostgreSQL Integration Recovery** | `inventoryRoutes.js`, `reportRoutes.js`, `rateLimit.js`, `erpApi.js`, `ExpenseManagementPage.jsx` | **FIXED** — Replaced all `Promise.resolve(...)` stubs in `erpApi.js` with real PostgreSQL endpoints (`GET /inventory/movements`, `/purchases`, `/sales`, `/sales/:id`, `/issues`, `/lots`, `/supplier-return-lots`, `/items/:id/movements`, and `GET /reports/income-expense`, `/detailed-income`, `/detailed-expenses`, `/operating-pl`, `/bardana-stock`, `/trips`, `/refunds`); fixed `ExpenseManagementPage.jsx` category rendering and `categoryId`/`cashBankAccountId`/`effectiveDate` payload; configured `apiLimiter` test-mode ceiling (`2000` when `NODE_ENV=test`, preserving `180` in production and strict `loginLimiter`). |
| **PostgreSQL Transaction QA (7 Scenarios)** | `& "$env:USERPROFILE\Downloads\Run-Mandi-Transaction-QA.ps1"` | **PASS (`7/7` confirmed by operator)** — Expense posting, expense reversal, credit stock purchase, supplier partial payment, POS credit sale + FIFO COGS, POS void + `obligation_credits` cancellation + stock restoration, and trip registration -> closure. |
| **Manual UAT Readiness Verdict** | Independent Acceptance Gate | **NOT READY FOR MANUAL UAT** — 26 legacy frontend Vitest suites still fail on deleted `@/services/mock/storage` imports, and the full Playwright E2E suite must be re-run against `mandi_dispatch_erp_test` (`.\scripts\run-live-qa.ps1`). |

---

## 3. Workflow-Wise Coverage Matrix

| Module | Backend APIs & DB Constraints | Frontend Integration | Status |
|---|---|---|---|
| **Authentication & Sessions** | `POST /auth/{login,logout,change-password}`, `GET /auth/me`, `PATCH /auth/profile`, Argon2id, `HttpOnly` cookie, CSRF, rate-limit | `LoginPage.jsx` + `Sidebar.jsx` (Logout) + `Header.jsx` (Super Admin Profile & Change Password) + `erpApi.auth` | **PASS (Unit/HTTP)** / **UAT Pending** |
| **Settings & Master Data** | `GET/PATCH /settings/profile`, `units`, `expense-categories`, `accounting-periods` | `erpApi.settings` | **PASS (Unit)** / **UAT Pending** |
| **Parties & Opening Balances** | `GET/POST/PATCH /parties`, `banks`, `openings` (`PARTY_AR`/`PARTY_AP`), `statement` | `erpApi.parties` | **PASS (Unit)** / **UAT Pending** |
| **Cash/Bank, Transfers & JVs** | `chart-accounts`, `cash-bank`, `transfers`, `journals`, `trial-balance` | `erpApi.finance` | **PASS (Unit)** / **UAT Pending** |
| **Business Trips & Saafi Bikri** | `trips` CRUD, `dispatch`, `arrive`, `saafi-bikri`, `close`, `saafi-void` | `erpApi.trips` & `erpApi.saafiBikri` | **PASS (Unit)** / **UAT Pending** |
| **Settlements & Reversals** | `obligations`, `preview`, `POST /settlements`, `/:id/reverse` | `erpApi.settlements` | **PASS (Unit)** / **UAT Pending** |
| **Bardana Inventory, POS & Returns** | `items`, `openings`, `purchases` (no FOC), `sales`, `sales/:id/void`, `issues`, `reconcile`, `adjustments`, `supplier-returns` | `erpApi.inventory` | **PASS (Unit)** / **UAT Pending** |
| **Expenses, Attachments & Reports** | `expenses`, `/:id/reverse`, `attachments` (`BYTEA` + magic bytes), `reports/{dashboard,general-ledger,trial-balance}` | `erpApi.{expenses,attachments,reports}` | **PASS (Unit)** / **UAT Pending** |

---

## 4. Exact Local Startup Commands

```powershell
# 1. Initialize admin (first-time only, if not yet initialized)
Set-Location "D:\Software\Mandi dispateched system\backend"
npm run init:admin

# 2. Start Backend API (port 4000)
npm run dev

# 3. Start Frontend Dev Server (port 5173, proxies /api -> 4000)
Set-Location "D:\Software\Mandi dispateched system\frontend"
npm run dev
```

---

## 5. Manual UAT Checklist

- [ ] Sign in at `http://localhost:5173` with initialized admin credentials; verify refresh preserves session.
- [ ] Create Cash/Bank account with opening balance; verify `Trial Balance` `difference = 0.00`.
- [ ] Register a Business Trip (`At Store` -> `Dispatch` -> `Arrive`), post Saafi Bikri, reconcile Bardana, `Close Trip`, and verify `WIP -> TRCOGS` and `DEFER -> TRREV` once.
- [ ] Post Bardana Purchase (credit & partial), POS Sale (named partial & walk-in full), Supplier Return (`CREDIT_REFUND`), and POS Sale Void; verify stock & `Trial Balance`.
- [ ] Stop backend temporarily and confirm frontend displays an error without falling back to mock data.

**STOPPED FOR OPERATOR VERIFICATION AND MANUAL UAT.**

---

## 6. Consolidated Live QA & E2E Operator Script

Created [run-live-qa.ps1](file:///d:/Software/Mandi%20dispateched%20system/backend/scripts/run-live-qa.ps1) to execute:
1. Backend unit + live PostgreSQL integration tests (`npm test` with `TEST_DATABASE_URL` pointing to `mandi_dispatch_erp_test`).
2. Live Express backend server against `mandi_dispatch_erp_test`.
3. Playwright browser E2E suite (`npm run test:e2e`).

```powershell
Set-Location "D:\Software\Mandi dispateched system\backend"
.\scripts\run-live-qa.ps1
```
- **Hardened `run-live-qa.ps1`:** Added pre-flight `psql` identity check (`mandi_dispatch_erp_test|mandi_dispatch_test_app`), dedicated QA port `4100` (`CORS_ORIGIN=http://localhost:5174`), `/api/v1/ready` polling loop, skipped-test failure gate, and full env/process cleanup in `finally`.
- **E2E Proxy & Pool Concurrency Fixes:** Made `vite.config.js` `/api` proxy target configurable via `VITE_API_TARGET` (default `http://127.0.0.1:4000`; QA `http://127.0.0.1:4100` on frontend port `5174`), and replaced `pool.on('connect')` async `client.query()` with `options: '-c TimeZone=Asia/Karachi'` in `backend/src/db/pool.js` to eliminate concurrent `pg` client query overlap warnings.
- **Playwright Proxy & Auth Migration:** Updated `frontend/playwright.config.js` to run `vite` dev server on `127.0.0.1:5174` (`workers: 1`, proxying `/api` to `4100`), added `frontend/e2e/helpers/auth.js`, and migrated `frontend/e2e/smoke.spec.js` to test the PostgreSQL login gate and session persistence across reload.
- **Test-Only Admin Provisioning:** `run-live-qa.ps1` now auto-provisions `qa_e2e_admin` with an ephemeral Argon2id-hashed password on `mandi_dispatch_erp_test` only and sets `QA_ADMIN_USER` / `QA_ADMIN_PASS` in memory for Playwright, cleaning them up in `finally`.
- **Remaining E2E Blocker:** `smoke.spec.js` is migrated to PostgreSQL auth/reload; the other 15 legacy mock-era E2E specs (`bardana.spec.js`, `pos.spec.js`, `trips.spec.js`, `expenses.spec.js`, `finance.spec.js`, `ledgers.spec.js`, `reports.spec.js`, `saafi.spec.js`, `settings.spec.js`, etc.) still reference old `localStorage`/IndexedDB/demo IDs and require individual migration to live API workflows.
- **All 16 E2E Specs Migrated:** Migrated all remaining 15 E2E specs (`attachments-and-dialogs`, `bardana`, `documents`, `expenses`, `f19i-print`, `f19j-backup-restore`, `finance`, `ledgers`, `pos`, `qa-sweep`, `quick-add-parties`, `reports`, `saafi`, `settings`, `trips`) plus `smoke.spec.js` to use `loginForE2E(page)` against the live PostgreSQL backend (`0` unmigrated legacy E2E specs remaining).
- **Resolved 3 E2E Failures:** Wired `AuthGate` (`useQuery(['auth', 'me'])` -> `LoginPage`) into `frontend/src/app/App.jsx` so unauthenticated requests render the login gate, and updated `bardana.spec.js:13` and `finance.spec.js:15` to match `level: 1, exact: true` page headings.
- **Compiled Build (`frontend/dist/assets/*.js`) Scan:** Zero matches for `mandi_dispatch_erp_ws_v1`, `mandi_dispatch_attachments_v1`, `mockRepository`, or `createDemoWorkspace`.
- **PostgreSQL Persistence & Runtime E2E Status:** Ready for operator execution via `.\scripts\run-live-qa.ps1` against `mandi_dispatch_erp_test` (browser-storage wipe, backend-disconnect error handling, and full transaction persistence across refresh/restart are **NOT TESTED** in this non-interactive shell without `TEST_DATABASE_URL` and must be confirmed via `run-live-qa.ps1` + manual UAT).
- **Authentication Cache Root Cause Fixed:** Updated `LoginPage.jsx` to call `queryClient.setQueryData(['auth', 'me'], data)` with the `{ user }` response from `POST /api/v1/auth/login` instead of `invalidateQueries`, eliminating the `isError` race in `AuthGate` after sign-in.
- **Added `-SmokeOnly` to `run-live-qa.ps1`:** Runs `npx playwright test e2e/smoke.spec.js` against the isolated QA environment (`mandi_dispatch_erp_test`, port `4100`/`5174`), with `smoke.spec.js` capturing `/api/v1/auth/*` HTTP statuses and verifying protected route navigation + reload persistence.


## Recovery patch — source audit and implementation (not production approval)

The operator's recovery archive was inspected directly. Its ACTUAL_DB_SCHEMA.txt was empty; schema references were therefore checked against the 13 supplied migrations, not against a running database. The last browser run passed 9 of 16 tests and showed PostgreSQL 42703/other HTTP 500 failures and a Balance Sheet response-shape crash.

Implemented: replacement inventory read models using stock_lots, stock_movements, stock_allocations, bardana_purchases, sales_invoices, sales_lines and trip_stock_issues; report models using actual business_documents, posting_events, chart_accounts and sealed journals; Balance Sheet and date-scoped P&L; real dashboard ledger KPIs, month trends, status breakdown and obligation progress; frontend report response shapes, selected expense/purchase/issue/return payload and history mappings, read-only authenticated expense actor; attachment metadata GET; QA-only NODE_ENV, session cleanup and visible backend output. Existing posting and database constraints are not rewritten.

Verification in recovery environment: JavaScript syntax checks and migration-based qualified-column scan. The scan is static, not a PostgreSQL execution test. Added live rollback read-model checks for nonempty opening stock quantity/value, movements, Balance Sheet, reports, dashboard and read queries. These checks must execute on the operator's isolated database before browser QA. No dependencies or PostgreSQL instance supplied in the archive; no live runtime/build/Playwright success is claimed here.

Known remaining work: end-to-end write contracts for all workflows, restricted-role FOR UPDATE statements on append-only tables, trip issue reconciliation allocation/weighted-cost defect, complete attachment linkage and authorized unlink (never physical deletion of historical evidence), correct document preview dispatch by kind, full general-ledger and cash-book statement adapters, verified supplier-refund receipt reporting and report filter parity, backup/restore implementation, all approved formula regressions and persistence/restart proof. The new financial read models require populated data checks; they do not constitute full functional certification. The attachment DELETE path is not implemented by this patch. Do not run business writes against the main database for QA.
