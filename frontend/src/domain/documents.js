import { D, add, mul, round2, sub, sumBy } from './money';
import { formatIsoDate, todayKarachi } from './dates';
import { formatDisplayRef, resolveInternalRef } from './references';
import { extractObligations } from './accounting';
import { getObligationDue } from './settlements';
import { calcPurchaseLine, calcTripTotals } from './trips';
import { isManualBrokerage } from './tripBrokerage.mjs';
import { formatPkr } from '@/lib/formatters';

function getProfile(state) {
  return (
    state.profile || {
      name: 'Mandi Dispatch',
      address: '',
      phone: '',
      email: '',
      logo: '',
    }
  );
}

function partyContactText(party) {
  if (!party) return '';
  return [party.business, party.phone, party.address].filter(Boolean).join(' · ');
}

function buildTripDocument(trip, state) {
  const issues = (state.issues || []).filter((i) => i.tripId === trip.id);
  const voids = state.voids || [];
  const totals = calcTripTotals(trip, state.issues || [], voids);
  const rdParty = (state.parties || []).find((p) => p.id === trip.rd?.id);

  const items = [];
  (trip.goods || []).forEach((g) => {
    const calc = calcPurchaseLine(g);
    items.push({
      name: `${g.commodity || 'Commodity'}${g.variety ? ` (${g.variety})` : ''} — ${g.supplier || 'Cash Supplier'}`,
      qty: `${g.entryQty ?? g.qty} ${g.entryUnit || 'KG'} (${calc.weightKg} KG)`,
      rate: formatPkr(g.entryRate ?? g.rate ?? 0),
      discount: '0.00',
      total: formatPkr(calc.purchaseAmount),
    });
    if (D(calc.brokerageAmount).gt(0)) {
      items.push({
        name: `Brokerage${isManualBrokerage(g) ? ' (Manual Amount)' : ''} — ${g.broker || 'Broker'}`,
        qty: isManualBrokerage(g) ? '1' : `${calc.weightKg} KG`,
        rate: formatPkr(isManualBrokerage(g) ? calc.brokerageAmount : g.brokerageRatePerKg || 0),
        discount: '0.00',
        total: formatPkr(calc.brokerageAmount),
      });
    }
  });

  (trip.expenses || []).forEach((ex) => {
    items.push({
      name: `${ex.type || 'Trip Expense'}${ex.party ? ` — ${ex.party}` : ''}`,
      qty: '1',
      rate: formatPkr(ex.amount || 0),
      discount: '0.00',
      total: formatPkr(ex.amount || 0),
    });
  });

  if (D(totals.internalBardanaCost).gt(0)) {
    items.push({
      name: 'Own Bardana Consumed (Noncash)',
      qty: `${issues.reduce((acc, i) => acc + (i.events || []).reduce((s, e) => s + Number(e.used || 0), 0), 0)} Piece`,
      rate: 'FIFO/FEFO',
      discount: '0.00',
      total: formatPkr(totals.internalBardanaCost),
    });
  }

  const details = (trip.sales || []).map((s, idx) => ({
    label: `Saafi Bikri #${idx + 1} (${s.saleDate})${s.soldKg ? ` · ${s.soldKg} KG` : ''}`,
    value: `Rs. ${formatPkr(s.net ?? s.amount ?? 0)}`,
  }));

  const payments = [
    ...(trip.goods || []).flatMap((g) =>
      (g.payments || [])
        .filter((p) => !p.reversed)
        .map((p) => ({
          date: p.date,
          voucher: p.voucher || p.id || '—',
          account: `Paid (${g.supplier || 'Supplier'}) · ${p.method}`,
          amount: formatPkr(p.amount),
        }))
    ),
    ...(trip.goods || []).flatMap((g) =>
      (g.bpay || [])
        .filter((p) => !p.reversed)
        .map((p) => ({
          date: p.date,
          voucher: p.voucher || p.id || '—',
          account: `Paid (${g.broker || 'Broker'}) · ${p.method}`,
          amount: formatPkr(p.amount),
        }))
    ),
    ...(trip.expenses || []).flatMap((ex) =>
      (ex.payments || [])
        .filter((p) => !p.reversed)
        .map((p) => ({
          date: p.date,
          voucher: p.voucher || p.id || '—',
          account: `Paid (${ex.party || ex.type}) · ${p.method}`,
          amount: formatPkr(p.amount),
        }))
    ),
    ...(trip.sales || []).flatMap((s) =>
      (s.payments || [])
        .filter((p) => !p.reversed)
        .map((p) => ({
          date: p.date,
          voucher: p.voucher || p.id || '—',
          account: `Receipt (RD) · ${p.method}`,
          amount: formatPkr(p.amount),
        }))
    ),
  ];

  return {
    kind: 'trip',
    id: trip.id,
    title: 'Trip Statement',
    ref: trip.code || trip.display_code || trip.id,
    date: trip.date,
    status: trip.status,
    partyName: trip.rd?.name || 'RD Not Assigned',
    partyMeta: partyContactText(rdParty),
    profile: getProfile(state),
    metadata: [
      { label: 'Truck Registration', value: trip.truck || '—' },
      { label: 'Route', value: `${trip.from || '—'} → ${trip.to || '—'}` },
      { label: 'Driver', value: trip.driver || '—' },
      { label: 'Driver Phone', value: trip.driverPhone || '—' },
      {
        label: 'Dispatch / Arrival',
        value: `${trip.dispatchDate || '—'} / ${trip.arrivalDate || '—'}`,
      },
    ],
    items,
    details,
    summary: [
      { label: 'Commodity Purchase', value: `Rs. ${formatPkr(totals.goodsCost)}` },
      { label: 'Brokerage', value: `Rs. ${formatPkr(totals.brokerageCost)}` },
      { label: 'Other Trip Expenses', value: `Rs. ${formatPkr(totals.otherExpenses)}` },
      {
        label: 'Bardana Consumed (Noncash)',
        value: `Rs. ${formatPkr(totals.internalBardanaCost)}`,
      },
      { label: 'Total Trip Cost', value: `Rs. ${formatPkr(totals.tripCost)}`, emphasize: true },
      { label: 'Net Saafi Bikri', value: `Rs. ${formatPkr(totals.netSaafiBikri)}` },
      { label: 'Paid to External Parties', value: `Rs. ${formatPkr(totals.externalPaid)}` },
      { label: 'External Payables Remaining', value: `Rs. ${formatPkr(totals.tripPayable)}` },
      { label: 'Net Received from RD', value: `Rs. ${formatPkr(totals.netRDReceived)}` },
      { label: 'RD Receivable Remaining', value: `Rs. ${formatPkr(totals.tripReceivable)}` },
      {
        label: `Trip Result (${totals.resultLabel})`,
        value:
          totals.hasSales || totals.tripVoid
            ? `Rs. ${formatPkr(totals.tripResult)}`
            : 'Sale Pending',
        emphasize: true,
      },
    ],
    payments,
    voidNotice: totals.tripVoid
      ? {
          date: totals.tripVoid.date,
          refund: formatPkr(totals.tripVoid.refund),
          cancelled: formatPkr(totals.tripVoid.cancelled),
          reason: totals.tripVoid.reason,
          actor: totals.tripVoid.actor,
        }
      : null,
    narration: trip.notes || '',
    actor: 'System',
    recordedAt: trip.closedDate || trip.date,
    generatedAt: todayKarachi(),
  };
}

