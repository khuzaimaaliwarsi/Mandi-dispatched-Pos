# AGENTS.md — Mandi Dispatch ERP Working Contract

Authoritative contract: [Mandi_Dispatch_ERP_Foundation/agent.md](Mandi_Dispatch_ERP_Foundation/agent.md), [trd.md](Mandi_Dispatch_ERP_Foundation/trd.md), [prd.md](Mandi_Dispatch_ERP_Foundation/prd.md), and [formula.md](Mandi_Dispatch_ERP_Foundation/formula.md).

## Mandatory Project Architecture Rules (Non-Negotiable)

These rules apply permanently across every session, batch, and module:

1. **Strict Single Source of Truth:** PostgreSQL must be the only authoritative source of business data. All persistent business records (trips, parties, Bardana inventory/movements, invoices, settlements, journals, CoA, settings, attachments, sequential reference counters, idempotency records, and audit logs) must be stored in PostgreSQL via backend APIs. The frontend must never maintain an independent persistent business database.
2. **Zero Browser Business Data Storage:** Persistent business data is strictly prohibited in `localStorage`, `sessionStorage`, `IndexedDB`, cookies, Cache Storage, or persisted frontend stores. Only temporary in-memory state for rendering, forms, and API responses is permitted. Authentication cookies may carry secure session identifiers only, never business data.
3. **Zero Mock Fallbacks:** No hardcoded business records, demo seeds, sample accounts, or mock API fallbacks in production runtime. Initial states must use empty arrays, loading skeletons, or clean empty states. API failures must display clear errors, never fabricated data.
4. **Database-Driven CRUD:** All create, update, and delete operations must execute through authorized backend APIs and reflect confirmed database results. Permanent deletes apply only to eligible non-financial records when referential integrity permits; posted financial transactions must use controlled void, cancellation, or reversal workflows with full audit trails.
5. **Reload & Persistence:** Every page reload must retrieve authoritative state from backend APIs. Records must survive browser closure, browser storage deletion, server restarts, and cross-device access with zero reliance on browser storage for data recovery.
6. **Financial Integrity:** Authoritative financial calculations, validations, and postings must be enforced server-side inside atomic PostgreSQL transactions (`COMMIT` / `ROLLBACK`) with idempotency keys and relational/check constraints to prevent duplicate or partial postings.
7. **Production Readiness & Isolated Tests:** Remove all production runtime dependencies on mock repositories during backend integration while preserving approved workflows, `formula.md` financial invariants, and reporting outputs. Keep automated test fixtures strictly isolated from production bundles.

**Scope Boundary:** Do not start backend development until explicit Phase B/D transition approval after frontend F20-B cleanup and final frontend sign-off.
