# B19 — Combined Bardana Inventory, FIFO/FEFO, POS & Returns

**Report Date:** 2026-12-05  
**Project:** Mandi Dispatch ERP (`D:\Software\Mandi dispateched system`)  
**Batch:** `B19`

---

## 1. Implemented Endpoints & Inventory Rules

- **Bardana Inventory & FIFO/FEFO Allocator (`inventoryService.js`, `inventoryRoutes.js`):**
  - `GET /api/v1/inventory/items` (derives `available_qty` from `stock_lots - outbound stock_allocations + restores`, zero mutable stock columns).
  - `allocateFromWarehouseLots()`: locks `bardana_items` & `stock_lots` (`FOR UPDATE`), sorts by `FIFO` (`effective_date, posting_seq`) or `FEFO` (`expiry_date`), excludes expired lots when `!allowExpired`, and rejects insufficient stock.
  - `POST /api/v1/inventory/purchases` (`BPUR`): enforces `unitCost > 0` (no FOC), creates `stock_lots`, `stock_movements('PURCHASE')`, `AP` obligation (`DR STOCK / CR AP`), and optional immediate `PAYMENT` settlement (`full` / `partial` / `unpaid`).
  - `POST /api/v1/inventory/sales` (`BINV`): enforces `walkIn => amountReceived == invoiceNet`, allocates FIFO/FEFO (`allowExpired: false`), creates `sales_invoices`, `sales_lines`, `stock_movements('SALE')`, `AR` obligation (`DR AR / CR INVREV` + `DR INVCOGS / CR STOCK`), and optional immediate `RECEIPT` settlement.
  - `POST /api/v1/inventory/issues` (`ISS`): transfers warehouse lots to `TRIP_SITE` (`DR SITE / CR STOCK`) for `Close Trip` reconciliation enforcement.

## 2. Files Created & Modified

- **Created:** `backend/src/services/inventoryService.js`, `backend/src/routes/inventoryRoutes.js`, `backend/tests/b19.test.js`, `B19_BARDANA_INVENTORY_POS_RETURNS_REPORT.md`
- **Modified:** `backend/src/app.js` (wired `/api/v1/inventory` behind `authenticate`)
- **Migrations:** None added (`001`–`013` preserved).

## 3. Actual Test Results

- **Backend (`Set-Location 'backend'; npm test`):** **Exit `0` — `19/19` tests passed** (covering `allocateFromWarehouseLots` FEFO expiry skip, `purchaseBardana` positive-cost/no-FOC guard, `postPosSale` walk-in full-pay guard, plus all `B16`–`B18` suites).
- **Frontend Formula Regression (`Set-Location 'frontend'; npx vitest run src/tests/FormulaRegression.test.jsx`):** **Exit `0` — `17/17` tests passed**.

## 4. Blockers & Operator Command

- Live PostgreSQL integration against `mandi_dispatch_erp_test` requires operator-supplied `mandi_dispatch_test_app` credentials in shell:
  ```powershell
  Set-Location "D:\Software\Mandi dispateched system\backend"
  $env:DATABASE_URL = "postgresql://mandi_dispatch_test_app:<TEST_APP_PWD>@localhost:5432/mandi_dispatch_erp_test"
  npm start
  ```

## 5. Readiness

**READY** for **Expenses, Reporting Engine, Attachments & Frontend Integration (`B20+`)**.

**STOPPED AFTER `B19`.**