function buildBardanaSaleDocument(invoiceId, state) {
  const lines = (state.docs || []).filter(
    (d) => d.kind === 'Sale' && (d.invoice || d.id) === invoiceId
  );
  if (!lines.length) return null;

  const first = lines[0];
  const party = (state.parties || []).find((p) => p.id === first.partyId);
  const voidRec = (state.voids || []).find((v) => v.kind === 'Bardana' && v.source === invoiceId);
  const lineSum = lines.reduce((acc, l) => add(acc, l.total ?? mul(l.qty, l.rate)), D(0));
  const invoiceDiscount = round2(first.invoiceDiscount || 0);
  const invoiceNet =
    first.invoiceNet !== undefined
      ? round2(first.invoiceNet)
      : round2(sub(lineSum, invoiceDiscount));

  const payments = lines.flatMap((l) =>
    (l.payments || [])
      .filter((p) => !p.reversed)
      .map((p) => ({
        date: p.date,
        voucher: p.voucher || p.id || '—',
        account: p.method,
        amount: formatPkr(p.amount),
      }))
  );
  const grossPaid = lines.reduce(
    (acc, l) =>
      add(
        acc,
        sumBy(
          (l.payments || []).filter((p) => !p.reversed),
          (p) => p.amount
        )
      ),
    D(0)
  );
  const netReceived = voidRec ? round2(sub(grossPaid, voidRec.refund || 0)) : round2(grossPaid);
  const outstanding = voidRec ? D(0) : round2(sub(invoiceNet, grossPaid));

  return {
    kind: 'bardana-sale',
    id: invoiceId,
    title: 'Bardana POS Sale Invoice',
    ref: invoiceId,
    date: first.date,
    status: voidRec ? 'Voided' : outstanding.gt(0) ? 'Outstanding' : 'Paid',
    partyName: first.party || 'Walk-in Customer',
    partyMeta: first.walkIn ? 'Walk-in Cash Sale' : partyContactText(party),
    profile: getProfile(state),
    metadata: [
      { label: 'Price Mode', value: first.priceMode || 'Retail' },
      { label: 'Reference', value: first.reference || '—' },
    ],
    items: lines.map((l) => ({
      name: l.itemName || l.itemId,
      qty: `${l.qty} Piece`,
      rate: formatPkr(l.rate),
      discount: formatPkr(l.discount || 0),
      total: formatPkr(l.total ?? mul(l.qty, l.rate)),
    })),
    details: first.narration ? [{ label: 'Narration', value: first.narration }] : [],
    summary: [
      { label: 'Lines Subtotal', value: `Rs. ${formatPkr(lineSum)}` },
      ...(invoiceDiscount.gt(0)
        ? [{ label: 'Invoice Discount', value: `-Rs. ${formatPkr(invoiceDiscount)}` }]
        : []),
      { label: 'Original Invoice Net', value: `Rs. ${formatPkr(invoiceNet)}`, emphasize: true },
      { label: 'Received (Net)', value: `Rs. ${formatPkr(netReceived)}` },
      { label: 'Current Outstanding', value: `Rs. ${formatPkr(outstanding)}`, emphasize: true },
    ],
    payments,
    voidNotice: voidRec
      ? {
          date: voidRec.date,
          refund: formatPkr(voidRec.refund),
          cancelled: formatPkr(voidRec.cancelled),
          reason: voidRec.reason,
          actor: voidRec.actor,
        }
      : null,
    narration: first.narration || '',
    actor: first.actor || 'Unverified Local Operator',
    recordedAt: first.recordedAt || first.date,
    generatedAt: todayKarachi(),
  };
}

