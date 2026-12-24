import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureCommodityStore } from '../src/services/commodityStoreService.js';

const STORE_ID = '00000000-0000-4000-8000-000000000001';
const USER_ID = '00000000-0000-4000-8000-000000000002';

function dbRecorder({ conflict = false } = {}) {
    const queries = [];
    return {
        queries,
        async query(sql, values) {
            queries.push({ sql, values });
            if (sql.includes('INSERT INTO public.commodity_stores')) {
                return { rows: conflict ? [] : [{ id: STORE_ID, name: values[0], location: values[1] }] };
            }
            if (sql.includes('SELECT id, name, location FROM public.commodity_stores')) {
                return { rows: [{ id: STORE_ID, name: 'Store A', location: 'Lahore' }] };
            }
            return { rows: [{ id: 'audit-id' }] };
        },
    };
}

test('At Store trip auto-registers store with trim, attribution, and no finance changes', async () => {
    const client = dbRecorder();
    const store = await ensureCommodityStore(client, { name: ' Store A ', location: ' Lahore ', actorUserId: USER_ID, requestId: 'req1' });
    assert.equal(store.id, STORE_ID);
    assert.deepEqual(client.queries[0].values, ['Store A', 'Lahore', USER_ID]);
    assert.equal(client.queries.length, 2); // insert and audit
    assert.equal(client.queries[1].values[1], 'AUTO_REGISTER_COMMODITY_STORE');
    assert.ok(client.queries.every(({ sql }) => !/obligations|journals|vouchers/i.test(sql)));
});

test('At Store auto-registration reuses a matching store and never touches finance', async () => {
    const client = dbRecorder({ conflict: true });
    const store = await ensureCommodityStore(client, { name: ' Store A ', location: ' Lahore ', actorUserId: USER_ID });
    assert.equal(store.id, STORE_ID);
    assert.equal(client.queries.length, 2);
    assert.ok(client.queries.every(({ sql }) => !/obligations|journals|vouchers/i.test(sql)));
});
