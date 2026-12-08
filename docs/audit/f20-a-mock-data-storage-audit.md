# F20-A Audit Report — Complete Frontend Mock Data & Storage Audit (Read-Only)

**Audit Type:** Read-Only Architecture, Codebase & Browser Runtime Audit  
**Date:** 2026-12-04  
**Scope:** Entire `frontend/` application, static assets, configuration, domain engine, mock service layer, React/Zustand/Query state, browser storage APIs, and test fixtures. Zero files, data, or workspace records were modified.

---

## 1. Executive Verdict

The Mandi Dispatch ERP frontend is currently 100% client-side (`frontend/src/services/index.js` statically exports `mockRepository` from `frontend/src/services/mock/repository.js`; `frontend/src/services/api/.gitkeep` and `backend/README.md` are empty placeholders).

- **Only two persistent browser storage locations exist:**
  1. `window.localStorage` key **`mandi_dispatch_erp_ws_v1`** (stores the entire JSON workspace, company profile, settings, transactions, custom CoA, `displayRefs`, `refCounters`, and `idempotencyKeys`).
  2. `window.indexedDB` database **`mandi_dispatch_attachments_v1`** (v1), object store **`attachments`** (`keyPath: 'id'`) storing uploaded Party Bill / Saafi Bikri base64 payloads separately from `localStorage`.
- **`sessionStorage`, `document.cookie`, `Cache Storage`, and `Service Workers` are completely unused (`0` keys/entries verified at Chromium runtime).**
- **CRITICAL AUTO-REGENERATION FINDING:** On initial boot, if `localStorage['mandi_dispatch_erp_ws_v1']` is absent, empty, or malformed (`version !== 1`), `loadWorkspace()` in `frontend/src/services/mock/storage.js` **automatically generates and saves `createDemoWorkspace()` (`mode: 'demo'`, 4 trips, 9 parties, 2 bank/cash accounts, etc.)**. Deleting browser storage manually causes demo data to regenerate immediately on next page load. Conversely, using `resetWorkspaceToEmpty()` ("Delete All Data" in Settings) persists an explicit `mode: 'empty'` JSON document (`744` bytes) that prevents auto-seeding across reloads.

---

## 2. Browser Runtime Storage Inspection (Verified in Headless Chromium)

Tested against `vite preview --port 4179 --host 127.0.0.1` inside an isolated ephemeral Chromium browser context (`--no-mutations` to user profile):

| Check Phase | Storage API | Observed Key / DB Name | Observed State / Size | Auto-Regenerates? |
|---|---|---|---|---|
| **1. Cold Boot (`/`)** | `localStorage` | `mandi_dispatch_erp_ws_v1` | **8,706 bytes**, `mode: "demo"`, `version: 1`, `initialized: true`, `displayRefs`: 15 entries, `refCounters`: `{ BPUR:1, VCH:6, BINV:1, RCT:3, ISS:2, OST:1, EXP:1 }` | **Yes** — seeded immediately on first read |
| **1. Cold Boot (`/`)** | `sessionStorage` | *(none)* | `[]` (`0` keys) | No |
| **1. Cold Boot (`/`)** | `Cookies` | *(none)* | `""` (empty) | No |
| **1. Cold Boot (`/`)** | `Cache Storage` | *(none)* | `[]` (`0` caches) | No |
| **1. Cold Boot (`/`)** | `Service Workers` | *(none)* | `0` registrations | No |
| **1. Cold Boot (`/`)** | `IndexedDB` | *(unopened until accessed)* | `[]` on dashboard boot | Created lazily |
| **2. Attachment Route (`/trips/TRP-00002/saafi-bikri`)** | `IndexedDB` | `mandi_dispatch_attachments_v1` (v1) / store `attachments` (`keyPath: "id"`) | Opened cleanly, `0` records initially (`putAttachment` stores uploads) | No |
| **3. Guarded Reset (`DELETE ALL DATA` + Reload)** | `localStorage` | `mandi_dispatch_erp_ws_v1` | **744 bytes**, `mode: "empty"`, `parties: 0`, `trips: 0`, `displayRefs: 0`, `refCounters: {}`, `units: 4`, `expenseCategories: 4`, `profile.name: "Mandi Dispatch"` | **No** (`mode: 'empty'` stays empty across reloads) |
| **3. Guarded Reset + Reload** | `IndexedDB` | `mandi_dispatch_attachments_v1` / store `attachments` | Cleared (`0` records via `clearAttachments()`) | No |
| **4. Manual `localStorage.clear()` + Reload** | `localStorage` | `mandi_dispatch_erp_ws_v1` | **Re-seeded automatically** to `mode: "demo"`, `trips: 4`, `parties: 9`, `profileName: "Al-Madina Agri Dispatch"` | **Yes** (trigger: `raw === null`) |

