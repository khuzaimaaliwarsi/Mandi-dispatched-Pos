# B17 — Accounting Engine, Master Data, Parties, Cash/Bank & Opening Balance APIs

**Report Date:** 2026-12-05  
**Project:** Mandi Dispatch ERP (`D:\Software\Mandi dispateched system`)  
**Batch:** `B17`

---

## 1. Implemented APIs & Accounting Rules

- **Central Accounting Engine (`backend/src/services/accountingService.js`):**
  - `resolveSystemAccounts()`, `postJournalEntry()` (validates `>= 2` lines, `Decimal.js` `ROUND_HALF_UP`, `SUM(debit) = SUM(credit) > 0`, inserts unsealed header -> lines -> seals `sealed = TRUE`), `reverseJournalEntry()` (inverts debit/credit preserving party/obligation/trip/lot dimensions, blocks double reversal), `getAccountBalances({ asOfDate })`.
- **Company Settings & Master Data (`settingsService.js`, `settingsRoutes.js`):**
  - `GET/PATCH /api/v1/settings/profile`
  - `GET/POST /api/v1/settings/units` (`?commodityOnly=true` filters `KG`/`BAG`, excluding `UNIT-PIECE`), `PATCH /api/v1/settings/units/:id` (protects system units)
  - `GET/POST /api/v1/settings/expense-categories`
  - `GET/POST /api/v1/settings/accounting-periods`, `POST /api/v1/settings/accounting-periods/:id/lock`
- **Chart of Accounts, Cash/Bank, Transfers, Manual JVs & Trial Balance (`financeService.js`, `financeRoutes.js`):**
  - `GET/POST /api/v1/finance/chart-accounts`
  - `GET/POST /api/v1/finance/cash-bank` (creates linked `Asset / Cash & Bank` COA; if `openingBalance > 0`, posts `CASH_BANK_OPENING`: `DR Cash/Bank, CR EQ`)
  - `POST /api/v1/finance/transfers` (validates `fromAccountId !== toAccountId`, checks sufficient balance as of `effectiveDate`, posts `DR To, CR From` with idempotency)
  - `POST /api/v1/finance/journals` (posts `MANUAL` journal + `manual_journal_vouchers` with idempotency; DB blocks restricted control accounts & inactive accounts)
  - `GET /api/v1/finance/trial-balance`
- **Parties, Banks & Opening Balances (`partyService.js`, `partyRoutes.js`):**
  - `GET/POST /api/v1/parties`, `PATCH /api/v1/parties/:id` (all 10 `ledger_role` values, duplicate role+name+phone check)
  - `GET/POST /api/v1/parties/:id/banks`
  - `POST /api/v1/parties/:id/openings` (`PARTY_AR`: `DR AR, CR EQ` + `AR` obligation; `PARTY_AP`: `DR EQ, CR AP` + `AP` obligation; prevents duplicate per `(party_id, opening_kind)`)
  - `GET /api/v1/parties/:id/statement` (source-linked obligations & as-of due)

## 2. Files Created & Modified

- **Created:** `backend/src/services/{accountingService.js,settingsService.js,financeService.js,partyService.js}`, `backend/src/routes/{settingsRoutes.js,financeRoutes.js,partyRoutes.js}`, `backend/tests/b17.test.js`, `B17_ACCOUNTING_MASTER_DATA_IMPLEMENTATION_REPORT.md`
- **Modified:** `backend/src/app.js` (wired `/api/v1/{settings,finance,parties}` behind `authenticate`), `docs/implementation-status.md`
- **Migrations:** None added (`001`–`013` preserved).

## 3. Actual Test Results

- **Backend (`Set-Location 'backend'; npm test`):** **Exit `0` — `14/14` tests passed** (covering `accountingService`, `settingsService`, `partyService`, `financeService`, `money.js`, `dates.js`, `env.js`, `logger.js`, `withTransaction`, `sequenceService`, `idempotencyService`, `authService`, and Express HTTP/CSRF/auth routes).
- **Frontend Formula Regression (`Set-Location 'frontend'; npx vitest run src/tests/FormulaRegression.test.jsx`):** **Exit `0` — `17/17` tests passed**.

## 4. Remaining Blockers & Operator Command

- **Live Test-DB API Integration:** `backend/.env` targets `mandi_dispatch_erp` (`mandi_dispatch_app`), and `TEST_DATABASE_URL` for `mandi_dispatch_erp_test` (`mandi_dispatch_test_app`) is not stored in workspace `.env`. To initialize the test admin and run live DB API checks against `mandi_dispatch_erp_test` only:
  ```powershell
  Set-Location "D:\Software\Mandi dispateched system\backend"
  $env:DATABASE_URL = "postgresql://mandi_dispatch_test_app:<TEST_APP_PWD>@localhost:5432/mandi_dispatch_erp_test"
  npm run init:admin
  Remove-Item Env:DATABASE_URL
  ```

## 5. Readiness

**READY** for **Business Trips, Saafi Bikri, Bardana Inventory/POS, and Settlement APIs (`B18+`)**.

**STOPPED AFTER `B17`.**
