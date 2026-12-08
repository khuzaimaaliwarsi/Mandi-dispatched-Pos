import { D, add, minD, mul, round2, sub, sumBy, toFixed2 } from './money';
import { formatIsoDate } from './dates';
import { formatDisplayRef } from './references';

const EVENT_ORDER = {
  in: 0,
  gain: 1,
  out: 2,
  issue: 3,
  return: 4,
  supplier_return: 5,
  exchange_in: 6,
  loss: 7,
};

export function collectItemEvents(
  itemId,
  { openStock = [], docs = [], issues = [], adjustments = [], returns = [] }
) {
  const events = [];
  const push = (date, seq, kind, payload) => events.push({ date, seq: seq || 0, kind, payload });

  openStock.filter((x) => x.itemId === itemId).forEach((x) => push(x.date, x.seq, 'in', x));

  docs
    .filter((x) => x.itemId === itemId)
    .forEach((x) => push(x.date, x.seq, x.kind === 'Purchase' ? 'in' : 'out', x));

  issues
    .filter((x) => x.itemId === itemId)
    .forEach((x) => {
      push(x.date, x.seq, 'issue', x);
      (x.events || []).forEach((ev) => {
        if (ev.back > 0) {
          push(ev.date, ev.seq, 'return', { ...ev, issue: x });
        }
      });
    });

  returns
    .filter((x) => x.itemId === itemId)
    .forEach((x) => {
      push(x.date, x.seq, 'supplier_return', x);
      if (x.exchange) {
        push(x.date, (x.seq || 0) + 1, 'exchange_in', x);
      }
    });

  adjustments
    .filter((x) => x.itemId === itemId)
    .forEach((x) => push(x.date, x.seq, Number(x.delta) >= 0 ? 'gain' : 'loss', x));

  return events.sort((a, b) => {
    const dCmp = a.date.localeCompare(b.date);
    if (dCmp !== 0) return dCmp;
    const ra = a.payload?.recordedAt || '';
    const rb = b.payload?.recordedAt || '';
    if (ra && rb) {
      const tCmp = ra.localeCompare(rb);
      if (tCmp !== 0) return tCmp;
    }
    if (a.seq !== b.seq) return a.seq - b.seq;
    return (EVENT_ORDER[a.kind] ?? 9) - (EVENT_ORDER[b.kind] ?? 9);
  });
}

export function sortLotsByPolicy(lots, policy = 'FIFO') {
  return [...lots].sort((a, b) => {
    if (policy === 'FEFO') {
      const expA = a.expiry || '9999-12-31';
      const expB = b.expiry || '9999-12-31';
      const expCmp = expA.localeCompare(expB);
      if (expCmp !== 0) return expCmp;
    }
    return (
      a.date.localeCompare(b.date) ||
      (a.seq || 0) - (b.seq || 0) ||
      String(a.id).localeCompare(String(b.id))
    );
  });
}

function resolveVoidRestoreMeta(x, docs = []) {
  const invRef = x.invoiceRef || String(x.reason || '').match(/^Void sale\s+(.+)$/i)?.[1] || '';
  const saleDoc = invRef
    ? docs.find((d) => d.kind === 'Sale' && (d.invoice || d.id) === invRef)
    : null;
  const customer = x.party || saleDoc?.party || 'Walk-in Customer';
  return { invRef: invRef || x.id, customer };
}

