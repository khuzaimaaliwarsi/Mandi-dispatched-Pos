import test from 'node:test';
import assert from 'node:assert/strict';
import { registeredTripRoute, registeredTripsCostTotal } from '../src/domain/registeredTripsPresentation.mjs';

const direct = { id: 'trip1', from: 'Multan', to: 'Karachi', totals: { tripCost: '10000.00' } };
const source = { id: 'trip2', from: 'Multan', to: 'Karachi', totals: { tripCost: '11000.00' } };
const truck1 = { id: 'trip3', from: 'Karachi', to: 'Karachi', totals: { tripCost: '4400.00' },
  storeDispatch: { sourceTripId: 'trip2', storeName: 'Mashallah Super Store', allocatedMaterialCost: '4000.00', allocatedOverheadCost: '400.00' } };
const truck2 = { id: 'trip4', from: 'Karachi', to: 'Lahore', totals: { tripCost: '5500.00' },
  storeDispatch: { sourceTripId: 'trip2', storeName: 'Mashallah Super Store', allocatedMaterialCost: '5000.00', allocatedOverheadCost: '500.00' } };

test('all four listed Trips show 21000, not 30900 (no reallocated double count)', () => {
  assert.equal(registeredTripsCostTotal([direct, source, truck1, truck2]), '21000.00');
});
test('trucks-only filter retains allocated truck cost', () => {
  assert.equal(registeredTripsCostTotal([truck1, truck2]), '9900.00');
});
test('source-only and mixed filter totals stay meaningful', () => {
  assert.equal(registeredTripsCostTotal([source]), '11000.00');
  assert.equal(registeredTripsCostTotal([source, truck1]), '11000.00');
  assert.equal(registeredTripsCostTotal([direct, truck2]), '15500.00');
});
test('future truck expenses are added without double-counting allocated purchase', () => {
  assert.equal(registeredTripsCostTotal([source, { ...truck1, totals: { tripCost: '4500.50' } }]), '11100.50');
});
test('cents remain exact for fractional money and zero values', () => {
  assert.equal(registeredTripsCostTotal([{ id: 'a', totals: { tripCost: '0.01' } }, { id: 'b', totals: { tripCost: '0.02' } }]), '0.03');
  assert.equal(registeredTripsCostTotal([]), '0.00');
});
test('store child route displays store name and departure location, not ambiguous city only', () => {
  assert.equal(registeredTripRoute(truck1), 'Mashallah Super Store (Karachi) → Karachi');
  assert.equal(registeredTripRoute(truck2), 'Mashallah Super Store (Karachi) → Lahore');
  assert.equal(registeredTripRoute(direct), 'Multan → Karachi');
  assert.equal(registeredTripRoute(source), 'Multan → Karachi');
});
