import { D, add, mul, round2, sub, sumBy, toFixed2 } from './money';
import { formatDisplayRef } from './references';
import { calcPurchaseLine, calcTripTotals } from './trips';
import { isManualBrokerage } from './tripBrokerage.mjs';
import { getObligationDue } from './settlements';

export function extractBase36Timestamp(ref) {
  const match = String(ref || '').match(/^[A-Z]+-([0-9a-z]{7,10})-[A-Z0-9]{4}$/i);
  if (!match) return 0;
  const ts = parseInt(match[1], 36);
  return ts >= 1500000000000 && ts <= 2500000000000 ? ts : 0;
}

export function resolveCanonicalEpoch(entry) {
  if (Number.isFinite(entry?._epoch) && entry._epoch > 0) return entry._epoch;
  const tsCandidate = entry?.recordedAt || entry?.closedAt || entry?.createdAt || '';
  if (tsCandidate) {
    const parsed = Date.parse(tsCandidate);
    if (Number.isFinite(parsed)) return parsed;
  }
  if (Number.isFinite(entry?.seq) && entry.seq >= 1500000000000) {
    return entry.seq;
  }
  const idTs =
    extractBase36Timestamp(entry?.ref) ||
    extractBase36Timestamp(entry?.sourceId) ||
    extractBase36Timestamp(entry?.billRef) ||
    extractBase36Timestamp(entry?.voucher);
  if (idTs) return idTs;
  return 0;
}

export const COA_BASE = {
  WIP: { name: 'Trip work in progress', type: 'Asset', group: 'Current Assets', system: true },
  STOCK: { name: 'Inventory — warehouse', type: 'Asset', group: 'Current Assets', system: true },
  SITE: {
    name: 'Inventory — issued to site',
    type: 'Asset',
    group: 'Current Assets',
    system: true,
  },
  AR: { name: 'Party receivables', type: 'Asset', group: 'Current Assets', system: true },
  AP: { name: 'Party payables', type: 'Liability', group: 'Current Liabilities', system: true },
  DEFER: {
    name: 'Saafi Bikri pending trip closing',
    type: 'Liability',
    group: 'Current Liabilities',
    system: true,
  },
  EQ: { name: 'Opening equity / capital', type: 'Equity', group: 'Equity', system: true },
  OWNCAP: { name: 'Owner contributed capital', type: 'Equity', group: 'Equity', system: true },
  DRAW: { name: 'Owner drawings', type: 'Equity', group: 'Equity', system: true },
  TRREV: { name: 'Saafi Bikri revenue', type: 'Income', group: 'Operating Revenue', system: true },
  INVREV: {
    name: 'Inventory sales revenue',
    type: 'Income',
    group: 'Operating Revenue',
    system: true,
  },
  TRCOGS: { name: 'Trip cost of sales', type: 'Expense', group: 'Direct Costs', system: true },
  INVCOGS: {
    name: 'Inventory cost of goods sold',
    type: 'Expense',
    group: 'Direct Costs',
    system: true,
  },
  OPEX: {
    name: 'Business operating expenses',
    type: 'Expense',
    group: 'Operating Expenses',
    system: true,
  },
  ADJ: {
    name: 'Stock reconciliation loss / gain',
    type: 'Expense',
    group: 'Operating Expenses',
    system: true,
  },
};

export function liquidityKey(accountLabel) {
  return `L:${accountLabel || 'Unassigned legacy'}`;
}

export function getAccountMeta(key, customCoa = []) {
  if (COA_BASE[key]) return COA_BASE[key];
  if (String(key).startsWith('L:')) {
    return { name: key.slice(2), type: 'Asset', group: 'Cash & Bank', system: false };
  }
  const custom = (customCoa || []).find((c) => c.id === key);
  if (custom) {
    return { name: custom.name, type: custom.kind, group: custom.group, system: false };
  }
  return { name: key, type: 'Other', group: 'Other', system: false };
}

