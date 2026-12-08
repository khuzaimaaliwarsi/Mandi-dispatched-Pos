import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createInventoryRouter } from '../src/routes/inventoryRoutes.js';
import { createFinanceRouter } from '../src/routes/financeRoutes.js';
import { createReportRouter } from '../src/routes/reportRoutes.js';

function createTestApp() {
    const app = express();
    app.use(express.json());
    const dummyPool = { query: async () => ({ rows: [] }) };
    app.use('/api/v1/inventory', createInventoryRouter({ dbPool: dummyPool }));
    app.use('/api/v1/finance', createFinanceRouter({ dbPool: dummyPool }));
    app.use('/api/v1/reports', createReportRouter({ dbPool: dummyPool }));
    return app;
}

test('routes return HTTP 400 for invalid asOfDate or date range parameters', async () => {
    const app = createTestApp();
    const server = await new Promise((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    try {
        for (const path of [
            '/api/v1/inventory/items?asOfDate=%5Bobject+Object%5D',
            '/api/v1/finance/cash-bank?asOfDate=invalid-date',
            '/api/v1/finance/trial-balance?asOfDate=%5Bobject+Object%5D',
            '/api/v1/reports/dashboard?asOfDate=2026-13',
            '/api/v1/reports/trial-balance?asOfDate=bad',
            '/api/v1/reports/general-ledger?from=bad&to=2026-12-05',
        ]) {
            const res = await fetch(`${base}${path}`);
            assert.equal(res.status, 400, `Expected 400 for ${path}, got ${res.status}`);
            const body = await res.json();
            assert.equal(body.error?.code, 'VALIDATION_ERROR');
        }
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});
