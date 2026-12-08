# UI/UX, Accessibility & Responsiveness Audit (`F15`)

**Date:** 02 December 2026  
**Auditor:** Independent UI/UX Reviewer (`F15` — Read-Only Audit)  
**Baseline:** `skills.md` §1–§2, `Mandi_Dispatch_ERP_V33.html`

---

## 1. Visual Fidelity & Responsiveness Summary

- **Design Tokens:** Verified restrained blue-and-white ERP palette (`#3569A8` primary, `#F4F6F8` workspace, `#FFFFFF` surface, `#172B40` text, `#D7E0EA` border), Inter typography (`@fontsource/inter`), Flaticon UIcons outline (`@flaticon/flaticon-uicons`), compact table row heights, right-aligned tabular numbers, and `HorizontalScrollDock` synced to overflowing tables.
- **Viewport Verification (`qa-sweep.spec.js`):** Zero body horizontal overflow (`<= 2px`) at `1440×900`, `1280×800`, `768×1024`, and `390×844` across `/`, `/trips`, `/reports/income-expense`, `/ledgers`, and `/settings`.
- **Reports Rule Compliance:** Confirmed **zero KPI cards** and **zero Period Summary panels** across all 8 report pages; `Income & Expense` has no Description column; `Detailed Income` / `Detailed Expenses` include concise Description.

---

## 2. Confirmed UI/UX Defects

### `UI-01` — Stale Form State Retained Across Open/Close Cycles in `VoidSaleDialog` and `TripVoidDialog` (Medium)
- **Affected module/files:**
  - `frontend/src/features/bardana/VoidSaleDialog.jsx:12-38`
  - `frontend/src/features/saafi-bikri/TripVoidDialog.jsx:12-40`
- **Root cause:** Both components guard rendering with `if (!open || !...) return null;` *inside* the component that holds `useState` (`narration`, `confirmPhysicalReturn` / `confirmVoid`, `errorMsg`, `cashBankAccount`). Because the parent (`PosSalesPage`, `BardanaInvoicePage`, `DailyRegisterReport`, `ViewTripPage`) keeps the dialog component mounted, closing the modal for Invoice A and opening it for Invoice B preserves Invoice A's `narration`, checkbox state, and `errorMsg`.
- **Reproduction:** Open `VoidSaleDialog` on Invoice A, type narration `"Test"`, click `Cancel`, then open `VoidSaleDialog` on Invoice B.
- **Expected vs Actual:** Expected fresh blank narration, unchecked confirmation, and cleared error; actual retains `"Test"` from Invoice A.
- **Supporting evidence:** Direct code inspection of `VoidSaleDialog.jsx:12-38` and `TripVoidDialog.jsx:12-40` (compare with `SettlementDialog.jsx:325-333`, which correctly wraps an inner `SettlementDialogInner` component).
- **Recommended fix:** Split both dialogs into an outer `if (!open) return null;` wrapper and an inner `*Inner` form component (matching `SettlementDialog.jsx`).
- **Dependencies:** None.
- **Required regression test:** Add component test in `PosVoidFlow.test.jsx` verifying state resets when reopening for a second invoice.

### `UI-02` — Prettier Formatting Drift (Medium)
- See `frontend-audit.md` (`UI-02`): 58 files fail `npm run format` (`prettier --check`).

### `UI-03` — Main JS Bundle Chunk > 500 kB (Low)
- See `frontend-audit.md` (`UI-03`): `dist/assets/index-*.js` is `1,244.67 kB`.
