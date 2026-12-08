# Batch F16-B — Attachment Storage & Dialog State Fix Report

**Date:** 03 December 2026  
**Scope:** Remediation of `SEC-01` and `UI-01` from the `F15` audit.

---

## 1. Issue-Wise Fixes

| Issue ID | Severity | Fix Applied | Files Changed |
|---|---|---|---|
| `SEC-01` | Medium | Created `attachmentsDb.js` (`mandi_dispatch_attachments_v1` IndexedDB store with non-browser fallback) to store PDF/JPG/PNG/WebP bill blobs outside `localStorage`. Updated `saafiBikri.attachBill` (atomic rollback of IndexedDB blob on storage failure + cleanup of replaced attachment), added `saafiBikri.getBill` (with safe legacy inline-base64 migration), updated `saafiBikri.removeBill`, integrated `attachments` into `workspace.exportBackup`, and cleared IndexedDB in `workspace.resetToEmpty` / `workspace.loadDemo`. Updated `SaafiBikriPage.jsx` to fetch attachment payloads via `saafiBikri.getBill` and expose a `Remove` action. | `frontend/src/services/mock/attachmentsDb.js`, `frontend/src/services/mock/repository.js`, `frontend/src/features/saafi-bikri/SaafiBikriPage.jsx` |
| `UI-01` | Medium | Refactored `VoidSaleDialog` and `TripVoidDialog` into outer `if (!open || !...) return null` wrappers + inner `*Inner` form components keyed by `invoice.invoice` / `trip.id`, resetting dates, accounts, narration, confirmations, and errors on every open/transaction switch. | `frontend/src/features/bardana/VoidSaleDialog.jsx`, `frontend/src/features/saafi-bikri/TripVoidDialog.jsx` |

---

## 2. Verification & Evidence

- **Unit & Component Regression ([F16bFixes.test.jsx](file:///D:/Software/Mandi%20dispateched%20system/frontend/src/tests/F16bFixes.test.jsx)):** `2/2` tests passed (`300ms`), verifying:
  - `SEC-01`: `saafiBill.data` excluded from `localStorage`, retrieved via `saafiBikri.getBill`, included in `exportBackup()`, legacy inline attachment migrated cleanly, invalid SVG rejected, and IndexedDB cleared on `DELETE ALL DATA` reset.
  - `UI-01`: `VoidSaleDialog` and `TripVoidDialog` reset `narration` cleanly when closed and reopened for a different invoice/trip.
- **Playwright E2E ([attachments-and-dialogs.spec.js](file:///D:/Software/Mandi%20dispateched%20system/frontend/e2e/attachments-and-dialogs.spec.js)):** Verified uploading `rd-saafi-bill.png` on `/trips/TRP-00002/saafi-bikri`, confirmed `localStorage` holds metadata only (`hasInlineData === false`), and confirmed attachment download link persists after `page.reload()`.
- **TypeScript exclusion check:** `0` `.ts`/`.tsx` files in `frontend/src` and `frontend/e2e`.
- **ESLint (`npm run lint`):** Exited `0` (`0` errors, `1` pre-existing `DataTable.jsx` React Compiler advisory).
- **Unit & Integration (`npm run test`):** `16/16` test files passed, `64/64` tests passed (including all 25 `formula.md` scenarios, `F16aFixes.test.jsx`, and `QaReconciliation.test.jsx` with `0.00` TB/BS/AR/AP/Stock/P&L diff).
- **Production Build (`npm run build`):** Exited `0` (`3.32s`).
- **Playwright E2E (`npm run test:e2e`):** `14/14` specs passed (`36.3s`, `0` console/page errors).

---

## 3. Remaining Limitations (Out of F16-B Scope)
- Remaining `F15` low/style items (`UI-02` Prettier formatting drift, `FIN-04` `gainQty` stock report column, `UI-03` route code-splitting) and server-side attachment magic-byte verification (`B01`).
