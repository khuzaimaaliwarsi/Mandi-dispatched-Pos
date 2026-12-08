# B15 — Project Recovery, Database Integrity Audit & Backend Continuation Readiness

**Report Date:** 2026-12-05  
**Project:** Mandi Dispatch ERP (`D:\Software\Mandi dispateched system`)  
**Batch:** `B15 — Project Recovery, Database Integrity Audit & Backend Continuation Readiness` (Read-Only Audit + Progress Doc Sync)  
**Target Environment:** Windows · Node.js `v24.18.0` · PostgreSQL `18.6 on x86_64-windows` (`5432`) · React 19 JSX + Vite 8 + Express 5 (`^5.3.0`)

---

## 1. Executive Summary

Project context recovery, live read-only PostgreSQL catalog inspection (`mandi_dispatch_erp`), full review of all nine applied database migrations (`001`–`009`), frontend domain/repository audit, and security/integrity review confirm the following:

1. **PostgreSQL Schema Foundation Is Solid (`001`–`009` Applied):** Nine forward-only migrations created **49 application tables** and **1 migration tracking table (`pgmigrations`)** — **50 public tables** total — all owned by `mandi_dispatch_owner` (`NOLOGIN`). Normalized document identity (`business_documents`), serialization sequence (`posting_events`), FIFO/FEFO lot lineage (`stock_lots`, `stock_movements`, `stock_allocations`), double-entry journal immutability triggers (`009`), generated monetary/weight columns, and `NUMERIC(18,2)` / `NUMERIC(18,6)` financial precision faithfully reflect approved `formula.md` accounting semantics.
2. **Backend Codebase Is Database-Pool-Only (`src/db/pool.js`):** No Express HTTP server, authentication/session layer, middleware, decimal transaction runner, sequence allocator, idempotency service, business endpoints, or backend tests exist yet.
3. **CRITICAL Runtime Blocker Before `B16`:** Live read-only catalog inspection as `mandi_dispatch_app` proved **`mandi_dispatch_app` currently has `false` privileges (`SELECT`, `INSERT`, `UPDATE`, `DELETE`, sequence `USAGE`) across all 50 tables and sequences** (`pg_default_acl` is empty), returning `SQLSTATE 42501: permission denied for table pgmigrations` on direct query. Runtime application code cannot read or write any database table until least-privilege `GRANT`s are executed by `mandi_dispatch_owner` / a superuser.
4. **Database Hardening & Policy Gaps Must Be Addressed Early:** Non-journal append-only tables lack DB immutability triggers; `accounting_periods` `'LOCKED'` state is not trigger-enforced; session `TimeZone` defaults to `'America/Los_Angeles'` vs `'Asia/Karachi'`; cross-table balance/quantity/allocation/header-sum invariants depend on pending constraint triggers and row-locking transactional services; minor frontend-vs-DB rule alignments (zero-cost Bardana purchases `unit_cost > 0`, `users_single_super_admin` single-operator lock vs PRD multi-role RBAC, initial `document_sequences` seeding) require owner/technical resolution.
5. **Frontend Is Rich & Built, With Partial `F20-B` Test/Cleanup Drift:** Full UI modules, domain engines, and reporting/PDF/Excel workflows exist cleanly and build cleanly (`vite build`), but partial `F20-B` changes left browser `localStorage` (`mandi_dispatch_erp_ws_v1`) + `IndexedDB` (`mandi_dispatch_attachments_v1`) active at runtime, Prettier failing on 2 files, and **21 of 93 Vitest tests failing** due to removed `loadDemo()` / empty initial workspace boot. Frontend files were intentionally left untouched in `B15`.

**Verdict:** Ready to advance into **`B16` (Runtime DB Grants, Forward-Only DB Hardening, Backend Foundation & Test Harness)** **only after** operator review/approval of this audit, owner policy sign-off on `DEC-004`/`DEC-006`, and privileged execution of least-privilege PostgreSQL grants for `mandi_dispatch_app` (and `mandi_dispatch_test_app`).

---

## 2. Documentation Reviewed

| Category | Exact Files Reviewed | Authority / Role |
|---|---|---|
| Architecture Contract | `AGENTS.md` | Non-negotiable PostgreSQL SSOT, zero browser business storage, zero mock fallback rules |
| Foundation Specs | `Mandi_Dispatch_ERP_Foundation/agent.md`, `prd.md`, `trd.md`, `skills.md`, `formula.md` | Authoritative scope, stack, UX tokens, REST contract blueprint, and 25 calculation fixtures (`F-01`–`F-25`) |
| Project Tracking | `README.md`, `backend/README.md`, `docs/implementation-status.md`, `docs/decisions.md`, `docs/traceability.md`, `docs/frontend-qa-report.md` | Batch history, architectural decisions, QA evidence, updated in Section 11 doc sync |
| Prior Audit Reports | `docs/audit/financial-audit.md`, `docs/audit/security-audit.md`, `docs/audit/f17-final-reaudit.md`, `docs/audit/f19-e` through `f19-j`, `docs/audit/f20-a-mock-data-storage-audit.md` | Historical audit findings and F20-A browser storage inventory |
| Backend Migrations | `backend/migrations/001_authentication_foundation.js` through `009_expenses_double_entry_accounting.js` | Applied PostgreSQL 18 DDL, constraints, indexes, seed rows, and PL/pgSQL triggers |
| Backend Runtime Files | `backend/package.json`, `backend/src/db/pool.js`, `backend/.gitignore` *(note: `backend/.env` intentionally NOT read)* | Existing backend setup and pool health query |
| Frontend Codebase | `frontend/package.json`, `frontend/src/app/navigation.js`, `frontend/src/services/index.js`, `frontend/src/services/mock/{storage.js,attachmentsDb.js,repository.js}`, `frontend/src/mocks/demoData.js`, `frontend/src/domain/{accounting.js,backup.js,dates.js,documents.js,finance.js,inventory.js,money.js,parties.js,references.js,reports.js,settlements.js,trips.js}`, `frontend/src/features/settings/SettingsPage.jsx`, `frontend/src/features/bardana/{StockMovementsPage.jsx,StockOutDialog.jsx,...}`, `frontend/src/layouts/Sidebar.jsx` | Authoritative frontend workflows, calculations, DTOs, storage mechanisms, and partial `F20-B` state |

---

## 3. Existing Frontend Findings (Verified)

1. **Architecture & Dependencies (`frontend/package.json`):** Pure JavaScript + JSX ES Modules (`"type": "module"`, zero TypeScript), React `^19.3.1`, Vite `^8.4.0`, React Router `^7.18.7`, TanStack Query `^5.108.4` + Table `^8.21.3`, React Hook Form `^7.92.0`, Zod `^4.6.7`, Zustand `^5.1.0`, Decimal.js `^10.6.0`, Recharts `^3.11.3`, Tailwind CSS `^4.3.5`, Vitest `^5.1.2`, Playwright `^1.65.2`.
2. **Domain & Feature Completeness:** All 30+ routes in `frontend/src/app/navigation.js` (`Dashboard`, `Business Trips`, `Saafi Bikri`, `Bardana Inventory/Purchases/Movements/Trip Issues/POS`, `Party Ledgers` across all 10 internal roles, `Accounts & Finance`, `Expense Management`, `8 Financial/Operational Reports` with XLSX & Print/PDF, `Settings` with Backup/Restore JSON & Units, and `Canonical A4/80mm Document Preview`) are implemented and backed by pure `Decimal.js` modules in `frontend/src/domain/`.
3. **API Adapter & Schema Directory Status:**
   - `frontend/src/services/index.js` statically exports `mockRepository` (`./mock/repository`).
   - `frontend/src/services/api/.gitkeep` and `frontend/src/schemas/.gitkeep` remain `0`-byte placeholders; no HTTP API client or shared Zod request/response contract layer exists in `src/schemas/` yet.
4. **Actual `F20-B` Status vs Claimed Status (Verified Correction):**
   - **What `F20-B` actually changed:** `createEmptyWorkspace()` replaces cold-boot demo auto-seeding in `storage.js` (fresh boot creates empty workspace), `createDemoWorkspace()` was isolated into `frontend/src/tests/fixtures/demoData.js`, `erpService.workspace.loadDemo()` was removed, `'Demo Operator'` strings in `repository.js`/`documents.js`/void/reversal dialogs were replaced with `'Unverified Local Operator'`, and `Sidebar.jsx` footer now labels `'Local workspace'` / `'PKR · Local Workspace'`.
   - **What remains pending until Phase I (Frontend Integration):**
     - Runtime persistence is still browser-based (`window.localStorage` key `mandi_dispatch_erp_ws_v1` in `storage.js` + `window.indexedDB` DB `mandi_dispatch_attachments_v1` in `attachmentsDb.js`).
     - `frontend/src/mocks/demoData.js` (`createEmptyWorkspace`) and `frontend/src/components/shared/WipModulePage.jsx` still exist in `src/`.
     - Operator identity is still spoofable via plain string state (`'Unverified Local Operator'`) in `VoidSaleDialog.jsx`, `TripVoidDialog.jsx`, `ReverseExpenseDialog.jsx`, `ExpenseManagementPage.jsx`, `documents.js`, and `repository.js`.
     - Existing `localStorage` data from pre-`F20-B` browsers containing `mode: 'demo'` is **not** automatically evicted by `storage.js` on load.
     - **Observed Test & Format Regression (`B15` verification):** `npm run format` fails on 2 files (`SettingsPage.jsx`, `storage.js`), and `npm run test` fails **21 of 93 tests (12 of 27 files)** (`DocumentsFlow`, `F16bFixes`, `QaReconciliation`, `SettingsFlow` calling deleted `erpService.workspace.loadDemo()`, plus `App`, `TripsFlow`, `SaafiBikriFlow`, `BardanaStockFlow`, `PosVoidFlow`, `PartyLedgersFlow`, `ExpenseFlow`, `F19hFixes` expecting demo-seeded balances/records in an now-empty default store). Core pure domain/formula tests (`FormulaRegression.test.jsx`, `DomainEngine.test.jsx`, `FinanceFlow.test.jsx`, `F16aFixes.test.jsx`, `F19a–e`/`i`/`j`) remain passing (`72` tests). *(Do not fix frontend tests during `B15` per Section 10 restriction.)*

