import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveTripPurchaseInput } from '../src/services/tripPurchaseInput.mjs';
const weight = (inputWeightKg, entryRate, factor = '70') => resolveTripPurchaseInput({ inputWeightKg, entryRate }, factor);
test('weight input uses server unit factor and exact amount, not rounded count', () => {
    assert.deepEqual(weight('12000', '100'), {entryQty:'171.428571', entryRate:'100', inputWeightKg:'12000', expectedAmount:'17142.86'});
    assert.equal(weight('1', '100000', '3').expectedAmount, '33333.33');
    assert.equal(weight('12000', '1000', '60').expectedAmount, '200000.00');
});
test('legacy unit-count inputs remain unchanged', () => {
    assert.deepEqual(resolveTripPurchaseInput({entryQty:'200',entryRate:'1000'}, '60'), {entryQty:'200',entryRate:'1000',inputWeightKg:null,expectedAmount:null});
});
test('reject conflicting or missing quantity inputs', () => {
    assert.throws(() => resolveTripPurchaseInput({entryQty:'200',inputWeightKg:'12000',entryRate:'100'}, '70'), RangeError);
    assert.throws(() => resolveTripPurchaseInput({entryRate:'100'}, '70'), RangeError);
});
test('reject invalid or overprecision values before PostgreSQL rounds them', () => {
    for (const w of [null, '', '0', '-1', '1e3', '0.0000001', '1000000000000']) assert.throws(() => weight(w,'100'), RangeError);
    for (const r of [null, '', '-1', '1.0000001', '1000000000000']) assert.throws(() => weight('12000',r), RangeError);
    assert.throws(() => weight('1','100','0'), RangeError);
    assert.throws(() => weight('0.000001','100','1000000'), RangeError);
    assert.throws(() => weight('999999999999','999999999999','1'), RangeError);
});
test('zero pricing and half-up money rounding', () => {
    assert.equal(weight('1','0','60').expectedAmount,'0.00');
    assert.equal(weight('1','0.04','8').expectedAmount,'0.01');
    assert.equal(weight('1','0.0399','8').expectedAmount,'0.00');
});
