import test from 'node:test';
import assert from 'node:assert/strict';
import { recordStoreReceiptsForTrip, listStoreReceivedLots } from '../src/services/commodityStoreService.js';

const TRIP_ID = '00000000-0000-4000-8000-000000000003';
const USER_ID = '00000000-0000-4000-8000-000000000002';
const STORE_ID = '00000000-0000-4000-8000-000000000001';

test('At Store receipt is idempotent per original purchase line and never posts finance again', async () => {
    const sqlCalls = [];
    let first = true;
    const db = { async query(sql, args) {
        sqlCalls.push({ sql, args });
        assert.match(sql, /ON CONFLICT \(purchase_line_id\) DO NOTHING/);
        assert.match(sql, /t\.status = 'At Store'/);
        assert.match(sql, /e\.event_kind = 'TRIP_PURCHASE_LINE'/);
        return { rows: first ? [{ id: 'receipt-one' }] : [] };
    } };
    const a = await recordStoreReceiptsForTrip(db, { tripId: TRIP_ID, actorUserId: USER_ID });
    first = false;
    const b = await recordStoreReceiptsForTrip(db, { tripId: TRIP_ID, actorUserId: USER_ID });
    assert.equal(a.length, 1);
    assert.equal(b.length, 0);
    assert.deepEqual(sqlCalls.map(q => q.args), [[TRIP_ID, USER_ID], [TRIP_ID, USER_ID]]);
    assert.ok(sqlCalls.every(q => !/INSERT INTO public\.(?:obligations|vouchers|journal_entries)/i.test(q.sql)));
});

test('received lots preserve their original purchase and trip reference', async () => {
    const calls = [];
    const db = { async query(sql, args) {
        calls.push({ sql, args });
        return calls.length === 1 ? { rows: [{ id: STORE_ID }] } : { rows: [{ receipt_id: 'receipt-one', received_weight_kg: '500.000000' }] };
    } };
    const result = await listStoreReceivedLots(db, STORE_ID);
    assert.equal(result.length, 1);
    assert.match(calls[1].sql, /l\.document_id AS purchase_line_id/);
    assert.match(calls[1].sql, /l\.lot_number/);
    assert.deepEqual(calls.map(q => q.args), [[STORE_ID], [STORE_ID]]);
});