function buildSaafiBikriDocument(saleOrTripId, state) {
  let targetTrip = null;
  let targetSale = null;
  let saleIndex = -1;

  for (const t of state.trips || []) {
    const idx = (t.sales || []).findIndex((s) => s.id === saleOrTripId);
    if (idx >= 0) {
      targetTrip = t;
      targetSale = t.sales[idx];
      saleIndex = idx;
      break;
    }
    if (t.id === saleOrTripId && (t.sales || []).length) {
      targetTrip = t;
      targetSale = t.sales[0];
      saleIndex = 0;
      break;
    }
  }

  if (!targetTrip || !targetSale) return null;
  const rdParty = (state.parties || []).find((p) => p.id === targetTrip.rd?.id);
  const voidRec = (state.voids || []).find((v) => v.kind === 'Trip' && v.source === targetTrip.id);
  const amount = round2(targetSale.net ?? targetSale.amount ?? 0);
  const payments = (targetSale.payments || [])
    .filter((p) => !p.reversed)
    .map((p) => ({
      date: p.date,
      voucher: p.voucher || p.id || '—',
      account: p.method,
      amount: formatPkr(p.amount),
    }));
  const received = round2(
    sumBy(
      (targetSale.payments || []).filter((p) => !p.reversed),
      (p) => p.amount
    )
  );
  const outstanding = voidRec ? D(0) : round2(sub(amount, received));

  return {
    kind: 'saafi-bikri',
    id: targetSale.id,
    title: 'Saafi Bikri Invoice',
    ref: `${targetTrip.id}-S${saleIndex + 1}`,
    date: targetSale.saleDate,
    status: voidRec ? 'Voided' : outstanding.gt(0) ? 'Outstanding' : 'Received',
    partyName: targetTrip.rd?.name || 'RD',
    partyMeta: partyContactText(rdParty),
    profile: getProfile(state),
    metadata: [
      { label: 'Trip ID', value: targetTrip.id },
      {
        label: 'Truck / Route',
        value: `${targetTrip.truck} · ${targetTrip.from} → ${targetTrip.to}`,
      },
      {
        label: 'Sold Weight',
        value: targetSale.soldKg ? `${targetSale.soldKg} KG` : 'Not specified',
      },
    ],
    items: [
      {
        name: `Saafi Bikri Update #${saleIndex + 1} (${targetTrip.id})`,
        qty: targetSale.soldKg ? `${targetSale.soldKg} KG` : 'Lot',
        rate: formatPkr(amount),
        discount: '0.00',
        total: formatPkr(amount),
      },
    ],
    details: [],
    summary: [
      { label: 'Original Saafi Bikri Amount', value: `Rs. ${formatPkr(amount)}`, emphasize: true },
      { label: 'Received Against Update', value: `Rs. ${formatPkr(voidRec ? 0 : received)}` },
      { label: 'Current Outstanding', value: `Rs. ${formatPkr(outstanding)}`, emphasize: true },
    ],
    payments,
    voidNotice: voidRec
      ? {
          date: voidRec.date,
          refund: formatPkr(voidRec.refund),
          cancelled: formatPkr(voidRec.cancelled),
          reason: voidRec.reason,
          actor: voidRec.actor,
        }
      : null,
    narration: '',
    actor: 'System',
    recordedAt: targetSale.saleDate,
    generatedAt: todayKarachi(),
  };
}