---

## 4. Existing Backend Findings (Verified)

| Component | Verified State | File / Evidence |
|---|---|---|
| Runtime Configuration | `"type": "module"`, `"private": true`, `node-pg-migrate@^9.0.1`, `pg@^8.23.1`, `express@^5.3.0`, `argon2@^0.45.2`, `decimal.js@^10.6.0`, `dotenv@^18.0.10`, `zod@^4.6.7`, `helmet@^8.3.0`, `cors@^2.8.6`, `cookie-parser@^1.4.7`, `express-rate-limit@^8.7.5` | `backend/package.json` |
| Scripts | Only `"test": "echo \"Error: no test specified\" && exit 1"` exists. No `"start"`, `"dev"`, `"migrate"`, or `"lint"` scripts exist yet. | `backend/package.json` |
| Database Pool | Single module exporting `pool` (`max: 10`, `idleTimeoutMillis: 30000`, `connectionTimeoutMillis: 5000`, requires `DATABASE_URL`) and `checkDatabaseConnection()`. Does **not** set `TimeZone` on connection initialization. | `backend/src/db/pool.js` |
| Migrations | Nine sequential migrations `001` through `009`, each throwing in `down()` (`'Destructive rollback is disabled.'`). | `backend/migrations/001`–`009` |
| Express / Auth / Domain Services | **0 files implemented.** No `server.js`, `app.js`, config, middleware, routes, controllers, auth/session handlers, decimal/posting/stock/settlement services, report query engines, attachment handlers, or automated tests exist yet. | `backend/src/` tree (`pool.js` only) |
| Secrets Hygiene | `backend/.env` exists (`128` bytes), ignored by `backend/.gitignore`, intentionally not read or printed during `B15`. | `backend/.gitignore` |

---

## 5. Database and Migration Verification

### 5.1 Live Catalog Inspection (`mandi_dispatch_erp`, Read-Only via `mandi_dispatch_app`)

| Verification Item | Result | Source Classification |
|---|---|---|
| Engine & Connection | `PostgreSQL 18.6 on x86_64-windows` (`current_database = 'mandi_dispatch_erp'`, `current_user = 'mandi_dispatch_app'`) | **Verified Live** |
| Session TimeZone | **`America/Los_Angeles`** (mismatch vs business timezone `'Asia/Karachi'`) | **Verified Live** |
| Public Tables Count | **50 total**: **49** application tables + **1** migration tracking table (`pgmigrations`) | **Verified Live** |
| Table Ownership | **All 50 tables** owned by `mandi_dispatch_owner` (`rolsuper = false`, `rolcanlogin = false`) | **Verified Live** |
| Roles Present | `mandi_dispatch_owner` (NOLOGIN), `mandi_dispatch_app` (LOGIN, non-superuser), `mandi_dispatch_test_app` (LOGIN, non-superuser) | **Verified Live** |
| Indexes & Constraints | **182** indexes across 50 tables; **758** total constraints (`CHECK: 190`, `FK: 118`, `NOT NULL: 353`, `PK: 50`, `EXCLUDE: 1`, `UNIQUE: 45`, `TRIGGER: 1`) | **Verified Live** |
| Functions & Triggers | **4** trigger functions (`guard_journal_header`, `guard_journal_line`, `guard_manual_journal`, `validate_journal_balance`, all `SECURITY INVOKER` / `prosecdef = false`) and **4** enabled triggers (`tgenabled = 'O'`; `journal_balance_enforcement` `DEFERRABLE INITIALLY DEFERRED`) | **Verified Live** |
| Schema Privileges (`public`) | `mandi_dispatch_app` has `USAGE` only (`can_create_public = false`) | **Verified Live** |
| Table/Sequence Privileges | **CRITICAL:** `mandi_dispatch_app` has `false` on `SELECT`, `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE` across **all 50 tables**, `false` on `USAGE`/`SELECT`/`UPDATE` on sequences (`pgmigrations_id_seq`, `posting_events_posting_seq_seq`), and `pg_default_acl` is empty (`[]`). Direct `SELECT COUNT(*) FROM public.pgmigrations` failed with `SQLSTATE 42501: permission denied for table pgmigrations`. | **Verified Live** |

### 5.2 Migration Inventory & Baseline Row Counts

All nine migration files (`001`–`009`) align table-for-table with the 49 application tables present in `public`:

- `001_authentication_foundation.js`: `users`, `auth_sessions`, `attachments` (`3`)
- `002_company_configuration.js`: `company_profile`, `units`, `expense_categories` (`3`)
- `003_document_audit_foundation.js`: `business_documents`, `posting_events`, `document_sequences`, `idempotency_keys`, `accounting_periods`, `audit_events` (`6`)
- `004_parties_accounts_openings.js`: `parties`, `party_bank_accounts`, `chart_accounts`, `cash_bank_accounts`, `opening_balances` (`5`)
- `005_trips_saafi_bikri.js`: `trips`, `trip_events`, `trip_store_holdings`, `trip_purchase_lines`, `trip_brokerage`, `trip_expenses`, `rd_sale_updates`, `trip_bill_attachments` (`8`)
- `006_bardana_stock_foundation.js`: `bardana_items`, `stock_locations`, `stock_openings`, `bardana_purchases`, `stock_lots`, `stock_movements`, `stock_allocations` (`7`)
- `007_bardana_operations_pos.js`: `trip_stock_issues`, `trip_stock_reconciliations`, `stock_adjustments`, `sales_invoices`, `sales_lines`, `supplier_returns`, `sale_voids` (`7`)
- `008_settlements_cash_foundation.js`: `obligations`, `obligation_credits`, `vouchers`, `voucher_allocations`, `cash_transfers` (`5`)
- `009_expenses_double_entry_accounting.js`: `business_expenses`, `expense_reversals`, `journal_entries`, `journal_lines`, `manual_journal_vouchers` (`5`)
- Migration infrastructure (`node-pg-migrate`): `pgmigrations` (`1`) -> **Total: 50 tables**

**[Supplied Operator Audit Data — unverified via `mandi_dispatch_app` runtime SELECT due to `42501` privilege restriction, corroborated against migration `INSERT` statements in `002`, `004`, `006`]:**
- `company_profile`: `1` (`'Mandi Dispatch'`, `timezone='Asia/Karachi'`, `currency='PKR'`)
- `units`: `5` (`UNIT-KG`, `UNIT-BAG-50`, `UNIT-BAG-60`, `UNIT-BAG-100`, `UNIT-PIECE`)
- `expense_categories`: `4` (`Office Rent`, `Staff Salaries`, `Utilities & Internet`, `Misc Office`)
- `chart_accounts`: `15` (`1-001`..`5-004`, 10 control accounts with `manual_post_allowed = FALSE`)
- `stock_locations`: `1` (`WAREHOUSE`)
- `pgmigrations`: `9` (`001`–`009`)
- `document_sequences` & all remaining 43 operational/user tables: `0`

---

## 6. Complete Frontend-to-Schema Mapping Findings

