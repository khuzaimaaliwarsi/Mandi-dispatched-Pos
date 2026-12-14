import test from 'node:test';
import assert from 'node:assert/strict';
import { calculatePurchaseByWeight } from '../src/services/purchaseByWeight.mjs';

const calc = (weightKg, kgPerUnit, ratePerUnit, brokerageRatePerKg = '0') =>
    calculatePurchaseByWeight({ weightKg, kgPerUnit, ratePerUnit, brokerageRatePerKg });

test('12000 KG at 1000 per 60 KG', () => {
    assert.equal(calc('12000', '60', '1000').purchaseAmount, '200000.00');
    assert.equal(calc('12000', '60', '1000').equivalentUnitsDisplay, '200.000000');
});
test('12000 KG at 100 per 70 KG, with exact weight-based brokerage', () => {
    assert.deepEqual(calc('12000', '70', '100', '2'), {
        equivalentUnitsDisplay: '171.428571', purchaseAmount: '17142.86', brokerageAmount: '24000.00'
    });
});
test('KG pricing uses factor one', () => assert.equal(calc('12000', '1', '20').purchaseAmount, '240000.00'));
test('decimal weights, factors, rates and half-up money rounding', () => {
    assert.equal(calc('12.5', '2.5', '1.001').purchaseAmount, '5.01');
    assert.equal(calc('1', '8', '0.04').purchaseAmount, '0.01');
    assert.equal(calc('1', '8', '0.0399').purchaseAmount, '0.00');
});
test('rounded display quantity must not drive purchase calculation', () => {
    const result = calc('1', '3', '100000');
    assert.equal(result.equivalentUnitsDisplay, '0.333333');
    assert.equal(result.purchaseAmount, '33333.33');
});
test('zero unit rate is allowed', () => assert.equal(calc('1', '60', '0').purchaseAmount, '0.00'));
test('reject invalid inputs', () => {
    for (const [w, f, r] of [['0','60','100'], ['1','0','100'], ['-1','60','100'], ['1','60','-1'], ['NaN','60','100'], ['1','Infinity','100'], ['1','60','']]) {
        assert.throws(() => calc(w, f, r), RangeError);
    }
});
