# Mandi Dispatch ERP — Frontend

React.js (JSX) + Vite ERP frontend implementing all approved modules (`Home`, `Business Trips`, `Bardana Management`, `Ledgers`, `Accounts & Finance`, `Expense Management`, `Reports`, `Settings`, and canonical A4 / 80mm thermal `Documents`).

## Architecture & Mock-Free Rules
Per [`../AGENTS.md`](../AGENTS.md) and [`../Mandi_Dispatch_ERP_Foundation/trd.md`](../Mandi_Dispatch_ERP_Foundation/trd.md):
- Production builds contain **zero mock/demo seed datasets** and boot into a completely empty workspace (`0` transactions, `0` balances, empty tables/charts).
- Automated unit and E2E test fixtures are isolated exclusively inside `src/tests/fixtures/` and `e2e/helpers/`.
- On backend integration (`B01`/`I01`), all business persistence moves exclusively to PostgreSQL via Express REST APIs, leaving zero persistent business data in browser storage.

## Commands
- `npm run dev` — start Vite dev server
- `npm run lint` — ESLint check
- `npm run format` — Prettier formatting check
- `npm run test` — Vitest unit, formula regression & financial reconciliation suite
- `npm run build` — production bundle build (`dist/`)
- `npm run test:e2e` — Playwright end-to-end suite
