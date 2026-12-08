# F16-C Fix Report — Performance, Reporting & Code Quality Fixes

**Date:** 2026-12-03  
**Batch:** F16-C  
**Scope:** `UI-02`, `FIN-04`, `UI-03`, `QA-01`  
**Status:** Resolved and Verified

---

## 1. Executive Summary

All four remaining audit findings from the F15 audit (`UI-02`, `FIN-04`, `UI-03`, and `QA-01`) have been resolved without altering approved V33 business logic, accounting formulas, or F01–F16-B fixes.

- **`UI-02` (Prettier Formatting):** Formatted all source files under `frontend/src/**/*.{js,jsx,css}` and verified `npm run format` passes with zero style mismatches.
- **`FIN-04` (Bardana Stock Gain Reporting):** Updated `buildBardanaStockReport()` in `frontend/src/domain/reports.js` and `frontend/src/features/reports/BardanaStockReportPage.jsx` to compute and display non-void-restore positive stock adjustments (`gainQty`, `gainValue`) in the report rows, bottom totals, and `.xlsx` export.
- **`UI-03` (Route-Based Lazy Loading & Code Splitting):** Converted route page imports in `frontend/src/app/App.jsx` to `React.lazy()` wrapped in `<Suspense>`, and configured `build.rolldownOptions.output.manualChunks` in `frontend/vite.config.js` (`vendor-react`, `vendor-tanstack`, `vendor-recharts`). Reduced the main entry chunk (`index-*.js`) from **1,250.76 kB (347.61 kB gzip)** to **219.06 kB (68.31 kB gzip)**.
- **`QA-01` (TanStack Table React Compiler Advisory):** Added `'use no memo';` and a targeted `// eslint-disable-next-line react-hooks/incompatible-library` on `useReactTable` in `frontend/src/components/shared/DataTable.jsx`, eliminating the lint warning without globally disabling ESLint rules.

---

## 2. Issue-by-Issue Fix Details

### `UI-02` — Prettier Formatting Inconsistencies
- **Files Modified:** Formatted `frontend/src/**/*.{js,jsx,css}` via `npx prettier --write "src/**/*.{js,jsx,css}"`.
- **Verification:** `npm run format` (`prettier --check "src/**/*.{js,jsx,css}"`) exited with code `0` (`All matched files use Prettier code style!`).

### `FIN-04` — Bardana Stock Gain Quantity & Valuation
- **Files Modified:**
  - `frontend/src/domain/reports.js` (`buildBardanaStockReport`)
  - `frontend/src/features/reports/BardanaStockReportPage.jsx`
  - `frontend/src/tests/F16cFixes.test.jsx` (new regression test)
- **Implementation:**
  - Included positive stock adjustments (`delta > 0 && !voidRestore`) within the `[from, to]` filter range as `gainQty` and `gainValue`, using `Decimal.js` arithmetic (`round2`).
  - Added `totals.gainQty` and `totals.gainValue` to bottom report totals and added `Gain Qty` and `Gain Value` columns to both the UI table and `.xlsx` export.
  - Verified that `gainQty` and `gainValue` reconcile with `STOCK` journal balance and `getTotalInventoryValuation`.

### `UI-03` — Route-Based Lazy Loading & Bundle Splitting
- **Files Modified:**
  - `frontend/src/app/App.jsx`
  - `frontend/vite.config.js`
  - `frontend/src/tests/App.test.jsx` (updated synchronous heading assertions to `await screen.findByRole('heading', ..., { timeout: 5000 })` for async lazy-loaded routes)
- **Implementation:**
  - Replaced static page imports in `App.jsx` with `lazyPage()` (`React.lazy(...)`) and wrapped `<Routes>` in `<Suspense fallback={<LoadingState label="Loading page..." />}>`.
  - Configured `build.rolldownOptions.output.manualChunks` in `vite.config.js` to separate `vendor-react`, `vendor-tanstack`, and `vendor-recharts`.
- **Bundle Size Comparison (Before vs. After Optimization):**

| Metric / Chunk | Before F16-C (F16-B Baseline) | After F16-C | Change |
| --- | --- | --- | --- |
| Main Entry Chunk (`index-*.js`) | `1,250.76 kB` (`347.61 kB` gzip) | `219.06 kB` (`68.31 kB` gzip) | **-82.49% raw / -80.35% gzip** |
| `vendor-react-*.js` | Bundled in `index-*.js` | `257.18 kB` (`81.72 kB` gzip) | Split vendor chunk |
| `vendor-tanstack-*.js` | Bundled in `index-*.js` | `81.22 kB` (`21.91 kB` gzip) | Split vendor chunk |
| `vendor-recharts-*.js` | Bundled in `index-*.js` | `433.20 kB` (`122.44 kB` gzip) | Lazy-loaded on chart routes |
| Largest Route Chunk (`AddTripPage-*.js`) | Bundled in `index-*.js` | `32.31 kB` (`7.46 kB` gzip) | Route-split |

### `QA-01` — TanStack Table React Compiler Advisory
- **Files Modified:** `frontend/src/components/shared/DataTable.jsx`
- **Implementation:** Added `'use no memo';` inside `DataTable` and `// eslint-disable-next-line react-hooks/incompatible-library` directly above `useReactTable(...)` so React Compiler skips memoizing the hook result while keeping ESLint rules active across the entire codebase.

---

## 3. Verification Results

All checks were executed after the final edit:

- **TypeScript Check (`*.ts` / `*.tsx`):** `0` TypeScript files in `frontend/src` and `frontend/e2e`.
- **ESLint (`npm run lint`):** Passed (`0` errors, `0` warnings).
- **Prettier (`npm run format`):** Passed (`All matched files use Prettier code style!`).
- **Vitest (`npm run test`):** Passed — **17 test files, 65 tests passed** (including `FormulaRegression.test.jsx` 17 tests, `QaReconciliation.test.jsx` cross-module reconciliation, `F16aFixes.test.jsx` 5 tests, `F16bFixes.test.jsx` 2 tests, and `F16cFixes.test.jsx` 1 test).
- **Production Build (`npm run build`):** Passed — `vite build` succeeded in `2.25s` with zero chunk-size warnings.
- **Playwright E2E (`npm run test:e2e`):** Passed — **14 E2E tests passed** (`36.4s`).

---

## 4. Remaining Limitations

- All data remains client-side in `localStorage` and `IndexedDB` (mock service layer per project scope; no backend API integration yet).
- `vendor-recharts` (`433.20 kB` raw / `122.44 kB` gzip) is still a relatively large third-party charting dependency, though it is now isolated in its own vendor chunk and only fetched on routes that render charts.