export function extractObligations(state) {
  const obligations = [];
  const { trips = [], docs = [], openParty = [], returns = [] } = state;

  for (const op of openParty) {
    obligations.push({
      id: op.id,
      ref: op.id,
      sourceId: op.id,
      date: op.date,
      partyId: op.partyId,
      partyName: op.party,
      role: op.type,
      receipt: Boolean(op.receipt),
      amount: toFixed2(op.amount),
      payments: op.payments || [],
      credits: [],
      sourceType: 'Opening',
      desc: `Opening balance${op.ref ? ` · ${op.ref}` : ''}`,
      recordedAt: op.recordedAt || '',
      seq: op.seq,
    });
  }

  for (const t of trips) {
    (t.goods || []).forEach((g, idx) => {
      const calc = calcPurchaseLine(g);
      obligations.push({
        id: g.id || `${t.id}-GOODS-${idx}`,
        ref: `${t.id}-G${idx + 1}`,
        sourceId: g.id || '',
        date: g.date || t.date,
        partyId: g.supplierId || null,
        partyName: g.supplier || 'Cash Supplier',
        role: 'Supplier',
        receipt: false,
        amount: calc.purchaseAmount,
        payments: g.payments || [],
        credits: [],
        sourceType: 'Trip',
        tripId: t.id,
        anonymous: Boolean(g.anonymous),
        desc: `${g.commodity || 'Commodity'} · ${g.entryQty ?? g.qty} ${g.entryUnit || 'KG'}`,
        recordedAt: g.recordedAt || t.recordedAt || '',
        seq: g.seq ?? t.seq,
      });
      if (D(calc.brokerageAmount).gt(0)) {
        obligations.push({
          id: g.brokerObId || `${t.id}-BROKER-${idx}`,
          ref: `${t.id}-B${idx + 1}`,
          sourceId: g.brokerObId || g.id || '',
          date: g.date || t.date,
          partyId: g.brokerId || null,
          partyName: g.broker || 'Broker',
          role: 'Broker',
          receipt: false,
          amount: calc.brokerageAmount,
          payments: g.bpay || [],
          credits: [],
          sourceType: 'Trip',
          tripId: t.id,
          desc: isManualBrokerage(g) ? 'Brokerage · Manual Amount' : `Brokerage · ${calc.weightKg} KG`,
          recordedAt: g.recordedAt || t.recordedAt || '',
          seq: g.seq ?? t.seq,
        });
      }
    });

    (t.expenses || []).forEach((ex, idx) => {
      obligations.push({
        id: ex.id || `${t.id}-EXP-${idx}`,
        ref: `${t.id}-E${idx + 1}`,
        sourceId: ex.id || '',
        date: ex.date || t.date,
        partyId: ex.partyId || null,
        partyName: ex.party || 'Cash Expense',
        role: ex.role || 'Other',
        receipt: false,
        amount: toFixed2(ex.amount || 0),
        payments: ex.payments || [],
        credits: [],
        sourceType: 'Trip',
        tripId: t.id,
        anonymous: Boolean(ex.anonymous),
        desc: ex.type || 'Trip Expense',
        recordedAt: ex.recordedAt || t.recordedAt || '',
        seq: ex.seq ?? t.seq,
      });
    });

    (t.sales || []).forEach((s, idx) => {
      obligations.push({
        id: s.id || `${t.id}-SALE-${idx}`,
        ref: `${t.id}-S${idx + 1}`,
        sourceId: s.id || '',
        date: s.saleDate || t.date,
        partyId: t.rd?.id || null,
        partyName: t.rd?.name || s.customer || 'RD',
        role: 'Receiver',
        receipt: true,
        amount: toFixed2(s.net ?? s.amount ?? 0),
        payments: s.payments || [],
        credits: [],
        sourceType: 'Trip',
        tripId: t.id,
        desc: `Saafi Bikri update #${idx + 1}`,
        recordedAt: s.recordedAt || '',
        seq: s.seq,
      });
    });
  }

  const saleGroups = new Map();
  for (const d of docs) {
    if (d.kind === 'Sale') {
      const invKey = d.invoice || d.id;
      if (!saleGroups.has(invKey)) {
        saleGroups.set(invKey, []);
      }
      saleGroups.get(invKey).push(d);
      continue;
    }

    const docCredits = returns
      .filter((r) => !r.exchange && r.purchaseId === d.id && D(r.payableCredit || 0).gt(0))
      .map((r) => ({
        id: r.id,
        sourceId: r.id,
        date: r.date,
        amount: toFixed2(r.payableCredit),
        recordedAt: r.recordedAt || '',
        seq: r.seq,
      }));

    obligations.push({
      id: d.id,
      ref: d.id,
      date: d.date,
      partyId: d.partyId || null,
      partyName: d.party || 'Supplier',
      role: 'Bardana Vendor',
      receipt: false,
      amount: toFixed2(d.total ?? mul(d.qty || 0, d.rate || 0)),
      payments: d.payments || [],
      credits: docCredits,
      sourceType: 'Inventory',
      docKind: 'Purchase',
      desc: `Purchase · ${d.itemName || d.itemId}`,
      recordedAt: d.recordedAt || '',
      seq: d.seq,
    });
  }

  for (const [invKey, lines] of saleGroups.entries()) {
    const first = lines[0];
    const lineSum = sumBy(lines, (l) => l.total ?? mul(l.qty || 0, l.rate || 0));
    const invoiceNet =
      first.invoiceNet !== undefined
        ? D(first.invoiceNet)
        : sub(lineSum, first.invoiceDiscount || 0);
    const allPayments = lines.flatMap((l) => l.payments || []);
    obligations.push({
      id: invKey,
      ref: invKey,
      date: first.date,
      partyId: first.partyId || null,
      partyName: first.party || 'Walk-in Customer',
      role: 'Bardana Customer',
      receipt: true,
      anonymous: Boolean(first.walkIn),
      amount: toFixed2(invoiceNet),
      payments: allPayments,
      credits: [],
      sourceType: 'Inventory',
      docKind: 'Sale',
      desc: `POS Sale · ${lines.map((l) => `${l.itemName || l.itemId} (${l.qty})`).join(', ')}`,
      sourceId: first.id || '',
      recordedAt: first.recordedAt || '',
      seq: first.seq,
    });
  }

  for (const r of returns) {
    if (r.exchange) continue;
    if (D(r.refundDue || 0).gt(0)) {
      obligations.push({
        id: r.id,
        ref: r.id,
        sourceId: r.id,
        date: r.date,
        partyId: r.partyId || null,
        partyName: r.party,
        role: 'Bardana Vendor',
        receipt: true,
        amount: toFixed2(r.refundDue),
        payments: r.refundPayments || [],
        credits: [],
        sourceType: 'Inventory',
        refundReturn: true,
        desc: `Supplier return refund · ${r.billRef || r.id}`,
        recordedAt: r.recordedAt || '',
        seq: r.seq,
      });
    }
  }

  return obligations;
}

