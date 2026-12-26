import { test, expect } from 'vitest';
import { buildStoreStatement } from './storeLedger.mjs';
test('bags and KG run independently and unknown counts remain unknown', () => {
  const rows = [
    { movement_date: '2026-01-02', reference: 'out', in_kg: '0', out_kg: '3300', in_bags: 0, out_bags: 100 },
    { movement_date: '2026-01-01', reference: 'in', in_kg: '10000', out_kg: '0', in_bags: 300, out_bags: 0 },
  ];
  const result = buildStoreStatement(rows);
  expect(result.bagClosing).toBe(200);
  expect(result.closing).toBe('6700.000000');
  expect(buildStoreStatement(rows, { from: '2026-01-02' }).bagOpening).toBe(300);
  rows[1].in_bags = null;
  expect(buildStoreStatement(rows).bagClosing).toBeNull();
});
