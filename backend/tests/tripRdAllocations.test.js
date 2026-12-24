import test from 'node:test';
import assert from 'node:assert/strict';
import { validateRdAllocations } from '../src/services/tripService.js';

const client = { query: async () => ({ rows: [{ name: 'Receiver' }] }) };
const load = { quantity: '10', kgPerUnit: '25' };

test('allocations match the full load in KG', async () => {
    const result = await validateRdAllocations(client, [
        { rdPartyId: 'a', quantityKg: '100' },
        { rdPartyId: 'b', quantityKg: '150' }
    ], load);
    assert.deepEqual(result.map(r => r.quantityKg), ['100', '150']);
});

test('reject duplicate, incomplete and excessive allocations', async () => {
    for (const rows of [
        [{ rdPartyId: 'a', quantityKg: '125' }, { rdPartyId: 'a', quantityKg: '125' }],
        [{ rdPartyId: 'a', quantityKg: '249' }],
        [{ rdPartyId: 'a', quantityKg: '251' }],
        [{ rdPartyId: 'a', quantityKg: '0' }]
    ]) await assert.rejects(() => validateRdAllocations(client, rows, load));
});

test('reject inactive receiver and missing load', async () => {
    const rows = [{ rdPartyId: 'a', quantityKg: '250' }];
    await assert.rejects(() => validateRdAllocations({ query: async () => ({ rows: [] }) }, rows, load));
    await assert.rejects(() => validateRdAllocations(client, rows, null));
});