| Module / Workflow | Frontend Model / Source | Mapped PostgreSQL Tables | Verified Discrepancies, Missing Fields, & Mapping Gaps |
|---|---|---|---|
| **Auth & Users** | No real auth; spoofable `actor` string (`'Unverified Local Operator'`) across `VoidSaleDialog`, `TripVoidDialog`, `ReverseExpenseDialog`, `ExpenseManagementPage`, `repository.js`, `documents.js` | `users`, `auth_sessions`, `audit_events` | **1. Single-User Constraint (`HIGH`):** `users_single_super_admin` (`UNIQUE ON users ((1))`, `001` L18–19) hard-limits `users` to **1 row** with zero `role`/`permissions` columns, conflicting with `PRD §2` multi-role RBAC (Owner/Admin, Operations, Accountant, Stock/POS) unless intentionally single-operator at V1.<br>**2. Actor Identity:** Must strip client-provided `actor` strings in backend APIs and resolve `actor_user_id` strictly from `req.session.userId`. |
| **Company Settings & Units** | `profile` + `units[]` (4 initial units: `UNIT-KG`, `UNIT-BAG-50/60/100`; custom `KG`/`BAG` units) | `company_profile`, `units`, `attachments` | **1. Extra `UNIT-PIECE` Seed:** `002` seeds 5 units including `UNIT-PIECE` (`unit_kind='PIECE', kg_per_unit=NULL, system=TRUE`), whereas frontend `SettingsPage`/commodity dropdowns assume `kgPerUnit > 0` (`BAG`/`KG`). Settings & Add-Trip commodity unit endpoints **must filter `unit_kind IN ('KG', 'BAG')`** for commodity weight calculations while binding `bardana_items.unit_id` to `UNIT-PIECE`.<br>**2. Logo Binary Normalization:** Frontend stores data-URL base64 in `profile.logo`; backend maps logo uploads into `attachments` (`BYTEA` + `logo_attachment_id` FK) and restricts `mime_type IN ('image/png','image/jpeg','image/webp')` for logos (no PDF logos).<br>**3. Historical Unit Snapshots:** `trip_purchase_lines` correctly stores `unit_label_snapshot` & `kg_per_unit`, preserving historical trips if `units` are edited/deactivated. |
| **References & Sequences** | `references.js` (`SEQUENTIAL_PREFIXES`: `VCH`, `RCT`, `BINV`, `BPUR`, `JV`, `EXP`, `EREV`, `RET`, `TRF`, `VOID`, `ADJ`, `TLY`, `REST`, `ISS`, `SOUT`, `OST`, `OP`, `PAY`, `REV`) + `TRP-00001` + derived sub-refs (`TRP-00001-G1`, `B1`, `E1`, `S1`, `OPEN-...`) | `business_documents` (`kind`, `display_code`), `document_sequences` (`prefix`, `last_number`), `posting_events` | **1. `document_sequences` Empty (`HIGH`):** `0` rows exist in `document_sequences`. Prefix strategy must be finalized before API implementation: `display_code` is global `UNIQUE`, and `prefix ~ '^[A-Z][A-Z0-9]*$'` allows top-level prefixes (`TRP`, `BPUR`, `BINV`, `VCH`, `RCT`, `EXP`, `EREV`, `RET`, `TRF`, `VOID`, `ADJ`, `TLY`, `ISS`, `SOUT`, `OST`, `OP`, `JV`), PLUS **`REST`** (`SALE_RESTORE` no longer uses `adjustments`, though `sale_voids` or movement display may want `VOID`/`REST` parity) and sub-document codes (`TRPG`, `TRPE`, `BRK`, `SB` vs composite parent-scoped formatting like `TRP-00001-G1` in UI/documents).<br>**2. Legacy `OPEN-...` Opening Cash Ref:** Frontend generates `OPEN-...` for cash/bank openings; backend should map `CASH_BANK` opening `display_code` deterministically under `OP` or explicit `OCB` prefix. |
| **Parties & Openings** | `parties[]` (10 `internalType` roles), `bankAccounts`, `openParty[]`, `coa[]` | `parties`, `party_bank_accounts`, `chart_accounts`, `cash_bank_accounts`, `opening_balances` | **1. Exact Role Parity (`10/10` Match):** `parties.ledger_role` `CHECK` matches `LEDGER_ROLES` verbatim.<br>**2. Exact CoA Group/Control Parity:** `chart_accounts` enforces exact `COA_GROUPS` and `PROTECTED_CONTROL_KEYS` (`WIP`, `STOCK`, `SITE`, `AR`, `AP`, `DEFER`, `TRREV`, `INVREV`, `TRCOGS`, `INVCOGS`).<br>**3. Supported in DB Only (`OTHER_GL`):** `004` supports `opening_balances.opening_kind = 'OTHER_GL'` (`chart_account_id` + `DEBIT`/`CREDIT`), whereas current frontend has no direct `OTHER_GL` UI (uses Manual JV to `EQ`). Frontend doesn't break, but API policy should clarify whether `OTHER_GL` is exposed or reserved.<br>**4. `party_bank_accounts` Uniqueness:** Multiple banks per party supported; no unique check prevents duplicate IBAN/account rows per party. |
| **Business Trips & Saafi Bikri** | `trips[]` (`goods`, `expenses`, `sales`, `billAttachmentId`, `storeHolding`, `status`) | `trips`, `trip_events`, `trip_store_holdings`, `trip_purchase_lines`, `trip_brokerage`, `trip_expenses`, `rd_sale_updates`, `trip_bill_attachments` | **1. Lifecycle Parity:** `'Open'`, `'At Store'`, `'Dispatched'`, `'Arrived'`, `'Closed'` and `trip_events` (`REGISTER`, `HOLD`, `DISPATCH`, `ARRIVE`, `CLOSE`) match 1-to-1.<br>**2. Immutable RD After Sales (`GAP`):** Frontend prevents changing `rdId` on `editTrip` once `sales[]` or receipts exist; `005` `trips.rd_party_id` lacks a DB trigger preventing post-sale/post-arrival RD reassignment.<br>**3. Zero Brokerage vs DB Check:** Frontend omits brokerage obligation if `brokerageAmount <= 0`; `005` enforces `trip_brokerage.rate_per_kg > 0` and `amount > 0`, which aligns provided zero-brokerage lines do not insert rows into `trip_brokerage` (still must clarify if saving a `"0"` broker rate for audit is ever expected).<br>**4. `trip_purchase_lines.entry_rate` (`>= 0`):** Aligns with zero-rate edge cases, while `trip_expenses.amount > 0` aligns with frontend validation. |
| **Bardana Stock & Operations** | `items[]`, `openStock[]`, `docs[Purchase]`, `issues[]`, `adjustments[]` (`SOUT`/`TLY`/`REST`), `returns[]` | `bardana_items`, `stock_locations`, `stock_openings`, `bardana_purchases`, `stock_lots`, `stock_movements`, `stock_allocations`, `trip_stock_issues`, `trip_stock_reconciliations`, `stock_adjustments`, `supplier_returns` | **1. `bardana_purchases.unit_cost > 0` (`HIGH` Mismatch):** `repository.js:1283` explicitly permits `unit_cost >= 0` (`c.lt(0)`), whereas `006` enforces `unit_cost > 0` & `purchase_amount > 0` (`007` `supplier_returns` also enforces `original_rate > 0`). Either tighten frontend validation to `> 0` (`FOC` belongs in `stock_adjustments`) OR alter DB check to `>= 0` via forward migration.<br>**2. `SALE_RESTORE` Model Change (`MEDIUM` Architecture Shift):** Frontend stores sale-void physical stock restore inside `adjustments[]` (`REST-...`, `voidRestore: true`), whereas DB `006`/`007` model physical restore directly as `stock_movements.movement_kind = 'SALE_RESTORE'` linked to `sale_voids` (`stock_adjustments.adjustment_kind` intentionally excludes void restore). API DTOs mapping to `RefundVoidReportPage` and stock history must aggregate `SALE_RESTORE` from `stock_movements`, not expect `stock_adjustments` rows.<br>**3. `capacity` vs `capacity_kg` Drift:** `reports.js:1028` filters `item.capacityKg`, `repository.js:1319` writes `item.capacity`, `006` defines `capacity_kg`. Normalize consistently in backend DTOs.<br>**4. Expiry Guard (`HIGH` Inventory Rule):** `repository.js:1840` & POS FIFO/FEFO allocation allow expired lots in `Damage`/`Breakage`/`Expiry`/`Tally Loss`/`TRIP_RETURN`, while forbidding expired lots in `TRIP_USE` & `POS SALE`. DB has **no** check/trigger blocking expired lots on `SALE`/`TRIP_USE` movements — must enforce cleanly in backend service (and optionally trigger). |
| **POS Sales & Sale/Trip Voids** | `docs[Sale]` (retail/wholesale, walk-in vs named, line & invoice discounts), `voids[]` (Bardana & Trip `Saafi Bikri` voids) | `sales_invoices`, `sales_lines`, `sale_voids`, `vouchers` (`REFUND`), `voucher_allocations` (`SALE_REFUND`) | **1. Void Refund Voucher Structure:** Frontend stores void cash refund directly on `voids[]` without emitting a standard `VCH` row; DB `007`/`008` require `sale_voids.refund_voucher_id -> vouchers(kind='REFUND')` whenever `actual_refund > 0`, plus `voucher_allocations(allocation_kind='SALE_REFUND', refunded_receipt_allocation_id IS NOT NULL)` tying refunded cash back to specific receipt allocation rows (essential for multi-bill receipt partial-refund integrity!).<br>**2. Trip Void Representation:** `trips.status` remains `'Closed'` and `trip_events` has no `'VOID'` event; `sale_voids.trip_id` (`UNIQUE`) cleanly represents reversed Saafi Bikri revenue & RD AR/refunds (`physical_return_confirmed = FALSE`, `restored_cogs = 0`). |
| **Settlements, Cash & Transfers** | Unified `payments[]` embedded per bill (`docs`, `trips.goods`, `trips.expenses`, `trips.sales`, `openParty`, `returns.refundPayments`), `transfers[]` | `obligations`, `obligation_credits`, `vouchers`, `voucher_allocations`, `cash_transfers` | **1. Embedded Array vs Normalized Obligations:** Frontend embeds `payments[]` inside source arrays and reconstructs allocations in `extractObligations()`/`buildVoucherParentEpochMap()`. PostgreSQL normalizes this cleanly into `obligations` + `vouchers` + `voucher_allocations` + `obligation_credits`.<br>**2. Multi-Role Shared Person Policy:** Frontend `LEDGER_ROLES` treats distinct `(ledger_role, name, phone)` entries as independent ledger accounts (noted as pending policy decision in `DEC-004` / `trd.md` §6). `004` implements distinct rows per role cleanly (`parties_identity_unique`). |
| **Expenses & General Ledger** | `businessExpenses[]` (+ inline `reversal`), `manualJournals[]` | `expense_categories`, `business_expenses`, `expense_reversals`, `journal_entries`, `journal_lines`, `manual_journal_vouchers` | **1. Clean Ledger Normalization:** Expense reversals become independent rows in `expense_reversals` referencing `business_expenses(document_id)` (`document_id <> original_expense_id`), eliminating mutable reversal sub-objects.<br>**2. Canonical Chronology Ready:** `posting_events` (`effective_date DATE`, `recorded_at TIMESTAMPTZ`, `posting_seq BIGINT GENERATED IDENTITY`, `reversal_of_event_id`) solves all F19-H/J legacy chronology ambiguity cleanly by database guarantee! |
| **Backup & Restore (`F19-J`)** | Client JSON export/import (`domain/backup.js`, `SettingsPage.jsx`) | Full PostgreSQL dump / admin backup workflow (`trd.md` §8) | Browser JSON Backup/Restore mutates `localStorage` & `IndexedDB` and must **never** be wired directly to bypass PostgreSQL transactional rules or import legacy client workspaces into production PostgreSQL (`trd.md` §8: "admin-only backup workflow; production reset route absent"). |

