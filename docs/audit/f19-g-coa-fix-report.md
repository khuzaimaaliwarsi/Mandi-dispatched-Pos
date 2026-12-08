# F19-G — Chart of Accounts Duplicate Code Fix

## 1. Issue & Root Cause

During manual testing, creating a new custom Chart of Accounts entry such as **Office Equipment** (`Asset` → `Fixed Assets`) generated code `1-001`, colliding with the protected system account **Trip Work in Progress** (`WIP`, `1-001`).

**Root Cause:** `createChartAccount()` in `frontend/src/services/mock/repository.js` previously only scanned `state.coa` when auto-generating account codes, ignoring `BASE_CODES` (`1-001` `WIP`, `2-001` `AP`, `5-001` `TRCOGS`, etc.) and liquidity accounts (`1-101+`), and did not enforce global uniqueness across system, liquidity, and custom COA accounts.

---

## 2. Implemented Fixes

1. **Centralized Code Generation, Reservation & Legacy Repair (`frontend/src/domain/finance.js`)**
   - Added `GROUP_CODE_RANGES` for group-wise numbering across all classifications and groups (e.g., `Current Assets` `1-005+`, `Fixed Assets` `1-201+`, `Long-Term Liabilities` `2-201+`, `Non-Operating Income` `3-201+`, `Operating Expenses` `5-101+`).
   - Added `getReservedSystemAndLiquidityCodes(state)` to collect all `BASE_CODES` and liquidity account codes (`1-101+`).
   - Added `generateNextChartCode(state, kind, group, excludeId)` to generate globally unique, persistent, group-wise account codes without colliding with system, liquidity, or existing custom accounts.
   - Added `ensureUniqueChartCodes(state)` to repair duplicate custom account codes in-place without changing internal account `id`s, protected accounts, `name`s, journal links, or financial balances.

2. **Workspace Persistence Integration (`frontend/src/services/mock/storage.js`)**
   - Wired `ensureUniqueChartCodes(...)` into `loadWorkspace()` and `saveWorkspace()` alongside `ensureDisplayRefs(...)` so existing UAT data with duplicate custom codes is repaired automatically without resetting workspace data.

3. **Service-Level Validation & Creation (`frontend/src/services/mock/repository.js`)**
   - Updated `finance.createChartAccount({ name, kind, group, code = '' })` to use `generateNextChartCode(state, kind, group)` when `code` is empty or `Auto`.
   - Enforced service-level duplicate code rejection (`Account code ${finalCode} is already in use.`) across all reserved system, liquidity, and custom COA codes.

4. **UI-Level Validation & Optional Manual Code (`frontend/src/features/finance/ChartOfAccountsPage.jsx`)**
   - Added an optional manual `Account code` input (`Auto` if left blank).
   - Added UI-level duplicate name and duplicate code validation before submission.

---

## 3. Regression Tests (`frontend/src/tests/F19gFixes.test.jsx`)

Added 2 regression tests in `frontend/src/tests/F19gFixes.test.jsx`:
1. Verifies that creating `Office Equipment` (`Asset` → `Fixed Assets`) assigns `1-201`, `Current Assets` assigns `1-005`, `Long-Term Liabilities` assigns `2-201`, `Non-Operating Income` assigns `3-201`, and `Operating Expenses` assigns `5-101`, all COA codes are globally unique, `WIP` remains `1-001`, and attempting to create an account with duplicate code `1-001` is rejected.
2. Verifies that loading a legacy workspace containing a duplicate `1-001` `Office Equipment` (`GL-LEGACY-OE`) with a posted journal voucher `JV-LEGACY-1` (`15,000.00`) repairs the code to `1-201` while preserving `GL-LEGACY-OE`, transaction links, and balanced Journal, Trial Balance, and Balance Sheet totals.

---

## 4. Verification Results

All checks ran cleanly after the final F19-G code edit:

- **Lint (`npm run lint` / `eslint .`):** Exited `0` (`0` errors, `0` warnings).
- **Format (`npm run format` / `prettier --check "src/**/*.{js,jsx,css}"`):** `All matched files use Prettier code style!`
- **Unit & Reconciliation Tests (`npm run test` / `vitest run`):** `24` test files passed, `80` tests passed (`49.33s`), including:
  - `F19gFixes.test.jsx`: `2/2` passed
  - `FormulaRegression.test.jsx`: `17/17` passed
  - `QaReconciliation.test.jsx`: passed (`journalDiff: "0.00"`, `tbDiff: "0.00"`, `bsDiff: "0.00"`, `arControl: "188500.00"`, `apControl: "726250.00"`, `plNetProfit: "79600.00"`)
- **Production Build (`npm run build` / `vite build`):** Succeeded in `3.21s` (`index-B1MmV3tt.js  235.47 kB | gzip: 73.10 kB`).
- **End-to-End Tests (`npm run test:e2e` / `playwright test`):** `17` passed (`53.9s`).
