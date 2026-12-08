import { D, add, div, mul, round2, sub, sumBy, toFixed2 } from './money';
import { addDaysIso, formatIsoDate, getLast6Months, isInsideRange, todayKarachi } from './dates';
import { formatDisplayRef } from './references';
import {
  buildJournalEntries,
  buildVoucherParentEpochMap,
  extractObligations,
  getAccountBalance,
  getAccountMeta,
  getLiquidityKeys,
  getObligationTotalsByDirection,
  resolveCanonicalEpoch,
} from './accounting';
import { calcTripTotals, getPendingBardanaQty } from './trips';
import { buildWarehouseLots, getTotalInventoryValuation } from './inventory';
import { getObligationDue } from './settlements';
import { formatOutstandingLabel, getPartyBalances, getPartyStatementEvents } from './parties';
import { LEDGER_ROLES } from '@/app/navigation';

const ROLE_LABELS = Object.fromEntries(LEDGER_ROLES.map((r) => [r.internalType, r.label]));

const TRIP_STATUS_COLORS = {
  Open: '#94a3b8',
  'At Store': '#d97706',
  Dispatched: '#6366f1',
  Arrived: '#3569a8',
  Closed: '#15803d',
};

export function getDashboardMetrics(state, anchorDate = todayKarachi()) {
  const trips = state.trips || [];
  const issues = state.issues || [];
  const voids = state.voids || [];
  const customCoa = state.coa || [];

  const journal = buildJournalEntries(state);
  const obligationTotals = getObligationTotalsByDirection(state);
  const liquidityKeys = getLiquidityKeys(state, journal);
  const liquidityTotal = round2(sumBy(liquidityKeys, (k) => getAccountBalance(journal, k)));
  const inventoryVal = getTotalInventoryValuation(state);
  const wipBalance = getAccountBalance(journal, 'WIP');

  const recognizedIncome = round2(
    sumBy(
      journal.filter((j) => getAccountMeta(j.account, customCoa).type === 'Income'),
      (j) => sub(j.credit, j.debit)
    )
  );
  const recognizedExpense = round2(
    sumBy(
      journal.filter((j) => getAccountMeta(j.account, customCoa).type === 'Expense'),
      (j) => sub(j.debit, j.credit)
    )
  );
  const recognizedProfit = round2(sub(recognizedIncome, recognizedExpense));

  const activeTrips = trips.filter((t) => !['Closed', 'Cancelled'].includes(t.status));
  const closedTrips = trips.filter((t) => t.status === 'Closed');

  const statusBreakdown = ['Open', 'At Store', 'Dispatched', 'Arrived', 'Closed'].map((status) => ({
    status,
    count: trips.filter((t) => t.status === status).length,
    color: TRIP_STATUS_COLORS[status],
  }));

  const months = getLast6Months(anchorDate);
  const trend6Months = months.map((m) => {
    const rows = journal.filter((j) => String(j.date || '').startsWith(m.key));
    const income = round2(
      sumBy(
        rows.filter((j) => getAccountMeta(j.account, customCoa).type === 'Income'),
        (j) => sub(j.credit, j.debit)
      )
    );
    const expense = round2(
      sumBy(
        rows.filter((j) => getAccountMeta(j.account, customCoa).type === 'Expense'),
        (j) => sub(j.debit, j.credit)
      )
    );
    return {
      key: m.key,
      label: m.label,
      income: Number(toFixed2(income)),
      expense: Number(toFixed2(expense)),
    };
  });

  const payPct = D(obligationTotals.payableTotal).gt(0)
    ? Math.min(
        100,
        Math.max(
          0,
          Number(
            mul(div(obligationTotals.payablePaid, obligationTotals.payableTotal), 100).toFixed(1)
          )
        )
      )
    : 0;

  const recPct = D(obligationTotals.receivableTotal).gt(0)
    ? Math.min(
        100,
        Math.max(
          0,
          Number(
            mul(
              div(obligationTotals.receivableReceived, obligationTotals.receivableTotal),
              100
            ).toFixed(1)
          )
        )
      )
    : 0;

  const arrivedAwaitingSales = trips.filter(
    (t) => t.status === 'Arrived' && !(t.sales || []).length
  ).length;
  const tripsWithPendingIssues = trips.filter((t) => getPendingBardanaQty(t.id, issues) > 0).length;

  const recentTrips = [...trips]
    .reverse()
    .slice(0, 6)
    .map((t) => {
      const totals = calcTripTotals(t, issues, voids);
      return {
        id: t.id,
        truck: t.truck,
        route: `${t.from} → ${t.to}`,
        rdName: t.rd?.name || '—',
        date: t.date,
        status: t.status,
        tripCost: totals.tripCost,
        netSaafiBikri: totals.netSaafiBikri,
        tripResult: totals.tripResult,
        resultLabel: totals.resultLabel,
      };
    });

  return {
    kpis: {
      activeTripsCount: activeTrips.length,
      closedTripsCount: closedTrips.length,
      partyPayables: obligationTotals.payableDue,
      partyReceivables: obligationTotals.receivableDue,
      liquidityTotal: toFixed2(liquidityTotal),
      warehouseBookValue: inventoryVal.warehouseValue,
      tripWipValue: toFixed2(wipBalance),
      recognizedProfit: toFixed2(recognizedProfit),
    },
    trend6Months,
    totalTripsCount: trips.length,
    statusBreakdown,
    paymentProgress: {
      total: obligationTotals.payableTotal,
      settled: obligationTotals.payablePaid,
      remaining: obligationTotals.payableDue,
      percent: payPct,
    },
    collectionProgress: {
      total: obligationTotals.receivableTotal,
      settled: obligationTotals.receivableReceived,
      remaining: obligationTotals.receivableDue,
      percent: recPct,
    },
    alerts: [
      {
        id: 'awaiting-sales',
        label: 'Trips awaiting Saafi Bikri',
        count: arrivedAwaitingSales,
        to: '/trips?status=Arrived',
      },
      {
        id: 'pending-issues',
        label: 'Trips with pending Bardana issues',
        count: tripsWithPendingIssues,
        to: '/bardana/trip-issues',
      },
      {
        id: 'payable-docs',
        label: 'Outstanding payable documents',
        count: obligationTotals.payableCount,
        to: '/ledgers',
      },
      {
        id: 'receivable-docs',
        label: 'Outstanding receivable documents',
        count: obligationTotals.receivableCount,
        to: '/ledgers',
      },
    ],
    recentTrips,
    addJournalCheck: add(recognizedIncome, 0).toString(),
  };
}

