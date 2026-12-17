import { calculatePurchaseByWeight } from './purchaseByWeight.mjs';

export function isManualBrokerage(line) {
  return line.brokerageMethod === 'MANUAL' || line.brokerageManualAmount != null;
}

export function brokerageModePatch(method) {
  return { brokerageMethod: method, brokerageRatePerKg: '0', brokerageManualAmount: method === 'MANUAL' ? '' : null };
}

// Keep precision and rounding aligned with the backend tripBrokerageInput resolver.
function decimal(value, label, wholeLimit, scale, defaultZero = false) {
  let raw = String(value ?? '').trim();
  if (!raw && defaultZero) raw = '0';
  if (raw.startsWith('.')) raw = `0${raw}`;
  if (!/^\d+(?:\.\d+)?$/.test(raw)) throw new RangeError(`${label} must be a nonnegative decimal`);
  let [whole, fraction = ''] = raw.split('.');
  whole = whole.replace(/^0+(?=\d)/, '');
  if (whole.length > wholeLimit || fraction.length > scale) throw new RangeError(`${label} exceeds supported precision (${scale} decimal places)`);
  return fraction ? `${whole}.${fraction}` : whole;
}
const isZero = value => !/[1-9]/.test(value);

export function brokeragePayloadFields(line) {
  const rate = decimal(line.brokerageRatePerKg ?? line.brokerRate, 'Brokerage rate', 12, 6, true);
  if (!isManualBrokerage(line)) return { brokerageRatePerKg: rate, brokerageManualAmount: null };
  const amount = decimal(line.brokerageManualAmount, 'Manual commission', 16, 2);
  if (isZero(amount) || !isZero(rate)) throw new RangeError('Manual commission must be positive and cannot be combined with a per-KG rate');
  const [whole, fraction = ''] = amount.split('.');
  return { brokerageRatePerKg: '0', brokerageManualAmount: `${whole}.${fraction.padEnd(2, '0')}` };
}

export function resolveBrokeragePreview(line, weightKg) {
  const fields = brokeragePayloadFields(line);
  if (fields.brokerageManualAmount != null) return fields.brokerageManualAmount;
  if (isZero(fields.brokerageRatePerKg)) return '0.00';
  const { brokerageAmount } = calculatePurchaseByWeight({ weightKg, kgPerUnit: '1', ratePerUnit: '0', brokerageRatePerKg: fields.brokerageRatePerKg });
  if (!/^\d{1,16}\.\d{2}$/.test(brokerageAmount) || isZero(brokerageAmount)) throw new RangeError('Brokerage total must be positive and within the supported PKR range');
  return brokerageAmount;
}

// Incomplete or invalid drafts remain renderable; wizard validation prevents posting.
export function previewBrokerageAmount(line, weightKg) {
  try { return resolveBrokeragePreview(line, weightKg); }
  catch (error) { if (!(error instanceof RangeError)) throw error; return '0.00'; }
}
