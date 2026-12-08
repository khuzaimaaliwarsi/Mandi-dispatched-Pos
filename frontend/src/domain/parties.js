import { D, add, round2, sub, sumBy, toFixed2 } from './money';
import {
  buildVoucherParentEpochMap,
  extractObligations,
  resolveCanonicalEpoch,
} from './accounting';
import { getObligationDue } from './settlements';
import { formatDisplayRef } from './references';
import { formatIsoDate, todayKarachi } from './dates';

export function isObligationForParty(ob, party) {
  if (!ob || !party || ob.anonymous) return false;
  if (ob.partyId) return ob.partyId === party.id;
  return ob.role === party.type && ob.partyName === party.name;
}

export function formatOutstandingLabel(signedAmount) {
  const val = round2(signedAmount || 0);
  if (val.gt(0)) {
    return `${val.toNumber().toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Receivable`;
  }
  if (val.lt(0)) {
    return `${val.abs().toNumber().toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Payable`;
  }
  return '0.00 Balanced';
}

export function formatBalanceSide(signedAmount) {
  return formatOutstandingLabel(signedAmount);
}

export function getBilledColumnLabel(internalRole = '', prefix = 'Total') {
  const p = prefix ? `${prefix} ` : '';
  switch (internalRole) {
    case 'Supplier':
    case 'Bardana Vendor':
    case 'Direct Vendor':
      return `${p}Purchases`;
    case 'Receiver':
    case 'Bardana Customer':
      return `${p}Billed / Sales`;
    case 'Broker':
      return `${p}Brokerage`;
    case 'Labour':
    case 'Transporter':
    case 'Selector':
    case 'Other':
      return `${p}Billed`;
    default:
      return prefix === 'Total' ? 'Purchases / Billed' : `${p}Purchases / Billed`;
  }
}

function findVoidRecordForObligation(ob, state) {
  if (!ob?.receipt) return null;
  if (ob.sourceType === 'Inventory') {
    return (state.voids || []).find((v) => v.kind === 'Bardana' && v.source === ob.ref) || null;
  }
  if (ob.sourceType === 'Trip') {
    return (state.voids || []).find((v) => v.kind === 'Trip' && v.source === ob.tripId) || null;
  }
  return null;
}

export function getPartyBalances(party, state, asOfDate = '9999-12-31', fromDate = '') {
  const allObs = extractObligations(state);

  let openingNet = D(0);
  let grossBilled = D(0);
  let returnsTotal = D(0);
  let totalPaid = D(0);
  let grossReceived = D(0);
  let refundPaid = D(0);
  let receivable = D(0);
  let payable = D(0);

  for (const ob of allObs) {
    if (!isObligationForParty(ob, party)) continue;
    if (ob.date > asOfDate) continue;

    const voidRec = findVoidRecordForObligation(ob, state);
    const isVoidedAsOf = Boolean(voidRec && voidRec.date <= asOfDate);

    const amt = round2(ob.amount || 0);
    if (ob.sourceType === 'Opening') {
      openingNet = ob.receipt ? add(openingNet, amt) : sub(openingNet, amt);
    } else if (ob.refundReturn) {
      if (!fromDate || ob.date >= fromDate) {
        returnsTotal = add(returnsTotal, amt);
      }
    } else if (!fromDate || ob.date >= fromDate) {
      grossBilled = add(grossBilled, amt);
    }

    if (isVoidedAsOf && (!fromDate || voidRec.date >= fromDate)) {
      returnsTotal = add(returnsTotal, amt);
    }

    for (const c of ob.credits || []) {
      if (c.date > asOfDate) continue;
      if (fromDate && c.date < fromDate) continue;
      returnsTotal = add(returnsTotal, c.amount || 0);
    }

    let paidOnObAsOf = D(0);
    for (const p of ob.payments || []) {
      if (p.reversed) continue;
      if (p.date > asOfDate) continue;
      if (ob.receipt) {
        paidOnObAsOf = add(paidOnObAsOf, p.amount || 0);
      }
      if (fromDate && p.date < fromDate) continue;
      if (ob.receipt) {
        grossReceived = add(grossReceived, p.amount || 0);
      } else {
        totalPaid = add(totalPaid, p.amount || 0);
      }
    }

    if (isVoidedAsOf && (!fromDate || voidRec.date >= fromDate)) {
      refundPaid = add(refundPaid, paidOnObAsOf);
    }

    if (!isVoidedAsOf) {
      const due = getObligationDue(ob, asOfDate);
      if (ob.receipt) {
        receivable = add(receivable, due);
      } else {
        payable = add(payable, due);
      }
    }
  }

  const netBilled = round2(sub(grossBilled, returnsTotal));
  const netReceived = round2(sub(grossReceived, refundPaid));
  const net = round2(sub(receivable, payable));
  return {
    openingBalance: toFixed2(openingNet),
    openingLabel: formatOutstandingLabel(openingNet),
    grossBilled: toFixed2(grossBilled),
    returnsTotal: toFixed2(returnsTotal),
    netBilled: toFixed2(netBilled),
    totalBilled: toFixed2(netBilled),
    totalPaid: toFixed2(totalPaid),
    grossReceived: toFixed2(grossReceived),
    refundPaid: toFixed2(refundPaid),
    netReceived: toFixed2(netReceived),
    totalReceived: toFixed2(netReceived),
    receivable: toFixed2(receivable),
    payable: toFixed2(payable),
    net: toFixed2(net),
    outstandingLabel: formatOutstandingLabel(net),
  };
}

