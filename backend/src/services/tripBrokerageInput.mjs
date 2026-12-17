import { calculatePurchaseByWeight } from './purchaseByWeight.mjs';

// Match the migrated numeric columns exactly; do not round user-entered commission.
function decimal(value, label, wholeLimit, scale, defaultZero = false) {
    let raw = String(value ?? '').trim();
    if (!raw && defaultZero) raw = '0';
    if (raw.startsWith('.')) raw = `0${raw}`;
    if (!/^\d+(?:\.\d+)?$/.test(raw)) throw new RangeError(`${label} must be a nonnegative decimal`);
    let [whole, fraction = ''] = raw.split('.');
    whole = whole.replace(/^0+(?=\d)/, '');
    if (whole.length > wholeLimit || fraction.length > scale) {
        throw new RangeError(`${label} exceeds supported precision (${scale} decimal places)`);
    }
    return fraction ? `${whole}.${fraction}` : whole;
}
const isZero = value => !/[1-9]/.test(value);

// NULL/absent manual amount preserves the existing per-KG API contract.
// Both new trips and appended cost lines use this same resolver.
export function resolveTripBrokerageInput(line, weightKg) {
    const ratePerKg = decimal(line.brokerageRatePerKg, 'Brokerage rate', 12, 6, true);
    const hasManual = line.brokerageManualAmount != null;
    const manualAmount = hasManual ? decimal(line.brokerageManualAmount, 'Manual brokerage', 16, 2) : null;
    if (hasManual && (isZero(manualAmount) || !isZero(ratePerKg))) {
        throw new RangeError('Manual brokerage must be positive and cannot be combined with a per-KG rate');
    }
    if (!hasManual && isZero(ratePerKg)) return null;
    if (!line.brokerId) throw new RangeError('Select a broker for brokerage');
    const expectedAmount = hasManual
        ? `${manualAmount.split('.')[0]}.${(manualAmount.split('.')[1] || '').padEnd(2, '0')}`
        : calculatePurchaseByWeight({ weightKg, kgPerUnit: '1', ratePerUnit: '0', brokerageRatePerKg: ratePerKg }).brokerageAmount;
    if (!/^\d{1,16}\.\d{2}$/.test(expectedAmount) || isZero(expectedAmount)) {
        throw new RangeError('Brokerage total must be positive and within the supported PKR range');
    }
    return { ratePerKg: hasManual ? '0' : ratePerKg, manualAmount: hasManual ? expectedAmount : null, expectedAmount };
}
