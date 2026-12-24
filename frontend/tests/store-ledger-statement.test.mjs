import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStoreStatement, kgUnits, kgString, formatKg } from '../src/domain/storeLedger.mjs';
const movements = [
  { movement_date: '2026-12-23', reference: 'SDP-2', source_trip_code: 'TRP-1', in_kg: '0', out_kg: '125.000000' },
  { movement_date: '2026-12-22', reference: 'SDP-1', source_trip_code: 'TRP-1', in_kg: '0', out_kg: '100.000000' },
  { movement_date: '2026-12-22', reference: 'TRP-1', source_trip_code: 'TRP-1', in_kg: '250.000000', out_kg: '0' }
];
test('stock statement calculates balances in posting order', () => {
  const s = buildStoreStatement(movements);
  assert.deepEqual(s.rows.map(r => r.reference), ['TRP-1','SDP-1','SDP-2']);
  assert.equal(s.closing, '25.000000');
  assert.equal(s.received, '250.000000');
  assert.equal(s.dispatched, '225.000000');
});
test('date range includes opening stock', () => {
  const s = buildStoreStatement(movements, { from: '2026-12-23', to: '2026-12-23' });
  assert.equal(s.opening, '150.000000');
  assert.equal(s.closing, '25.000000');
  assert.equal(s.rows.length, 1);
  assert.equal(s.received, '0.000000');
});
test('six decimal precision and display', () => {
  assert.equal(kgString(kgUnits('0.123456') + kgUnits('0.000001')), '0.123457');
  assert.equal(formatKg('125.000000'), '125 KG');
});