---

## 3. Complete Inventory of Data Sources (Codebase + Runtime)

### Category A — Browser Persistence & Storage Modules

| # | Exact File & Symbol / Line | Mechanism & Key / DB | Data Type & Record Count | Persistence (Reload / Restart / Storage Delete) | Auto-Regenerates? | Safe Cleanup & Dependencies |
|---|---|---|---|---|---|---|
| A1 | `frontend/src/services/mock/storage.js` (`WORKSPACE_STORAGE_KEY`, `loadWorkspace`, `saveWorkspace`, L5, L28–75) | `window.localStorage` (`mandi_dispatch_erp_ws_v1`) | Single JSON object (`23` top-level keys; optional `idempotencyKeys` 24th key added on idempotent settlements). Holds `profile`, `units`, `expenseCategories`, `parties`, `bankAccounts`, `items`, `openStock`, `openParty`, `trips`, `docs`, `issues`, `adjustments`, `returns`, `voids`, `businessExpenses`, `transfers`, `manualJournals`, `coa`, `displayRefs`, `refCounters`, `idempotencyKeys`. | Survives reload & browser restart. **Destroyed** on browser site-data wipe. | **Yes** — if key is missing/invalid JSON/`version !== 1`, `loadWorkspace()` calls `createDemoWorkspace()` & writes it to `localStorage`. | Replace `createDemoWorkspace()` fallback in `loadWorkspace()` (L32, L38, L48) with `createEmptyWorkspace()` if default fresh boot should be empty; otherwise use `resetWorkspaceToEmpty()` to write `mode: 'empty'`. |
| A2 | `frontend/src/services/mock/attachmentsDb.js` (`DB_NAME`, `STORE_NAME`, `memoryFallback`, L1–164) | `window.indexedDB` (`mandi_dispatch_attachments_v1`, v1, store `attachments`, `keyPath: 'id'`); fallback `Map()` if IDB unavailable | Binary/data-URL attachment blobs `{ id, tripId, name, size, type, date, data }`. Seed count: `0`. Runtime count: grows per Saafi Bikri attachment upload (up to 1 MiB/file). | Survives reload & browser restart (in IDB). `memoryFallback` clears on reload. Deleted if IDB cleared or `clearAttachments()` runs. | No | Always pair workspace cleanup with `clearAttachments()` (already invoked by `repository.workspace.resetToEmpty()` at L579 and `loadDemo()` at L584). Must never clear IDB alone while keeping `trips[].saafiBill.id` pointers in `localStorage`. |
| A3 | `frontend/src/services/mock/repository.js` (`saafiBikri.getBill`, L2812–2842) | Legacy inline-to-IDB migrator (`localStorage` -> `IndexedDB`) | Migrates older inline `trip.saafiBill.data` payloads from `localStorage` into `attachmentsDb` and rewrites `saafiBill` to metadata-only `{ id, name, size, type, date }`. | Permanent once migrated | No | Clearing both `localStorage` (`resetToEmpty`) and `IndexedDB` removes all attachments. |

---

### Category B — Mock Seed Data & Dummy Operational Defaults (Removable)

