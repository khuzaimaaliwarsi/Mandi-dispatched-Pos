# Mandi Dispatch ERP

Desktop-first statement-based ERP for a mandi commodity dispatch business, built frontend-first in JavaScript (React.js + JSX + Vite) with `shadcn/ui` and Tailwind CSS, preserving the approved `Mandi_Dispatch_ERP_V33.html` baseline and `formula.md` financial invariants.

## Repository Structure

- `Mandi_Dispatch_ERP_Foundation/` — Authoritative specification documents (`prd.md`, `trd.md`, `agent.md`, `skills.md`, `formula.md`) and read-only `reference/Mandi_Dispatch_ERP_V33.html`.
- `frontend/` — React.js + JSX + Vite application (mock repository / domain engine in Phase F).
- `backend/` — PostgreSQL 18 database foundation (`migrations/001`–`009`: 49 application tables + 1 `pgmigrations` table owned by `mandi_dispatch_owner`) and `src/db/pool.js`. Express REST APIs, authentication, DB hardening/grants, and business services are pending `B16+` (see [`B15_DATABASE_BACKEND_RECOVERY_AUDIT.md`](B15_DATABASE_BACKEND_RECOVERY_AUDIT.md)).
- `docs/` — Implementation tracking (`decisions.md`, `implementation-status.md`, `traceability.md`, `audit/`, `test-results/`).

## Mandatory Architecture Rules (PostgreSQL Single Source of Truth)

See [`AGENTS.md`](AGENTS.md) and [`Mandi_Dispatch_ERP_Foundation/trd.md`](Mandi_Dispatch_ERP_Foundation/trd.md):
- **Strict Single Source of Truth:** PostgreSQL is the sole authoritative store for all business data, settings, attachments, reference counters, and audit trails upon backend integration.
- **Zero Browser Business Data Storage:** Business data must never persist in `localStorage`, `sessionStorage`, `IndexedDB`, cookies, Cache Storage, or persisted frontend stores (auth cookies hold session identifiers only).
- **Zero Mock Fallbacks in Production:** Fresh workspaces boot completely empty (`0` transactions, `0` balances, no demo seeds). Automated test fixtures live strictly isolated in `frontend/src/tests/` and `frontend/e2e/`.
- **Database-Driven CRUD & Financial Integrity:** Backend APIs enforce validations, atomic PostgreSQL transactions, idempotency, and controlled void/reversal audit trails across reloads and devices.

## Local Frontend Start

```bash
cd frontend
npm ci
npm run dev
```

## Verification Commands

```bash
cd frontend
npm run lint
npm run test
npm run build
npm run test:e2e
```
