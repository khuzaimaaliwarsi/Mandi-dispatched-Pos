# B16-B — Combined Database Hardening, Security & Backend Foundation

**Report Date:** 2026-12-05  
**Project:** Mandi Dispatch ERP (`D:\Software\Mandi dispateched system`)  
**Batch:** `B16-B — Combined Database Hardening, Security & Backend Foundation`

---

## 1. Implemented Functionality

1. **Database Hardening (`011_database_hardening_and_foc_removal.js`):**
   - Removed `'FOC'` from `stock_movements_movement_kind_check` and `stock_adjustments_adjustment_kind_check`.
   - Added `touch_updated_at()` triggers on mutable master tables (`users`, `company_profile`, `units`, `expense_categories`, `parties`, `party_bank_accounts`, `chart_accounts`, `cash_bank_accounts`, `bardana_items`).
   - Added `guard_system_chart_account()` and `guard_system_unit()` triggers protecting system CoA accounts and system units from deletion or attribute tampering.
   - Added `guard_cash_bank_classification()` ensuring `cash_bank_accounts` link only to `Asset / Cash & Bank` chart accounts.
   - Added `guard_locked_accounting_period()` blocking `posting_events` inserts inside `LOCKED` `accounting_periods`.
   - Added `guard_party_role_match()` enforcing role compatibility on `trip_brokerage`, `rd_sale_updates`, `bardana_purchases`, `sales_invoices`, and `trip_expenses`.
   - Added `guard_trip_not_closed()`, `guard_trip_rd_immutable_after_sales()`, and `guard_brokerage_weight_parity()`.
   - Added `DEFERRABLE INITIALLY DEFERRED` constraint triggers: `validate_voucher_allocations_sum()`, `validate_sales_invoice_totals()`, `validate_obligation_bounds()` (including zero-due enforcement for anonymous `party_id IS NULL` obligations), and `validate_stock_lot_bounds()` (negative inventory prevention).
2. **Runtime Permissions & Document Sequences (`012_runtime_permissions_and_sequences.js`):**
   - Seeded `public.document_sequences` (`last_number = 0`) for all 20 authoritative prefixes: `VCH`, `RCT`, `BINV`, `BPUR`, `JV`, `EXP`, `EREV`, `RET`, `TRF`, `VOID`, `ADJ`, `TLY`, `REST`, `ISS`, `SOUT`, `OST`, `OP`, `PAY`, `REV`, `TRP`.
   - Granted least-privilege `SELECT`/`INSERT` on append-only tables, `SELECT`/`INSERT`/`UPDATE` on mutable master/session/trip tables, `UPDATE (sealed)` on `journal_entries`, and `USAGE`/`SELECT` on `posting_events_posting_seq_seq` to `mandi_dispatch_app` and `mandi_dispatch_test_app` (zero `DELETE`/`TRUNCATE`/DDL/`pgmigrations` write access).
3. **Express.js Backend Foundation & Single-User Auth:**
   - `src/config/env.js`: Zod-validated environment config.
   - `src/db/pool.js` & `src/db/transaction.js`: `Asia/Karachi` session timezone on connect + `withTransaction()` with `ROLLBACK` and `40001`/`40P01` retry.
   - `src/utils/{money.js,dates.js,errors.js,logger.js}`: `Decimal.js` (`ROUND_HALF_UP`), `Asia/Karachi` date utilities, centralized safe error handler, and secret-redacting structured JSON logger.
   - `src/middleware/{requestId.js,validate.js,rateLimit.js,csrf.js,auth.js}`: Request IDs, Zod body validation, API & login rate limiters, `X-Requested-With` + Origin CSRF guard, and SHA-256 hashed `HttpOnly` session cookie authentication.
   - `src/services/{authService.js,sequenceService.js,idempotencyService.js,documentService.js}` & `src/scripts/initAdmin.js`: Argon2id hashing, one-time CLI admin initializer (`npm run init:admin`), login/logout/me/password-change with session invalidation, atomic `FOR UPDATE` sequence generation, idempotency key replay/409 mismatch detection, and posting/audit/period-lock helpers.
   - `src/routes/{healthRoutes.js,authRoutes.js}`, `src/app.js`, `src/server.js`: `/api/v1/health`, `/api/v1/ready`, `/api/v1/auth/{login,logout,me,change-password}`, Helmet, restricted CORS, 1 MB JSON limit, and graceful shutdown.

---

## 2. Files Created and Modified