export function buildWarehouseLots(item, state, untilDate = '9999-12-31') {
  const events = collectItemEvents(item.id, state);
  const docs = state.docs || [];
  const lots = [];

  const addLot = (src, qty, meta = {}) => {
    const q = Number(qty);
    if (q <= 0) return;
    const existing = lots.find((l) => l.id === src.id);
    if (existing) {
      existing.qty += q;
      if (meta.addToOriginal) {
        existing.origQty = (existing.origQty || 0) + q;
      }
    } else {
      lots.push({
        id: src.id,
        qty: q,
        origQty: q,
        rate: D(src.rate || 0),
        date: src.date,
        expiry: src.expiry || '',
        batch: src.batch || '',
        supplier: meta.supplier || src.party || 'Opening / System',
        sourceType: meta.sourceType || 'Opening Stock',
        sourceRef: meta.sourceRef || src.id || 'OPENING',
        displayRef: formatDisplayRef(meta.sourceRef || src.id || 'OPENING', state),
        seq: src.seq || 0,
      });
    }
  };

  const takeLots = (qty, explicitAlloc) => {
    if (explicitAlloc?.length) {
      for (const a of explicitAlloc) {
        const target = lots.find((l) => l.id === a.id);
        if (target) {
          target.qty -= Number(a.qty);
        }
      }
      return;
    }
    let rem = Number(qty);
    for (const lot of sortLotsByPolicy(lots, item.policy || 'FIFO')) {
      const take = Math.min(Math.max(lot.qty, 0), rem);
      lot.qty -= take;
      rem -= take;
      if (rem <= 0) break;
    }
  };

  for (const ev of events) {
    if (ev.date > untilDate) continue;
    const x = ev.payload;
    if (ev.kind === 'in') {
      const isPur = x.kind === 'Purchase';
      addLot(x, x.qty, {
        sourceType: isPur ? 'Supplier Purchase' : 'Opening Stock',
        sourceRef: x.id || 'OPENING',
        supplier: isPur ? x.party || 'Supplier' : 'Opening Stock',
        addToOriginal: true,
      });
    } else if (ev.kind === 'gain') {
      if (x.voidRestore) {
        const { invRef, customer } = resolveVoidRestoreMeta(x, docs);
        addLot(x, x.delta, {
          sourceType: 'Customer Sale Return',
          sourceRef: invRef,
          supplier: customer,
          addToOriginal: true,
        });
      } else {
        addLot(x, x.delta, {
          sourceType: 'Tally Gain',
          sourceRef: x.id,
          supplier: 'Physical Tally',
          addToOriginal: true,
        });
      }
    } else if (ev.kind === 'out') takeLots(x.qty, x.alloc);
    else if (ev.kind === 'issue') takeLots(x.sent, x.alloc);
    else if (ev.kind === 'loss') takeLots(-Number(x.delta), x.alloc);
    else if (ev.kind === 'supplier_return') {
      takeLots(x.qty, [{ id: x.purchaseId, qty: x.qty }]);
    } else if (ev.kind === 'exchange_in') {
      addLot(
        {
          id: `${x.id}-EX`,
          rate: x.rate,
          date: x.date,
          batch: x.exchangeBatch || x.batch || '',
          expiry: x.exchangeExpiry ?? x.expiry ?? '',
          seq: (x.seq || 0) + 1,
        },
        x.qty,
        {
          sourceType: 'Supplier Exchange',
          sourceRef: x.id,
          supplier: x.party || 'Supplier',
          addToOriginal: true,
        }
      );
    } else if (ev.kind === 'return') {
      if (x.returnAlloc?.length) {
        x.returnAlloc.forEach((a) =>
          addLot(a, a.qty, {
            sourceType: 'Trip Return',
            sourceRef: x.issue?.tripId || x.issue?.id || 'TRIP',
            supplier: 'Trip Return',
            addToOriginal: false,
          })
        );
      } else {
        addLot({ id: `${x.issue.id}-ret-${ev.date}`, rate: x.issue.rate, date: ev.date }, x.back, {
          sourceType: 'Trip Return',
          sourceRef: x.issue?.tripId || x.issue?.id || 'TRIP',
          supplier: 'Trip Return',
          addToOriginal: false,
        });
      }
    }
  }

  return sortLotsByPolicy(
    lots.filter((l) => l.qty > 0),
    item.policy || 'FIFO'
  );
}

