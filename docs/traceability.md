# Requirements & Formula Traceability

| Requirement / Fixture | Batch | Status | Notes |
|---|---|---|---|
| Workspace layout, JS-only PERN structure, docs | F01 | Complete | `frontend/`, `backend/` placeholder, `docs/`, zero `.ts`/`.tsx` |
| Design tokens (`skills.md` §1), Inter, Flaticon UIcons | F01 | Complete | `frontend/src/styles/tokens.css`, `@fontsource/inter`, `@flaticon/flaticon-uicons` |
| Approved route tree (`trd.md` §4, `prd.md` §3) | F02 | Complete | All 30+ nav & contextual routes wired in `App.jsx` & `navigation.js` |
| Shared shell, search (`Ctrl+K`), `HorizontalScrollDock`, primitives | F02 | Complete | `layouts/*`, `components/shared/*`, `components/ui/*` |
| `DashboardPage` (8 KPIs, Recharts 6-mo trend, status ring, progress, alerts, recent trips, quick actions) | F03 | Complete | `features/dashboard/DashboardPage.jsx`, `domain/reports.js` |
| 6-step Add Trip wizard, `PartySelectWithCreate`, `TripsListPage`, `StartTripDialog` | F04 | Complete | `features/trips/*`, `features/parties/PartySelectWithCreate.jsx` |
| `SaafiBikriPage`, `ViewTripPage`, `SettlementDialog`, `TripPaymentsDialog`, `Close Trip` | F05 | Complete | `features/saafi-bikri/*`, `features/trips/ViewTripPage.jsx`, `features/parties/SettlementDialog.jsx` |
| `BardanaInventoryPage`, `StockPurchasePage`, `StockMovementsPage`, `TripIssuesPage` | F06 | Complete | `features/bardana/*` |
| `PosSalesPage`, `BardanaInvoicePage`, `VoidSaleDialog` | F07 | Complete | `features/bardana/PosSalesPage.jsx`, `BardanaInvoicePage.jsx`, `VoidSaleDialog.jsx` |
| `PartyDirectoryPage`, `PartyLedgerPage`, `PartyProfileDialog`, `PartyOpeningDialog`, `PartyPaymentsDialog` | F08 | Complete | `features/parties/*`, `domain/parties.js` |
| `ChartOfAccountsPage`, `CashBankAccountsPage`, `CashAccountStatementPage`, `CashBookPage`, `JournalVoucherPage`, `TrialBalancePage`, `BalanceSheetPage` | F09 | Complete | `features/finance/*`, `domain/finance.js` |
| `ExpenseManagementPage`, `AddCategoryDialog`, `ReverseExpenseDialog` | F10 | Complete | `features/expenses/*` |
| `formula.md` fixtures `F-01`–`F-05`, `F-07`–`F-18`, `F-20`, `F-22`–`F-24` | F03–F10 | Complete | Verified in unit/integration tests + AR/AP, TB & BS reconciliation |
| `formula.md` fixtures `F-01`–`F-25` (all 25 scenarios) | F03–F11 | Complete | All 25 scenarios verified in `FormulaRegression.test.jsx` with TB/BS `0.00` diff, AR/AP, FIFO/FEFO stock, and P&L reconciliation |
| Eight financial & operational reports, OOXML `.xlsx` + A4 print, `TripVoidDialog` | F11 | Complete | `features/reports/*`, `domain/reports.js`, `lib/exports.js`, `features/saafi-bikri/TripVoidDialog.jsx` |
| Company profile/logo, configurable units with snapshot preservation, JSON backup, guarded `DELETE ALL DATA`, empty reload persistence, demo reload | F12 | Complete | `features/settings/SettingsPage.jsx`, `layouts/Sidebar.jsx`, `services/mock/storage.js`, `services/mock/repository.js` |
| Canonical source-linked A4 & 80mm thermal HTML/Print/PDF documents across all transaction types | F13 | Complete | `domain/documents.js`, `lib/documentHtml.js`, `features/documents/DocumentPreviewPage.jsx` |
| End-to-end frontend QA sweep, responsive viewports, full demo reconciliation & QA report | F14 | Complete (Pending Audit) | `e2e/qa-sweep.spec.js`, `tests/QaReconciliation.test.jsx`, `docs/frontend-qa-report.md` |
