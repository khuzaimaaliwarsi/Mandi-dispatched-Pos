# Mandi Dispatch ERP — Backend

Status: **Database Schema Foundation Applied (`001`–`009`); DB Hardening & Express API Implementation Pending (`B16+`)**

## Verified Current State (per `B15` Audit)

- **PostgreSQL 18 Schema Applied:** Nine forward-only `node-pg-migrate` migrations (`migrations/001` through `009`) are applied on `mandi_dispatch_erp` (and tested on `mandi_dispatch_erp_test`), creating **49 application tables** plus **1 migration tracking table (`pgmigrations`)** — **50 public tables** total, all owned by `mandi_dispatch_owner` (`NOLOGIN`).
- **Main Database Baseline:** Contains only system/master configuration (`company_profile`: 1, `units`: 5, `expense_categories`: 4, `chart_accounts`: 15, `stock_locations`: 1, `pgmigrations`: 9; `document_sequences`: 0) and zero business transactions or user accounts.
- **Existing DB Protections:** Comprehensive PK/FK (`ON DELETE RESTRICT`), `UNIQUE`, `CHECK`, GiST non-overlapping accounting period constraints, and 4 enabled journal immutability/deferred balance triggers (`guard_journal_header`, `guard_journal_line`, `guard_manual_journal`, `validate_journal_balance`).
- **Pending Database Hardening:** Runtime role (`mandi_dispatch_app`) table/sequence `GRANT`s, session timezone (`Asia/Karachi`) alignment, immutability triggers on non-journal append-only tables, DB period-lock triggers, cross-table stock/obligation balance checks, and minor frontend-constraint alignments via forward-only migrations.
- **Pending Backend Implementation:** Only `src/db/pool.js` (`checkDatabaseConnection`) currently exists alongside installed packages (`express`, `pg`, `node-pg-migrate`, `argon2`, `zod`, `decimal.js`, `helmet`, `cors`, `cookie-parser`, `express-rate-limit`). HTTP server (`src/app.js` / `server.js`), authentication/sessions, transaction runner, decimal engine, document numbering, idempotency, accounting/stock/settlement services, routes, and automated tests remain to be built from `B16` onward.

Per `AGENTS.md` and `Mandi_Dispatch_ERP_Foundation/trd.md`, PostgreSQL is the sole authoritative business data store; frontend integration (`Phase I`) will replace the client mock adapter once the backend API is completed and verified.