export function buildItemMovementHistory(item, state, { from = '', to = '' } = {}) {
  const events = collectItemEvents(item.id, state);
  const docs = state.docs || [];
  const lots = [];
  const rows = [];

  const applyAdd = (src, qty) => {
    const q = Number(qty);
    if (q <= 0) return D(0);
    const existing = lots.find((l) => l.id === src.id);
    if (existing) {
      existing.qty += q;
    } else {
      lots.push({
        id: src.id,
        qty: q,
        rate: D(src.rate || 0),
        date: src.date,
        expiry: src.expiry || '',
        batch: src.batch || '',
        seq: src.seq || 0,
      });
    }
    return round2(mul(q, src.rate || 0));
  };

  const applyTake = (qty, explicitAlloc) => {
    if (explicitAlloc?.length) {
      let cost = D(0);
      for (const a of explicitAlloc) {
        const target = lots.find((l) => l.id === a.id);
        const aq = Number(a.qty || 0);
        const rate = a.rate ?? target?.rate ?? 0;
        if (target) target.qty -= aq;
        cost = add(cost, mul(aq, rate));
      }
      return round2(cost);
    }
    let rem = Number(qty);
    let cost = D(0);
    for (const lot of sortLotsByPolicy(lots, item.policy || 'FIFO')) {
      const take = Math.min(Math.max(lot.qty, 0), rem);
      if (take <= 0) continue;
      lot.qty -= take;
      rem -= take;
      cost = add(cost, mul(take, lot.rate));
      if (rem <= 0) break;
    }
    return round2(cost);
  };

  for (const ev of events) {
    if (to && ev.date > to) continue;
    const x = ev.payload;
    let ref = x.id || '—';
    let movementType = ev.kind;
    let qtyIn = 0;
    let qtyOut = 0;
    let value = D(0);

    if (ev.kind === 'in') {
      qtyIn = Number(x.qty || 0);
      value = applyAdd(x, qtyIn);
      if (x.kind === 'Purchase') {
        movementType = `Purchase (${x.party || 'Supplier'})`;
        ref = x.id;
      } else {
        movementType = 'Opening Stock';
        ref = x.id || 'OPENING';
      }
    } else if (ev.kind === 'gain') {
      qtyIn = Number(x.delta || 0);
      value = applyAdd(x, qtyIn);
      if (x.voidRestore) {
        const { invRef, customer } = resolveVoidRestoreMeta(x, docs);
        movementType = `Customer Sale Return (${customer})`;
        ref = invRef;
      } else {
        movementType = x.kind || 'Tally Gain';
        ref = x.id;
      }
    } else if (ev.kind === 'out') {
      qtyOut = Number(x.qty || 0);
      value = applyTake(qtyOut, x.alloc);
      movementType = `POS Sale (${x.party || 'Walk-in'})`;
      ref = x.invoice || x.id;
    } else if (ev.kind === 'issue') {
      qtyOut = Number(x.sent || 0);
      value = applyTake(qtyOut, x.alloc);
      movementType = `Trip Issue (${x.tripId || ''})`;
      ref = x.tripId || x.id;
    } else if (ev.kind === 'return') {
      qtyIn = Number(x.back || 0);
      if (x.returnAlloc?.length) {
        value = x.returnAlloc.reduce((acc, a) => add(acc, applyAdd(a, a.qty)), D(0));
      } else {
        value = applyAdd(
          { id: `${x.issue.id}-ret-${ev.date}`, rate: x.issue.rate, date: ev.date },
          qtyIn
        );
      }
      movementType = `Trip Return (${x.issue?.tripId || ''})`;
      ref = x.issue?.tripId || x.issue?.id || 'RET';
    } else if (ev.kind === 'supplier_return') {
      qtyOut = Number(x.qty || 0);
      value = applyTake(qtyOut, [{ id: x.purchaseId, qty: qtyOut }]);
      if (x.exchange) {
        qtyIn = Number(x.qty || 0);
        applyAdd(
          {
            id: `${x.id}-EX`,
            rate: x.rate,
            date: x.date,
            batch: x.exchangeBatch || x.batch || '',
            expiry: x.exchangeExpiry ?? x.expiry ?? '',
            seq: (x.seq || 0) + 1,
          },
          qtyIn
        );
        movementType = `Supplier Exchange (${x.party || 'Supplier'})`;
      } else {
        movementType = `Supplier Return (${x.party || 'Supplier'})`;
      }
      ref = x.id;
    } else if (ev.kind === 'exchange_in') {
      continue;
    } else if (ev.kind === 'loss') {
      qtyOut = Math.abs(Number(x.delta || 0));
      value = applyTake(qtyOut, x.alloc);
      movementType = x.kind || 'Stock Out / Loss';
      ref = x.id;
    }

    const activeLots = lots.filter((l) => l.qty > 0);
    const runningQty = activeLots.reduce((s, l) => s + l.qty, 0);
    const runningValue = round2(sumBy(activeLots, (l) => mul(l.qty, l.rate)));
    const netQty = qtyIn - qtyOut;
    const totalQtyMoved = qtyIn || qtyOut || 1;
    const unitCost = round2(value.div(totalQtyMoved));

    if (!from || ev.date >= from) {
      rows.push({
        id: `${ev.kind}-${ref}-${rows.length}`,
        date: formatIsoDate(ev.date),
        ref,
        displayRef: formatDisplayRef(ref, state),
        movementType,
        qtyIn,
        qtyOut,
        netQty,
        unitCost: toFixed2(unitCost),
        value: toFixed2(value),
        runningQty,
        runningValue: toFixed2(runningValue),
      });
    }
  }

  return rows;
}