---

## 7. Existing Database Protections (Verified Across `001`–`009`)

1. **Foreign-Key Referential Integrity (`118` FKs, ALL `ON DELETE RESTRICT`):** Destructive cascading deletes are prohibited across every module; financial history cannot be orphaned via delete cascades.
2. **Double-Entry Journal Triggers (`009`, all 4 triggers enabled `tgenabled = 'O'`):**
   - `journal_header_guard` (`guard_journal_header`): New headers must start `sealed = FALSE`; deletes prohibited; once sealed (or if anything other than flipping `sealed` `FALSE -> TRUE` changes), updates are rejected (`SQLSTATE 23514`).
   - `journal_line_guard` (`guard_journal_line`): Prohibits `UPDATE`/`DELETE` on `journal_lines`; blocks `INSERT` into already-sealed headers (`FOR UPDATE` header lock).
   - `manual_journal_guard` (`guard_manual_journal`): Enforces `manual_journal_vouchers` insert-only immutability and unsealed `entry_kind = 'MANUAL'` linkage.
   - `journal_balance_enforcement` (`validate_journal_balance`, `DEFERRABLE INITIALLY DEFERRED`): On commit, enforces `sealed = TRUE`, line count `>= 2`, `SUM(debit) = SUM(credit) > 0`, and for `MANUAL` entries requires a `manual_journal_vouchers` header while rejecting inactive or `manual_post_allowed = FALSE` (`10` control accounts).
3. **Accounting Period Non-Overlap (`003`):** `accounting_periods` uses `EXCLUDE USING gist (daterange(from_date, to_date, '[]') WITH &&)` preventing overlapping date ranges, plus strict `OPEN`/`LOCKED` metadata `CHECK`s.
4. **Domain Arithmetic & State Constraints (`190` CHECKs, `45` UNIQUEs):**
   - Singleton `company_profile` (`singleton_id = 1`, `Asia/Karachi`, `PKR`), unique active `'KG'` and `'PIECE'` units (`002`), byte-size `sha256` & MIME allowlist on `attachments` (`001`).
   - `trip_events` state machine transitions + partial unique indexes enforcing single `REGISTER`, `DISPATCH`, `ARRIVAL`, `CLOSURE` per trip, and single active `trip_bill_attachments` row (`005`).
   - Generated arithmetic columns (`weight_kg`, `purchase_amount`, `amount`, `value`, `line_net`, `invoice_net`, `line_net - invoice_discount`) prevent input sum drift on individual lines (`005`–`007`).
   - `stock_lots` enforces FEFO `batch` & `expiry_date` requirement (`006`); `stock_movements` enforces signed `from_location_id` / `to_location_id` directionality (`006`).
   - `sales_invoices` enforces walk-in customer XOR (`007`); `supplier_returns` enforces `CREDIT_REFUND` sum (`payable_credit + refund_receivable = amount`) vs `EXCHANGE` equality (`007`); `sale_voids` enforces invoice-vs-trip XOR, mandatory `physical_return_confirmed = TRUE` on Bardana invoice voids, and refund voucher presence when `actual_refund > 0` (`007`).
   - `vouchers` & `voucher_allocations` enforce directionality (`PAYMENT`=`OUT`, `RECEIPT`=`IN`, `REFUND`=`OUT`), `amount <= due_before` & `due_after = due_before - amount` on `SETTLEMENT`, `due_after = due_before + amount` on `REVERSAL`, `due_after = due_before` on `SALE_REFUND`, single settlement allocation per voucher+obligation (`voucher_bill_settlement_unique`), and `from_account_id <> to_account_id` on `cash_transfers` (`008`).

---

## 8. Missing Database Protections (Critical/High Gaps)

1. **Runtime Privileges Missing (`CRITICAL`):** `mandi_dispatch_app` cannot execute `SELECT`/`INSERT`/`UPDATE` on any table or `USAGE` on `posting_events_posting_seq_seq`. Must grant least-privilege CRUD (and deny `UPDATE`/`DELETE` on immutable tables at BOTH role-ACL AND trigger level!).
2. **PostgreSQL Session TimeZone Unaligned (`HIGH`):** Server/session defaults to `America/Los_Angeles`. Any SQL `CURRENT_DATE` / `now()::date` default or query risk off-by-one business date drift vs `Asia/Karachi`.
3. **Missing Immutability Triggers on Non-Journal Append-Only Tables (`HIGH`):**
   - Currently ONLY `journal_entries`, `journal_lines`, and `manual_journal_vouchers` have DB immutability triggers.
   - `posting_events`, `audit_events`, `business_documents` (except permitted controlled fields if any, otherwise append-only), `stock_lots`, `stock_movements`, `stock_allocations`, `trip_events`, `trip_purchase_lines`, `trip_brokerage`, `trip_expenses`, `rd_sale_updates`, `trip_stock_issues`, `trip_stock_reconciliations`, `stock_adjustments`, `sales_invoices`, `sales_lines`, `supplier_returns`, `sale_voids`, `obligations`, `obligation_credits`, `vouchers`, `voucher_allocations`, `cash_transfers`, `business_expenses`, `expense_reversals`, `opening_balances` currently allow `UPDATE` / `DELETE` if an application bug or compromised query issues them!
4. **Locked Accounting Period Not Trigger-Enforced (`HIGH`):** Nothing in PostgreSQL prevents inserting a `posting_events` row whose `effective_date` falls inside an `accounting_periods` row with `status = 'LOCKED'`.
5. **Missing Cross-Table Aggregate Balance / Quantity Invariants (`HIGH`):**
   - **Stock Lot Over-Allocation:** No constraint/trigger guarantees that across `stock_allocations` joined via `stock_movements`, total outbound allocated quantity (`-` outflows `+` restores) never exceeds `stock_lots.original_qty` or causes negative remaining lot quantity/value.
   - **Stock Movement vs Allocation Sum Parity:** Nothing guarantees `stock_movements.quantity = SUM(stock_allocations.quantity)` and `stock_movements.total_cost = SUM(stock_allocations.allocated_cost)` for lot-consuming movements.
   - **Sales Invoice Header vs Lines Sum Parity:** `sales_invoices.line_net_total` and `cogs_total` and `invoice_discount` are not DB-verified against `SUM(sales_lines.line_net)`, `SUM(sales_lines.cogs)`, and `SUM(sales_lines.invoice_discount_share)` (nor against `cogs_total` from linked movements).
   - **Voucher Amount vs Allocations Sum Parity:** Nothing enforces `vouchers.amount = SUM(voucher_allocations.amount)` (especially crucial for multi-bill receipts/payments and `REVERSAL`/`REFUND` vouchers!).
   - **Obligation Over-Settlement / Credit Overflow:** While single `voucher_allocations` rows check `amount <= due_before`, nothing enforces across concurrent/sequential transactions that `SUM(SETTLEMENT) + SUM(obligation_credits) - SUM(REVERSAL) - SUM(reversed credits) <= obligations.original_amount` — nor does `obligation_credits` check `due_before`/`amount <= remaining` at all!
   - **Trip Brokerage Weight Parity:** `trip_brokerage.weight_kg` is independent of `trip_purchase_lines.weight_kg`; nothing prevents `trip_brokerage.weight_kg <> trip_purchase_lines.weight_kg`.
   - **Trip Status / RD Desynchronization:** `trips.status` can be updated directly without matching `trip_events`, and `trips.rd_party_id` can be updated after `rd_sale_updates` exist.
   - **Anonymous Residual Obligation Guard:** `obligations.party_id IS NULL` is permitted (needed for anonymous paid purchase/expense/walk-in POS per `formula.md`), but DB does **not** enforce zero unpaid balance at commit for `party_id IS NULL`.
6. **Manual Journal Control-Account Bypass Vector (`MEDIUM`):** `validate_journal_balance()` only restricts `manual_post_allowed = FALSE` when `entry_kind = 'MANUAL'`, and `journal_entries.entry_kind` accepts arbitrary strings (`btrim(entry_kind) <> ''`), allowing hypothetical unvalidated `entry_kind` tags if DB access were misused outside service helpers.

---

## 9. Financial & Inventory Integrity Findings