function buildExpenseDocument(expId, state) {
  const exp = (state.businessExpenses || []).find((e) => e.id === expId);
  if (!exp) return null;

  return {
    kind: 'expense',
    id: exp.id,
    title: 'Business Expense Voucher',
    ref: exp.id,
    date: exp.date,
    status: exp.reversal ? 'Reversed' : 'Paid',
    partyName: exp.party || '—',
    partyMeta: '',
    profile: getProfile(state),
    metadata: [
      { label: 'Category', value: exp.category },
      { label: 'Payment Account', value: exp.method || '—' },
      { label: 'Reference', value: exp.reference || '—' },
    ],
    items: [
      {
        name: `${exp.category}${exp.description ? ` — ${exp.description}` : ''}`,
        qty: '1',
        rate: formatPkr(exp.amount),
        discount: '0.00',
        total: formatPkr(exp.amount),
      },
    ],
    details: exp.description ? [{ label: 'Narration', value: exp.description }] : [],
    summary: [
      { label: 'Voucher Amount Paid', value: `Rs. ${formatPkr(exp.amount)}`, emphasize: true },
    ],
    payments: [
      {
        date: exp.date,
        voucher: exp.id,
        account: exp.method || '—',
        amount: formatPkr(exp.amount),
      },
    ],
    voidNotice: exp.reversal
      ? {
          date: exp.reversal.date,
          refund: formatPkr(exp.amount),
          cancelled: '0.00',
          reason: exp.reversal.reason,
          actor: exp.reversal.actor,
        }
      : null,
    narration: exp.description || '',
    actor: exp.actor || 'Unverified Local Operator',
    recordedAt: exp.recordedAt || exp.date,
    generatedAt: todayKarachi(),
  };
}

function comparePaymentChronology(a, b) {
  const da = formatIsoDate(a.date);
  const db = formatIsoDate(b.date);
  if (da !== db) return da.localeCompare(db);
  if (a.recordedAt && b.recordedAt) {
    const tc = a.recordedAt.localeCompare(b.recordedAt);
    if (tc !== 0) return tc;
  }
  const sa = Number(a.seq || 0);
  const sb = Number(b.seq || 0);
  if (sa !== sb) return sa - sb;
  return String(a.voucher || a.id || '').localeCompare(String(b.voucher || b.id || ''));
}

