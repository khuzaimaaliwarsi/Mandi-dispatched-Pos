import { D, add, div, mul, round2, round6, sub, sumBy, toFixed2 } from './money';
import { hasWeightInput, resolveWeightPreview, validPurchaseDecimal } from './purchaseByWeight.mjs';

export const TRIP_STATUSES = ['Open', 'At Store', 'Dispatched', 'Arrived', 'Closed'];

export function calcPurchaseLine(line) {
  if (hasWeightInput(line)) {
    // A draft can be temporarily incomplete while typing; validation blocks saving it.
    const weightKg = validPurchaseDecimal(line.inputWeightKg) ? D(line.inputWeightKg).toFixed() : '0';
    const rate = validPurchaseDecimal(line.entryRate, true) ? line.entryRate : '0';
    const broker = validPurchaseDecimal(line.brokerageRatePerKg ?? '0', true) ? line.brokerageRatePerKg ?? '0' : '0';
    try {
      const result = resolveWeightPreview({...line, entryRate: rate, brokerageRatePerKg: '0'});
      let brokerageAmount = '0.00';
      try {
        brokerageAmount = resolveWeightPreview({...line, entryRate: rate, brokerageRatePerKg: broker}).brokerageAmount;
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
      }
      return {
        weightKg,
        equivalentUnitsDisplay: result.equivalentUnitsDisplay,
        purchaseAmount: result.purchaseAmount,
        equivalentRatePerKg: round6(div(rate, line.kgPerUnit)).toString(),
        brokerageAmount,
      };
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      return {weightKg, equivalentUnitsDisplay: '0', purchaseAmount: '0.00', equivalentRatePerKg: '0', brokerageAmount: '0.00'};
    }
  }
  const entryQty = D(line.entryQty ?? line.qty ?? 0);
  const kgPerUnit = D(line.kgPerUnit ?? 1);
  const entryRate = D(line.entryRate ?? line.rate ?? 0);
  const brokerageRatePerKg = D(line.brokerageRatePerKg ?? line.brokerRate ?? 0);

  const weightKg = round6(mul(entryQty, kgPerUnit));
  const purchaseAmount = round2(mul(entryQty, entryRate));
  const equivalentRatePerKg = kgPerUnit.gt(0) ? round6(div(entryRate, kgPerUnit)) : D(0);
  const brokerageAmount = round2(mul(weightKg, brokerageRatePerKg));

  return {
    weightKg: weightKg.toString(),
    purchaseAmount: toFixed2(purchaseAmount),
    equivalentRatePerKg: equivalentRatePerKg.toString(),
    brokerageAmount: toFixed2(brokerageAmount),
  };
}

export function sumPayments(payments = []) {
  return round2(sumBy(payments, (p) => p.amount || 0));
}

export function calcTripTotals(trip, issues = [], voids = []) {
  const goodsCost = round2(sumBy(trip.goods || [], (g) => calcPurchaseLine(g).purchaseAmount));
  const brokerageCost = round2(sumBy(trip.goods || [], (g) => calcPurchaseLine(g).brokerageAmount));
  const otherExpenses = round2(sumBy(trip.expenses || [], (e) => e.amount || 0));
  const externalCost = round2(add(add(goodsCost, brokerageCost), otherExpenses));

  const tripIssues = (issues || []).filter((iss) => iss.tripId === trip.id);
  const internalBardanaCost = round2(
    sumBy(tripIssues, (iss) =>
      sumBy(iss.events || [], (ev) => ev.usedCost ?? mul(ev.used || 0, iss.rate || 0))
    )
  );

  const tripCost = round2(add(externalCost, internalBardanaCost));

  const goodsPaid = round2(sumBy(trip.goods || [], (g) => sumPayments(g.payments)));
  const brokerPaid = round2(sumBy(trip.goods || [], (g) => sumPayments(g.bpay)));
  const expensePaid = round2(sumBy(trip.expenses || [], (e) => sumPayments(e.payments)));
  const externalPaid = round2(add(add(goodsPaid, brokerPaid), expensePaid));
  const tripPayable = round2(sub(externalCost, externalPaid));

  const tripVoid = (voids || []).find((v) => v.kind === 'Trip' && v.source === trip.id);
  const grossSaafiBikri = round2(sumBy(trip.sales || [], (s) => s.net ?? s.amount ?? 0));
  const netSaafiBikri = tripVoid ? D(0) : grossSaafiBikri;

  const grossRDReceived = round2(sumBy(trip.sales || [], (s) => sumPayments(s.payments)));
  const netRDReceived = tripVoid
    ? round2(sub(grossRDReceived, tripVoid.refund || 0))
    : grossRDReceived;

  const tripReceivable = tripVoid ? D(0) : round2(sub(grossSaafiBikri, grossRDReceived));
  const tripResult = round2(sub(netSaafiBikri, tripCost));

  const hasSales = (trip.sales || []).length > 0;
  const resultLabel = tripVoid
    ? 'Sale voided'
    : trip.status === 'Closed'
      ? 'Final'
      : hasSales
        ? 'Provisional'
        : 'Sale pending';

  return {
    goodsCost: toFixed2(goodsCost),
    brokerageCost: toFixed2(brokerageCost),
    otherExpenses: toFixed2(otherExpenses),
    externalCost: toFixed2(externalCost),
    internalBardanaCost: toFixed2(internalBardanaCost),
    tripCost: toFixed2(tripCost),
    externalPaid: toFixed2(externalPaid),
    tripPayable: toFixed2(tripPayable),
    grossSaafiBikri: toFixed2(grossSaafiBikri),
    netSaafiBikri: toFixed2(netSaafiBikri),
    netRDReceived: toFixed2(netRDReceived),
    tripReceivable: toFixed2(tripReceivable),
    tripResult: toFixed2(tripResult),
    hasSales,
    resultLabel,
    tripVoid: tripVoid || null,
  };
}

export function canStartTrip(trip) {
  return trip?.status === 'Open' || trip?.status === 'At Store';
}

export function canPostSaafiBikri(trip) {
  return trip?.status === 'Dispatched' || trip?.status === 'Arrived';
}

export function getPendingBardanaQty(tripId, issues = []) {
  return (issues || [])
    .filter((x) => x.tripId === tripId)
    .reduce((acc, x) => acc + Math.max(0, (x.sent || 0) - (x.used || 0) - (x.back || 0)), 0);
}

export function canCloseTrip(trip, issues = []) {
  if (!trip || trip.status !== 'Arrived') return false;
  if (!trip.rd?.name) return false;
  if (!(trip.sales || []).length) return false;
  return getPendingBardanaQty(trip.id, issues) === 0;
}