export function buildVoucherParentEpochMap(obligations = []) {
  const map = new Map();
  for (const ob of obligations) {
    const obEpoch = resolveCanonicalEpoch({
      recordedAt: ob.recordedAt || '',
      seq: ob.seq,
      sourceId: ob.sourceId || ob.id,
    });
    if (!(obEpoch > 0)) continue;
    for (const p of ob.payments || []) {
      if (p.reversed || !p.voucher || p.date !== ob.date) continue;
      const key = `${p.date}|${p.voucher}`;
      map.set(key, Math.max(map.get(key) || 0, obEpoch));
    }
  }
  return map;
}

export function buildJournalEntries(state) {
  const entries = [];
  const {
    bankAccounts = [],
    openStock = [],
    trips = [],
    docs = [],
    issues = [],
    adjustments = [],
    returns = [],
    voids = [],
    businessExpenses = [],
    transfers = [],
    manualJournals = [],
  } = state;

  let entrySeq = 0;
  const post = (
    date,
    ref,
    desc,
    debitAcc,
    creditAcc,
    rawAmount,
    party = '',
    stream = '',
    meta = {}
  ) => {
    const amount = round2(rawAmount || 0);
    if (amount.eq(0) || !date) return;
    let dr = debitAcc;
    let cr = creditAcc;
    let amt = amount;
    if (amt.lt(0)) {
      dr = creditAcc;
      cr = debitAcc;
      amt = amt.abs();
    }
    const amtStr = toFixed2(amt);
    const seq = meta.seq ?? (entrySeq += 1);
    const recordedAt = meta.recordedAt || '';
    const isOpening = Boolean(meta.isOpening || stream === 'Opening');
    const displayRef = formatDisplayRef(ref, state);
    entries.push(
      {
        date,
        ref,
        displayRef,
        desc,
        account: dr,
        debit: amtStr,
        credit: '0.00',
        party,
        stream,
        recordedAt,
        seq,
        sourceId: meta.sourceId || '',
        voucher: meta.voucher || '',
        phaseRank: meta.phaseRank,
        _epoch: meta._epoch || 0,
        isOpening,
      },
      {
        date,
        ref,
        displayRef,
        desc,
        account: cr,
        debit: '0.00',
        credit: amtStr,
        party,
        stream,
        recordedAt,
        seq,
        sourceId: meta.sourceId || '',
        voucher: meta.voucher || '',
        phaseRank: meta.phaseRank,
        _epoch: meta._epoch || 0,
        isOpening,
      }
    );
  };

  for (const acc of bankAccounts) {
    const label = `${acc.kind} · ${acc.name}`;
    post(
      acc.date,
      `OPEN-${acc.id}`,
      'Opening cash / bank',
      liquidityKey(label),
      'EQ',
      acc.amount,
      '',
      'Opening',
      { isOpening: true, recordedAt: acc.recordedAt, seq: acc.seq }
    );
  }

  for (const st of openStock) {
    post(
      st.date,
      `OPEN-${st.id}`,
      `Opening stock: ${st.itemName || st.itemId}`,
      'STOCK',
      'EQ',
      mul(st.qty || 0, st.rate || 0),
      '',
      'Opening',
      { isOpening: true, recordedAt: st.recordedAt, seq: st.seq }
    );
  }

  const obligations = extractObligations(state);
  const voucherParentEpochs = buildVoucherParentEpochMap(obligations);
  for (const ob of obligations) {
    if (ob.refundReturn) {
      // Handled via supplier return posting below
    } else if (ob.sourceType === 'Opening') {
      post(
        ob.date,
        ob.ref,
        ob.desc,
        ob.receipt ? 'AR' : 'EQ',
        ob.receipt ? 'EQ' : 'AP',
        ob.amount,
        ob.partyName,
        'Opening',
        {
          isOpening: true,
          recordedAt: ob.recordedAt,
          seq: ob.seq,
          sourceId: ob.sourceId || ob.id,
          phaseRank: 0,
        }
      );
    } else if (ob.sourceType === 'Inventory') {
      post(
        ob.date,
        ob.ref,
        ob.desc,
        ob.receipt ? 'AR' : 'STOCK',
        ob.receipt ? 'INVREV' : 'AP',
        ob.amount,
        ob.partyName,
        'Inventory',
        {
          recordedAt: ob.recordedAt,
          seq: ob.seq,
          sourceId: ob.sourceId || ob.id,
          phaseRank: ob.receipt ? 30 : 10,
        }
      );
    } else if (ob.sourceType === 'Trip') {
      post(
        ob.date,
        ob.ref,
        ob.desc,
        ob.receipt ? 'AR' : 'WIP',
        ob.receipt ? 'DEFER' : 'AP',
        ob.amount,
        ob.partyName,
        'Trips',
        {
          recordedAt: ob.recordedAt,
          seq: ob.seq,
          sourceId: ob.sourceId || ob.id,
          phaseRank: ob.receipt ? 30 : 10,
        }
      );
    }

    const obEpoch = resolveCanonicalEpoch({
      recordedAt: ob.recordedAt || '',
      seq: ob.seq,
      sourceId: ob.sourceId || ob.id,
    });
    for (const p of ob.payments || []) {
      if (p.reversed) continue;
      const payMeta = {
        recordedAt: p.recordedAt || p.createdAt || '',
        seq: p.seq ?? ob.seq,
        sourceId: p.id || ob.sourceId || ob.id,
        voucher: p.voucher || '',
        phaseRank: 40,
      };
      const sameDateVoucherEpoch = p.voucher
        ? voucherParentEpochs.get(`${p.date}|${p.voucher}`) || 0
        : 0;
      const causalFloor =
        p.date === ob.date ? Math.max(obEpoch, sameDateVoucherEpoch) : sameDateVoucherEpoch;
      if (causalFloor > 0 && !(p.recordedAt || p.createdAt)) {
        payMeta._epoch = Math.max(resolveCanonicalEpoch(payMeta), causalFloor);
      }
      post(
        p.date,
        p.voucher || p.id || ob.ref,
        `${ob.receipt ? 'Receipt' : 'Payment'} — ${formatDisplayRef(ob.ref, state)}`,
        ob.receipt ? liquidityKey(p.method) : 'AP',
        ob.receipt ? 'AR' : liquidityKey(p.method),
        p.amount,
        ob.partyName,
        ob.sourceType,
        payMeta
      );
    }
  }

  for (const d of docs.filter((x) => x.kind === 'Sale')) {
    post(
      d.date,
      d.invoice || d.id,
      `Inventory COGS — ${d.itemName || d.itemId}`,
      'INVCOGS',
      'STOCK',
      d.cogs || 0,
      d.party || '',
      'Inventory',
      { recordedAt: d.recordedAt, seq: d.seq, sourceId: d.id, phaseRank: 31 }
    );
  }

  for (const iss of issues) {
    const issueCost = iss.alloc?.length
      ? sumBy(iss.alloc, (a) => mul(a.qty, a.rate))
      : mul(iss.sent || 0, iss.rate || 0);
    post(
      iss.date,
      iss.tripId,
      `Issue inventory — ${iss.itemName || iss.itemId}`,
      'SITE',
      'STOCK',
      issueCost,
      '',
      'Trips',
      { recordedAt: iss.recordedAt, seq: iss.seq, sourceId: iss.id, phaseRank: 20 }
    );

    for (const ev of iss.events || []) {
      if (ev.used > 0) {
        const usedCost = ev.usedCost ?? mul(ev.used, iss.rate || 0);
        post(ev.date, iss.tripId, 'Consumed inventory', 'WIP', 'SITE', usedCost, '', 'Trips', {
          recordedAt: ev.recordedAt || iss.recordedAt,
          seq: ev.seq ?? iss.seq,
          sourceId: iss.id,
          phaseRank: 20,
        });
      }
      if (ev.back > 0) {
        const retCost = ev.returnAlloc?.length
          ? sumBy(ev.returnAlloc, (a) => mul(a.qty, a.rate))
          : mul(ev.back, iss.rate || 0);
        post(
          ev.date,
          iss.tripId,
          'Unused inventory returned',
          'STOCK',
          'SITE',
          retCost,
          '',
          'Trips',
          {
            recordedAt: ev.recordedAt || iss.recordedAt,
            seq: ev.seq ?? iss.seq,
            sourceId: iss.id,
            phaseRank: 21,
          }
        );
      }
    }
  }

  for (const ret of returns) {
    if (ret.exchange) continue;
    const totalVal = D(ret.amount || 0);
    const refundDue = D(ret.refundDue || 0);
    const apCredit = D(ret.payableCredit ?? sub(totalVal, refundDue));
    if (apCredit.gt(0)) {
      post(
        ret.date,
        ret.id,
        `Supplier return credit — ${ret.billRef || ''}`,
        'AP',
        'STOCK',
        apCredit,
        ret.party,
        'Inventory',
        { recordedAt: ret.recordedAt, seq: ret.seq, sourceId: ret.id, phaseRank: 32 }
      );
    }
    if (refundDue.gt(0)) {
      post(
        ret.date,
        ret.id,
        `Supplier return refund due — ${ret.billRef || ''}`,
        'AR',
        'STOCK',
        refundDue,
        ret.party,
        'Inventory',
        { recordedAt: ret.recordedAt, seq: ret.seq, sourceId: ret.id, phaseRank: 32 }
      );
    }
  }

  const voidRestoreRefs = new Set(voids.flatMap((v) => v.stockRefs || []));
  for (const adj of adjustments) {
    if (voidRestoreRefs.has(adj.id)) continue;
    post(
      adj.date,
      adj.id,
      `Stock tally — ${adj.itemName || adj.itemId}`,
      'STOCK',
      'ADJ',
      mul(adj.delta || 0, adj.rate || 0),
      '',
      'Inventory',
      { recordedAt: adj.recordedAt, seq: adj.seq }
    );
  }

  for (const t of trips.filter((x) => x.status === 'Closed')) {
    const closeDate = t.closedDate || t.date;
    const totals = calcTripTotals(t, issues, []);
    let closeEpoch = resolveCanonicalEpoch({
      recordedAt: t.closedAt || '',
      seq: t.closeSeq,
    });
    if (!closeEpoch) {
      const tripIssues = issues.filter((i) => i.tripId === t.id);
      const candidates = [
        resolveCanonicalEpoch({ recordedAt: t.recordedAt || '', seq: t.seq, sourceId: t.id }),
        ...(t.goods || []).map((g) =>
          resolveCanonicalEpoch({ recordedAt: g.recordedAt || '', seq: g.seq, sourceId: g.id })
        ),
        ...(t.expenses || []).map((ex) =>
          resolveCanonicalEpoch({ recordedAt: ex.recordedAt || '', seq: ex.seq, sourceId: ex.id })
        ),
        ...(t.sales || [])
          .filter((s) => (s.saleDate || t.date || '') <= closeDate)
          .map((s) =>
            resolveCanonicalEpoch({ recordedAt: s.recordedAt || '', seq: s.seq, sourceId: s.id })
          ),
        ...tripIssues.flatMap((iss) => [
          resolveCanonicalEpoch({
            recordedAt: iss.recordedAt || '',
            seq: iss.seq,
            sourceId: iss.id,
          }),
          ...(iss.events || [])
            .filter((ev) => (ev.date || '') <= closeDate)
            .map((ev) => resolveCanonicalEpoch({ recordedAt: ev.recordedAt || '', seq: ev.seq })),
        ]),
      ].filter((e) => Number.isFinite(e) && e > 0);
      closeEpoch = candidates.length ? Math.max(...candidates) : 0;
    }

    const closeMeta = {
      recordedAt: t.closedAt || '',
      seq: t.closeSeq ?? t.seq,
      _epoch: closeEpoch,
      phaseRank: 60,
    };
    post(
      closeDate,
      t.id,
      'Recognize Saafi Bikri at trip close',
      'DEFER',
      'TRREV',
      totals.grossSaafiBikri,
      t.rd?.name || '',
      'Trips',
      closeMeta
    );
    post(
      closeDate,
      t.id,
      'Recognize completed trip cost',
      'TRCOGS',
      'WIP',
      totals.tripCost,
      '',
      'Trips',
      closeMeta
    );
  }

  for (const v of voids) {
    const revAcc = v.kind === 'Trip' ? 'TRREV' : 'INVREV';
    post(
      v.date,
      v.id,
      `Void ${v.source}`,
      revAcc,
      'AR',
      v.amount,
      v.party,
      v.kind === 'Trip' ? 'Trips' : 'Inventory',
      { recordedAt: v.recordedAt, seq: v.seq }
    );
    if (D(v.refund || 0).gt(0)) {
      post(
        v.date,
        v.id,
        `Refund ${v.source}`,
        'AR',
        liquidityKey(v.account),
        v.refund,
        v.party,
        v.kind === 'Trip' ? 'Trips' : 'Inventory',
        { recordedAt: v.recordedAt, seq: v.seq }
      );
    }
    if (v.kind === 'Bardana' && D(v.cogs || 0).gt(0)) {
      post(
        v.date,
        v.id,
        `Restore original sale cost ${v.source}`,
        'STOCK',
        'INVCOGS',
        v.cogs,
        v.party,
        'Inventory'
      );
    }
  }

  for (const exp of businessExpenses) {
    post(
      exp.date,
      exp.id,
      exp.category,
      'OPEX',
      liquidityKey(exp.method),
      exp.amount,
      exp.party || '',
      'Business',
      { recordedAt: exp.recordedAt, seq: exp.seq }
    );
    if (exp.reversal) {
      post(
        exp.reversal.date,
        exp.reversal.id,
        `Reversal: ${exp.category} · ${exp.reversal.reason}`,
        liquidityKey(exp.method),
        'OPEX',
        exp.amount,
        exp.party || '',
        'Business',
        { recordedAt: exp.reversal.recordedAt, seq: exp.reversal.seq }
      );
    }
  }

  for (const tr of transfers) {
    post(
      tr.date,
      tr.id,
      tr.ref || 'Internal transfer',
      liquidityKey(tr.to),
      liquidityKey(tr.from),
      tr.amount,
      '',
      'Transfer',
      { recordedAt: tr.recordedAt, seq: tr.seq }
    );
  }

  for (const jv of manualJournals) {
    if (Array.isArray(jv.lines) && jv.lines.length) {
      const jvSeq = jv.seq ?? (entrySeq += 1);
      for (const ln of jv.lines) {
        const dr = round2(ln.debit || 0);
        const cr = round2(ln.credit || 0);
        if (dr.eq(0) && cr.eq(0)) continue;
        entries.push({
          date: jv.date,
          ref: jv.id,
          displayRef: formatDisplayRef(jv.id, state),
          desc: jv.desc || ln.desc || 'Journal voucher',
          account: ln.account,
          debit: toFixed2(dr),
          credit: toFixed2(cr),
          party: '',
          stream: 'Journal',
          recordedAt: jv.recordedAt || '',
          seq: jvSeq,
          isOpening: false,
        });
      }
    } else {
      post(jv.date, jv.id, jv.desc, jv.debit, jv.credit, jv.amount, '', 'Journal', {
        recordedAt: jv.recordedAt,
        seq: jv.seq,
      });
    }
  }

  for (const e of entries) {
    e._epoch = resolveCanonicalEpoch(e);
  }

  return entries.sort((a, b) => {
    const dCmp = a.date.localeCompare(b.date);
    if (dCmp !== 0) return dCmp;
    const openA = Boolean(a.isOpening);
    const openB = Boolean(b.isOpening);
    if (openA !== openB) return openA ? -1 : 1;
    if (a._epoch !== b._epoch) return a._epoch - b._epoch;
    if ((a.phaseRank ?? 99) !== (b.phaseRank ?? 99)) {
      return (a.phaseRank ?? 99) - (b.phaseRank ?? 99);
    }
    if ((a.seq || 0) !== (b.seq || 0)) return (a.seq || 0) - (b.seq || 0);
    return a.ref.localeCompare(b.ref);
  });
}