function buildVoucherDocument(voucherCode, state) {
  const obligations = extractObligations(state);
  const settlements = [];
  let date = '';
  let account = '';
  let direction = '';
  let isReceipt = false;
  let partyName = '';
  let partyMeta = '';
  let narration = '';
  let actor = 'Unverified Local Operator';
  let totalOriginal = D(0);
  let totalPreviouslySettled = D(0);
  let total = D(0);
  let totalRemaining = D(0);

  for (const ob of obligations) {
    const validPayments = (ob.payments || [])
      .filter((p) => !p.reversed)
      .map((p, idx) => ({ ...p, _idx: idx }))
      .sort(comparePaymentChronology);

    for (let i = 0; i < validPayments.length; i += 1) {
      const p = validPayments[i];
      if ((p.voucher || p.id) !== voucherCode) continue;

      date = formatIsoDate(p.date);
      account = p.method;
      isReceipt = Boolean(ob.receipt);
      direction = isReceipt ? 'Receipt Voucher' : 'Payment Voucher';
      partyName = ob.partyName;
      const partyObj = (state.parties || []).find((pt) => pt.id === ob.partyId);
      partyMeta = partyContactText(partyObj);
      if (p.ref && !narration) narration = p.ref;
      if (p.actor) actor = p.actor;

      const origAmt = round2(ob.amount || 0);
      const priorPayments = validPayments
        .slice(0, i)
        .reduce((acc, prevP) => add(acc, prevP.amount || 0), D(0));
      const priorCredits = (ob.credits || [])
        .filter((c) => formatIsoDate(c.date) <= date)
        .reduce((acc, c) => add(acc, c.amount || 0), D(0));
      const previouslySettled = round2(add(priorPayments, priorCredits));
      const currentPayment = round2(p.amount || 0);
      const rawRem = sub(sub(origAmt, previouslySettled), currentPayment);
      const remainingOutstanding = rawRem.lt(0) ? D(0) : round2(rawRem);

      totalOriginal = add(totalOriginal, origAmt);
      totalPreviouslySettled = add(totalPreviouslySettled, previouslySettled);
      total = add(total, currentPayment);
      totalRemaining = add(totalRemaining, remainingOutstanding);

      settlements.push({
        billRef: formatDisplayRef(ob.ref, state),
        rawBillRef: ob.ref,
        desc: ob.desc,
        originalAmount: formatPkr(origAmt),
        previouslySettled: formatPkr(previouslySettled),
        currentPayment: formatPkr(currentPayment),
        remainingOutstanding: formatPkr(remainingOutstanding),
      });
    }
  }

  if (!settlements.length) return null;

  const totalLabel = isReceipt ? 'Total Payment Received' : 'Total Payment Paid';

  return {
    kind: 'voucher',
    isReceipt,
    id: voucherCode,
    title: direction || 'Settlement Voucher',
    ref: formatDisplayRef(voucherCode, state),
    date,
    status: 'Posted',
    partyName: partyName || '—',
    partyMeta,
    profile: getProfile(state),
    metadata: [
      { label: 'Voucher Type', value: direction },
      { label: 'Cash / Bank Account', value: account || '—' },
      { label: 'Allocated Bills', value: String(settlements.length) },
      ...(narration ? [{ label: 'Reference / Narration', value: narration }] : []),
    ],
    items: [],
    settlements,
    details: [],
    summary: [
      { label: 'Original Bill(s) Total', value: `Rs. ${formatPkr(totalOriginal)}` },
      {
        label: isReceipt ? 'Previously Received' : 'Previously Paid',
        value: `Rs. ${formatPkr(totalPreviouslySettled)}`,
      },
      { label: totalLabel, value: `Rs. ${formatPkr(total)}`, emphasize: true },
      { label: 'Remaining Outstanding', value: `Rs. ${formatPkr(totalRemaining)}` },
    ],
    payments: [],
    voidNotice: null,
    narration,
    actor,
    recordedAt: date,
    generatedAt: todayKarachi(),
  };
}