function isObligationVoided(ob, voidedRefs) {
  if (ob.sourceType === 'Trip' && ob.receipt) {
    return voidedRefs.has(`Trip:${ob.tripId}`);
  }
  if (ob.sourceType === 'Inventory' && ob.receipt) {
    return voidedRefs.has(`Bardana:${ob.ref}`);
  }
  return false;
}

function computeObligationDue(ob, voidedRefs) {
  if (isObligationVoided(ob, voidedRefs)) return D(0);
  return getObligationDue(ob);
}

export function buildDailyReportRecords(state) {
  const {
    trips = [],
    docs = [],
    issues = [],
    returns = [],
    voids = [],
    businessExpenses = [],
    coa = [],
  } = state;

  const obligations = extractObligations(state);
  const voucherParentEpochs = buildVoucherParentEpochMap(obligations);
  const voidedRefs = new Set(voids.map((v) => `${v.kind}:${v.source}`));
  const tripMap = new Map(trips.map((t) => [t.id, t]));
  const saleInvoices = new Set(docs.filter((d) => d.kind === 'Sale').map((d) => d.invoice || d.id));
  const out = [];

  const put = (rec) => {
    out.push({
      id: `${rec.event}-${rec.ref}-${rec.date}-${out.length}`,
      side: 'out',
      kind: '',
      date: '',
      ref: '',
      billRef: '',
      partyId: null,
      partyName: '—',
      desc: '',
      account: '',
      booked: '0.00',
      recognizedIncome: '0.00',
      recognizedExpense: '0.00',
      cashIn: '0.00',
      cashOut: '0.00',
      billDueNow: null,
      event: '',
      docs: [],
      sourceKind: '',
      tripId: null,
      ...rec,
    });
  };

  // 1. Original source bills (excluding opening balances & supplier refund claims)
  const sourceGroups = new Map();
  for (const ob of obligations) {
    if (ob.sourceType === 'Opening' || ob.refundReturn) continue;
    const side = ob.receipt ? 'in' : 'out';
    const kind =
      ob.sourceType === 'Trip'
        ? ob.receipt
          ? 'Saafi Bikri'
          : ob.role === 'Supplier'
            ? 'Trip goods purchase'
            : ob.role === 'Broker'
              ? 'Brokerage'
              : ob.desc || ob.role
        : ob.receipt
          ? 'Bardana sale'
          : 'Bardana purchase';

    const key = JSON.stringify([side, ob.ref, ob.date, kind, ob.partyId || '', ob.partyName]);
    if (!sourceGroups.has(key)) {
      sourceGroups.set(key, {
        side,
        kind,
        ref: ob.ref,
        date: ob.date,
        partyId: ob.partyId || null,
        partyName: ob.partyName || '—',
        tripId: ob.tripId || null,
        sourceKind:
          ob.sourceType === 'Inventory' && ob.receipt
            ? 'Bardana'
            : ob.sourceType === 'Trip' && ob.receipt
              ? 'TripSale'
              : ob.sourceType === 'Trip'
                ? 'Trip'
                : 'Purchase',
        docs: [],
        descs: new Set(),
        amount: D(0),
        sourceId: ob.sourceId || ob.id || '',
        recordedAt: ob.recordedAt || '',
        seq: ob.seq ?? 0,
        phaseRank: side === 'in' ? 30 : 10,
      });
    }
    const grp = sourceGroups.get(key);
    grp.docs.push(ob);
    if (ob.desc) grp.descs.add(ob.desc);
    if (!grp.sourceId && (ob.sourceId || ob.id)) {
      grp.sourceId = ob.sourceId || ob.id;
    }
    if (ob.recordedAt && (!grp.recordedAt || ob.recordedAt < grp.recordedAt)) {
      grp.recordedAt = ob.recordedAt;
    }
    if (Number.isFinite(ob.seq) && (!grp.seq || ob.seq < grp.seq)) {
      grp.seq = ob.seq;
    }
    grp.amount = add(grp.amount, ob.amount);
  }

  for (const grp of sourceGroups.values()) {
    const due = sumBy(grp.docs, (ob) => computeObligationDue(ob, voidedRefs));
    put({
      side: grp.side,
      kind: grp.kind,
      date: grp.date,
      ref: grp.ref,
      partyId: grp.partyId,
      partyName: grp.partyName,
      desc: [...grp.descs].join('; '),
      booked: toFixed2(round2(grp.amount)),
      billDueNow: toFixed2(round2(due)),
      event: 'Original bill',
      docs: grp.docs,
      sourceKind: grp.sourceKind,
      tripId: grp.tripId,
      sourceId: grp.sourceId,
      recordedAt: grp.recordedAt,
      seq: grp.seq,
      phaseRank: grp.phaseRank,
    });
  }

  // 2. Actual settlements on actual payment/receipt date
  for (const ob of obligations) {
    const obEpoch = resolveCanonicalEpoch({
      recordedAt: ob.recordedAt || '',
      seq: ob.seq,
      sourceId: ob.sourceId || ob.id,
    });
    for (const p of ob.payments || []) {
      if (p.reversed) continue;
      const ref = p.voucher || p.id || ob.ref;
      const kind = ob.refundReturn
        ? 'Supplier refund received'
        : ob.sourceType === 'Opening'
          ? 'Opening balance settlement'
          : ob.receipt
            ? 'Payment received'
            : 'Payment made';
      const due = computeObligationDue(ob, voidedRefs);
      const paySeq = p.seq ?? ob.seq ?? 0;
      const payMeta = {
        recordedAt: p.recordedAt || p.createdAt || '',
        seq: paySeq,
        sourceId: p.id || ob.sourceId || ob.id || '',
        voucher: p.voucher || '',
      };
      const sameDateVoucherEpoch = p.voucher
        ? voucherParentEpochs.get(`${p.date}|${p.voucher}`) || 0
        : 0;
      const causalFloor =
        p.date === ob.date ? Math.max(obEpoch, sameDateVoucherEpoch) : sameDateVoucherEpoch;
      const _epoch =
        causalFloor > 0 && !(p.recordedAt || p.createdAt)
          ? Math.max(resolveCanonicalEpoch(payMeta), causalFloor)
          : undefined;
      put({
        side: ob.receipt ? 'in' : 'out',
        kind,
        date: p.date,
        ref,
        billRef: ob.ref,
        partyId: ob.partyId || null,
        partyName: ob.partyName || '—',
        desc: ob.desc || `Settlement for ${formatDisplayRef(ob.ref, state)}`,
        account: p.method || '',
        cashIn: ob.receipt ? toFixed2(p.amount) : '0.00',
        cashOut: ob.receipt ? '0.00' : toFixed2(p.amount),
        billDueNow: toFixed2(round2(due)),
        event: 'Settlement',
        docs: [ob],
        sourceKind: ob.sourceType === 'Trip' ? 'Trip' : ob.receipt ? 'Bardana' : 'Purchase',
        tripId: ob.tripId || null,
        sourceId: payMeta.sourceId,
        voucher: payMeta.voucher,
        recordedAt: payMeta.recordedAt,
        seq: paySeq,
        _epoch,
        phaseRank: 40,
      });
    }
  }

  // 3. Supplier returns (non-exchange)
  for (const r of returns) {
    if (r.exchange) continue;
    put({
      side: 'out',
      kind: 'Supplier return / credit',
      date: r.date,
      ref: r.id,
      billRef: r.billRef || r.purchaseId || '',
      partyId: r.partyId || null,
      partyName: r.party || '—',
      desc: `${r.itemName || r.itemId}${r.reason ? ` · ${r.reason}` : ''}`,
      booked: toFixed2(round2(mul(r.amount || 0, -1))),
      event: 'Purchase credit',
      sourceKind: 'Return',
      sourceId: r.id,
      recordedAt: r.recordedAt || '',
      seq: r.seq ?? 0,
      phaseRank: 32,
    });
  }

  // 4. General business operating expenses & reversals
  for (const exp of businessExpenses) {
    put({
      side: 'out',
      kind: exp.category,
      date: exp.date,
      ref: exp.id,
      partyName: exp.party || '—',
      desc: exp.description || exp.narration || exp.category,
      account: exp.method || '',
      booked: toFixed2(exp.amount),
      cashOut: toFixed2(exp.amount),
      event: 'Business expense',
      sourceKind: 'Expense',
      recordedAt: exp.recordedAt || '',
      seq: exp.seq ?? 0,
    });

    if (exp.reversal) {
      put({
        side: 'out',
        kind: exp.category,
        date: exp.reversal.date,
        ref: exp.reversal.id,
        billRef: exp.id,
        partyName: exp.party || '—',
        desc: `Reversal: ${exp.reversal.reason}`,
        account: exp.method || '',
        booked: toFixed2(round2(mul(exp.amount || 0, -1))),
        cashIn: toFixed2(exp.amount),
        event: 'Expense reversal',
        sourceKind: 'ExpenseReversal',
        recordedAt: exp.reversal.recordedAt || '',
        seq: exp.reversal.seq ?? 0,
      });
    }
  }

  // 5. Bardana trip consumption (noncash trip cost)
  for (const iss of issues) {
    for (const ev of iss.events || []) {
      if (!(Number(ev.used || 0) > 0)) continue;
      const usedCost = ev.usedCost ?? mul(ev.used, iss.rate || 0);
      put({
        side: 'out',
        kind: 'Bardana consumption',
        date: ev.date,
        ref: iss.tripId,
        partyName: 'Own stock',
        desc: `${iss.itemName || iss.itemId} · ${ev.used} units`,
        booked: toFixed2(round2(usedCost)),
        event: 'Trip cost (noncash)',
        sourceKind: 'Trip',
        tripId: iss.tripId,
        sourceId: iss.id,
        recordedAt: ev.recordedAt || iss.recordedAt || '',
        seq: ev.seq ?? iss.seq ?? 0,
      });
    }
  }

  // 6. Sale / Trip Voids
  for (const v of voids) {
    put({
      side: 'in',
      kind: 'Refund / void',
      date: v.date,
      ref: v.id,
      billRef: v.source,
      partyName: v.party || '—',
      desc: v.reason || `Void ${v.source}`,
      account: v.account || '',
      booked: toFixed2(round2(mul(v.amount || 0, -1))),
      cashOut: toFixed2(v.refund || 0),
      event: 'Reversal',
      sourceKind: v.kind === 'Trip' ? 'TripVoid' : 'BardanaVoid',
      tripId: v.kind === 'Trip' ? v.source : null,
      recordedAt: v.recordedAt || '',
      seq: v.seq ?? 0,
    });
  }

  // 7. Attach or emit journal income/expense recognition rows
  const journal = buildJournalEntries(state);
  for (const j of journal) {
    const meta = getAccountMeta(j.account, coa);
    if (!['Income', 'Expense'].includes(meta.type)) continue;
    const income = meta.type === 'Income' ? round2(sub(j.credit, j.debit)) : D(0);
    const expense = meta.type === 'Expense' ? round2(sub(j.debit, j.credit)) : D(0);

    const matched = out.find(
      (r) =>
        r.ref === j.ref &&
        r.date === j.date &&
        (meta.type === 'Income' ? r.side === 'in' : r.side === 'out') &&
        ((r.event === 'Original bill' && j.account === 'INVREV') ||
          (r.event === 'Business expense' && j.account === 'OPEX') ||
          (r.event === 'Expense reversal' && j.account === 'OPEX') ||
          (r.event === 'Reversal' && meta.type === 'Income'))
    );

    if (matched) {
      matched.recognizedIncome = toFixed2(add(matched.recognizedIncome, income));
      matched.recognizedExpense = toFixed2(add(matched.recognizedExpense, expense));
      continue;
    }

    const trip = tripMap.get(j.ref);
    let billDueNow = null;
    let tripDocs = [];
    if (meta.type === 'Income' && trip) {
      const tripTotals = calcTripTotals(trip, issues, voids);
      billDueNow = tripTotals.tripReceivable;
      tripDocs = obligations.filter((ob) => ob.tripId === trip.id && ob.receipt);
    }

    put({
      side: meta.type === 'Income' ? 'in' : 'out',
      kind: meta.name,
      date: j.date,
      ref: j.ref,
      partyId: trip?.rd?.id || null,
      partyName: j.party || trip?.rd?.name || '—',
      desc: j.desc || meta.name,
      recognizedIncome: toFixed2(income),
      recognizedExpense: toFixed2(expense),
      billDueNow,
      docs: tripDocs,
      event: 'Recognition / adjustment',
      sourceKind: trip ? 'Trip' : saleInvoices.has(j.ref) ? 'Bardana' : 'Journal',
      tripId: trip ? trip.id : null,
      sourceId: j.sourceId || '',
      recordedAt: j.recordedAt || '',
      seq: j.seq ?? 0,
      _epoch: j._epoch || 0,
      phaseRank: j.phaseRank ?? (trip ? 60 : meta.type === 'Expense' ? 31 : 35),
    });
  }

  // 8. Manual journal cash movements against P&L (exclude transfers and opening balances)
  const jvGroups = new Map();
  for (const j of journal.filter((x) => x.stream === 'Journal')) {
    const key = `${j.date}|${j.ref}`;
    if (!jvGroups.has(key)) jvGroups.set(key, []);
    jvGroups.get(key).push(j);
  }
  for (const group of jvGroups.values()) {
    const hasPL = group.some((x) =>
      ['Income', 'Expense'].includes(getAccountMeta(x.account, coa).type)
    );
    if (!hasPL) continue;
    for (const line of group.filter((x) => String(x.account).startsWith('L:'))) {
      const dr = D(line.debit || 0);
      const cr = D(line.credit || 0);
      put({
        side: dr.gt(0) ? 'in' : 'out',
        kind: 'Journal cash movement',
        date: line.date,
        ref: line.ref,
        desc: line.desc,
        account: line.account.slice(2),
        cashIn: toFixed2(dr),
        cashOut: toFixed2(cr),
        event: 'Cash posting',
        sourceKind: 'Journal',
        recordedAt: line.recordedAt || '',
        seq: line.seq ?? 0,
        _epoch: line._epoch || 0,
      });
    }
  }

  // Attach actionable settlement & void flags
  const enriched = out.map((r) => {
    const actionableOb = (r.docs || []).find(
      (ob) => !ob.anonymous && computeObligationDue(ob, voidedRefs).gt(0)
    );
    const settleTarget = actionableOb
      ? {
          partyId: actionableOb.partyId,
          partyName: actionableOb.partyName,
          direction: actionableOb.receipt ? 'RECEIPT' : 'PAY',
          tripId: actionableOb.tripId || null,
          obligationId: actionableOb.id,
        }
      : null;

    let voidTarget = null;
    if (r.side === 'in' && D(r.recognizedIncome).gt(0)) {
      if (saleInvoices.has(r.ref) && !voidedRefs.has(`Bardana:${r.ref}`)) {
        voidTarget = { kind: 'Bardana', id: r.ref };
      } else {
        const trip = tripMap.get(r.ref);
        if (
          trip &&
          trip.status === 'Closed' &&
          (trip.sales || []).length > 0 &&
          !voidedRefs.has(`Trip:${trip.id}`)
        ) {
          voidTarget = { kind: 'Trip', id: trip.id };
        }
      }
    }

    return {
      ...r,
      date: formatIsoDate(r.date),
      displayRef: formatDisplayRef(r.ref, state),
      displayBillRef: r.billRef ? formatDisplayRef(r.billRef, state) : '',
      settleTarget,
      voidTarget,
      _epoch: resolveCanonicalEpoch(r),
    };
  });

  return enriched.sort((a, b) => {
    const dCmp = a.date.localeCompare(b.date);
    if (dCmp !== 0) return dCmp;
    if ((a._epoch || 0) !== (b._epoch || 0)) return (a._epoch || 0) - (b._epoch || 0);
    if ((a.phaseRank ?? 99) !== (b.phaseRank ?? 99)) {
      return (a.phaseRank ?? 99) - (b.phaseRank ?? 99);
    }
    if ((a.seq || 0) !== (b.seq || 0)) return (a.seq || 0) - (b.seq || 0);
    return a.ref.localeCompare(b.ref) || a.event.localeCompare(b.event);
  });
}

