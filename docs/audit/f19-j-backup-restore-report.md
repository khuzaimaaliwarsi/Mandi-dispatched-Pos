# F19-J Audit Report — Backup & Restore Functionality and Final Legacy Chronology Correction

**Date:** 2026-12-04  
**Scope:** JSON Backup & Restore (Settings, Domain Validation, Storage/IndexedDB Atomicity) + Remaining F19-H Chronology & Multi-Bill Running-Balance Corrections

---

## 1. Summary of Implemented Work

### A. Backup & Restore (`frontend/src/domain/backup.js`, `storage.js`, `attachmentsDb.js`, `repository.js`, `SettingsPage.jsx`)
1. **Strict Schema, Referential & Accounting Validation (`frontend/src/domain/backup.js`)**
   - Enforces `BACKUP_FORMAT = 'mandi-dispatch-local-backup'` and `BACKUP_SCHEMA_VERSION = 1`.
   - Validates JSON syntax, root object structure, workspace version/mode (`empty | demo | active`), `profile`, `displayRefs`, `refCounters`, `idempotencyKeys`, required/optional collections, unique entity IDs across `parties`, `bankAccounts`, `items`, `trips`, `coa`, and `attachments`, and referential integrity across `openStock`, `openParty`, `docs`, `issues`, `returns`, `adjustments`, `voids`, and `trips`.
   - Normalizes CoA uniqueness (`ensureUniqueChartCodes`) and F19-E display references (`ensureDisplayRefs`), then runs double-entry journal verification via `buildJournalEntries` / `getJournalTotalsCheck`, rejecting unbalanced backups before any write occurs.
   - Generates structured preview metrics (`getBackupSummary`) including company name, mode, schema version, record counts, journal Dr/Cr totals, and balance verification status.

2. **Atomic Persistence, Safety Backup & Rollback (`frontend/src/services/mock/storage.js`, `attachmentsDb.js`, `repository.js`)**
   - `restoreWorkspaceSnapshot(snapshot)` (`storage.js`) and `replaceAllAttachments(records)` (`attachmentsDb.js`, single `readwrite` IndexedDB transaction + memory fallback) ensure workspace storage and attachments swap cleanly.
   - `erpService.workspace.previewBackup(rawInput)` validates and returns the preview payload without side effects.
   - `erpService.workspace.restoreBackup(rawInput)` captures the pre-restore workspace and IndexedDB attachments as a downloadable `safetyBackup` (`format: 'mandi-dispatch-local-backup'`), saves the validated workspace (preserving IDs, settings/logo, CoA, `displayRefs`, `refCounters`, and `idempotencyKeys`), and replaces attachments atomically — rolling back both `localStorage` and IndexedDB on error.

3. **Settings UI (`frontend/src/features/settings/SettingsPage.jsx`)**
   - Added **Restore Backup (JSON)** file upload control with live validation errors shown inline without modifying current data.
   - Displays a **Backup Preview** panel (`data-testid="backup-preview"`) showing company name, filename, schema version, mode, export timestamp, record counts (`Trips`, `Parties`, `Stock / POS Docs`, `Expenses & Transfers`, `Accounts / Attach.`), and journal verification status before confirmation.
   - Includes a default-enabled safety backup option that auto-downloads `mandi-dispatch-safety-backup-YYYY-MM-DD.json` upon confirmation (plus a post-restore re-download button), requires confirmation via `ConfirmAction`, remounts `CompanyProfileSection` with restored values via `workspaceSyncKey` without breaking profile-save status feedback, and resets/invalidates React Query caches.

---

### B. Remaining F19-H Chronology & Multi-Bill Corrections (`accounting.js`, `parties.js`, `reports.js`, `finance.js`)
1. **Supplier Returns Before Linked Refund Receipts**
   - Added `sourceId` and `phaseRank: 32` (< settlement `phaseRank: 40`) on supplier return journal postings in `buildJournalEntries` (`accounting.js`) and Purchase Credit rows in `buildDailyReportRecords` (`reports.js`), plus `id`, `sourceId`, `recordedAt`, and `seq` on `docCredits` (`accounting.js`).
   - Enforced `kindOrder: 2` for supplier return obligations vs `kindOrder: 3` for refund receipts and causal same-date `_epoch` flooring in `getPartyStatementEvents` (`parties.js`).

