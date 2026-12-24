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

// Match the backend's numeric(18,6) input and numeric(18,2) output limits.
export function hasWeightInput(line) {
    return line.inputWeightKg !== undefined && line.inputWeightKg !== null;
}
export function validPurchaseDecimal(value, allowZero = false) {
    const raw = String(value ?? '').trim();
    return /^\d{1,12}(?:\.\d{1,6})?$/.test(raw) && (allowZero || Number(raw) > 0);
}
export function resolveWeightPreview(line) {
    if (!validPurchaseDecimal(line.inputWeightKg) || !validPurchaseDecimal(line.kgPerUnit) || !validPurchaseDecimal(line.entryRate, true)) {
        throw new RangeError('Enter positive purchased KG and a valid unit rate (up to 6 decimal places).');
    }
    const broker = line.brokerageRatePerKg || '0';
    if (!validPurchaseDecimal(broker, true)) throw new RangeError('Invalid brokerage rate per KG.');
    const result = calculatePurchaseByWeight({weightKg:line.inputWeightKg, kgPerUnit:line.kgPerUnit, ratePerUnit:line.entryRate, brokerageRatePerKg:broker});
    if (!validPurchaseDecimal(result.equivalentUnitsDisplay) || !/^\d{1,16}\.\d{2}$/.test(result.purchaseAmount) || !/^\d{1,16}\.\d{2}$/.test(result.brokerageAmount)) {
        throw new RangeError('Purchase quantity or amount exceeds supported range.');
    }
    return result;
}

// Compact posted values only; keep editable input text and stored decimals untouched.
export function compactPurchaseDecimal(value) {
    const text = String(value ?? '');
    return /^\d+\.\d+$/.test(text) ? text.replace(/0+$/, '').replace(/\.$/, '') : text;
}

// Monetary rate display only. Stored rates and calculation inputs retain full precision.
export function formatPostedRate(value) {
    if (!validPurchaseDecimal(value, true)) return compactPurchaseDecimal(value);
    const { n, d } = decimal(value, 'Rate', true);
    return fixedRatio(n, d, 2);
}

// Display only. Keep very small nonzero quantities visible instead of displaying zero.
export function formatOperationalQuantity(value) {
    if (!validPurchaseDecimal(value)) return compactPurchaseDecimal(value);
    const { n, d } = decimal(value, 'Quantity');
    const rounded = fixedRatio(n, d, 2);
    return rounded === '0.00' ? compactPurchaseDecimal(value) : compactPurchaseDecimal(rounded);
}

// New trips: a common pricing unit is suggested from all goods. Mixed units use KG.
// The exact sum of input KG drives this suggestion; rounded display counts never do.
// Operational load has a six-decimal storage limit and is not financial purchase weight.
export function suggestTripLoad(goods, units) {
    if (!goods?.length || !units?.length) return null;
    const active = units.filter(u => u.active !== false && validPurchaseDecimal(u.kgPerUnit));
    let totalMicros = 0n;
    const selected = [];
    for (const line of goods) {
        if (!validPurchaseDecimal(line.inputWeightKg) || !validPurchaseDecimal(line.kgPerUnit)) return null;
        const matching = active.filter(u => u.name === line.entryUnit);
        if (matching.length !== 1) return null;
        const unit = matching[0];
        const master = decimal(unit.kgPerUnit, 'Unit factor');
        const snapshot = decimal(line.kgPerUnit, 'Line factor');
        if (master.n * snapshot.d !== snapshot.n * master.d) return null;
        const weight = decimal(line.inputWeightKg, 'Weight');
        totalMicros += weight.n * 1000000n / weight.d;
        selected.push(unit);
    }
    const unit = selected.every(u => u.id === selected[0].id) ? selected[0]
        : active.find(u => u.name === 'KG' && Number(u.kgPerUnit) === 1);
    if (!unit?.id) return null;
    const factor = decimal(unit.kgPerUnit, 'Unit factor');
    const factorMicros = factor.n * 1000000n / factor.d;
    const quantity = compactPurchaseDecimal(fixedRatio(totalMicros, factorMicros, 6));
    return validPurchaseDecimal(quantity) ? { unitId: unit.id, quantity } : null;
}


// At Store / Holding registration is a receipt of the purchased goods, not an
// independent truck load. Derive its display unit and quantity from every
// Step 01 purchase line (Bags AND Weight modes), without changing purchase money.
// Different purchase units are combined as KG; invalid/incomplete purchases
// never produce a misleading partial receipt.
export function suggestStoreReceiptLoad(goods, units) {
    if (!goods?.length || !units?.length) return null;
    const active = units.filter(u => u.active !== false && u.id && validPurchaseDecimal(u.kgPerUnit));
    const selected = [];
    let totalWeightMicros = 0n;
    for (const line of goods) {
        const rawQty = hasWeightInput(line) ? line.inputWeightKg : line.entryQty;
        if (!validPurchaseDecimal(rawQty) || !validPurchaseDecimal(line.kgPerUnit)) return null;
        const matches = active.filter(u => u.name === line.entryUnit);
        if (matches.length !== 1) return null;
        const master = decimal(matches[0].kgPerUnit, 'Unit factor');
        const snapshot = decimal(line.kgPerUnit, 'Line factor');
        if (master.n * snapshot.d !== snapshot.n * master.d) return null;
        const entered = decimal(rawQty, 'Purchase quantity');
        // WEIGHT input is KG already; BAGS input must be multiplied by KG/bag.
        const n = hasWeightInput(line) ? entered.n : entered.n * snapshot.n;
        const d = hasWeightInput(line) ? entered.d : entered.d * snapshot.d;
        totalWeightMicros += (n * 1000000n + d / 2n) / d;
        selected.push(matches[0]);
    }
    if (totalWeightMicros <= 0n) return null;
    const unit = selected.every(u => u.id === selected[0].id)
        ? selected[0]
        : active.find(u => u.name === 'KG' && Number(u.kgPerUnit) === 1);
    if (!unit) return null;
    const factor = decimal(unit.kgPerUnit, 'Unit factor');
    const factorMicros = (factor.n * 1000000n + factor.d / 2n) / factor.d;
    if (factorMicros <= 0n) return null;
    const quantity = compactPurchaseDecimal(fixedRatio(totalWeightMicros, factorMicros, 6));
    const weightKg = compactPurchaseDecimal(fixedRatio(totalWeightMicros, 1000000n, 6));
    // Both fields are posted as numeric(18,6); reject impossible totals.
    if (!validPurchaseDecimal(quantity) || !validPurchaseDecimal(weightKg)) return null;
    return {
        unitId: unit.id,
        quantity,
        weightKg,
    };
}