function queryDailyReport(
  state,
  { from = '', to = '', category = '', account = '', search = '', side = '' } = {}
) {
  const all = buildDailyReportRecords(state);
  const sideRows = side ? all.filter((r) => r.side === side) : all;
  const categories = [...new Set(sideRows.map((r) => r.kind).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b)
  );
  const accounts = [...new Set(sideRows.map((r) => r.account).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b)
  );

  const q = String(search || '')
    .trim()
    .toLowerCase();
  const filtered = sideRows.filter((r) => {
    if (!isInsideRange(r.date, from, to)) return false;
    if (category && r.kind !== category) return false;
    if (account && r.account !== account) return false;
    if (q) {
      const hay = [
        r.ref,
        r.displayRef,
        r.billRef,
        r.displayBillRef,
        r.kind,
        r.partyName,
        r.desc,
        r.account,
        r.event,
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const totals = {
    booked: toFixed2(round2(sumBy(filtered, (r) => r.booked))),
    recognizedIncome: toFixed2(round2(sumBy(filtered, (r) => r.recognizedIncome))),
    recognizedExpense: toFixed2(round2(sumBy(filtered, (r) => r.recognizedExpense))),
    cashIn: toFixed2(round2(sumBy(filtered, (r) => r.cashIn))),
    cashOut: toFixed2(round2(sumBy(filtered, (r) => r.cashOut))),
  };

  return {
    rows: filtered,
    totals,
    categories,
    accounts,
    filters: { from, to, category, account, search, side },
    basis:
      'Recognized income/expense on journal date; settlements on actual payment date; opening balances and transfers excluded.',
    generatedAt: new Date().toISOString(),
  };
}

export function getIncomeExpenseReport(state, filters = {}) {
  return queryDailyReport(state, { ...filters, side: '' });
}

export function getDetailedIncomeReport(state, filters = {}) {
  return queryDailyReport(state, { ...filters, side: 'in' });
}

export function getDetailedExpensesReport(state, filters = {}) {
  return queryDailyReport(state, { ...filters, side: 'out' });
}

export function getOperatingPLReport(state, { from = '', to = '' } = {}) {
  const coa = state.coa || [];
  const businessExpenses = state.businessExpenses || [];
  const journal = buildJournalEntries(state).filter((j) => isInsideRange(j.date, from, to));

  const keySet = new Set(journal.map((j) => j.account));
  const keys = [...keySet];

  const revVal = (accKey) =>
    round2(
      sumBy(
        journal.filter((j) => j.account === accKey),
        (j) => sub(j.credit, j.debit)
      )
    );
  const expVal = (accKey) =>
    round2(
      sumBy(
        journal.filter((j) => j.account === accKey),
        (j) => sub(j.debit, j.credit)
      )
    );

  const incomeKeys = keys.filter((k) => getAccountMeta(k, coa).type === 'Income');
  const expenseKeys = keys.filter((k) => getAccountMeta(k, coa).type === 'Expense');

  const opRevKeys = incomeKeys.filter((k) => getAccountMeta(k, coa).group === 'Operating Revenue');
  const nonOpRevKeys = incomeKeys.filter(
    (k) => getAccountMeta(k, coa).group !== 'Operating Revenue'
  );

  const directKeys = expenseKeys.filter((k) =>
    ['Direct Costs', 'Cost of Goods Sold'].includes(getAccountMeta(k, coa).group)
  );
  const opexKeys = expenseKeys.filter((k) => getAccountMeta(k, coa).group === 'Operating Expenses');
  const otherExpKeys = expenseKeys.filter(
    (k) =>
      !['Direct Costs', 'Cost of Goods Sold', 'Operating Expenses'].includes(
        getAccountMeta(k, coa).group
      )
  );

  // Ensure standard operating revenue and direct cost lines always appear clearly
  const opRevDisplayKeys = [...new Set(['TRREV', 'INVREV', ...opRevKeys])];
  const operatingRevenue = opRevDisplayKeys.map((k) => ({
    key: k,
    name: getAccountMeta(k, coa).name,
    amount: toFixed2(revVal(k)),
  }));
  const totalOperatingRevenue = round2(sumBy(operatingRevenue, (r) => r.amount));

  const directDisplayKeys = [...new Set(['TRCOGS', 'INVCOGS', ...directKeys])];
  const directCosts = directDisplayKeys.map((k) => ({
    key: k,
    name: getAccountMeta(k, coa).name,
    amount: toFixed2(expVal(k)),
  }));
  const totalDirectCosts = round2(sumBy(directCosts, (r) => r.amount));
  const grossProfit = round2(sub(totalOperatingRevenue, totalDirectCosts));

  // Break OPEX down by business expense category (matching reversals by original expense ref)
  const expById = new Map();
  for (const b of businessExpenses) {
    expById.set(b.id, b.category);
    if (b.reversal) {
      expById.set(b.reversal.id, b.category);
    }
  }
  const opexJournal = journal.filter((j) => j.account === 'OPEX');
  const opexCategories = [
    ...new Set(opexJournal.map((j) => expById.get(j.ref) || 'Other operating expense entries')),
  ].sort((a, b) => a.localeCompare(b));

  const operatingExpenses = [];
  if (opexCategories.length) {
    for (const cat of opexCategories) {
      const catAmt = round2(
        sumBy(
          opexJournal.filter(
            (j) => (expById.get(j.ref) || 'Other operating expense entries') === cat
          ),
          (j) => sub(j.debit, j.credit)
        )
      );
      operatingExpenses.push({
        key: `OPEX:${cat}`,
        name: cat,
        amount: toFixed2(catAmt),
      });
    }
  } else {
    operatingExpenses.push({
      key: 'OPEX:NONE',
      name: 'General business expenses',
      amount: '0.00',
    });
  }

  for (const k of opexKeys) {
    if (k === 'OPEX') continue;
    operatingExpenses.push({
      key: k,
      name: getAccountMeta(k, coa).name,
      amount: toFixed2(expVal(k)),
    });
  }
  if (!opexKeys.includes('ADJ')) {
    const adjAmt = expVal('ADJ');
    if (!adjAmt.eq(0)) {
      operatingExpenses.push({
        key: 'ADJ',
        name: getAccountMeta('ADJ', coa).name,
        amount: toFixed2(adjAmt),
      });
    }
  }

  const totalOperatingExpenses = round2(sumBy(operatingExpenses, (r) => r.amount));
  const operatingProfit = round2(sub(grossProfit, totalOperatingExpenses));

  const otherIncome = nonOpRevKeys.map((k) => ({
    key: k,
    name: getAccountMeta(k, coa).name,
    amount: toFixed2(revVal(k)),
  }));
  const otherExpenses = otherExpKeys.map((k) => ({
    key: k,
    name: getAccountMeta(k, coa).name,
    amount: toFixed2(expVal(k)),
  }));

  const totalOtherIncome = round2(sumBy(otherIncome, (r) => r.amount));
  const totalOtherExpenses = round2(sumBy(otherExpenses, (r) => r.amount));
  const netProfit = round2(sub(add(operatingProfit, totalOtherIncome), totalOtherExpenses));

  return {
    operatingRevenue,
    totalOperatingRevenue: toFixed2(totalOperatingRevenue),
    directCosts,
    totalDirectCosts: toFixed2(totalDirectCosts),
    grossProfit: toFixed2(grossProfit),
    operatingExpenses,
    totalOperatingExpenses: toFixed2(totalOperatingExpenses),
    operatingProfit: toFixed2(operatingProfit),
    otherIncome,
    otherExpenses,
    totalOtherIncome: toFixed2(totalOtherIncome),
    totalOtherExpenses: toFixed2(totalOtherExpenses),
    netProfit: toFixed2(netProfit),
    filters: { from, to },
    basis:
      'Recognized journal entries in period; trip costs and Saafi Bikri recognized at closing; ADJ included in operating expenses.',
    generatedAt: new Date().toISOString(),
  };
}

export function getGeneralLedgerReport(
  state,
  { from = '', to = todayKarachi(), role = '', balanceType = '', search = '' } = {}
) {
  const parties = state.parties || [];
  const allObs = extractObligations(state);
  const q = String(search || '')
    .trim()
    .toLowerCase();

  const rows = parties
    .filter((p) => {
      if (role && p.type !== role) return false;
      if (q) {
        const partyRefs = allObs
          .filter((ob) =>
            ob.partyId ? ob.partyId === p.id : ob.role === p.type && ob.partyName === p.name
          )
          .map((ob) => ob.ref);
        const hay = [p.name, p.business, p.phone, ROLE_LABELS[p.type] || p.type, ...partyRefs]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .map((p) => {
      const events = getPartyStatementEvents(p, state);
      const bal = getPartyBalances(p, state, to || '9999-12-31', from);
      const openingVal = from
        ? round2(
            sumBy(
              events.filter((e) => e.date < from),
              (e) => sub(e.dr, e.cr)
            )
          )
        : D(bal.openingBalance || 0);
      const periodEvents = events.filter((e) => isInsideRange(e.date, from, to));
      const periodDebit = round2(sumBy(periodEvents, (e) => e.dr));
      const periodCredit = round2(sumBy(periodEvents, (e) => e.cr));

      return {
        id: p.id,
        name: p.name,
        business: p.business || '',
        phone: p.phone || '—',
        role: p.type,
        roleLabel: ROLE_LABELS[p.type] || p.type,
        openingNet: toFixed2(openingVal),
        openingLabel: formatOutstandingLabel(openingVal),
        grossBilled: bal.grossBilled,
        returnsTotal: bal.returnsTotal,
        netBilled: bal.netBilled,
        totalBilled: bal.totalBilled,
        totalPaid: bal.totalPaid,
        grossReceived: bal.grossReceived,
        refundPaid: bal.refundPaid,
        totalReceived: bal.totalReceived,
        periodDebit: toFixed2(periodDebit),
        periodCredit: toFixed2(periodCredit),
        receivable: bal.receivable,
        payable: bal.payable,
        closingNet: bal.net,
        outstandingLabel: bal.outstandingLabel,
      };
    })
    .filter((r) => {
      if (!balanceType) return true;
      const rec = D(r.receivable);
      const pay = D(r.payable);
      if (balanceType === 'r') return rec.gt(0);
      if (balanceType === 'p') return pay.gt(0);
      return rec.eq(0) && pay.eq(0);
    });

  const totalOpening = round2(sumBy(rows, (r) => r.openingNet));
  const totalGrossBilled = round2(sumBy(rows, (r) => r.grossBilled));
  const totalReturns = round2(sumBy(rows, (r) => r.returnsTotal));
  const totalBilled = round2(sumBy(rows, (r) => r.totalBilled));
  const totalPaid = round2(sumBy(rows, (r) => r.totalPaid));
  const totalGrossReceived = round2(sumBy(rows, (r) => r.grossReceived));
  const totalRefundPaid = round2(sumBy(rows, (r) => r.refundPaid));
  const totalReceived = round2(sumBy(rows, (r) => r.totalReceived));
  const totalDr = round2(sumBy(rows, (r) => r.periodDebit));
  const totalCr = round2(sumBy(rows, (r) => r.periodCredit));
  const totalRec = round2(sumBy(rows, (r) => r.receivable));
  const totalPay = round2(sumBy(rows, (r) => r.payable));
  const totalNet = round2(sub(totalRec, totalPay));

  return {
    rows,
    totals: {
      openingNet: toFixed2(totalOpening),
      openingLabel: formatOutstandingLabel(totalOpening),
      grossBilled: toFixed2(totalGrossBilled),
      returnsTotal: toFixed2(totalReturns),
      netBilled: toFixed2(totalBilled),
      totalBilled: toFixed2(totalBilled),
      totalPaid: toFixed2(totalPaid),
      grossReceived: toFixed2(totalGrossReceived),
      refundPaid: toFixed2(totalRefundPaid),
      totalReceived: toFixed2(totalReceived),
      periodDebit: toFixed2(totalDr),
      periodCredit: toFixed2(totalCr),
      receivable: toFixed2(totalRec),
      payable: toFixed2(totalPay),
      closingNet: toFixed2(totalNet),
      outstandingLabel: formatOutstandingLabel(totalNet),
    },
    filters: { from, to, role, balanceType, search },
    basis:
      'Consolidated party subledger balances as of To date; period debit/credit reflect movements in range.',
    generatedAt: new Date().toISOString(),
  };
}

function getSaleDocNetAmount(saleLine, docs) {
  const invKey = saleLine.invoice || saleLine.id;
  const invLines = docs.filter((d) => d.kind === 'Sale' && (d.invoice || d.id) === invKey);
  if (invLines.length <= 1) {
    return D(saleLine.invoiceNet ?? saleLine.total ?? mul(saleLine.qty || 0, saleLine.rate || 0));
  }
  const disc = D(invLines[0].invoiceDiscount || 0);
  if (disc.eq(0)) {
    return D(saleLine.total ?? mul(saleLine.qty || 0, saleLine.rate || 0));
  }
  const lineGross = D(saleLine.total ?? mul(saleLine.qty || 0, saleLine.rate || 0));
  const totalGross = sumBy(invLines, (l) => l.total ?? mul(l.qty || 0, l.rate || 0));
  if (totalGross.eq(0)) return D(0);
  return round2(sub(lineGross, mul(disc, div(lineGross, totalGross))));
}

export function getBardanaStockReport(
  state,
  { from = '', to = todayKarachi(), itemId = '', search = '' } = {}
) {
  const items = state.items || [];
  const openStock = state.openStock || [];
  const docs = state.docs || [];
  const issues = state.issues || [];
  const returns = state.returns || [];
  const adjustments = state.adjustments || [];
  const voids = state.voids || [];

  const prevDate = from ? addDaysIso(from, -1) : '';
  const q = String(search || '')
    .trim()
    .toLowerCase();

  const matchingItems = items.filter((item) => {
    if (itemId && item.id !== itemId) return false;
    if (q) {
      const hay = `${item.name || ''} ${item.capacityKg || ''} ${item.policy || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const rows = matchingItems.map((item) => {
    const priorLots = prevDate ? buildWarehouseLots(item, state, prevDate) : [];
    const periodOpenings = openStock.filter(
      (x) => x.itemId === item.id && isInsideRange(x.date, from, to)
    );
    const openingQty =
      priorLots.reduce((acc, l) => acc + Number(l.qty || 0), 0) +
      periodOpenings.reduce((acc, x) => acc + Number(x.qty || 0), 0);
    const openingValue = round2(
      add(
        sumBy(priorLots, (l) => mul(l.qty, l.rate)),
        sumBy(periodOpenings, (x) => mul(x.qty, x.rate))
      )
    );

    const purchases = docs.filter(
      (x) => x.itemId === item.id && x.kind === 'Purchase' && isInsideRange(x.date, from, to)
    );
    const purchasedQty = purchases.reduce((acc, x) => acc + Number(x.qty || 0), 0);
    const purchaseValue = round2(sumBy(purchases, (x) => x.total ?? mul(x.qty || 0, x.rate || 0)));
    const avgPurchaseRate =
      purchasedQty > 0 ? toFixed2(round2(div(purchaseValue, purchasedQty))) : null;

    const sales = docs.filter(
      (x) => x.itemId === item.id && x.kind === 'Sale' && isInsideRange(x.date, from, to)
    );
    const voidedSales = voids
      .filter((v) => v.kind === 'Bardana' && isInsideRange(v.date, from, to))
      .flatMap((v) =>
        docs.filter(
          (x) => x.itemId === item.id && x.kind === 'Sale' && (x.invoice || x.id) === v.source
        )
      );

    const soldQty =
      sales.reduce((acc, x) => acc + Number(x.qty || 0), 0) -
      voidedSales.reduce((acc, x) => acc + Number(x.qty || 0), 0);
    const netSaleValue = round2(
      sub(
        sumBy(sales, (x) => getSaleDocNetAmount(x, docs)),
        sumBy(voidedSales, (x) => getSaleDocNetAmount(x, docs))
      )
    );
    const avgSaleRate = soldQty !== 0 ? toFixed2(round2(div(netSaleValue, soldQty))) : null;
    const cogs = round2(
      sub(
        sumBy(sales, (x) => x.cogs || 0),
        sumBy(voidedSales, (x) => x.cogs || 0)
      )
    );
    const profit = round2(sub(netSaleValue, cogs));

    const itemIssues = issues.filter((x) => x.itemId === item.id);
    const usedEvents = itemIssues.flatMap((iss) =>
      (iss.events || [])
        .filter((ev) => Number(ev.used || 0) > 0 && isInsideRange(ev.date, from, to))
        .map((ev) => ({ ...ev, issueRate: iss.rate || 0 }))
    );
    const tripUsedQty = usedEvents.reduce((acc, ev) => acc + Number(ev.used || 0), 0);
    const tripUsedCost = round2(
      sumBy(usedEvents, (ev) => ev.usedCost ?? mul(ev.used, ev.issueRate))
    );

    const supplierReturnQty = returns
      .filter((r) => r.itemId === item.id && !r.exchange && isInsideRange(r.date, from, to))
      .reduce((acc, r) => acc + Number(r.qty || 0), 0);

    const damageAdjustments = adjustments.filter(
      (a) => a.itemId === item.id && Number(a.delta) < 0 && isInsideRange(a.date, from, to)
    );
    const damageQty = damageAdjustments.reduce((acc, a) => acc + Math.abs(Number(a.delta || 0)), 0);
    const damageValue = round2(
      sumBy(damageAdjustments, (a) => a.cost ?? mul(Math.abs(a.delta || 0), a.rate || 0))
    );

    const gainAdjustments = adjustments.filter(
      (a) =>
        a.itemId === item.id &&
        Number(a.delta) > 0 &&
        !a.voidRestore &&
        isInsideRange(a.date, from, to)
    );
    const gainQty = gainAdjustments.reduce((acc, a) => acc + Number(a.delta || 0), 0);
    const gainValue = round2(
      sumBy(gainAdjustments, (a) => a.cost ?? mul(a.delta || 0, a.rate || 0))
    );

    const totalStockInQty = purchasedQty + gainQty;
    const totalStockOutQty = soldQty + tripUsedQty + supplierReturnQty + damageQty;

    const endLots = buildWarehouseLots(item, state, to || '9999-12-31');
    const availableQty = endLots.reduce((acc, l) => acc + Number(l.qty || 0), 0);
    const stockValue = round2(sumBy(endLots, (l) => mul(l.qty, l.rate)));

    return {
      id: item.id,
      name: item.capacityKg ? `${item.name} (${item.capacityKg} KG)` : item.name,
      unit: item.unit || 'Piece',
      openingQty,
      openingValue: toFixed2(openingValue),
      purchasedQty,
      avgPurchaseRate,
      purchaseValue: toFixed2(purchaseValue),
      soldQty,
      avgSaleRate,
      netSaleValue: toFixed2(netSaleValue),
      cogs: toFixed2(cogs),
      profit: toFixed2(profit),
      tripUsedQty,
      tripUsedCost: toFixed2(tripUsedCost),
      supplierReturnQty,
      damageQty,
      damageValue: toFixed2(damageValue),
      gainQty,
      gainValue: toFixed2(gainValue),
      totalStockInQty,
      totalStockOutQty,
      availableQty,
      stockValue: toFixed2(stockValue),
    };
  });

  const totals = {
    openingQty: rows.reduce((acc, r) => acc + r.openingQty, 0),
    openingValue: toFixed2(round2(sumBy(rows, (r) => r.openingValue))),
    purchasedQty: rows.reduce((acc, r) => acc + r.purchasedQty, 0),
    purchaseValue: toFixed2(round2(sumBy(rows, (r) => r.purchaseValue))),
    soldQty: rows.reduce((acc, r) => acc + r.soldQty, 0),
    netSaleValue: toFixed2(round2(sumBy(rows, (r) => r.netSaleValue))),
    cogs: toFixed2(round2(sumBy(rows, (r) => r.cogs))),
    profit: toFixed2(round2(sumBy(rows, (r) => r.profit))),
    tripUsedQty: rows.reduce((acc, r) => acc + r.tripUsedQty, 0),
    tripUsedCost: toFixed2(round2(sumBy(rows, (r) => r.tripUsedCost))),
    supplierReturnQty: rows.reduce((acc, r) => acc + r.supplierReturnQty, 0),
    damageQty: rows.reduce((acc, r) => acc + r.damageQty, 0),
    damageValue: toFixed2(round2(sumBy(rows, (r) => r.damageValue))),
    gainQty: rows.reduce((acc, r) => acc + r.gainQty, 0),
    gainValue: toFixed2(round2(sumBy(rows, (r) => r.gainValue))),
    totalStockInQty: rows.reduce((acc, r) => acc + r.totalStockInQty, 0),
    totalStockOutQty: rows.reduce((acc, r) => acc + r.totalStockOutQty, 0),
    availableQty: rows.reduce((acc, r) => acc + r.availableQty, 0),
    stockValue: toFixed2(round2(sumBy(rows, (r) => r.stockValue))),
  };

  return {
    rows,
    totals,
    filters: { from, to, itemId, search },
    basis:
      'FIFO/FEFO lot valuation as of To date; net sales and COGS reflect dated POS sales net of dated voids.',
    generatedAt: new Date().toISOString(),
  };
}

export function getTripReport(
  state,
  { from = '', to = todayKarachi(), status = '', search = '' } = {}
) {
  const trips = state.trips || [];
  const issues = state.issues || [];
  const voids = state.voids || [];
  const q = String(search || '')
    .trim()
    .toLowerCase();

  const matchedTrips = trips.filter((t) => {
    if (status && t.status !== status) return false;
    const voidRec = voids.find((v) => v.kind === 'Trip' && v.source === t.id);
    const dates = [
      t.date,
      t.dispatchDate,
      t.arrivalDate,
      t.closedDate,
      ...(t.sales || []).map((s) => s.saleDate),
      voidRec?.date,
    ].filter(Boolean);
    if (!dates.some((d) => isInsideRange(d, from, to))) return false;
    if (q) {
      const hay = [
        t.id,
        t.truck,
        t.from,
        t.to,
        t.rd?.name,
        t.status,
        ...(t.goods || []).map((g) => `${g.supplier} ${g.broker} ${g.commodity}`),
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const rows = matchedTrips.map((t) => {
    const totals = calcTripTotals(t, issues, voids);
    const hasSales = (t.sales || []).length > 0;
    const otherExpenses = round2(add(totals.brokerageCost, totals.otherExpenses));
    return {
      id: t.id,
      truck: t.truck,
      route: `${t.from} → ${t.to}`,
      rdName: t.rd?.name || '—',
      registeredDate: t.date,
      dispatchDate: t.dispatchDate || '—',
      status: t.status,
      purchaseCost: totals.goodsCost,
      otherCost: toFixed2(otherExpenses),
      bardanaCost: totals.internalBardanaCost,
      totalCost: totals.tripCost,
      netSaafiBikri: totals.netSaafiBikri,
      hasSales,
      profitLoss: hasSales ? totals.tripResult : null,
      resultLabel: totals.resultLabel,
    };
  });

  const totals = {
    purchaseCost: toFixed2(round2(sumBy(rows, (r) => r.purchaseCost))),
    otherCost: toFixed2(round2(sumBy(rows, (r) => r.otherCost))),
    bardanaCost: toFixed2(round2(sumBy(rows, (r) => r.bardanaCost))),
    totalCost: toFixed2(round2(sumBy(rows, (r) => r.totalCost))),
    netSaafiBikri: toFixed2(round2(sumBy(rows, (r) => r.netSaafiBikri))),
    profitLoss: toFixed2(
      round2(
        sumBy(
          rows.filter((r) => r.hasSales),
          (r) => r.profitLoss
        )
      )
    ),
  };

  return {
    rows,
    totals,
    filters: { from, to, status, search },
    basis:
      'Operational trip cohort matching selected dates; amounts show complete trip record. Unsold trips excluded from profit totals.',
    generatedAt: new Date().toISOString(),
  };
}

export function getRefundVoidReport(
  state,
  { from = '', to = todayKarachi(), type = '', search = '' } = {}
) {
  const voids = state.voids || [];
  const returns = state.returns || [];
  const docs = state.docs || [];
  const trips = state.trips || [];
  const q = String(search || '')
    .trim()
    .toLowerCase();

  const records = [];
  const kindOrder = { return: 0, sale: 1, trip: 2, receipt: 3 };
  let seqIdx = 0;

  for (const v of voids) {
    const resolvedParty =
      v.party ||
      (v.kind === 'Trip'
        ? trips.find((t) => t.id === v.source)?.rd?.name
        : docs.find((d) => d.kind === 'Sale' && (d.invoice || d.id) === v.source)?.party) ||
      '—';
    const recCancelled = toFixed2(v.cancelled ?? sub(v.amount || 0, v.refund || 0));
    records.push({
      id: v.id,
      kind: v.kind === 'Trip' ? 'trip' : 'sale',
      typeLabel: v.kind === 'Trip' ? 'Trip sale void' : 'Bardana sale void',
      effectiveDate: formatIsoDate(v.date),
      ref: v.id,
      displayRef: formatDisplayRef(v.id, state),
      originalBill: v.source,
      displayOriginalBill: formatDisplayRef(v.source, state),
      party: resolvedParty,
      account: v.account || '—',
      creditVoidAmount: toFixed2(v.amount || 0),
      cashOut: toFixed2(v.refund || 0),
      cashIn: '0.00',
      payableCancelled: '0.00',
      receivableCancelled: recCancelled,
      cancelledDue: recCancelled,
      actor: v.actor || 'Not recorded',
      recordedAt: v.recordedAt || '',
      seq: v.seq ?? (seqIdx += 1),
      narration: v.reason || '—',
      sourceLink: v.kind === 'Trip' ? `/trips/${v.source}` : `/bardana/invoices/${v.source}`,
    });
  }

  for (const r of returns) {
    if (r.exchange) continue;
    const payCancelled = toFixed2(r.payableCredit ?? sub(r.amount || 0, r.refundDue || 0));
    records.push({
      id: r.id,
      kind: 'return',
      typeLabel: 'Supplier return',
      effectiveDate: formatIsoDate(r.date),
      ref: r.id,
      displayRef: formatDisplayRef(r.id, state),
      originalBill: r.billRef || r.purchaseId || '—',
      displayOriginalBill: formatDisplayRef(r.billRef || r.purchaseId || '—', state),
      party: r.party || '—',
      account: '—',
      creditVoidAmount: toFixed2(r.amount || 0),
      cashOut: '0.00',
      cashIn: '0.00',
      payableCancelled: payCancelled,
      receivableCancelled: '0.00',
      cancelledDue: payCancelled,
      actor: r.actor || 'Not recorded',
      recordedAt: r.recordedAt || '',
      seq: r.seq ?? (seqIdx += 1),
      narration: r.reason || '—',
      sourceLink: '/bardana/movements',
    });

    for (const p of r.refundPayments || []) {
      if (p.reversed) continue;
      records.push({
        id: `${r.id}-${p.voucher || p.id}`,
        kind: 'receipt',
        typeLabel: 'Supplier refund collection',
        effectiveDate: formatIsoDate(p.date),
        ref: p.voucher || p.id || r.id,
        displayRef: formatDisplayRef(p.voucher || p.id || r.id, state),
        originalBill: r.id,
        displayOriginalBill: formatDisplayRef(r.id, state),
        party: r.party || '—',
        account: p.method || '—',
        creditVoidAmount: '0.00',
        cashOut: '0.00',
        cashIn: toFixed2(p.amount || 0),
        payableCancelled: '0.00',
        receivableCancelled: '0.00',
        cancelledDue: '0.00',
        actor: p.actor || r.actor || 'Not recorded',
        recordedAt: p.recordedAt || r.recordedAt || '',
        seq: p.seq ?? (seqIdx += 1),
        narration: p.ref || r.reason || 'Supplier refund collected',
        sourceLink: '/bardana/movements',
      });
    }
  }

  const filtered = records
    .filter((rec) => {
      if (!isInsideRange(rec.effectiveDate, from, to)) return false;
      if (type && rec.kind !== type) return false;
      if (q) {
        const hay = [
          rec.ref,
          rec.displayRef,
          rec.originalBill,
          rec.displayOriginalBill,
          rec.typeLabel,
          rec.party,
          rec.account,
          rec.actor,
          rec.narration,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const dCmp = a.effectiveDate.localeCompare(b.effectiveDate);
      if (dCmp !== 0) return dCmp;
      if (a.recordedAt && b.recordedAt) {
        const tCmp = a.recordedAt.localeCompare(b.recordedAt);
        if (tCmp !== 0) return tCmp;
      }
      const kCmp = (kindOrder[a.kind] ?? 9) - (kindOrder[b.kind] ?? 9);
      if (kCmp !== 0) return kCmp;
      if (a.seq !== b.seq) return a.seq - b.seq;
      return a.ref.localeCompare(b.ref);
    });

  const payableCancelled = toFixed2(round2(sumBy(filtered, (r) => r.payableCancelled)));
  const receivableCancelled = toFixed2(round2(sumBy(filtered, (r) => r.receivableCancelled)));

  const totals = {
    creditVoidAmount: toFixed2(round2(sumBy(filtered, (r) => r.creditVoidAmount))),
    cashOut: toFixed2(round2(sumBy(filtered, (r) => r.cashOut))),
    cashIn: toFixed2(round2(sumBy(filtered, (r) => r.cashIn))),
    payableCancelled,
    receivableCancelled,
    cancelledDue: toFixed2(add(payableCancelled, receivableCancelled)),
  };

  return {
    rows: filtered,
    totals,
    filters: { from, to, type, search },
    basis:
      'Source-linked sale voids, supplier returns, cash refunds, and payable/receivable cancellations on their respective effective dates.',
    generatedAt: new Date().toISOString(),
  };
}
