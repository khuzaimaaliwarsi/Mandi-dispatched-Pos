import test from 'node:test';
import assert from 'node:assert/strict';
import { confirmStoreBags } from '../src/services/storeBagCountService.js';
import { createStoreDispatch } from '../src/services/storeDispatchService.js';

function countDb(row) {
  const calls = [];
  return { calls, async query(sql, args) {
    calls.push({ sql, args });
    if (sql.includes('SELECT r.id, b.received_bags')) return { rows: row ? [row] : [] };
    return { rows: [] };
  }};
}
test('physical bag count is positive and independent of purchase KG', async () => {
  const db = countDb({ id: 'receipt', received_bags: null, sent_bags: '0' });
  const result = await confirmStoreBags(db, { storeId: 'store', receiptId: 'receipt', bags: 300, actorUserId: 'user' });
  assert.equal(result.receivedBags, 300);
  assert.deepEqual(db.calls.at(-1).args, ['receipt', 300, 'user']);
});
test('reject invalid, missing, duplicate and below-dispatched counts', async () => {
  for (const bags of [0, -1, 1.5, NaN]) {
    await assert.rejects(confirmStoreBags(countDb(null), { bags }));
  }
  for (const row of [null, { received_bags: 10, sent_bags: 0 }, { received_bags: null, sent_bags: 301 }]) {
    const db = countDb(row);
    await assert.rejects(confirmStoreBags(db, { storeId: 'store', receiptId: 'receipt', bags: 300 }));
    assert.ok(!db.calls.some(c => c.sql.includes('INSERT INTO')));
  }
});
test('dispatch rejects unconfirmed or insufficient bags before posting', async () => {
  for (const received_bags of [null, 50]) {
    const db = { async query(sql) {
      return { rows: sql.includes('SELECT r.id, r.store_id, r.received_weight_kg')
        ? [{ id: 'r', received_bags, sent_bags: '0' }] : [] };
    }};
    await assert.rejects(createStoreDispatch(db, { storeId: 's', receiptId: 'r',
      dispatchedDate: '2020-01-01', dispatchedWeightKg: '100', actualLoadedBags: 51,
      truckRegistration: 'T', destinationCity: 'K' }), /bags/i);
  }
});