| # | Exact File & Symbol / Line | Storage Mechanism | Data Type & Record Count | Survival & Auto-Regeneration | Classification & Cleanup Strategy |
|---|---|---|---|---|---|
| B1 | `frontend/src/mocks/demoData.js` (`createDemoWorkspace`, L40–571) | Static JS generator function called by `storage.js` | Demo company (`"Al-Madina Agri Dispatch"`, Multan, `0300-8451200`), `4` units, `9` demo parties, `2` bank/cash accounts (`Main Cash Till` 180k, `Meezan Bank` 650k), `2` Bardana items, `1` opening stock (`OST-1`), `4` trips (`TRP-00001`..`00004` with 4 goods lines, 3 trip expenses, 2 Saafi Bikri sales, 5 `VCH`, 2 `RCT`), `2` Bardana docs (`BPUR-001`+`VCH-006`, `BINV-001`+`RCT-003`), `2` trip issues (`ISS-001`, `ISS-002`), `1` business expense (`EXP-001`), `4` expense categories. | Regenerates on missing/corrupt `localStorage` (L32, L38, L48) OR manually via Settings "Load Sample Demo Data" (`loadDemoIntoEmptyWorkspace()`). | **100% Removable Demo Data.** Stop auto-loading in `storage.js` by falling back to `createEmptyWorkspace()`. Keep `createDemoWorkspace()` ONLY if manual "Load Sample Demo Data" / tests remain desired, or remove both button & file once backend goes live. |
| B2 | `frontend/src/features/settings/SettingsPage.jsx` (`loadDemoMutation`, L238–248, L551–566) & `repository.js` (`workspace.loadDemo`, L582–586) | UI button + service method invoking `loadDemoIntoEmptyWorkspace()` | Injects `createDemoWorkspace()` into an empty workspace | Only runs on explicit user click when `status.isEmpty === true` | Optional to hide/remove for clean production builds so operators cannot accidentally load dummy transactions into a fresh workspace. |
| B3 | Hardcoded `'Demo Operator'` actor strings in `VoidSaleDialog.jsx` (L17, L51), `TripVoidDialog.jsx` (L17, L53), `ReverseExpenseDialog.jsx` (L15), `ExpenseManagementPage.jsx` (L46), `documents.js` (L264, L414, L444), `repository.js` (L980, L1010, L1047, L1067, L1396, L1451, L1568, L2181, L2907, L2979) | Component `useState` & function default parameters | Default audit/actor attribution string (`'Demo Operator'`) across void/reversal/expense/stock-out forms & repository defaults | Embedded in transaction audit trails (`actor`) whenever user doesn't edit the input or repository omits it. Reset on workspace clear (except code defaults). | **Removable Dummy Default.** Replace with authenticated user name/session actor (or `'System Operator'` / required user input) during clean-up/auth integration. Also note UI label `'Actor (Demo Attribution) *'` in `VoidSaleDialog.jsx:86` and `TripVoidDialog.jsx:86`. |
| B4 | `frontend/src/layouts/Sidebar.jsx` (L210) | Static JSX UI text | Displays `"PKR · Mock Service Mode"` in sidebar footer | Read-only static string | **Cosmetic Mock Label.** Update when switching `services/index.js` from mock repository to live API, or change to `"PKR · Local Mode"`. |
| B5 | `frontend/src/components/shared/WipModulePage.jsx` (L16–110) | Unused JSX component (`SAMPLE_PREVIEW_COLUMNS`, `8` columns, `data={[]}`) | Unreferenced WIP module shell with dummy message `"Full business logic and mock service integration..."` | Never mounted in `App.jsx`; dead code | **Dead Mock/WIP Component.** Safe to delete anytime (`0` imports anywhere in `frontend/src`). |
| B6 | `frontend/src/assets/hero.png`, `react.svg`, `vite.svg` (`frontend/public/icons.svg` / `favicon.svg`?) | Static files in `frontend/src/assets/` | Vite starter template assets (`0` imports in `frontend/src`) | Bundled only if imported (unused) | Check before removing `public/` assets (`favicon.svg` if referenced later); `hero.png`, `react.svg`, `vite.svg` have `0` references in `src/`. |
| B7 | `frontend/e2e/` (`16` `.spec.js` files) & `frontend/src/tests/` (`27` `.test.jsx` files + `setup.js`) | Automated unit/integration/E2E tests | Inline synthetic fixtures, `createDemoWorkspace()` / `createEmptyWorkspace()` calls | Never bundled into production `dist/` (`vite.config.js` only runs tests under Vitest/Playwright) | **Test Fixtures Only — DO NOT delete during business workspace cleanup** (needed for regression, formula, and reconciliation verification). |
| B8 | `Mandi_Dispatch_ERP_Foundation/reference/Mandi_Dispatch_ERP_V33.html` | Single-file historical prototype outside `frontend/` | Standalone reference artifact (`518,580` bytes) | Not built or served by Vite | Reference documentation only; untouched by frontend runtime cleanup. |