2. **Saafi Bikri Before RD Receipt Allocations & Causal Same-Date Settlement Flooring**
   - Added shared `buildVoucherParentEpochMap(obligations)` (`accounting.js`) used across `accounting.js`, `parties.js`, and `reports.js`.
   - When a legacy settlement lacks an explicit `recordedAt`/`createdAt` timestamp on the same date as its parent obligation (`Saafi Bikri`, `Purchase`, `Sale`, or `Supplier Return`), its canonical `_epoch` is floored to `Math.max(obEpoch, sameDateVoucherEpoch)`, ensuring settlements and refund receipts never sort ahead of parent bills.

3. **Multi-Bill Receipt & Payment Consolidation (Eliminating Misleading Intermediate Running Balances)**
   - In `getPartyStatementEvents` (`parties.js`), allocations sharing a non-empty `p.voucher` on the same `(date, direction)` for a party are consolidated into a single statement event with summed `dr`/`cr`, combined bill references in `displayDocRef` (e.g. `TRP-...-S1, TRP-...-S2`), `Math.max` parent/voucher causal epoch, and one running-balance update. Resolved a non-transitive `isOpening` comparator check (`Boolean(a.isOpening) !== Boolean(b.isOpening)`).
   - In `finance.js`, added `consolidateLiquidityJournalRows` shared by `buildCashBook` and `buildCashAccountStatement` so multi-bill vouchers sharing `(date, ref, account, stream, direction)` appear as one net cash/bank row with a single accurate running balance while leaving opening, totals, and closing balances unchanged.

4. **Legacy Trip Closing Chronology Without Fabricating Timestamps**
   - Removed settlement allocations (`g.payments`, `g.bpay`, `ex.payments`, `s.payments`) from the legacy `closeEpoch` fallback in `buildJournalEntries` (`accounting.js`), retaining only causal pre-close trip steps (`trip`, `goods`, `expenses`, `sales`, `issues`) plus explicit `t.closedAt`/`t.closeSeq` when recorded. Updated the corresponding expectation in `frontend/src/tests/F19hFixes.test.jsx` to verify legacy Trip Closing no longer assumes subsequent settlements preceded closing.

---

## 2. Files Added / Modified
- `frontend/src/domain/backup.js`
- `frontend/src/services/mock/storage.js`
- `frontend/src/services/mock/attachmentsDb.js`
- `frontend/src/services/mock/repository.js`
- `frontend/src/features/settings/SettingsPage.jsx`
- `frontend/src/domain/accounting.js`
- `frontend/src/domain/parties.js`
- `frontend/src/domain/reports.js`
- `frontend/src/domain/finance.js`
- `frontend/src/tests/F19hFixes.test.jsx`
- `frontend/src/tests/F19jFixes.test.jsx`
- `frontend/e2e/f19j-backup-restore.spec.js`

---

## 3. Verification Results (Clean Run After Final Edit)
All automated verification checks ran sequentially after the final code edit in isolated Vitest/Playwright environments without altering active UAT workspace data:

| Check | Command | Result |
|---|---|---|
| Code Formatting | `npm run format` (`prettier --check "src/**/*.{js,jsx,css}"`) | Passed (all matched files formatted) |
| Linting | `npm run lint` (`eslint .`) | Passed (0 errors, 0 warnings) |
| Unit, Integration, Formula & Financial Reconciliation | `npx vitest run` | **27 / 27 files passed, 93 / 93 tests passed** (includes `F19jFixes.test.jsx` 5 tests, `F19hFixes.test.jsx` 5 tests, `F19dFixes.test.jsx` 2 tests, `FormulaRegression.test.jsx` 17 tests, `QaReconciliation.test.jsx`: Journal `5854150.00` Dr = Cr `diff 0.00`, TB `2493750.00` Dr = Cr `diff 0.00`, BS Assets `1879850.00` = Liabilities `946250.00` + Equity `933600.00` `diff 0.00`, Cash Book `860500.00`) |
| Production Build | `npm run build` (`vite build`) | Passed (2,966 modules transformed, built in 2.53s) |
| End-to-End Playwright Suite | `npx playwright test` | **19 / 19 specs passed** in 45.2s (including `f19j-backup-restore.spec.js`, `f19i-print.spec.js`, `settings.spec.js`, `reports.spec.js`, `qa-sweep.spec.js`) |