export function getAccountBalance(journal, accountKey, asOfDate = '9999-12-31') {
  return round2(
    sumBy(
      journal.filter((j) => j.account === accountKey && j.date <= asOfDate),
      (j) => sub(j.debit, j.credit)
    )
  );
}

export function getLiquidityKeys(state, journal) {
  const keys = new Set();
  for (const acc of state.bankAccounts || []) {
    keys.add(liquidityKey(`${acc.kind} · ${acc.name}`));
  }
  for (const j of journal) {
    if (String(j.account).startsWith('L:')) keys.add(j.account);
  }
  return [...keys];
}

export function getJournalTotalsCheck(journal) {
  const totalDebit = round2(sumBy(journal, (j) => j.debit));
  const totalCredit = round2(sumBy(journal, (j) => j.credit));
  return {
    totalDebit: toFixed2(totalDebit),
    totalCredit: toFixed2(totalCredit),
    difference: toFixed2(sub(totalDebit, totalCredit)),
    balanced: totalDebit.eq(totalCredit),
  };
}

export function getObligationTotalsByDirection(state, asOfDate = '9999-12-31') {
  const obligations = extractObligations(state);
  const voidedRefs = new Set((state.voids || []).map((v) => `${v.kind}:${v.source}`));
  let payableTotal = D(0);
  let payablePaid = D(0);
  let payableDue = D(0);
  let payableCount = 0;

  let receivableTotal = D(0);
  let receivableReceived = D(0);
  let receivableDue = D(0);
  let receivableCount = 0;

  for (const ob of obligations) {
    if (ob.date > asOfDate) continue;
    const isVoided =
      (ob.sourceType === 'Trip' && ob.receipt && voidedRefs.has(`Trip:${ob.tripId}`)) ||
      (ob.sourceType === 'Inventory' && ob.receipt && voidedRefs.has(`Bardana:${ob.ref}`));
    if (isVoided) continue;

    const amt = D(ob.amount);
    const due = getObligationDue(ob, asOfDate);
    const settled = sub(amt, due);

    if (ob.receipt) {
      receivableTotal = add(receivableTotal, amt);
      receivableReceived = add(receivableReceived, settled);
      receivableDue = add(receivableDue, due);
      if (due.gt(0)) receivableCount += 1;
    } else {
      payableTotal = add(payableTotal, amt);
      payablePaid = add(payablePaid, settled);
      payableDue = add(payableDue, due);
      if (due.gt(0)) payableCount += 1;
    }
  }

  return {
    payableTotal: toFixed2(payableTotal),
    payablePaid: toFixed2(payablePaid),
    payableDue: toFixed2(payableDue),
    payableCount,
    receivableTotal: toFixed2(receivableTotal),
    receivableReceived: toFixed2(receivableReceived),
    receivableDue: toFixed2(receivableDue),
    receivableCount,
  };
}