### 9.1 Financial Integrity (`formula.md` & `accounting.js`)
- **Trip WIP (`1-001`) -> `Close Trip` Cost/Revenue Recognition (`F-01`–`F-05`):** Database cleanly separates operational trip dates/events (`trip_purchase_lines`, `trip_brokerage`, `trip_expenses`, `rd_sale_updates`, `trip_events`) from double-entry postings (`journal_entries` attached to `posting_events`). Backend closing service must execute inside a single `SERIALIZABLE` / locked transaction: lock `trips` (`FOR UPDATE`), verify status `'Arrived'`, verify **zero pending Bardana** (`SUM(issued) = SUM(used) + SUM(returned)` across `trip_stock_issues` & `trip_stock_reconciliations`), reclassify accumulated `DEFER` (`2-002`) -> `TRREV` (`3-001`) and `WIP` (`1-001`) -> `TRCOGS` (`5-001`) strictly once (`trip_single_closure` unique index enforces one `CLOSE` event per trip!).
- **Independent Obligations & Allocations (`F-06`–`F-08`, `F-21`–`F-24`):** Supplier payable, broker payable, expense payee payable, RD receivable (`rd_sale_updates`), Bardana vendor payable, POS customer receivable, supplier refund receivable, and party openings each map cleanly to unique `(source_document_id, obligation_kind)` rows in `obligations`. Multi-bill `OLDEST_FIRST` vs `MANUAL` allocations must compute strictly against locked `obligations` ordered chronologically (`effective_date ASC, posting_seq ASC`) so partial settlements (`F-04`) never drift.
- **Anonymous Paid Costs (`F-23`):** Walk-in POS (`walk_in = TRUE, customer_party_id IS NULL`), anonymous cash commodity purchase (`supplier_party_id IS NULL`), and cash trip expense (`party_id IS NULL`) must settle `100%` atomically within the same `posting_events` DB transaction (`voucher` + `voucher_allocation` reducing due to `0.00` before `COMMIT`), verified by a deferred check/trigger so `party_id IS NULL` never carries open AR/AP.
- **Supplier Return Credits & Excess Refund Receivable (`F-12`, `F-13`):** Return value = `ROUND(qty * original_rate, 2)`. In `CREDIT_REFUND` mode, lock the purchase `AP` obligation row (`FOR UPDATE`), apply `payable_credit <= current_ap_due` as an `obligation_credits` row (debit `AP`, credit `STOCK`), and only record excess (`amount - payable_credit`) as a new `AR` obligation (`SUPPLIER_REFUND`, debit `AR`, credit `STOCK`). Collection creates a `RECEIPT` voucher allocating against `SUPPLIER_REFUND` AR (never fabricating cash on initial return!).
- **Sale Voids (`F-14`, `F-15`):**
  - **Bardana POS Void:** Must verify `physical_return_confirmed = TRUE`, lock original `sales_invoices` + `obligations` + prior `SETTLEMENT` `voucher_allocations`, compute `cancelled_due` cleanly (clamped to current unpaid), compute `actual_refund = original_net - cancelled_due` (`actual_refund` MUST match un-refunded net cash receipts collected against that invoice!), emit `REFUND` voucher + `SALE_REFUND` allocations (`refunded_receipt_allocation_id` pointing cleanly per original receipt allocation row, capped cleanly against prior refunds!), restore original cost batches (`SALE_RESTORE` `stock_movements` referencing `originating_allocation_id`), and reverse `INVREV`/`AR`/`COGS`/`STOCK`/`Cash`.
  - **Saafi Bikri Trip Void (`007`):** Allowed only when trip is `'Closed'` and not previously voided (`sale_voids.trip_id` `UNIQUE`). Locks trip + all RD `AR` obligations + `rd_sale_updates`, cancels remaining RD AR, emits `REFUND` voucher if `actual_refund > 0` (`cash <= collected`), reverses `TRREV`, `AR`/`Cash`, keeping `TRCOGS` untouched as approved (`restored_cogs = 0` enforced in `007`!).
- **Expense Reversals (`009`):** `expense_reversals` creates a reversing `posting_events` + counter-`journal_entries` (debit `Cash/Bank`, credit `OPEX` using `expense.cash_bank_account_id`), enforcing `1` reversal per `original_expense_id` (`UNIQUE(original_expense_id)` should be verified — wait: checking `009` L36 `original_expense_id` has NO `UNIQUE` constraint! **FINDING:** `009` `expense_reversals.original_expense_id` lacks a `UNIQUE` index, so DB would allow reversing the same expense twice unless constrained!).
- **Statement-Level Double-Counting Prevention (`F-25`):** Cash Book, Trial Balance, Balance Sheet, Operating P&L, General Ledger, Income & Expense, Detailed Income, Detailed Expenses, Trip Report, and Stock Report queries in backend `B22` must derive strictly from immutable `journal_lines`, `posting_events`, `stock_movements`, `stock_allocations`, and `obligations`/`voucher_allocations` views — never summing bill totals alongside payments in the same revenue/expense column or reading mutable cached fields.

### 9.2 Inventory Integrity (`inventory.js` & `006`–`007`)
- **FIFO / FEFO Selection Is Service-Layer Responsibility:** `stock_lots` & `stock_allocations` record the **result** of lot allocations (`006`/`007` only link IDs), they do **not** compute FIFO or FEFO automatically.
- **Strict Concurrency Serialization:** Every outbound warehouse/site operation (`SALE`, `TRIP_ISSUE`, `TRIP_USE`, `TRIP_RETURN`, `STOCK_LOSS`, `SUPPLIER_RETURN`) MUST lock item (`SELECT ... FROM bardana_items WHERE id = $1 FOR UPDATE`) and candidate lots (`SELECT ... FROM stock_lots WHERE item_id = $1 FOR UPDATE`) ordered canonically:
  - **FIFO:** `effective_date ASC, posting_seq ASC, lot_id ASC`
  - **FEFO:** `expiry_date ASC NULLS LAST, effective_date ASC, posting_seq ASC, lot_id ASC`
- **Expiry Validation:** `POS SALE` & `TRIP_USE` MUST exclude lots where `expiry_date IS NOT NULL AND expiry_date < effective_date` (throws `INSUFFICIENT_ELIGIBLE_STOCK`); `Damage`/`Breakage`/`Expiry`/`Tally Loss`/`SUPPLIER_RETURN`/`TRIP_RETURN` MAY allocate expired lots cleanly.
- **Site Balance vs Warehouse Balance (`1-002` `STOCK` vs `1-003` `SITE`):** `TRIP_ISSUE` transfers cost from `WAREHOUSE` (`1-002`) to `TRIP_SITE` (`1-003`) while tracking lot-level allocations on `stock_allocations`. `TRIP_RETURN` transfers unused pending lot cost back to `WAREHOUSE` (`originating_allocation_id`), and `TRIP_USE` consumes pending site allocations into `WIP` (`1-001`) at exact original-lot unit cost!
- **Negative Stock & Backdated Mutation Guard:** Reject any warehouse or site movement whose date precedes the item's latest movement date when it would invalidate historical FIFO/FEFO layers, matching `repository.js:1405` (`collectItemEvents`). Also keep `original_lot_id` lineage intact across `SALE_RESTORE` and `SUPPLIER_RETURN` (`EXCHANGE` preserves value & creates replacement lot).

---

## 10. Security Findings

| Security Domain | Verified Status & Findings |
|---|---|
| **PostgreSQL Role Separation** | `mandi_dispatch_owner` (`NOLOGIN`, owns all 50 objects), `mandi_dispatch_app` (runtime login role, non-superuser), `mandi_dispatch_test_app` (isolated test login role). Because `mandi_dispatch_app` currently lacks grants (`any_app_select: false`), least-privilege explicit grants must avoid `ALL PRIVILEGES` or `TRUNCATE` or write access on `pgmigrations` and append-only audit/ledger rows (`UPDATE`/`DELETE` omitted cleanly). |
| **Main / Test Isolation** | Separate `mandi_dispatch_erp` and `mandi_dispatch_erp_test` DBs exist; ensure `mandi_dispatch_app` has `NOCREATEDB` and zero `CONNECT` privilege on `mandi_dispatch_erp_test` (and vice versa for `mandi_dispatch_test_app` on `mandi_dispatch_erp`) — unverified directly by superuser ACL inspection in `B15`, flagged for operator check. |
| **Authentication & Sessions** | `users` (`argon2` in `package.json`) & `auth_sessions` (`token_hash`, `expires_at > created_at`, `revoked_at`) are ready structurally. Session middleware, Argon2id parameters, `HttpOnly`/`Secure`/`SameSite=Lax|Strict` cookie flags, CSRF defense, and login rate-limiting (`express-rate-limit`) remain pending implementation in `B17`. |
| **Attachment Privacy & XSS** | `attachments` constrains `mime_type IN ('application/pdf','image/jpeg','image/png','image/webp')` (excluding `image/svg+xml` & `text/html` XSS vectors) and `sha256` hex + `byte_size = octet_length(content)`. Must also reject `application/pdf` when uploading `company_profile.logo_attachment_id`, stream attachments only via authenticated authorized downloads with `Content-Security-Policy: sandbox` / `X-Content-Type-Options: nosniff`, and escape untrusted strings in HTML/XLSX exports (spreadsheet formula injection guard). |
| **Credential & Logging Hygiene** | `backend/.env` is excluded via `.gitignore` and never printed. Backend logger (`audit_events` + stdout) must redact `password`, `token`, `cookie`, and bank account/IBAN secrets, and never trust client-submitted `actor`, `userId`, or `role`. |
| **Production Reset Prohibition** | Frontend still contains `DELETE ALL DATA` reset & JSON Backup/Restore targeting `localStorage`. Per `trd.md` §8 & `prd.md`, **production API must have NO workspace wipe/reset endpoint**, and backup/restore must be restricted to super-admin operational dump workflows (`pg_dump`), never allowing client JSON to overwrite PostgreSQL transactional history. |

---

## 11. Critical, High, Medium, and Low Severity Issues Register

