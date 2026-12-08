import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { hashPassword, verifyPassword } from '../src/services/authService.js';
import { createParty } from '../src/services/partyService.js';
import { createCashBankAccount, getTrialBalance } from '../src/services/financeService.js';
import { readBalanceSheet, readOperatingPL, readInventoryItems, readLots, readPurchases, readSales, readIssues, readMovements, readStockReport, readTripReport, readDailyRegister, readRefunds, readDashboard } from '../src/services/readModels.js';
import { addOpeningStock } from '../src/services/inventoryService.js';

const TEST_URL = process.env.TEST_DATABASE_URL;

test('Live PostgreSQL integration on mandi_dispatch_erp_test (self-contained rollback)', { skip: !TEST_URL }, async () => {
    const testPool = new pg.Pool({ connectionString: TEST_URL });
    const client = await testPool.connect();
    try {
        const dbCheck = await client.query('SELECT current_database() AS db, current_user AS role');
        assert.equal(dbCheck.rows[0].db, 'mandi_dispatch_erp_test');
        assert.equal(dbCheck.rows[0].role, 'mandi_dispatch_test_app');

        await client.query('BEGIN');

        // 1. Self-contained test-only admin fixture with valid Argon2id hash
        const adminHash = await hashPassword('TestAdminPass#2026');
        let adminRes = await client.query('SELECT id, password_hash FROM public.users LIMIT 1');
        let actorUserId;
        if (adminRes.rows.length === 0) {
            const ins = await client.query(
                `INSERT INTO public.users (username, display_name, password_hash)
                 VALUES ('test_admin_fixture', 'Test Admin', $1)
                 RETURNING id`,
                [adminHash]
            );
            actorUserId = ins.rows[0].id;
            assert.equal(await verifyPassword(adminHash, 'TestAdminPass#2026'), true);
        } else {
            actorUserId = adminRes.rows[0].id;
        }

        // 2. Runtime permissions check: restricted role cannot UPDATE/DELETE posting_events
        await client.query('SAVEPOINT sp_perm_check');
        try {
            await client.query("UPDATE public.posting_events SET event_kind = 'TAMPERED' WHERE false");
            assert.fail('Expected permission or immutability rejection on posting_events');
        } catch (err) {
            if (err.code !== '42501' && err.code !== '23514') {
                throw err;
            }
            await client.query('ROLLBACK TO SAVEPOINT sp_perm_check');
        } finally {
            await client.query('RELEASE SAVEPOINT sp_perm_check');
        }

        // 3. Party + Cash/Bank Opening + Bardana Opening Stock
        const party = await createParty(client, {
            name: 'Live Test Supplier',
            phone: '0300-0000001',
            ledgerRole: 'Supplier',
            actorUserId,
            requestId: 'live-1'
        });
        assert.ok(party.id);

        const cb = await createCashBankAccount(client, {
            kind: 'CASH',
            name: 'Live Test Till',
            openingDate: '2026-12-05',
            openingBalance: '10000.00',
            actorUserId,
            requestId: 'live-2'
        });
        assert.equal(cb.balance, '10000.00');

        const unitRes = await client.query("SELECT id FROM public.units WHERE code = 'UNIT-PIECE' LIMIT 1");
        const itemRes = await client.query(
            `INSERT INTO public.bardana_items (name, capacity_kg, unit_id, rotation_policy, current_purchase_cost, retail_price, wholesale_price)
             VALUES ('Live Test Bag', 50, $1, 'FIFO', 50.00, 80.00, 75.00)
             RETURNING id`,
            [unitRes.rows[0].id]
        );
        const ost = await addOpeningStock(client, {
            itemId: itemRes.rows[0].id,
            effectiveDate: '2026-12-05',
            quantity: 100,
            unitCost: '50.00',
            actorUserId,
            requestId: 'live-3'
        });
        assert.equal(ost.value, '5000.00');

        // 4. Deferred constraints & Trial Balance reconciliation
        await client.query('SET CONSTRAINTS ALL IMMEDIATE');
        const tb = await getTrialBalance(client, { asOfDate: '2026-12-05' });
        assert.equal(tb.balanced, true);
        assert.equal(tb.difference, '0.00');

        // Regression for the actual read models that failed in browser QA.
        let queue = Promise.resolve();
        const reader = { query: (...args) => { const next = queue.then(() => client.query(...args)); queue = next.catch(() => {}); return next; } };
        const asOfDate = '2026-12-05';
        const filters = { from: asOfDate, to: asOfDate };
        const bs = await readBalanceSheet(reader, { asOfDate });
        assert.equal(bs.balanced, true);
        const lots = await readLots(reader, { asOfDate, itemId: itemRes.rows[0].id });
        assert.equal(lots.length, 1);
        assert.equal(lots[0].qty, 100);
        const inventory = await readInventoryItems(reader, { asOfDate });
        const stocked = inventory.find(x => x.id === itemRes.rows[0].id);
        assert.equal(Number(stocked.available_qty), 100);
        assert.equal(stocked.warehouseValue, '5000.00');
        const stock = await readStockReport(reader, { ...filters, itemId: itemRes.rows[0].id });
        assert.equal(Number(stock.rows[0].availableQty), 100);
        assert.equal(Number(stock.rows[0].stockValue), 5000);
        const movements = await readMovements(reader, { ...filters, itemId: itemRes.rows[0].id });
        assert.ok(movements.some(x => x.kind === 'OPENING' && x.qty === 100));
        for (const fn of [readPurchases, readSales, readIssues]) assert.ok(Array.isArray(await fn(reader, filters)));
        for (const fn of [readTripReport, readDailyRegister, readRefunds]) { const result = await fn(reader, filters); assert.ok(Array.isArray(result.rows)); assert.ok(result.totals); }
        assert.ok(Array.isArray((await readOperatingPL(reader, filters)).operatingRevenue));
        assert.ok(Array.isArray((await readDashboard(reader, { asOfDate })).metrics.trend6Months));
        console.log('RECOVERY_READ_MODELS_VERIFIED');
        await client.query('ROLLBACK');
    } catch (err) {
        try {
            await client.query('ROLLBACK');
        } catch {
            // ignore rollback error
        }
        throw err;
    } finally {
        client.release();
        await testPool.end();
    }
});