export function allocateFromLots(lots, requestedQty, effectiveDate, { allowExpired = false } = {}) {
  let remaining = Number(requestedQty);
  if (!Number.isInteger(remaining) || remaining <= 0) {
    throw new Error('Quantity must be a positive integer.');
  }

  const allocations = [];
  for (const lot of lots) {
    if (!allowExpired && lot.expiry && lot.expiry < effectiveDate) {
      continue;
    }
    const available = lot.qty;
    if (available <= 0) continue;
    const take = Math.min(remaining, available);
    if (take > 0) {
      allocations.push({
        id: lot.id,
        qty: take,
        rate: lot.rate.toString(),
        cost: toFixed2(mul(take, lot.rate)),
        date: lot.date,
        expiry: lot.expiry || '',
        batch: lot.batch || '',
      });
      remaining -= take;
    }
    if (remaining === 0) break;
  }

  if (remaining > 0) {
    throw new Error('Insufficient eligible stock (expired batches are blocked).');
  }

  return allocations;
}

export function calcLotsValue(lots) {
  return round2(sumBy(lots, (l) => mul(l.qty, l.rate)));
}

export function calcPendingSiteLots(issue) {
  if (!issue.alloc?.length) {
    const rem = Math.max(0, (issue.sent || 0) - (issue.used || 0) - (issue.back || 0));
    return rem > 0 ? [{ id: issue.id, qty: rem, rate: D(issue.rate || 0) }] : [];
  }
  const cloned = issue.alloc.map((a) => ({ ...a, qty: Number(a.qty), rate: D(a.rate) }));
  const consume = (qty) => {
    let rem = Number(qty);
    for (const l of cloned) {
      const take = Math.min(l.qty, rem);
      l.qty -= take;
      rem -= take;
      if (rem <= 0) break;
    }
  };
  for (const ev of issue.events || []) {
    consume(ev.used || 0);
    consume(ev.back || 0);
  }
  return cloned.filter((l) => l.qty > 0);
}

export function getTotalInventoryValuation(state, untilDate = '9999-12-31') {
  let warehouseQty = 0;
  let warehouseValue = D(0);
  for (const item of state.items || []) {
    const lots = buildWarehouseLots(item, state, untilDate);
    warehouseQty += lots.reduce((sum, l) => sum + l.qty, 0);
    warehouseValue = add(warehouseValue, calcLotsValue(lots));
  }

  let siteQty = 0;
  let siteValue = D(0);
  for (const issue of state.issues || []) {
    if (issue.date > untilDate) continue;
    const pending = calcPendingSiteLots(issue);
    siteQty += pending.reduce((sum, l) => sum + l.qty, 0);
    siteValue = add(siteValue, calcLotsValue(pending));
  }

  return {
    warehouseQty,
    warehouseValue: toFixed2(warehouseValue),
    siteQty,
    siteValue: toFixed2(siteValue),
    totalInventoryAsset: toFixed2(add(warehouseValue, siteValue)),
    minZeroCheck: minD(warehouseValue, 0).gte(0) && sub(warehouseValue, 0).gte(0),
  };
}
