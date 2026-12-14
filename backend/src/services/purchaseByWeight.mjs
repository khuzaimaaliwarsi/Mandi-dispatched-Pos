// Exact decimal arithmetic for weight-based purchases. No intermediate unit rounding.
// The displayed unit count is informational, never an input to the money formula.
function decimal(value, name, allowZero = false) {
    const raw = typeof value === 'string' ? value.trim() : String(value ?? '');
    if (raw.length > 50 || !/^\d+(?:\.\d+)?$/.test(raw)) {
        throw new RangeError(`${name} must be a valid non-negative decimal`);
    }
    const [whole, fraction = ''] = raw.split('.');
    const n = BigInt(whole + fraction);
    if (!allowZero && n === 0n) throw new RangeError(`${name} must be positive`);
    return { n, d: 10n ** BigInt(fraction.length) };
}

function fixedRatio(n, d, places) {
    const scale = 10n ** BigInt(places);
    const scaled = n * scale;
    // All inputs are nonnegative; round half up only at the output precision.
    const rounded = scaled / d + ((scaled % d) * 2n >= d ? 1n : 0n);
    const digits = rounded.toString().padStart(places + 1, '0');
    return `${digits.slice(0, -places)}.${digits.slice(-places)}`;
}

export function calculatePurchaseByWeight({ weightKg, kgPerUnit, ratePerUnit, brokerageRatePerKg = '0' }) {
    const weight = decimal(weightKg, 'Weight');
    const factor = decimal(kgPerUnit, 'KG per unit');
    const rate = decimal(ratePerUnit, 'Unit rate', true);
    const broker = decimal(brokerageRatePerKg, 'Brokerage rate', true);
    const unitN = weight.n * factor.d;
    const unitD = weight.d * factor.n;
    return {
        equivalentUnitsDisplay: fixedRatio(unitN, unitD, 6),
        purchaseAmount: fixedRatio(unitN * rate.n, unitD * rate.d, 2),
        brokerageAmount: fixedRatio(weight.n * broker.n, weight.d * broker.d, 2),
    };
}
