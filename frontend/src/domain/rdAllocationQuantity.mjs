import Decimal from 'decimal.js';

export function allocationToKg(quantity, factor) {
  try {
    if (!/^\d{1,12}(?:\.\d{1,6})?$/.test(String(quantity))) return '';
    const kg = new Decimal(quantity).mul(factor);
    return kg.isFinite() && kg.gt(0) && kg.decimalPlaces() <= 6 && kg.lt('1000000000000') ? kg.toFixed() : '';
  } catch {
    return '';
  }
}

export function allocationFromKg(kg, factor) {
  try {
    return kg ? new Decimal(kg).div(factor).toDecimalPlaces(6).toFixed() : '';
  } catch {
    return '';
  }
}
