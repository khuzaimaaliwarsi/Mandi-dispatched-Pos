# Security, Dependency & Data Integrity Audit (`F15`)

**Date:** 02 December 2026  
**Auditor:** Independent Security & Persistence Reviewer (`F15` — Read-Only Audit)  
**Baseline:** `trd.md` §5, §9, `skills.md` §3, §6

---

## 1. Dependency & Static Sink Scan

- **`npm audit`:** Exited `0` — **0 known vulnerabilities** in `frontend/package-lock.json`.
- **XSS / DOM Sinks:** Zero uses of `dangerouslySetInnerHTML`, `innerHTML`, `eval()`, or `new Function()` in `frontend/src/`.
- **HTML Document Escaping (`lib/documentHtml.js`):** Verified all business/party/narration strings pass through `escapeHtml()`, neutralizing `<script>` injection (`DocumentsFlow.test.jsx`).
- **Spreadsheet Formula Injection (`lib/exports.js`):** Verified `sanitizeSpreadsheetText()` prefixes leading `=`, `+`, `-`, `@`, `\t`, `\r` with `'` (`FormulaRegression.test.jsx`).
- **Logo Upload Guard (`repository.js:419-427`, `SettingsPage.jsx:39-47`):** Rejects SVG/HTML and limits size to 512 KiB; allows only PNG/JPG/WebP.

---

## 2. Confirmed Security & Persistence Risks

### `SEC-01` — Base64 Bill Attachments Stored in `localStorage` Instead of IndexedDB (Medium)
- **Affected module/file:** `frontend/src/services/mock/repository.js:2320-2346` (`saafiBikri.attachBill`).
- **Root cause:** `saafiBill.data` (up to 1 MiB binary -> ~1.33 MiB base64) is serialized directly inside `mandi_dispatch_erp_ws_v1` in `window.localStorage` (`trd.md` §5 specifies IndexedDB or blob storage to avoid `localStorage` quota exhaustion).
- **Reproduction:** Attach 4 separate 1 MiB PDF/image bills across 4 trips in the same browser.
- **Expected vs Actual:** Expected reliable storage without impacting financial state; actual risks `QuotaExceededError` (~5 MiB `localStorage` limit), causing `saveWorkspace()` to fail.
- **Recommended fix:** Store attachment blobs in IndexedDB keyed by attachment ID and retain only metadata (`id`, `name`, `size`, `type`, `date`) inside `localStorage` workspace JSON (with backup export/restore support).
- **Dependencies:** `storage.js`, `SaafiBikriPage.jsx`.
- **Required regression test:** Upload multiple 1 MiB mock attachments and verify `saveWorkspace` succeeds without quota failure.

### `SEC-02` — Missing `idempotencyKey` Deduplication in Mock `settlements.post` (Medium)
- **Affected module/file:** `frontend/src/services/mock/repository.js:2553-2660` (`settlements.post`).
- **Root cause:** `trd.md` §5 and `formula.md` §3.1 require `idempotencyKey` deduplication so retried commands cannot post duplicate vouchers. Currently, duplicate clicks are guarded only at the React UI layer (`disabled={mutation.isPending}`), not in `repository.js`.
- **Reproduction:** Invoke `erpService.settlements.post({ ..., idempotencyKey: 'KEY-1' })` twice concurrently or sequentially for a partial payment.
- **Expected vs Actual:** Expected second call with same key to return the prior voucher without posting a second debit/credit; actual posts two separate vouchers.
- **Recommended fix:** Track recent `idempotencyKeys` in mock state (or enforce in backend `B01` transaction layer) and return cached result on exact replay.
- **Dependencies:** None (critical for `B01` API contract parity).
- **Required regression test:** Add idempotency replay test (`F-21` style) in `PartyLedgersFlow.test.jsx`.

---

## 3. Backend-Dependent Security Limitations (Expected in Frontend Phase)
- **Authentication & RBAC (`prd.md` §2, `trd.md` §9):** Frontend uses simulated `"Demo Operator"` attribution; real HttpOnly/Secure/SameSite session cookies, Argon2id/bcrypt passwords, and server-side RBAC belong to Phase `B01`.
- **File Signature (Magic-Byte) Verification (`trd.md` §9):** Browser checks `file.type` / data URL prefix; server-side magic-byte inspection and private non-public attachment download authorization belong to Phase `B01`.
- **Production `DELETE ALL DATA` Disablement (`prd.md` §12):** Must be disabled or strictly restricted outside isolated testing in production builds (`I01`/`P01`).