function buildObligationDocument(refOrId, state) {
  const obligations = extractObligations(state);
  const ob = obligations.find((x) => x.id === refOrId || x.ref === refOrId);
  if (!ob) return null;

  const party = (state.parties || []).find((p) => p.id === ob.partyId);
  const due = getObligationDue(ob);
  const paid = round2(sub(ob.amount, due));

  let title = 'Source Bill';
  if (ob.sourceType === 'Trip') {
    title =
      ob.role === 'Supplier'
        ? 'Commodity Purchase Bill'
        : ob.role === 'Broker'
          ? 'Brokerage Voucher'
          : 'Trip Expense Voucher';
  } else if (ob.sourceType === 'Inventory' && !ob.receipt) {
    title = 'Bardana Stock Purchase Bill';
  }

  return {
    kind: 'obligation',
    id: ob.id,
    title,
    ref: ob.ref,
    date: ob.date,
    status: due.gt(0) ? 'Outstanding' : 'Settled',
    partyName: ob.partyName || '—',
    partyMeta: partyContactText(party),
    profile: getProfile(state),
    metadata: [
      { label: 'Party Role', value: ob.role },
      ...(ob.tripId ? [{ label: 'Trip ID', value: ob.tripId }] : []),
    ],
    items: [
      {
        name: ob.desc || title,
        qty: '1',
        rate: formatPkr(ob.amount),
        discount: '0.00',
        total: formatPkr(ob.amount),
      },
    ],
    details: [],
    summary: [
      { label: 'Original Bill Amount', value: `Rs. ${formatPkr(ob.amount)}`, emphasize: true },
      { label: 'Total Settled', value: `Rs. ${formatPkr(paid)}` },
      { label: 'Current Due', value: `Rs. ${formatPkr(due)}`, emphasize: true },
    ],
    payments: (ob.payments || [])
      .filter((p) => !p.reversed)
      .map((p) => ({
        date: p.date,
        voucher: p.voucher || p.id || '—',
        account: p.method,
        amount: formatPkr(p.amount),
      })),
    voidNotice: null,
    narration: '',
    actor: 'System',
    recordedAt: ob.date,
    generatedAt: todayKarachi(),
  };
}

function buildVoidOrReturnDocument(id, state) {
  const v = (state.voids || []).find((x) => x.id === id);
  if (v) {
    return {
      kind: 'void',
      id: v.id,
      title:
        v.kind === 'Trip' ? 'Trip Saafi Bikri Void Credit Note' : 'Bardana Sale Void Credit Note',
      ref: v.id,
      date: v.date,
      status: 'Voided',
      partyName: v.party || '—',
      partyMeta: '',
      profile: getProfile(state),
      metadata: [
        { label: 'Original Source', value: v.source },
        { label: 'Refund Account', value: v.account || '—' },
      ],
      items: [
        {
          name: `Full void of ${v.source}`,
          qty: '1',
          rate: formatPkr(v.amount),
          discount: '0.00',
          total: formatPkr(v.amount),
        },
      ],
      details: [{ label: 'Reason / Narration', value: v.reason || '—' }],
      summary: [
        { label: 'Original Amount Voided', value: `Rs. ${formatPkr(v.amount)}`, emphasize: true },
        { label: 'Cash Refunded Out', value: `Rs. ${formatPkr(v.refund)}` },
        { label: 'Unpaid AR Cancelled', value: `Rs. ${formatPkr(v.cancelled)}` },
        ...(D(v.cogs || 0).gt(0)
          ? [{ label: 'Restored Stock Cost', value: `Rs. ${formatPkr(v.cogs)}` }]
          : []),
      ],
      payments: [],
      voidNotice: null,
      narration: v.reason || '',
      actor: v.actor || 'Not recorded',
      recordedAt: v.recordedAt || v.date,
      generatedAt: todayKarachi(),
    };
  }

  const r = (state.returns || []).find((x) => x.id === id);
  if (r) {
    return {
      kind: 'return',
      id: r.id,
      title: r.exchange ? 'Supplier Equal-Value Exchange Note' : 'Supplier Return Credit Note',
      ref: r.id,
      date: r.date,
      status: r.exchange ? 'Exchanged' : D(r.refundDue || 0).gt(0) ? 'Refund Due' : 'Credited',
      partyName: r.party || '—',
      partyMeta: '',
      profile: getProfile(state),
      metadata: [
        { label: 'Original Bill', value: r.billRef || r.purchaseId || '—' },
        { label: 'Item', value: r.itemName || r.itemId },
      ],
      items: [
        {
          name: r.itemName || r.itemId,
          qty: `${r.qty} Piece`,
          rate: formatPkr(r.rate),
          discount: '0.00',
          total: formatPkr(r.amount),
        },
      ],
      details: [{ label: 'Narration', value: r.reason || '—' }],
      summary: [
        { label: 'Return Value', value: `Rs. ${formatPkr(r.amount)}`, emphasize: true },
        { label: 'Payable Credit Applied', value: `Rs. ${formatPkr(r.payableCredit || 0)}` },
        {
          label: 'Refund Receivable',
          value: `Rs. ${formatPkr(r.refundDue || 0)}`,
          emphasize: true,
        },
      ],
      payments: (r.refundPayments || [])
        .filter((p) => !p.reversed)
        .map((p) => ({
          date: p.date,
          voucher: p.voucher || p.id || '—',
          account: p.method,
          amount: formatPkr(p.amount),
        })),
      voidNotice: null,
      narration: r.reason || '',
      actor: r.actor || 'Not recorded',
      recordedAt: r.recordedAt || r.date,
      generatedAt: todayKarachi(),
    };
  }

  const adj = (state.adjustments || []).find((x) => x.id === id);
  if (adj) {
    return {
      kind: 'stock-out',
      id: adj.id,
      title: `Stock Movement Voucher (${adj.kind || 'Adjustment'})`,
      ref: adj.id,
      date: adj.date,
      status: 'Posted',
      partyName: 'Own Warehouse Stock',
      partyMeta: '',
      profile: getProfile(state),
      metadata: [{ label: 'Item', value: adj.itemName || adj.itemId }],
      items: [
        {
          name: adj.itemName || adj.itemId,
          qty: `${Math.abs(Number(adj.delta || 0))} Piece`,
          rate: formatPkr(adj.rate || 0),
          discount: '0.00',
          total: formatPkr(adj.cost || mul(Math.abs(Number(adj.delta || 0)), adj.rate || 0)),
        },
      ],
      details: [{ label: 'Narration', value: adj.reason || '—' }],
      summary: [
        {
          label: 'Movement Valuation',
          value: `Rs. ${formatPkr(adj.cost || mul(Math.abs(Number(adj.delta || 0)), adj.rate || 0))}`,
          emphasize: true,
        },
      ],
      payments: [],
      voidNotice: null,
      narration: adj.reason || '',
      actor: adj.actor || 'System',
      recordedAt: adj.recordedAt || adj.date,
      generatedAt: todayKarachi(),
    };
  }

  return null;
}

