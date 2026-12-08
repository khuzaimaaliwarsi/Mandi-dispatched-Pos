import test from 'node:test';
import assert from 'node:assert/strict';
import { allocateFromWarehouseLots, postPosSale, purchaseBardana } from '../src/services/inventoryService.js';

test('allocateFromWarehouseLots skips expired FEFO lots when allowExpired is false', async () => {
    const fakeClient = {
        query: async (sql) => {
            if (sql.includes('FROM public.bardana_items')) {
                return { rows: [{ id: 'itm-1', name: 'Jute Bori', rotation_policy: 'FEFO' }] };
            }
            if (sql.includes('FROM public.stock_lots')) {
                return {
                    rows: [
                        { id: 'lot-exp', original_qty: '10', original_unit_cost: '50.000000', expiry_date: '2026-11-01', remaining_qty: '10' },
                        { id: 'lot-ok', original_qty: '20', original_unit_cost: '60.000000', expiry_date: '2027-01-01', remaining_qty: '20' }
                    ]
                };
            }
            return { rows: [] };
        }
    };

    const picked = await allocateFromWarehouseLots(fakeClient, {
        itemId: 'itm-1',
        qty: 5,
        effectiveDate: '2026-12-05',
        allowExpired: false
    });
    assert.equal(picked.length, 1);
    assert.equal(picked[0].lotId, 'lot-ok');
    assert.equal(picked[0].allocatedCost, '300.00');
});

test('purchaseBardana rejects zero or negative unitCost (no FOC)', async () => {
    const fakeClient = { query: async () => ({ rows: [] }) };
    await assert.rejects(
        () =>
            purchaseBardana(fakeClient, {
                supplierPartyId: 'sup-1',
                itemId: 'itm-1',
                effectiveDate: '2026-12-05',
                quantity: 10,
                unitCost: '0.00',
                actorUserId: 'u-1',
                requestId: 'r-1'
            }),
        /positive unit cost/
    );
});

test('postPosSale rejects walk-in partial payment', async () => {
    const fakeClient = {
        query: async (sql) => {
            if (sql.includes('stock_locations')) return { rows: [{ id: 'wh-1' }] };
            if (sql.includes('document_sequences')) return { rows: [{ last_number: 0 }] };
            if (sql.includes('INSERT INTO public.business_documents')) return { rows: [{ id: 'doc-1' }] };
            if (sql.includes('INSERT INTO public.posting_events')) return { rows: [{ id: 'evt-1' }] };
            if (sql.includes('FROM public.bardana_items')) return { rows: [{ id: 'itm-1', name: 'Bag', rotation_policy: 'FIFO' }] };
            if (sql.includes('FROM public.stock_lots')) {
                return { rows: [{ id: 'lot-1', original_qty: '20', original_unit_cost: '50.000000', expiry_date: null, remaining_qty: '20' }] };
            }
            return { rows: [] };
        }
    };

    await assert.rejects(
        () =>
            postPosSale(fakeClient, {
                walkIn: true,
                effectiveDate: '2026-12-05',
                lines: [{ itemId: 'itm-1', qty: 10, rate: '80.00' }],
                amountReceived: '500.00',
                actorUserId: 'u-1',
                requestId: 'r-1'
            }),
        /Walk-in customers must pay the full invoice/
    );
});
