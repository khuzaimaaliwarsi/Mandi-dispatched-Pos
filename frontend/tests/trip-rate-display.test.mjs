import test from 'node:test';
import assert from 'node:assert/strict';
import { formatPostedRate, compactPurchaseDecimal, resolveWeightPreview } from '../src/domain/purchaseByWeight.mjs';

test('posted currency rates always display two decimal places', () => {
    for (const [raw, display] of [['2.000000', '2.00'], ['100.000000', '100.00'], ['0', '0.00'], ['2.500000', '2.50'], ['2.345000', '2.35']]) {
        assert.equal(formatPostedRate(raw), display);
    }
});
test('display formatting does not change precise input or financial results', () => {
    const line = { inputWeightKg: '12000.000000', kgPerUnit: '70', entryRate: '100.000000', brokerageRatePerKg: '2.345678' };
    const before = {...line};
    assert.equal(formatPostedRate(line.brokerageRatePerKg), '2.35');
    assert.equal(compactPurchaseDecimal(line.inputWeightKg), '12000');
    assert.equal(resolveWeightPreview(line).brokerageAmount, '28148.14');
    assert.equal(resolveWeightPreview(line).purchaseAmount, '17142.86');
    assert.deepEqual(line, before);
});
