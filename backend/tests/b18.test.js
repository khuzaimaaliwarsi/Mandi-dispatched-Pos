import test from 'node:test';
import assert from 'node:assert/strict';
import { previewSettlement } from '../src/services/settlementService.js';
import { closeTrip } from '../src/services/tripService.js';

test('previewSettlement allocates OLDEST_FIRST and rejects overpayment', async () => {
    const fakePool = {
        query: async () => ({
            rows: [
                { id: 'ob-1', display_code: 'TRP-00001-S1', due_amount: '60000.00' },
                { id: 'ob-2', display_code: 'TRP-00001-S2', due_amount: '50000.00' }
            ]
        })
    };

    const preview = await previewSettlement(fakePool, {
        partyId: 'rd-1',
        direction: 'RECEIPT',
        mode: 'OLDEST_FIRST',
        amount: '80000.00'
    });
    assert.equal(preview.allocations.length, 2);
    assert.equal(preview.allocations[0].amount, '60000.00');
    assert.equal(preview.allocations[0].dueAfter, '0.00');
    assert.equal(preview.allocations[1].amount, '20000.00');
    assert.equal(preview.allocations[1].dueAfter, '30000.00');

    await assert.rejects(
        () =>
            previewSettlement(fakePool, {
                partyId: 'rd-1',
                direction: 'RECEIPT',
                mode: 'OLDEST_FIRST',
                amount: '120000.00'
            }),
        /exceeds total open due/
    );
});

test('closeTrip blocks closure when pending Bardana remains unreconciled', async () => {
    const fakeClient = {
        query: async (sql) => {
            if (sql.includes('FROM public.trips')) {
                return { rows: [{ document_id: 'trp-1', status: 'Arrived' }] };
            }
            if (sql.includes('FROM public.rd_sale_updates')) {
                return { rows: [{ total_sales: '100000.00', cnt: 1 }] };
            }
            if (sql.includes('FROM public.trip_stock_issues')) {
                return { rows: [{ issued: '50', reconciled: '30' }] };
            }
            return { rows: [] };
        }
    };

    await assert.rejects(
        () => closeTrip(fakeClient, { tripId: 'trp-1', effectiveDate: '2026-12-05', actorUserId: 'u-1', requestId: 'r-1' }),
        /Reconcile all pending Bardana/
    );
});
