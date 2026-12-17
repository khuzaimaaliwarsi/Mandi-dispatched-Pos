import test from 'node:test';
import assert from 'node:assert/strict';
import { getTripListLoad } from '../src/domain/tripListLoad.mjs';

const registered_load = { quantity: '200', unitName: 'Jali 60 KG' };
const dispatch_load = { quantity: '195', unitName: 'Jali 60 KG' };
const snapshots = { registered_load, dispatch_load };
test('dispatched, arrived and closed use actual dispatch snapshot', () => {
    for (const status of ['Dispatched', 'Arrived', 'Closed']) {
        const load = getTripListLoad({ status, ...snapshots });
        assert.equal(load.text, '195 Jali');
    }
});
test('held and open trips never display registered load as actual cargo', () => {
    for (const status of ['At Store', 'Open']) {
        const load = getTripListLoad({ status, ...snapshots });
        assert.equal(load, null);
    }
});
test('historical trips without dispatch snapshot do not invent actual load', () => {
    assert.equal(getTripListLoad({ status: 'Dispatched', registered_load, goods: [{ weight_kg: '12000' }] }), null);
    assert.equal(getTripListLoad({ status: 'At Store' }), null);
    assert.equal(getTripListLoad({ status: 'Cancelled', ...snapshots }), null);
});
test('fractional quantity displays two decimals without changing original precision', () => {
    const load = getTripListLoad({ status: 'Dispatched', dispatch_load: { quantity: '166.666667', unitName: 'Jali 60 KG' } });
    assert.equal(load.text, '166.67 Jali');
    assert.equal(load.exactQuantity, '166.666667');
});
test('KG snapshot is shown as KG, not converted to bags', () => {
    assert.equal(getTripListLoad({ status: 'Dispatched', dispatch_load: { quantity: '10000', unitName: 'KG' } }).text, '10000 KG');
});
test('invalid snapshot is not displayed', () => {
    for (const quantity of ['0', '-1', 'NaN', '']) assert.equal(getTripListLoad({ status: 'Dispatched', dispatch_load: { quantity, unitName: 'Jali' } }), null);
    assert.equal(getTripListLoad({ status: 'Dispatched', dispatch_load: { quantity: '2', unitName: '' } }), null);
});

test('bag and bori labels show count without repeating the weight', () => {
    for (const [quantity, unitName, expected] of [
        ['171.43', '70 KG Bag', '171.43 Bags'],
        ['10', '60 KG Bag', '10 Bags'],
        ['1', '60 KG Bag', '1 Bag'],
        ['150', 'Bori 100 KG', '150 Bori'],
        ['200', 'Jali 60 KG (60 KG)', '200 Jali'],
        ['10', 'Custom Container', '10 Custom Container'],
    ]) {
        const load = getTripListLoad({ status: 'Dispatched', dispatch_load: { quantity, unitName } });
        assert.equal(load.text, expected);
        assert.equal(load.unitName, unitName);
    }
});