- **Created:**
  - `backend/migrations/011_database_hardening_and_foc_removal.js`
  - `backend/migrations/012_runtime_permissions_and_sequences.js`
  - `backend/scripts/apply-and-verify-migrations.ps1`
  - `backend/src/config/env.js`
  - `backend/src/db/transaction.js`
  - `backend/src/utils/{errors.js,logger.js,money.js,dates.js}`
  - `backend/src/middleware/{requestId.js,validate.js,rateLimit.js,csrf.js,auth.js}`
  - `backend/src/services/{authService.js,sequenceService.js,idempotencyService.js,documentService.js}`
  - `backend/src/scripts/initAdmin.js`
  - `backend/src/routes/{healthRoutes.js,authRoutes.js}`
  - `backend/src/{app.js,server.js}`
  - `backend/tests/{foundation.test.js,http.test.js}`
  - `B16_B_COMBINED_BACKEND_FOUNDATION_REPORT.md`
- **Modified:**
  - `backend/src/db/pool.js` (lazy init + `SET TIME ZONE 'Asia/Karachi'` on connect)
  - `backend/package.json` (added `start`, `dev`, `migrate:up`, `init:admin`, `test` scripts)
  - `docs/implementation-status.md` & `docs/decisions.md` (`DEC-008`)

---

## 3. Actual Test Results

- **Backend (`Set-Location 'backend'; npm test`):** **Exit `0`** — **`8/8` tests passed** (`money.js` `ROUND_HALF_UP`, `dates.js` `Asia/Karachi` midnight boundary, `env.js` + `logger.js` secret redaction, `withTransaction` rollback & `40001` retry, `sequenceService` `FOR UPDATE`, `idempotencyService` replay & `409` mismatch, `authService` Argon2id, and `app.js` `/health`, `/ready`, `401` unauth, `403` CSRF, `/login` -> `/me` -> `/logout`).
- **Migration Syntax Checks (`node --check`):** `011_database_hardening_and_foc_removal.js` and `012_runtime_permissions_and_sequences.js` passed (`Exit 0`).
- **Frontend Regression Checks (`Set-Location 'frontend'`):** `npm run lint`, `npm run format`, `npm run build`, and `npx vitest run src/tests/FormulaRegression.test.jsx` executed (see final summary).

---

## 4. Security & FOC Removal Verification

- **FOC Removal:** Verified `0` FOC references in `frontend/src/`. Removed `'FOC'` from `stock_movements` and `stock_adjustments` check constraints in `011`. Positive-cost ordinary Bardana purchases (`unit_cost > 0`) and unpaid credit purchases (`paid = 0`) remain cleanly supported.
- **Security:** Helmet, restricted CORS, `1mb` JSON limit, `apiLimiter` + `loginLimiter`, `X-Requested-With` CSRF guard, Argon2id, SHA-256 hashed `HttpOnly` `SameSite=Lax` cookies, secret-redacting logger, and zero default/demo users.

---

## 5. Pending Service-Level Financial Invariants (Deferred to Business Modules)

The following invariants require workflow context and row-level locking inside the upcoming business module services:
- **FIFO / FEFO Lot Selection & Expiry Blocking:** Service-level `SELECT ... FOR UPDATE` on `bardana_items` + `stock_lots` ordered by `effective_date, posting_seq` (FIFO) or `expiry_date` (FEFO), blocking expired lots on `POS SALE` and `TRIP_USE`.
- **Trip Closure Recognition:** Atomic `CLOSE` transaction verifying zero pending Bardana (`SUM(issued) = SUM(used + returned)`) and reclassifying `DEFER -> TRREV` and `WIP -> TRCOGS` once.
- **Supplier Return & Sale Void Provenance:** Locking `obligations` + `stock_lots` + `voucher_allocations` to clamp `payable_credit <= current AP due`, `actual_refund <= net collected`, and restore original-lot COGS on `SALE_RESTORE`.
- **Multi-Bill Settlement Allocation:** `OLDEST_FIRST` / `MANUAL` allocation engine computing `due_before` / `due_after` inside locked transactions.

---

## 6. Required Operator Commands & Migration Status

- **`mandi_dispatch_erp_test`:** `001`–`010` applied; `011`–`012` **pending operator run**.
- **`mandi_dispatch_erp`:** `001`–`009` applied; `010`–`012` **pending test verification & approval**.

Run the consolidated PowerShell script first against `mandi_dispatch_erp_test`, then against `mandi_dispatch_erp` after verification:

```powershell
Set-Location "D:\Software\Mandi dispateched system\backend"
.\scripts\apply-and-verify-migrations.ps1 -TargetDatabase mandi_dispatch_erp_test
```

---

## 7. Blockers & Readiness for Accounting Engine and Master-Data APIs

- **Blocker:** Live PostgreSQL execution of `010`–`012` and `ALTER DATABASE/ROLE ... SET TimeZone TO 'Asia/Karachi'` require interactive operator credentials via `apply-and-verify-migrations.ps1`.
- **Readiness:** **READY** for `B17` (Accounting Engine & Master-Data APIs) once `apply-and-verify-migrations.ps1` succeeds on `mandi_dispatch_erp_test` and `mandi_dispatch_erp`.

**STOPPED AFTER `B16-B`.** No business module APIs have been started.
