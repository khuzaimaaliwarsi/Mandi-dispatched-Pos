# Frontend Architecture & Code Quality Audit (`F15`)

**Date:** 02 December 2026  
**Auditor:** Independent Senior Architect / QA Audit (`F15` — Read-Only Audit)  
**Scope:** `frontend/src/**`, `frontend/e2e/**`, `frontend/package.json`, `vite.config.js`

---

## 1. Executive Assessment

The Mandi Dispatch ERP frontend (`F01`–`F13`) is cleanly structured as a **100% JavaScript ES-module + JSX** React 19 / Vite 8 application with zero TypeScript leakage (`0` `.ts`/`.tsx` files), centralized `Decimal.js` domain modules (`domain/money.js`, `accounting.js`, `trips.js`, `inventory.js`, `settlements.js`, `parties.js`, `finance.js`, `reports.js`, `documents.js`), a single mock repository (`services/mock/repository.js`), TanStack Query cache invalidation, and `shadcn/ui` JS primitives.

### Issue Summary (Architecture & Code Quality)

| ID | Severity | Category | File & Line | Summary |
|---|---|---|---|---|
| `UI-02` | Medium | Code Style | `frontend/src/**` (58 files) | `npm run format` (`prettier --check`) fails with formatting drift across 58 files |
| `UI-03` | Low | Performance | `frontend/src/app/App.jsx:1-35` | Eager route imports produce `1,244.67 kB` main JS chunk (> 500 kB Vite threshold) |
| `QA-01` | Low | Tooling | `frontend/src/components/shared/DataTable.jsx:19` | Pre-existing React Compiler ESLint warning on `useReactTable()` |
| `SEC-01` | Medium | Persistence | `frontend/src/services/mock/repository.js:2320-2346` | Up to 1 MiB base64 `saafiBill` attachments stored in `localStorage` instead of IndexedDB |

---

## 2. Detailed Findings

### `UI-02` — Prettier Formatting Drift Across 58 Files (Medium)
- **Affected module/file:** `frontend/src/**/*.{js,jsx,css}` (58 files flagged by `prettier --check`).
- **Root cause:** Edits across batches `F02`–`F14` were linted via `eslint .` (`0` errors) without running `npx prettier --write`.
- **Reproduction:** Run `cd frontend; npm run format`.
- **Expected vs Actual:** Expected exit `0`; actual exit `1` (`Code style issues found in 58 files`).
- **Supporting evidence:** `npm run format` output (`prettier_exit=1`).
- **Recommended fix:** Run `npx prettier --write "src/**/*.{js,jsx,css}"` and add `npm run format` to CI pre-commit / gate checks.
- **Dependencies:** None.
- **Required regression test:** Re-run `npm run format` + `npm run lint` + `npm run test` after formatting.

### `UI-03` — Large Single Production Bundle Chunk (Low)
- **Affected module/file:** `frontend/src/app/App.jsx:1-35`.
- **Root cause:** All 30+ page components and Recharts/reports are statically imported in `App.jsx`.
- **Reproduction:** Run `cd frontend; npm run build`.
- **Expected vs Actual:** Expected chunks `< 500 kB`; actual `dist/assets/index-*.js` is `1,244.67 kB` (`345.73 kB` gzip).
- **Supporting evidence:** Vite build output `[plugin builtin:vite-reporter] (!) Some chunks are larger than 500 kB`.
- **Recommended fix:** Convert feature route imports in `App.jsx` to `React.lazy()` + `<Suspense fallback={<LoadingState />} />`, or configure `manualChunks` for `recharts` and `@tanstack/*`.
- **Dependencies:** None.
- **Required regression test:** `npm run build` and `e2e/qa-sweep.spec.js` route navigation check.

### `QA-01` — ESLint `react-hooks/incompatible-library` Advisory (Low)
- **Affected module/file:** `frontend/src/components/shared/DataTable.jsx:19`.
- **Root cause:** `@tanstack/react-table` `useReactTable()` returns non-memoizable functions flagged by `eslint-plugin-react-hooks` v7.
- **Expected vs Actual:** Exits `0` with `1 warning`.
- **Recommended fix:** Keep as-is (standard TanStack Table v8 usage) or add `// eslint-disable-next-line react-hooks/incompatible-library` with explanatory comment if zero-warning CI is desired.
- **Dependencies:** None.
- **Required regression test:** `npm run lint` + `SharedPrimitives.test.jsx`.

---

## 3. Clean Architectural Observations (Verified Compliant)
- **Zero TypeScript/TSX:** Verified `0` `.ts` or `.tsx` files in `frontend/src` and `frontend/e2e`.
- **No dead code / dangerous DOM sinks:** Zero occurrences of `dangerouslySetInnerHTML`, `eval()`, `new Function`, `innerHTML`, `TODO`, `FIXME`, or stray `console.log` in `frontend/src`.
- **Single source of truth:** All UI pages query `erpService` (`repository.js`), which delegates calculations to `domain/*` using `Decimal.js`.