---

### Category C — Mock Service Layer, In-Memory State, Counters & React/UI State

| # | Exact File & Symbol / Line | Mechanism | Stored / Managed Data | Survival & Regeneration | Dependencies & Cleanup Notes |
|---|---|---|---|---|---|
| C1 | `frontend/src/services/index.js` (`L1–3`) & `frontend/src/services/mock/repository.js` (`L477–3311`, `12` namespaces) | ES module singleton (`mockRepository`) | Namespaces: `dashboard`, `workspace`, `settings`, `finance`, `expenses`, `inventory`, `parties`, `trips`, `saafiBikri`, `documents`, `settlements`, `reports` | Stateless proxy over `storage.js` + `attachmentsDb.js`, **except** module-level `_lastSeq` (`L76`) | `_lastSeq` (`let _lastSeq = 0`) ensures monotonic `nextSeq()` inside a tab session using `Date.now()`; resets to `0` on reload. No separate store holds business records. |
| C2 | `frontend/src/domain/references.js` (`ensureDisplayRefs`, `refCounters`, `displayRefs`, `SEQUENTIAL_PREFIXES`, L1–157) | Persisted inside `localStorage['mandi_dispatch_erp_ws_v1']` (`displayRefs` object, `refCounters` object) | Sequential short IDs for `19` prefixes (`VCH`, `RCT`, `BINV`, `BPUR`, `JV`, `EXP`, `EREV`, `RET`, `TRF`, `VOID`, `ADJ`, `TLY`, `REST`, `ISS`, `SOUT`, `OST`, `OP`, `PAY`, `REV`) | Persists in `localStorage` | On workspace reset (`createEmptyWorkspace()`), both `displayRefs` and `refCounters` reset cleanly to `{}` so new fresh business transactions start cleanly from `00001`! Trip IDs (`TRP-00001` via `nextTripId` at `repository.js:83`) also scan `state.trips` so empty `trips: []` restarts trips cleanly at `TRP-00001`. |
| C3 | `frontend/src/services/mock/repository.js` (`settlements.post` idempotency cache, L3292–3305) | Persisted inside `localStorage['mandi_dispatch_erp_ws_v1'].idempotencyKeys` | Keyed map `{ [idempotencyKey]: { payloadHash, result, createdAt } }` | Persists in `localStorage`; cleared automatically by `resetToEmpty()` | Preserved atomically across JSON Backup/Restore (`backup.js:79, 310`). Clears to absent/`{}` on fresh reset. |
| C4 | `frontend/src/app/App.jsx` (`QueryClient`, L116–126) | `@tanstack/react-query` in-memory cache (`staleTime: 30_000`, `retry: false`) | Cached query results fetched from `erpService` (`dashboard`, `trips`, `parties`, `reports`, `settings`, etc.) | **In-memory only** — destroyed on browser reload/tab close | Any programmatic workspace clear **must** run `await queryClient.resetQueries(); await queryClient.invalidateQueries();` (already done in `SettingsPage.jsx:221–222, 235–236, 319–320`) so stale UI state doesn't persist in-session before reload. |
| C5 | `frontend/src/store/uiStore.js` (`useUiStore`, L3–38) | Zustand store in memory (**no `persist` middleware**) | Only UI navigation state: `sidebarCollapsed: false`, `mobileMenuOpen: false`, `pageSearchOpen: false`, `expandedGroups` (`5` menu group booleans) | **In-memory only** — resets on reload | Contains **0 business data**. Safe to keep untouched. |
| C6 | `frontend/src/lib/reportPrint.js` (`activePrintSpec`, `printListeners`, L720–738) & `PrintPortalHost.jsx` (`#erp-print-portal`, `#erp-dynamic-print-style`) | Module-level variable + DOM portal | Holds the active report spec snapshot only for browser print preview | Clears on `afterprint` / reload | In-memory / transient DOM only; contains zero persistent mock data. |
| C7 | `frontend/.env.example` (`L1–4`) | Static config template (`VITE_APP_NAME`, `VITE_DATA_MODE=mock`, `VITE_API_BASE_URL=/api/v1`) | Example env vars | Unused by `frontend/src` (`import.meta.env` has `0` references anywhere in `src/`) | Future backend toggle point (`VITE_DATA_MODE`); currently not wired. |