| ID | Sev | Category | Verified Evidence & Exact Gap | Remediation Phase |
|---|---|---|---|---|
| `CRIT-01` | **CRITICAL** | DB Permissions | `mandi_dispatch_app` has `false` privileges (`SELECT/INSERT/UPDATE/DELETE/TRUNCATE`) on all 50 public tables and sequences (`pgmigrations` query failed with `SQLSTATE 42501`). | **Pre-`B16` / `B16`** |
| `CRIT-02` | **CRITICAL** | Backend Runtime | `backend/` has zero Express server, auth/session enforcement, API routes, decimal transaction runner, or business logic (`src/db/pool.js` only). | **`B16`–`B23`** |
| `HIGH-01` | **HIGH** | DB Hardening / Security | Append-only audit, posting, movement, allocation, invoice, void, reversal, return, and obligation tables lack `BEFORE UPDATE OR DELETE` DB immutability triggers (`009` only guards 3 journal tables). | **`B16` (`010` migration)** |
| `HIGH-02` | **HIGH** | Financial Control | `accounting_periods` (`status = 'LOCKED'`) is not enforced by a DB trigger on `posting_events` / `journal_entries`. | **`B16` (`010` migration)** |
| `HIGH-03` | **HIGH** | Financial / Double Reversal | `009` `expense_reversals.original_expense_id` lacks a `UNIQUE` index/constraint — DB allows reversing the same business expense twice. | **`B16` (`010` migration)** |
| `HIGH-04` | **HIGH** | Inventory & Financial Integrity | Missing DB constraint/trigger invariants for: `stock_allocations <= stock_lots.original_qty`, `vouchers.amount = SUM(voucher_allocations.amount)`, `obligation_credits` + `voucher_allocations <= obligations.original_amount`, `sales_invoices` header vs `sales_lines` totals, and `party_id IS NULL` zero residual unpaid obligation at commit. | **`B16` (`010` migration)** |
| `HIGH-05` | **HIGH** | Schema vs Policy (`DEC-004`/`006`) | `users_single_super_admin` (`001` L18–19) enforces maximum `1` user with no `role` column, blocking `PRD §2` multi-user RBAC unless V1 is single-admin by explicit owner decision. | **Owner Decision -> `B16`/`B17`** |
| `HIGH-06` | **HIGH** | Date / Timezone Drift | Live PostgreSQL `TimeZone` is `'America/Los_Angeles'`, whereas business rules require `'Asia/Karachi'`. | **`B16` (`pool.js` + DB role `ALTER`)** |
| `HIGH-07` | **HIGH** | Frontend-to-DB Mismatch | `bardana_purchases` (`006` L91/L106) requires `unit_cost > 0` (`purchase_amount > 0`) and `supplier_returns` requires `original_rate > 0`, whereas `repository.js:1283` accepts `cost >= 0`. | **Policy Decision -> `011` migration** |
| `HIGH-08` | **HIGH** | Test & Integration Drift | `npm run test` in `frontend/` currently fails `21/93` tests (`12/27` files) and `npm run format` fails on 2 files (`SettingsPage.jsx`, `storage.js`) from partial `F20-B` edits; `localStorage`/`IndexedDB` remain active. | **Pre-Integration / `I01`–`I03`** |
| `MED-01` | **MEDIUM** | Reference Sequences | `document_sequences` has `0` rows; exact initial prefixes (`TRP`, `BPUR`, `BINV`, `VCH`, `RCT`, `EXP`, `EREV`, `RET`, `TRF`, `VOID`, `ADJ`, `TLY`, `REST`, `ISS`, `SOUT`, `OST`, `OP`, `JV`, vs trip sub-line formatting `TRPG`/`TRPE`/`BRK`/`SB`) require decision and seeding. | **`B16` (`011` migration)** |
| `MED-02` | **MEDIUM** | Trip Integrity | `trips.rd_party_id` is not DB-locked once `rd_sale_updates` exist; `trips.status` is not trigger-synchronized with `trip_events`; `trip_brokerage.weight_kg` is not constrained equal to `trip_purchase_lines.weight_kg`. | **`B16` (`010` migration)** |
| `MED-03` | **MEDIUM** | Inventory Expiry Rule | DB does not reject expired FEFO stock allocations on `POS SALE` or `TRIP_USE` (required by `repository.js:1840` & `formula.md`). | **`B16` (`010` trigger) & `B20` service** |
| `MED-04` | **MEDIUM** | Journal Classification | `journal_entries.entry_kind` has no allowlist `CHECK`; `MANUAL` guard only runs when `entry_kind = 'MANUAL'`. Also verify whether `MANUAL` journals may post directly to `cash_bank_accounts`-linked COA accounts or only through Cash Transfers/Expenses/Vouchers. | **`B16` (`010` / `B21`)** |
| `MED-05` | **MEDIUM** | Schema/DTO Mapping | `002` includes `'UNIT-PIECE'` alongside KG/Bag units; `sale_voids` restores stock via `SALE_RESTORE` movements instead of `adjustments[]` `REST-...`; `capacity` vs `capacity_kg` naming drift (`reports.js:1028`). | **`B18`–`B22` API DTO adapters** |
| `MED-06` | **MEDIUM** | Trigger Coverage | `updated_at` columns across mutable master tables (`users`, `company_profile`, `units`, `expense_categories`, `parties`, `party_bank_accounts`, `chart_accounts`, `cash_bank_accounts`, `bardana_items`) lack auto-`updated_at` triggers. | **`B16` (`010` migration)** |
| `LOW-01` | **LOW** | Package Scripts / Hygiene | `backend/package.json` lacks `"dev"`, `"start"`, `"migrate:up"`, `"test"` scripts; `frontend/src/schemas/` & `frontend/src/services/api/` remain empty; `WipModulePage.jsx` & `'Unverified Local Operator'` strings still present in `frontend/src/`. | **`B16` / `I01`** |
| `LOW-02` | **LOW** | Party Bank Duplicates | `party_bank_accounts` has no unique index preventing duplicate active `(party_id, account_number/iban)` rows for the same party. | **`B16` (`010` optional partial unique)** |

---

## 12. Proposed Corrections with Justification

1. **Issue Least-Privilege Runtime Grants (`CRIT-01`):** Grant `mandi_dispatch_app` (and `mandi_dispatch_test_app` on test DB only) explicit table privileges tailored by table mutability:
   - **Master / Mutable Configuration & Operational State (`SELECT, INSERT, UPDATE` only — zero `DELETE` except `auth_sessions` expiry cleanup if desired, or soft-revocation):** `users`, `auth_sessions`, `company_profile`, `units`, `expense_categories`, `document_sequences`, `accounting_periods`, `parties`, `party_bank_accounts`, `chart_accounts`, `cash_bank_accounts`, `trips`, `bardana_items`.
   - **Append-Only Business & Accounting Tables (`SELECT, INSERT` ONLY; NO `UPDATE` / NO `DELETE`, except `journal_entries` needs `UPDATE (sealed)` ONLY from `FALSE -> TRUE`):** `attachments`, `business_documents`, `posting_events`, `idempotency_keys`, `audit_events`, `opening_balances`, `trip_events`, `trip_store_holdings`, `trip_purchase_lines`, `trip_brokerage`, `trip_expenses`, `rd_sale_updates`, `trip_bill_attachments` (only `UPDATE (active, replaced_at, replaced_by)` if deactivation replaces `DELETE`), `stock_locations`, `stock_openings`, `bardana_purchases`, `stock_lots`, `stock_movements`, `stock_allocations`, `trip_stock_issues`, `trip_stock_reconciliations`, `stock_adjustments`, `sales_invoices`, `sales_lines`, `supplier_returns`, `sale_voids`, `obligations`, `obligation_credits`, `vouchers`, `voucher_allocations`, `cash_transfers`, `business_expenses`, `expense_reversals`, `journal_lines`, `manual_journal_vouchers`.
   - **Sequences:** `GRANT USAGE, SELECT ON SEQUENCE public.posting_events_posting_seq_seq`.
   - **Migration History:** Do **not** grant `INSERT/UPDATE/DELETE` on `pgmigrations` to runtime role (optionally omit even `SELECT` from runtime app role; keep `pgmigrations` for migration runner/admin only).
   - **Justification:** Defense-in-depth — even if SQL injection or a service bug occurs, PostgreSQL itself refuses destructive updates/deletes on posted financial history.
2. **Enforce Session & Database Business TimeZone (`Asia/Karachi`) (`HIGH-06`):** Execute `ALTER ROLE mandi_dispatch_app SET TimeZone TO 'Asia/Karachi'` (and set `options: '-c TimeZone=Asia/Karachi'` / `SET TIME ZONE 'Asia/Karachi'` on pool connect in `pool.js`), preventing any `DATE` / `TIMESTAMPTZ` cast mismatch on Windows/VPS hosts.
3. **Add Immutability, Lock, Uniqueness & Balance Constraint Triggers (`HIGH-01`–`HIGH-04`, `MED-02`–`MED-06`):** Implement reusable PL/pgSQL guard triggers in `010` so DB invariants cannot be bypassed outside service code, including `UNIQUE (original_expense_id)` on `expense_reversals`, period lock check on `posting_events`, and deferred commitment checks on `stock_allocations`, `voucher_allocations`, `obligation_credits`, `sales_invoices`, `trip_brokerage`, and anonymous `obligations`.
4. **Resolve Policy Gates Explicitly Before `B17` (`HIGH-05`, `HIGH-07`, `MED-01`, `MED-04`):** Obtain owner sign-off on: (a) keeping single super-admin (`001` as-is for V1) vs adding multi-user RBAC (`roles`/`permissions`), (b) permitting `0.00` cost on `bardana_purchases` vs requiring `> 0` (`FOC` via `stock_adjustments`), (c) initial `document_sequences` table seed map (`TRP`, `BPUR`, `BINV`, `VCH`, `RCT`, `EXP`, `EREV`, `RET`, `TRF`, `VOID`, `ADJ`, `TLY`, `ISS`, `SOUT`, `OST`, `OP`, `JV` + trip sub-line numbering), and (d) whether Manual JVs may credit/debit Cash & Bank COA accounts directly or only via `cash_transfers`/`vouchers`/`business_expenses`.

