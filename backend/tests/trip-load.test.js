import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveTripLoad } from '../src/services/tripLoad.js';
const unitId = '32e3fa72-b188-4306-abba-5aec0cb6821d';
const db = { query: async (sql, args) => {
    assert.match(sql, /active=TRUE/);
    assert.match(sql, /unit_kind IN/);
    assert.deepEqual(args, [unitId]);
    return { rows: [{ id: unitId, name: 'Jali 60 KG', kg_per_unit: '60.000000' }] };
} };
test('trip load keeps selected unit and quantity as an independent snapshot', async () => {
    assert.deepEqual(await resolveTripLoad(db, { unitId, quantity: '666' }), {
        unitId, unitName: 'Jali 60 KG', kgPerUnit: '60.000000', quantity: '666'
    });
    assert.equal((await resolveTripLoad(db, { unitId, quantity: '1.25' })).quantity, '1.25');
    assert.equal(await resolveTripLoad(db, undefined), null);
});
test('trip load rejects missing, invalid, zero, negative or unavailable units and quantities', async () => {
    for (const quantity of ['', '0', '-1', 'abc', '1e2', '0.0000001', '1000000000000']) {
        await assert.rejects(resolveTripLoad(db, { unitId, quantity }), { code: 'VALIDATION_ERROR' });
    }
    await assert.rejects(resolveTripLoad(db, { quantity: 5 }), { code: 'VALIDATION_ERROR' });
    await assert.rejects(resolveTripLoad({ query: async () => ({ rows: [] }) }, { unitId, quantity: 5 }), { code: 'VALIDATION_ERROR' });
});