---

### Category D — Essential System Masters, Protected Accounts & Default Configurations (KEEP)

These structures are **required by accounting, reporting, reference numbering, and operational workflows** and MUST NOT be deleted when clearing mock/business data:

| # | Exact File & Symbol / Line | Mechanism | Definition & Count | Purpose & Why Essential |
|---|---|---|---|---|
| D1 | `frontend/src/domain/accounting.js` (`COA_BASE`, L32–78) & `frontend/src/domain/finance.js` (`PROTECTED_CONTROL_KEYS`, `BASE_CODES`, `GROUP_CODE_RANGES`, L22–66) | Read-only JS constants | **15 system GL accounts** (`WIP`, `STOCK`, `SITE`, `AR`, `AP`, `DEFER`, `EQ`, `OWNCAP`, `DRAW`, `TRREV`, `INVREV`, `TRCOGS`, `INVCOGS`, `OPEX`, `ADJ`), of which **10 are protected control accounts** (`PROTECTED_CONTROL_KEYS`), plus deterministic group numbering (`BASE_CODES` + `GROUP_CODE_RANGES`). | Core double-entry accounting engine (`buildJournalEntries`, `buildTrialBalance`, `buildBalanceSheet`, `listChartOfAccounts`). Without these, accounting postings and financial statements fail. (`state.coa` only stores *custom user-added* GL accounts and starts at `[]` in empty workspace). |
| D2 | `frontend/src/domain/finance.js` (`COA_TYPES`, `COA_GROUPS`, L12–20) | Read-only JS constants | **5** classifications (`Asset`, `Liability`, `Income`, `Equity`, `Expense`) mapped to **11** groups | Required by CoA creation & validation (`repository.finance.createChartAccount`). |
| D3 | `frontend/src/app/navigation.js` (`LEDGER_ROLES`, `NAV_TREE`, L1–107) | Read-only JS constants | **10** approved party ledger role mappings + full sidebar route tree (`NAV_TREE`) | Defines system-wide role types (`Supplier`, `Broker`, `Labour`, `Selector`, `Transporter`, `Direct Vendor`, `Other`, `Receiver`, `Bardana Vendor`, `Bardana Customer`) and approved navigation. |
| D4 | `frontend/src/domain/trips.js` (`TRIP_STATUSES`, L3), `reports.js` (`TRIP_STATUS_COLORS`, L22–28), `inventory.js` (`EVENT_ORDER`, L5), `StatusLabel.jsx` (`STATUS_STYLES`) | Read-only JS constants | Workflow state machine enums & visual status badges | Essential workflow metadata; holds zero transactional data. |
| D5 | `frontend/src/mocks/demoData.js` (`createEmptyWorkspace()`, L3–38) — **System Units** (`UNIT-KG` mandatory; default bags `50/60/100 KG`) & **Default Expense Categories** (`4` strings) & **Empty Profile** (`{ name: 'Mandi Dispatch', ... }`) | Baseline workspace schema embedded in `createEmptyWorkspace()` & fallbacks in `repository.js:594`, `backup.js:279-304`, `documents.js:12`, `exports.js:142`, `reportPrint.js:48` | `units` (**4** total: `1` system `UNIT-KG` required + `3` standard local mandi bag sizes), `expenseCategories` (**4** defaults), `profile.name` fallback `'Mandi Dispatch'` | `UNIT-KG` (`system: true`) is protected in Settings and required as the commodity base weight unit (`AddTripPage`). The 3 bag units & 4 expense categories are standard operational defaults stored inside `localStorage` once initialized so an operator can immediately record trips/expenses in a fresh workspace (note: bag units & custom categories can also be added/edited/deleted in Settings/Expenses; `'Al-Madina Agri Dispatch'` demo identity is NOT present here). |