---

## 13. Required Forward-Only Migrations (No Edits to `001`–`009`)

1. **`010_runtime_permissions_immutability_hardening.js` (Mandatory Pre-API Technical Hardening):**
   - Grants least-privilege `SELECT`/`INSERT`/`UPDATE` permissions on all 49 app tables and `USAGE, SELECT` on `posting_events_posting_seq_seq` to `mandi_dispatch_app` (matching test grants cleanly for `mandi_dispatch_test_app` on test DB runs).
   - Adds `UNIQUE (original_expense_id)` index on `public.expense_reversals`.
   - Adds shared `BEFORE UPDATE OR DELETE` immutability trigger on append-only tables (`posting_events`, `audit_events`, `business_documents`, `stock_lots`, `stock_movements`, `stock_allocations`, `trip_events`, `trip_purchase_lines`, `trip_brokerage`, `trip_expenses`, `rd_sale_updates`, `obligations`, `obligation_credits`, `vouchers`, `voucher_allocations`, `cash_transfers`, `business_expenses`, `expense_reversals`, `sales_invoices`, `sales_lines`, `supplier_returns`, `sale_voids`, `trip_stock_issues`, `trip_stock_reconciliations`, `stock_openings`, `bardana_purchases`, `stock_adjustments`, `opening_balances`). *(Keep controlled state transition columns on `trips`, `trip_bill_attachments.active`, and master tables appropriately guarded.)*
   - Adds `BEFORE INSERT OR UPDATE` accounting period lock trigger verifying `posting_events.effective_date` does not overlap any `accounting_periods` row where `status = 'LOCKED'`.
   - Adds `DEFERRABLE INITIALLY DEFERRED` constraint triggers verifying:
     - `vouchers.amount = SUM(voucher_allocations.amount)`
     - Obligation net settlement + net credits `<= obligations.original_amount` (and zero due at commit when `obligations.party_id IS NULL`)
     - `stock_lots` net allocated outbound vs restored `<= original_qty` and movement-to-allocation quantity/cost parity
     - `sales_invoices` header sums (`line_net_total`, `invoice_discount`, `cogs_total`) match `SUM(sales_lines.*)`
     - `trip_brokerage.weight_kg = trip_purchase_lines.weight_kg`
     - `trips.rd_party_id` immutable once `rd_sale_updates` rows exist; `trips.status` synchronized strictly via `trip_events`
     - FEFO non-expired check on `'SALE'` & `'TRIP_USE'` allocations
     - `updated_at` auto-touch trigger on mutable masters
     - `journal_entries.entry_kind` allowlist constraint (after enumerating canonical event kinds for trips, purchases, sales, returns, voids, vouchers, transfers, openings, expenses, journals).
2. **`011_policy_alignment_and_document_sequences.js` (Requires Owner Sign-Off on `DEC-004`/`DEC-006`):**
   - Seeds `public.document_sequences` (`last_number = 0`) for every approved canonical prefix.
   - Aligns `bardana_purchases` (`unit_cost > 0` vs `>= 0`) and `company_profile.logo_attachment_id` image-only constraint (`mime_type IN ('image/png','image/jpeg','image/webp')`) per owner ruling.
3. **`012_multi_user_rbac_support.js` *(Conditional — ONLY if Owner approves multi-user RBAC for V1 instead of single super-admin)*:**
   - Drops `users_single_super_admin`, adds `roles`, `permissions`, `role_permissions`, `user_roles` cleanly per `PRD §2` & `trd.md §6`.

---

## 14. Dependency-Ordered Implementation Roadmap

| Batch | Scope & Exact Deliverables (Mapping Section 12 Requirements) | Strict Prerequisites |
|---|---|---|
| **Gate (`Pre-B16`)** | Owner approves `B15` audit + `DEC-004`/`DEC-006` policy decisions; operator runs privileged `TimeZone`/`GRANT` bootstrap (or superuser migration setup) verifying `mandi_dispatch_app` / `mandi_dispatch_test_app` DB boundaries. | `B15` review sign-off |
| **`B16`** | **Database Hardening, Permissions & Backend Server Foundation:** Migrations `010` (+ `011` after policy sign-off); fix Vitest test runner/scripts in `backend/package.json`; set `TimeZone='Asia/Karachi'` in `pool.js`; build `src/config/env.js`, Express `app.js`/`server.js`, `helmet`/`cors`/`cookie-parser`/CSRF/rate-limit, unified structured error & request-ID handler, `/api/v1/health` (DB read check), and **shared DB transaction helper (`withTransaction` with `SERIALIZABLE` / deadlock-retry support)**. | `Pre-B16` Gate |
| **`B17`** | **Authentication, Sessions, Shared Financial Primitives & Core Infrastructure:** **Decimal-safe financial engine** (`src/domain/money.js`, `dates.js` Asia/Karachi); **document reference sequence generator** (`document_sequences` `SELECT ... FOR UPDATE`); **idempotency service** (`idempotency_keys` request hash replay/409 conflict); **audit logger** (`audit_events`); **posting & double-entry accounting engine** (`posting_events`, `journal_entries` insert->lines->seal cycle, period lock helper); **`auth`** (`POST /login`, `/logout`, `GET /me`, Argon2id, `HttpOnly` rotating cookie sessions, optional `012` RBAC); **attachment upload/authorized download API** (BYTEA + signature/MIME/size check + no public path). | `B16` |
| **`B18`** | **Settings, Master Data, Parties, Cash/Bank & Opening Balances:** Company settings & logo endpoints (`GET/PATCH /settings`, units CRUD filtering `KG`/`BAG`, expense categories); **parties & multi-bank profiles** (`/parties`, `ledger_role` enforcement, bank sub-records); **Chart of Accounts & Cash/Bank Accounts + Transfers** (`/finance/chart-accounts`, `/cash-bank`, `/transfers`, liquidity balance checks); **opening balances** (`PARTY_AR`, `PARTY_AP`, `CASH_BANK`, `OTHER_GL` if enabled -> atomic equity offset journals & obligations). | `B17` |
| **`B19`** | **Business Trips & Saafi Bikri Module:** Trip creation draft/direct dispatch with `At Store` holding, commodity lines + units snapshot + independent brokerage + trip expenses (`party_id` nullable for immediate anonymous cash), `PATCH /trips/:id`, lifecycle endpoints (`/dispatch`, `/arrive`, `/close`), `rd_sale_updates` append-only endpoint, bill PDF/image attachments (`trip_bill_attachments`), `Close Trip` atomic pending-Bardana check + `DEFER -> TRREV` & `WIP -> TRCOGS` posting + `sale_voids` (`trip_id` void Saafi Bikri). | `B18`, `B20` (`trip_stock_issues` linkage) |
| **`B20`** | **Bardana Inventory, Trip Stock Operations & POS Module:** Bardana items (`UNIT-PIECE`), `stock_openings`, `bardana_purchases` (lots + supplier AP), concurrency-locked FIFO/FEFO allocator (`SELECT ... FOR UPDATE` on `bardana_items` + `stock_lots`), expired-lot rules, `trip_stock_issues` (`STOCK -> SITE`), `trip_stock_reconciliations` (`used -> WIP`, `returned -> STOCK`), `stock_adjustments` (`Damage`, `Breakage`, `Expiry`, `Tally Loss/Gain`, `FOC`), `supplier_returns` (`CREDIT_REFUND` / `EXCHANGE`), **POS Sales** (`walk_in` full-pay vs named partial, discounts, COGS), and **POS Sale Void** (`SALE_RESTORE` + `REFUND` voucher). | `B18` |
| **`B21`** | **Settlements, Cash Vouchers, Business Expenses & Manual Journals:** **Settlements engine** (`POST /settlements/preview`, `POST /settlements`, `GET /settlements/:id`, `POST /settlements/:id/reverse`, `OLDEST_FIRST` vs `MANUAL` bill allocations across trips/POS/openings/supplier-refunds, cash/bank balance checks); **expenses** (`/expenses` paid only + `expense_reversals`); **manual journal vouchers** (`POST /journals`, rejecting restricted control accounts + inactive accounts). | `B18`, `B19`, `B20` |
| **`B22`** | **Server-Side Reporting Engine & Canonical Document API:** Authoritative PostgreSQL query services matching `formula.md` & `trd.md` §10 for all 8 reports (`Income & Expense`, `Detailed Income`, `Detailed Expenses`, `Operating P&L`, `General Ledger`, `Bardana Stock Report`, `Trip Report`, `Refund / Void Report`), `Party Statement`, `Cash Account Statement`, `Cash Book`, `Trial Balance`, `Balance Sheet`, `Dashboard` KPIs, server-side CSV/XLSX/Print DTOs with formula-injection sanitization, and `GET /documents/:kind/:id`. | `B19`, `B20`, `B21` |
| **`B23`** | **Backend Comprehensive Automated Test & Financial Reconciliation Suite:** Automated integration/concurrency tests against isolated `mandi_dispatch_erp_test`: all `25` `formula.md` scenarios (`F-01`–`F-25`), auth/CSRF/rate-limit/attachment/IDOR negative tests, parallel double-spend & concurrent POS stock oversell tests, locked-period rejection tests, idempotency replay & 409 mismatch tests, zero-diff TB/BS/GL/Stock/AR/AP reconciliation. | `B22` |
| **`I01`–`I03`** | **Frontend API Integration, Removal of Browser Business Storage & Clean-Up:** Build login & auth shell; populate `frontend/src/schemas/` and `frontend/src/services/api/` REST adapter replacing `mockRepository` in `services/index.js`; remove `localStorage`, `IndexedDB` (`attachmentsDb.js`), `src/mocks/demoData.js`, `WipModulePage.jsx`, client `'Unverified Local Operator'` spoofing, client-side backup overwrite, and broken `loadDemo()` UI; update Vitest + Playwright E2E suite against real backend + `mandi_dispatch_erp_test` without skipping or weakening any assertions; execute end-to-end Playwright + financial reconciliation across all 30+ routes & exports. | `B23` |
| **`P01`** | **Production Deployment Readiness (Namecheap VPS):** TLS/reverse-proxy (`/api` -> Node, SPA -> Vite `dist/`), restricted private PostgreSQL access, automated daily encrypted DB backup + tested restore drill, migration/rollback verification, initial admin bootstrap, and live production acceptance sweep. | `I03` |