export function resolveCanonicalDocument(kind, id, state) {
  if (!id || !state) return null;
  const resolvedId = resolveInternalRef(id, state);
  let doc;

  if (kind === 'trip') {
    const t = (state.trips || []).find((x) => x.id === resolvedId);
    doc = t ? buildTripDocument(t, state) : null;
  } else if (kind === 'bardana-sale') {
    doc = buildBardanaSaleDocument(resolvedId, state);
  } else if (kind === 'saafi-bikri') {
    doc = buildSaafiBikriDocument(resolvedId, state);
  } else if (kind === 'expense') {
    doc = buildExpenseDocument(resolvedId, state);
  } else if (kind === 'voucher') {
    doc = buildVoucherDocument(resolvedId, state);
  } else if (kind === 'void' || kind === 'return' || kind === 'stock-out') {
    doc = buildVoidOrReturnDocument(resolvedId, state);
  } else if (kind === 'obligation' || kind === 'bardana-purchase' || kind === 'trip-bill') {
    doc = buildObligationDocument(resolvedId, state);
  } else {
    const trip = (state.trips || []).find((x) => x.id === resolvedId);
    doc = trip
      ? buildTripDocument(trip, state)
      : buildBardanaSaleDocument(resolvedId, state) ||
        buildSaafiBikriDocument(resolvedId, state) ||
        buildExpenseDocument(resolvedId, state) ||
        buildVoucherDocument(resolvedId, state) ||
        buildVoidOrReturnDocument(resolvedId, state) ||
        buildObligationDocument(resolvedId, state);
  }

  if (!doc) return null;
  return {
    ...doc,
    rawRef: doc.ref,
    ref: formatDisplayRef(doc.ref, state),
    date: formatIsoDate(doc.date),
    payments: (doc.payments || []).map((p) => ({
      ...p,
      date: formatIsoDate(p.date),
      voucher: p.voucher ? formatDisplayRef(p.voucher, state) : p.voucher,
    })),
  };
}