---

## 4. Module-by-Module Clean-State Matrix

| Module / Page | Data Source on Empty Workspace (`mode: 'empty'`) | Expected Empty Workspace Output |
|---|---|---|
| **Dashboard (`/`)** | `localStorage` empty arrays -> `getDashboardMetrics()` | `0` trips, Rs. `0.00` cash & bank, `0` receivables/payables, empty 6-month chart ("No recognized income or expense movements...") |
| **Trips & Saafi Bikri (`/trips/*`)** | `trips: []`, `issues: []`, `bankAccounts: []`, `parties: []` | Next trip ID starts cleanly at **`TRP-00001`** (`nextTripId([])`) |
| **Bardana Stock, POS & Invoices (`/bardana/*`)** | `items: []`, `docs: []`, `openStock: []`, `returns: []`, `adjustments: []`, `voids: []` | Zero stock valuation (`Rs. 0.00`), `BPUR-00001` / `BINV-00001` start at seq `1` |
| **Party Ledgers & Settlements (`/ledgers/*`)** | `parties: []`, `openParty: []`, obligations `[]` | All 10 ledger roles empty (`0.00 Balanced`), receipts/payments start at `RCT-00001` / `VCH-00001` |
| **Finance (`/finance/*`)** | `COA_BASE` (`15` system accounts), `bankAccounts: []`, `coa: []`, `transfers: []`, `manualJournals: []` | Trial Balance Dr `0.00` = Cr `0.00` (Balanced); Balance Sheet Assets `0.00` = Liab `0.00` + Eq `0.00`; Cash Book `0.00` |
| **Expenses (`/expenses`)** | `businessExpenses: []`, `expenseCategories`: `4` default categories (`['Office Rent', 'Staff Salaries', 'Utilities & Internet', 'Misc Office']`) | Zero expenses (`EXP-00001` starts at `1`) |
| **All 8 Reports (`/reports/*`)** | Derived dynamically from `domain/reports.js` | Zero rows across Income & Expense, Detailed Income, Detailed Expenses, P&L (`0.00`), GL, Bardana Stock, Trip Report, Refund/Void Report |
| **Settings (`/settings`)** | `profile` (`'Mandi Dispatch'`, empty contact/logo), `units` (`4` baseline units), backup/restore + reset controls | Ready for real business Company Profile & Logo setup or JSON Backup import |

---

## 5. Complete Safe Cleanup Strategy (Fresh, Empty Business Workspace)

Follow this exact sequence (for developer cleanup in **F20-B+** — *do NOT run yet during this read-only audit*):