---

## 15. Files Inspected and Modified

### Modified Files (Documentation Sync Only — Section 11)
1. `docs/implementation-status.md` — Corrected `F20-B` status to verified partial/pending-cleanup state with exact `npm run format`/`test` results; added `B01–B14` and `B15` rows documenting 9 migrations, 49 app tables + `pgmigrations`, baseline seeds, triggers, and pending hardening/API/integration steps.
2. `docs/decisions.md` — Appended `DEC-006` summarizing `B15` DB recovery blockers and policy gates.
3. `backend/README.md` — Replaced stale `"Not started"` placeholder notice with verified 9-migration/50-table DB state, pool status, pending DB hardening/grants, and pending Express implementation.
4. `README.md` — Synchronized `backend/` repository overview line.
5. `Mandi_Dispatch_ERP_Foundation/agent.md` — Updated `Current phase` header line only (`L4`) without altering any rules.
6. `Mandi_Dispatch_ERP_Foundation/trd.md` — Updated `Status` header line only (`L5`) without altering any technical contracts or rules.

### Created Deliverable
7. `B15_DATABASE_BACKEND_RECOVERY_AUDIT.md` (this single consolidated report; no duplicate audit files created).

### Untouched Files & Environment Confirmed
- **Zero edits** to `frontend/src/**`, `backend/migrations/**`, `backend/src/**`, `backend/package.json`, `backend/.env`, `formula.md`, `prd.md`, `skills.md`, `AGENTS.md`, or `reference/Mandi_Dispatch_ERP_V33.html`.
- **Zero writes** to `mandi_dispatch_erp` or `mandi_dispatch_erp_test`.

---

## 16. Commands Executed and Actual Verification Results

| # | Command / Scope | Observed Outcome |
|---|---|---|
| 1 | `backend` read-only Node + `pg` live catalog check (`checkDatabaseConnection()`, `SHOW TimeZone`, `SELECT version()`, `pg_tables`, `pg_trigger`, `has_table_privilege`) | **Exit 0.** Connected cleanly as `mandi_dispatch_app` to `mandi_dispatch_erp` (`PostgreSQL 18.6 on x86_64-windows`); session `TimeZone: "America/Los_Angeles"`; `app_tables: "49"`, `migration_tables: "1"`, `owner_matched: "50"`, `any_app_select: false`, `enabled_triggers: "4"`. |
| 2 | Direct read-only sequence/constraint/role/ACL inspection (`pg_roles`, `pg_indexes`, `pg_constraint`, `pg_proc`, `pg_trigger`, `pg_namespace`, `pg_default_acl`, `SELECT COUNT(*) FROM pgmigrations`) | **Catalog Queries Exit 0 / Table Query `42501`.** Confirmed `182` indexes, `758` constraints, `4` `prosecdef = false` trigger functions (`guard_journal_header`, `guard_journal_line`, `guard_manual_journal`, `validate_journal_balance`), `0` default ACLs, and `permission denied for table pgmigrations` (`SQLSTATE 42501`) proving `mandi_dispatch_app` has no table grants yet. |
| 3 | `Set-Location 'frontend'; npm run lint` | **Exit 0.** ESLint passed with 0 errors. |
| 4 | `Set-Location 'frontend'; npm run format` | **Exit 1.** Prettier flagged code style issues in 2 pre-existing modified files: `src/features/settings/SettingsPage.jsx` and `src/services/mock/storage.js`. |
| 5 | `Set-Location 'frontend'; npm run build` | **Exit 0.** Vite `v8.4.1` built 2,966 modules to `dist/` in `3.33s`. |
| 6 | `Set-Location 'frontend'; npm run test` (`vitest run`) | **Exit 1.** Ran 27 test files (93 tests) in `55.74s`: **15 files passed (`72` tests passed)** including all 17 scenarios in `FormulaRegression.test.jsx` (`DomainEngine`, `FinanceFlow`, `SharedPrimitives`, `F16a`, `F19a–e`, `F19i`, `F19j`); **12 files failed (`21` tests failed)** (`App.test.jsx`, `BardanaStockFlow.test.jsx`, `DocumentsFlow.test.jsx`, `ExpenseFlow.test.jsx`, `F16bFixes.test.jsx`, `F19hFixes.test.jsx`, `PartyLedgersFlow.test.jsx`, `PosVoidFlow.test.jsx`, `QaReconciliation.test.jsx`, `SaafiBikriFlow.test.jsx`, `SettingsFlow.test.jsx`, `TripsFlow.test.jsx`), all traced to partial `F20-B` removal of auto-demo seeding and `erpService.workspace.loadDemo()` without aligning test setup. *(Playwright `npm run test:e2e` was not executed during this recovery audit.)* |

---

## 17. Blockers and Unverified Assumptions

### Active Blockers
1. **Runtime DB Privileges Blocker (`CRIT-01`):** `mandi_dispatch_app` currently holds zero table/sequence grants on `mandi_dispatch_erp`, preventing any runtime DB read/write until granted by `mandi_dispatch_owner` / superuser.
2. **Policy Sign-Off Gates (`DEC-004` / `DEC-006`):** `B16`/`B17` cannot finalize auth schema, sequence initialization, or Bardana zero-cost constraints without explicit owner decisions on:
   - Single super-admin constraint (`users_single_super_admin`) vs multi-user RBAC for V1;
   - `bardana_purchases` & `supplier_returns` zero-cost allowance (`> 0` vs `>= 0`);
   - Canonical `document_sequences` prefixes and initial counters;
   - Direct manual journal posting policy for Cash & Bank COA accounts (`cash_bank_accounts`) and `OTHER_GL` openings UI;
   - Remaining `DEC-004` policies (close-date revenue/COGS cutover rule, shared-person across roles vs distinct party accounts, retention/expiry strictness).

### Unverified Assumptions & Scope Boundaries
- **Direct Table Row Counts on `mandi_dispatch_erp`:** Because `mandi_dispatch_app` received `permission denied` (`42501`) on `pgmigrations` and lacks `SELECT` grants across all 50 tables, live row counts (`company_profile`: 1, `units`: 5, `expense_categories`: 4, `chart_accounts`: 15, `stock_locations`: 1, `pgmigrations`: 9, and `0` in all others) are accepted as **[Supplied Operator Audit Data]** corroborated by DDL `INSERT`s in `002`, `004`, and `006`, pending re-verification after `GRANT SELECT`.
- **`mandi_dispatch_erp_test` & `mandi_dispatch_test_app` Privileges:** Per rule, `mandi_dispatch_erp_test` was not accessed or modified via `mandi_dispatch_test_app`, and cross-database isolation (`mandi_dispatch_app` denied on test DB) remains an assumption for privileged verification.
- **Playwright End-to-End Status:** Current E2E pass/fail state was not executed in `B15`; given empty cold-boot (`F20-B`) and Vitest failures above, Playwright tests expecting initial demo data will similarly require API-backed test setup during Phase `I02`.

---

## 18. Clear Readiness Assessment for Next Batch (`B16`)

**Readiness Verdict: CONDITIONAL GO — Ready for `B16` Pending Operator Approval & Privileged DB Grant Bootstrap.**

- **What Is Ready Now:** The 49-table normalized PostgreSQL schema (`001`–`009`) provides an authoritative foundation that cleanly preserves V33/`formula.md` financial accounting invariants once hardened (`010`) and granted. Backend `node_modules` and `pool.js` are verified working against PostgreSQL 18.6.
- **Exact Next Action Required Before Starting `B16`:**
  1. Owner/operator reviews this report and signs off on `DEC-004` / `DEC-006` policy choices (especially single-super-admin vs RBAC, `0.00` Bardana cost check, and `document_sequences` prefixes).
  2. Operator authorizes `B16` (including whether migrations `010`+ will be applied using `node-pg-migrate` via an authorized owner/migration session so `010` can grant runtime privileges to `mandi_dispatch_app`, or whether operator will run a privileged grant script directly in PowerShell/pgAdmin).

**STOPPED AFTER `B15`. No backend APIs, new migrations, DB writes, or frontend edits have been executed.**