export function getPartyStatementEvents(party, state) {
  const allObs = extractObligations(state).filter((ob) => isObligationForParty(ob, party));
  const voucherParentEpochs = buildVoucherParentEpochMap(allObs);
  const events = [];
  const voucherGroups = new Map();
  let seqCounter = 0;

  for (const ob of allObs) {
    const amt = round2(ob.amount || 0);
    const isOpening = ob.sourceType === 'Opening';
    const obOrder = isOpening ? -1 : ob.refundReturn ? 2 : 0;
    const obEpoch = isOpening
      ? 0
      : resolveCanonicalEpoch({
          recordedAt: ob.recordedAt || '',
          seq: ob.seq,
          sourceId: ob.sourceId || ob.id,
        });
    events.push({
      id: `SRC-${ob.id}`,
      date: ob.date,
      ref: ob.ref,
      docRef: ob.ref,
      desc: ob.desc,
      dr: ob.receipt ? toFixed2(amt) : '0.00',
      cr: ob.receipt ? '0.00' : toFixed2(amt),
      source: true,
      obligation: ob,
      kindOrder: obOrder,
      isOpening,
      sourceId: ob.sourceId || ob.id,
      recordedAt: ob.recordedAt || '',
      seq: ob.seq ?? (seqCounter += 1),
      _epoch: obEpoch,
    });

    for (const c of ob.credits || []) {
      const cSeq = c.seq ?? (seqCounter += 1);
      const cEpochRaw = resolveCanonicalEpoch({
        recordedAt: c.recordedAt || '',
        seq: cSeq,
        sourceId: c.sourceId || c.id || '',
      });
      events.push({
        id: `CRD-${ob.id}-${c.date}`,
        date: c.date,
        ref: ob.ref,
        docRef: ob.ref,
        desc: `Return credit · ${formatDisplayRef(ob.ref, state)}`,
        dr: ob.receipt ? '0.00' : toFixed2(c.amount),
        cr: ob.receipt ? toFixed2(c.amount) : '0.00',
        source: false,
        kindOrder: 2,
        sourceId: c.sourceId || c.id || '',
        recordedAt: c.recordedAt || '',
        seq: cSeq,
        _epoch: c.date === ob.date && obEpoch > 0 ? Math.max(cEpochRaw, obEpoch) : cEpochRaw,
      });
    }

    for (const p of ob.payments || []) {
      if (p.reversed) continue;
      const paySeq = p.seq ?? (seqCounter += 1);
      const payMeta = {
        recordedAt: p.recordedAt || p.createdAt || '',
        seq: paySeq,
        isOpening: false,
        sourceId: p.id || '',
        voucher: p.voucher || '',
      };
      const sameDateVoucherEpoch = p.voucher
        ? voucherParentEpochs.get(`${p.date}|${p.voucher}`) || 0
        : 0;
      const causalFloor =
        p.date === ob.date ? Math.max(obEpoch, sameDateVoucherEpoch) : sameDateVoucherEpoch;
      const payEpoch =
        causalFloor > 0 && !(p.recordedAt || p.createdAt)
          ? Math.max(resolveCanonicalEpoch(payMeta), causalFloor)
          : resolveCanonicalEpoch(payMeta);
      const kindOrder = ob.refundReturn ? 3 : 1;

      if (p.voucher) {
        const gKey = `${p.date}|${p.voucher}|${ob.receipt ? 'R' : 'P'}`;
        if (!voucherGroups.has(gKey)) {
          voucherGroups.set(gKey, {
            id: `PAY-${p.id || ob.id}-${p.date}`,
            date: p.date,
            ref: p.voucher,
            docRefs: [],
            methods: new Set(),
            refs: new Set(),
            receipt: Boolean(ob.receipt),
            dr: D(0),
            cr: D(0),
            kindOrder,
            isOpening: false,
            sourceId: p.id || '',
            voucher: p.voucher,
            recordedAt: payMeta.recordedAt,
            seq: paySeq,
            _epoch: payEpoch,
          });
        }
        const grp = voucherGroups.get(gKey);
        grp.docRefs.push(ob.ref);
        if (p.method) grp.methods.add(p.method);
        if (p.ref) grp.refs.add(p.ref);
        grp.dr = ob.receipt ? grp.dr : add(grp.dr, p.amount || 0);
        grp.cr = ob.receipt ? add(grp.cr, p.amount || 0) : grp.cr;
        grp.kindOrder = Math.max(grp.kindOrder, kindOrder);
        grp._epoch = Math.max(grp._epoch || 0, payEpoch);
        grp.seq = Math.min(grp.seq, paySeq);
        if (payMeta.recordedAt && (!grp.recordedAt || payMeta.recordedAt < grp.recordedAt)) {
          grp.recordedAt = payMeta.recordedAt;
        }
      } else {
        events.push({
          id: `PAY-${p.id || ob.id}-${p.date}`,
          date: p.date,
          ref: p.id || ob.ref,
          docRef: ob.ref,
          docRefs: [ob.ref],
          desc: `${ob.receipt ? 'Receipt' : 'Payment'} · ${p.method || ''}${p.ref ? ` · ${p.ref}` : ''}`,
          dr: ob.receipt ? '0.00' : toFixed2(p.amount),
          cr: ob.receipt ? toFixed2(p.amount) : '0.00',
          source: false,
          kindOrder,
          isOpening: false,
          sourceId: p.id || '',
          voucher: '',
          recordedAt: payMeta.recordedAt,
          seq: paySeq,
          _epoch: payEpoch,
        });
      }
    }

    if (ob.receipt) {
      const voidRec =
        ob.sourceType === 'Inventory'
          ? (state.voids || []).find((v) => v.kind === 'Bardana' && v.source === ob.ref)
          : ob.sourceType === 'Trip'
            ? (state.voids || []).find((v) => v.kind === 'Trip' && v.source === ob.tripId)
            : null;

      if (voidRec) {
        events.push({
          id: `VOID-${voidRec.id}-${ob.id}`,
          date: voidRec.date,
          ref: voidRec.id,
          docRef: ob.ref,
          desc: `Void / credit note · ${voidRec.reason}`,
          dr: '0.00',
          cr: toFixed2(ob.amount),
          source: false,
          kindOrder: 3,
          recordedAt: voidRec.recordedAt || '',
          seq: (seqCounter += 1),
        });
        const totalPaidOnOb = sumBy(
          (ob.payments || []).filter((p) => !p.reversed),
          (p) => p.amount
        );
        if (totalPaidOnOb.gt(0)) {
          events.push({
            id: `REFD-${voidRec.id}-${ob.id}`,
            date: voidRec.date,
            ref: voidRec.id,
            docRef: ob.ref,
            desc: `Refund paid · ${voidRec.account}`,
            dr: toFixed2(totalPaidOnOb),
            cr: '0.00',
            source: false,
            kindOrder: 4,
            recordedAt: voidRec.recordedAt || '',
            seq: (seqCounter += 1),
          });
        }
      }
    }
  }

  for (const grp of voucherGroups.values()) {
    const uniqueDocRefs = [...new Set(grp.docRefs.filter(Boolean))];
    const methodText = [...grp.methods].filter(Boolean).join(', ');
    const refNote = [...grp.refs].filter(Boolean).join(', ');
    const labelPrefix = grp.receipt ? 'Receipt' : 'Payment';
    const desc =
      uniqueDocRefs.length > 1
        ? `${labelPrefix} (${uniqueDocRefs.length} bills) · ${methodText}${refNote ? ` · ${refNote}` : ''}`
        : `${labelPrefix} · ${methodText}${refNote ? ` · ${refNote}` : ''}`;
    events.push({
      id: grp.id,
      date: grp.date,
      ref: grp.ref,
      docRef: uniqueDocRefs[0] || grp.ref,
      docRefs: uniqueDocRefs,
      desc,
      dr: toFixed2(round2(grp.dr)),
      cr: toFixed2(round2(grp.cr)),
      source: false,
      kindOrder: grp.kindOrder,
      isOpening: false,
      sourceId: grp.sourceId,
      voucher: grp.voucher,
      recordedAt: grp.recordedAt,
      seq: grp.seq,
      _epoch: grp._epoch,
    });
  }

  return events.sort((a, b) => {
    const dCmp = a.date.localeCompare(b.date);
    if (dCmp !== 0) return dCmp;
    const openA = Boolean(a.isOpening);
    const openB = Boolean(b.isOpening);
    if (openA !== openB) return openA ? -1 : 1;
    const eA = resolveCanonicalEpoch(a);
    const eB = resolveCanonicalEpoch(b);
    if (eA !== eB) return eA - eB;
    if (a.kindOrder !== b.kindOrder) return a.kindOrder - b.kindOrder;
    if (a.seq !== b.seq) return a.seq - b.seq;
    return String(a.ref).localeCompare(String(b.ref));
  });
}

