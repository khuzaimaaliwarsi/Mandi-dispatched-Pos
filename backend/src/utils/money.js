import Decimal from 'decimal.js';

Decimal.set({
    precision: 28,
    rounding: Decimal.ROUND_HALF_UP
});

export function D(value) {
    if (value instanceof Decimal) return value;
    if (value === null || value === undefined || value === '') return new Decimal(0);
    const str = typeof value === 'string' ? value.trim() : value;
    const d = new Decimal(str);
    if (!d.isFinite()) {
        throw new Error(`Invalid decimal value: ${value}`);
    }
    return d;
}

export function round2(value) {
    return D(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

export function round6(value) {
    return D(value).toDecimalPlaces(6, Decimal.ROUND_HALF_UP);
}

export function toFixed2(value) {
    return round2(value).toFixed(2);
}

export function toFixed6(value) {
    return round6(value).toFixed(6);
}

export function add(a, b) {
    return D(a).plus(D(b));
}

export function sub(a, b) {
    return D(a).minus(D(b));
}

export function mul(a, b) {
    return D(a).times(D(b));
}

export function div(a, b) {
    const divisor = D(b);
    if (divisor.isZero()) {
        throw new Error('Division by zero');
    }
    return D(a).div(divisor);
}

export function sumBy(items, selector) {
    return (items || []).reduce(
        (acc, item, index) => acc.plus(D(selector(item, index))),
        new Decimal(0)
    );
}

export function isPositive(value) {
    return D(value).gt(0);
}

export function isNonNegative(value) {
    return D(value).gte(0);
}

export function minD(a, b) {
    const da = D(a);
    const db = D(b);
    return da.lte(db) ? da : db;
}

export function maxD(a, b) {
    const da = D(a);
    const db = D(b);
    return da.gte(db) ? da : db;
}