### Step 1 — Eliminate Auto-Demo Seeding on Boot (`frontend/src/services/mock/storage.js`)
Right now, clearing `localStorage` triggers auto-regeneration of `createDemoWorkspace()`. To ensure any fresh browser or cleared site storage boots directly to an empty, zero-balance workspace:
1. Update `loadWorkspace()` in `frontend/src/services/mock/storage.js` (lines `31–49`) so missing or invalid storage falls back to `ensureDisplayRefs(createEmptyWorkspace())` instead of `createDemoWorkspace()`.
   - Update affected tests that intentionally booted into demo data without calling `loadDemoIntoEmptyWorkspace()` (check `App.test.jsx`, `BardanaStockFlow.test.jsx`, `FinanceFlow.test.jsx`, `PartyLedgersFlow.test.jsx`, `PosVoidFlow.test.jsx`, `SaafiBikriFlow.test.jsx`, `TripsFlow.test.jsx`, `ExpenseFlow.test.jsx`, `DocumentsFlow.test.jsx`, `QaReconciliation.test.jsx`, and `frontend/e2e/*.spec.js`) so test setup continues seeding explicitly in tests while real app users boot clean!

### Step 2 — Clean Active Browser Storage (User/Operator Environment)
Once auto-demo fallback is disabled (or immediately in current UI via Guarded Reset):
1. **Optional Export First:** Click **Download Backup (JSON)** on `/settings` if you want an archive of current UAT/demo records.
2. **UI Guarded Reset (Recommended Today):** On `/settings`, type `DELETE ALL DATA` -> confirm **Delete All Data**. This atomically:
   - Replaces `localStorage['mandi_dispatch_erp_ws_v1']` with `createEmptyWorkspace()` (`mode: 'empty'`, empty arrays, `displayRefs: {}`, `refCounters: {}`, default `profile`, `4` baseline `units`, `4` default `expenseCategories`).
   - Clears IndexedDB database `mandi_dispatch_attachments_v1` store `attachments` via `clearAttachments()`.
   - Resets React Query cache (`queryClient.resetQueries()` + `invalidateQueries()`).
3. **Manual Storage Verification:** After Step 1 is implemented, clearing `localStorage.removeItem('mandi_dispatch_erp_ws_v1')` + deleting `indexedDB.deleteDatabase('mandi_dispatch_attachments_v1')` + hard reload boots to a `0`-transaction empty workspace without auto-seeding demo data.

### Step 3 — Remove Remaining Dummy Labels & Dead Mock Files (Code Cleanup)
1. Replace `'Demo Operator'` defaults in:
   - `VoidSaleDialog.jsx`, `TripVoidDialog.jsx`, `ReverseExpenseDialog.jsx`, `ExpenseManagementPage.jsx`, `documents.js`, `repository.js`
   - Update labels `'Actor (Demo Attribution) *'` -> `'Recorded By / Operator *'`.
2. Update `Sidebar.jsx:210` text (`'PKR · Mock Service Mode'` -> `'PKR · Local Workspace'` until API integration).
3. Delete dead component `frontend/src/components/shared/WipModulePage.jsx` (`0` usages) and unused Vite starter assets (`frontend/src/assets/hero.png`, `react.svg`, `vite.svg`) if confirmed unneeded.
4. Decide whether **Load Sample Demo Data** button in `SettingsPage.jsx` + `createDemoWorkspace()` in `demoData.js` should be hidden/gated behind `import.meta.env.DEV` so production deployments never expose dummy seed injection to end users.

### Step 4 — Preserve Essential Data & Verify Clean Workspace
- **Preserve:** `COA_BASE` (`15` GL accounts), `PROTECTED_CONTROL_KEYS`, `BASE_CODES`, `GROUP_CODE_RANGES`, `COA_TYPES`/`COA_GROUPS`, `LEDGER_ROLES`, `NAV_TREE`, `UNIT-KG` (`system: true`), `SEQUENTIAL_PREFIXES`, `domain/backup.js`, and all `frontend/src/tests/` + `frontend/e2e/` automated verification suites.
- **Post-Cleanup Checks:** Verify Trial Balance balanced (`0.00 = 0.00`), Balance Sheet balanced (`0.00 = 0.00`), fresh Company Profile configuration works, first new party/bank/trip starts cleanly at `TRP-00001` / `VCH-00001` / `RCT-00001`, and browser reload retains clean state.

---

*End of Read-Only Audit — No code, configuration, or workspace data was altered during F20-A.*
