import { calculatePurchaseByWeight } from './purchaseByWeight.mjs';

// Match PostgreSQL numeric(18,6) inputs; never silently round incoming weight/rate.
function decimal6(value, label, allowZero = false) {
    const raw = String(value ?? '').trim();
    if (!/^\d{1,12}(?:\.\d{1,6})?$/.test(raw) || (!allowZero && Number(raw) === 0)) {
        throw new RangeError(`${label} must be ${allowZero ? 'nonnegative' : 'positive'} with at most 12 integer and 6 decimal digits`);
    }
    return raw;
}

export function resolveTripPurchaseInput(line, kgPerUnit) {
    if (line.inputWeightKg === undefined) {
        if (line.entryQty === undefined) throw new RangeError('Enter purchase weight or unit quantity');
        // Existing API clients keep their original unit-count contract.
        return { entryQty: line.entryQty, entryRate: line.entryRate, inputWeightKg: null, expectedAmount: null };
    }
    if (line.entryQty !== undefined) throw new RangeError('Send either inputWeightKg or entryQty, not both');
    const weight = decimal6(line.inputWeightKg, 'Purchased KG');
    const factor = decimal6(kgPerUnit, 'KG per unit');
    const rate = decimal6(line.entryRate, 'Unit rate', true);
    const result = calculatePurchaseByWeight({ weightKg: weight, kgPerUnit: factor, ratePerUnit: rate });
    decimal6(result.equivalentUnitsDisplay, 'Equivalent quantity');
    if (!/^\d{1,16}\.\d{2}$/.test(result.purchaseAmount)) throw new RangeError('Purchase amount exceeds supported range');
    return { entryQty: result.equivalentUnitsDisplay, entryRate: rate, inputWeightKg: weight, expectedAmount: result.purchaseAmount };
}