export function buildPartyStatement(party, state, { from = '', to = todayKarachi() } = {}) {
  const allEvents = getPartyStatementEvents(party, state);
  const balancesAsOfTo = getPartyBalances(party, state, to || '9999-12-31');

  const balanceForward = from
    ? round2(
        sumBy(
          allEvents.filter((e) => e.date < from),
          (e) => sub(e.dr, e.cr)
        )
      )
    : D(0);

  let running = balanceForward;
  const periodEvents = allEvents
    .filter((e) => (!from || e.date >= from) && (!to || e.date <= to))
    .map((e) => {
      running = round2(add(running, sub(e.dr, e.cr)));
      const isVoided = Boolean(e.source && findVoidRecordForObligation(e.obligation, state));
      const currentDue = e.source
        ? isVoided
          ? '0.00'
          : toFixed2(getObligationDue(e.obligation))
        : null;
      const docRefs =
        Array.isArray(e.docRefs) && e.docRefs.length ? e.docRefs : e.docRef ? [e.docRef] : [];
      const displayDocRef = [
        ...new Set(docRefs.map((r) => formatDisplayRef(r, state)).filter(Boolean)),
      ].join(', ');
      return {
        ...e,
        date: formatIsoDate(e.date),
        displayRef: formatDisplayRef(e.ref, state),
        displayDocRef,
        voided: isVoided,
        runningBalance: toFixed2(running),
        runningLabel: formatBalanceSide(running),
        currentDue,
      };
    });

  const periodDebit = round2(sumBy(periodEvents, (e) => e.dr));
  const periodCredit = round2(sumBy(periodEvents, (e) => e.cr));

  const partyObs = extractObligations(state).filter(
    (ob) => isObligationForParty(ob, party) && !findVoidRecordForObligation(ob, state)
  );
  const totalCurrentDue = round2(sumBy(partyObs, (ob) => getObligationDue(ob)));
  const carriedCount = from
    ? partyObs.filter((ob) => ob.date < from && getObligationDue(ob).gt(0)).length
    : 0;

  return {
    party,
    balancesAsOfTo,
    balanceForward: toFixed2(balanceForward),
    balanceForwardLabel: formatBalanceSide(balanceForward),
    events: periodEvents,
    periodDebit: toFixed2(periodDebit),
    periodCredit: toFixed2(periodCredit),
    closingBalance: toFixed2(running),
    closingLabel: formatBalanceSide(running),
    totalCurrentDue: toFixed2(totalCurrentDue),
    carriedCount,
  };
}
