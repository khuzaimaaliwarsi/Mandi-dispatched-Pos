// Read-only projection. All arithmetic uses integer cents, never floating point.
const zero = 0n;
export function cents(value) {
    const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));
    if (!m) throw new Error('Invalid monetary value in party ledger');
    return (m[1] ? -1n : 1n) * (BigInt(m[2]) * 100n + BigInt((m[3] || '').padEnd(2, '0')));
}
const money = n => `${n < zero ? '-' : ''}${(n < zero ? -n : n) / 100n}.${String((n < zero ? -n : n) % 100n).padStart(2, '0')}`;
const label = n => n === zero ? '0.00 Balanced' : `${money(n < zero ? -n : n).replace(/\B(?=(\d{3})+\.)/g, ',')} ${n > zero ? 'Receivable' : 'Payable'}`;
const opening = r => ['PARTY_AR', 'PARTY_AP'].includes(r.obligation_kind);
const sign = r => r.direction === 'AR' ? 1n : -1n;
const delta = r => ['ORIGIN', 'CREDIT_REVERSAL', 'REVERSAL'].includes(r.action) ? cents(r.amount) : -cents(r.amount);
const byDate = (rows, to) => rows.filter(r => r.date <= to);
function dues(rows) {
    const result = new Map();
    for (const r of rows) {
        if (!r.obligation_id || r.action === 'REFUND') continue;
        const prev = result.get(r.obligation_id) || { amount: zero, direction: r.direction, date: r.date };
        prev.amount += delta(r);
        result.set(r.obligation_id, prev);
    }
    for (const v of result.values()) if (v.amount < zero) throw new Error('Party obligation has negative outstanding; reconciliation required');
    return result;
}
export function summarizeParty(rows, to) {
    const included = byDate(rows, to);
    const d = dues(included);
    let open = zero, gross = zero, returns = zero, paid = zero, received = zero, refunds = zero, ar = zero, ap = zero;
    for (const r of included) {
        const amount = cents(r.amount);
        if (r.action === 'ORIGIN') {
            if (r.obligation_kind === 'PARTY_ADVANCE_PAID') paid += amount;
            else if (r.obligation_kind === 'PARTY_ADVANCE_RECEIVED') received += amount;
            else if (opening(r)) open += sign(r) * amount;
            else if (r.obligation_kind === 'SUPPLIER_REFUND') returns += amount;
            else gross += amount;
        } else if (r.action === 'ADVANCE_APPLY') {
            // Adjustment has no cash or sales/return effect.
        } else if (r.action === 'CREDIT' || r.action === 'CREDIT_REVERSAL') {
            returns += r.action === 'CREDIT' ? amount : -amount;
        } else if (r.action === 'REFUND') {
            returns += amount;
            refunds += amount;
        } else {
            const net = r.action === 'REVERSAL' ? -amount : amount;
            if (r.direction === 'AR') received += net;
            else paid += net;
        }
    }
    for (const v of d.values()) { if (v.direction === 'AR') ar += v.amount; else ap += v.amount; }
    let advancePaid = zero, advanceReceived = zero;
    for (const r of included) {
        if (r.action !== 'ORIGIN') continue;
        const balance = d.get(r.obligation_id)?.amount ?? zero;
        if (r.obligation_kind === 'PARTY_ADVANCE_PAID') advancePaid += balance;
        if (r.obligation_kind === 'PARTY_ADVANCE_RECEIVED') advanceReceived += balance;
    }
    return { advancePaid: money(advancePaid), advanceReceived: money(advanceReceived), openingBalance: money(open), openingLabel: label(open), grossBilled: money(gross), returnsTotal: money(returns), totalBilled: money(gross-returns), totalPaid: money(paid), grossReceived: money(received), refundPaid: money(refunds), totalReceived: money(received-refunds), receivable: money(ar), payable: money(ap), net: money(ar-ap), outstandingLabel: label(ar-ap) };
}
export function buildStatement(party, rows, {from = '', to, currentDate}) {
    const balances = summarizeParty(rows, to);
    const current = dues(byDate(rows, currentDate));
    let running = zero, forward = zero, dr = zero, cr = zero;
    const events = [];
    function append(r, change, suffix = '', description = r.description) {
        running += change;
        if (from && r.date < from) { forward = running; return; }
        const debit = change > zero ? change : zero, credit = change < zero ? -change : zero;
        dr += debit; cr += credit;
        const source = r.action === 'ORIGIN';
        const ob = source ? { id: r.obligation_id, ref: r.source_id, receipt: r.direction === 'AR', tripId: r.trip_id, desc: r.description, sourceType: opening(r) ? 'Opening' : r.trip_id ? 'Trip' : 'Inventory', docKind: r.obligation_kind === 'POS_SALE' ? 'Sale' : '' } : null;
        events.push({ id: r.event_id + ':' + r.row_id + suffix, date: r.date, ref: r.document_id, docRef: r.source_id, displayRef: r.display_code, displayDocRef: r.source_code, tripId: r.trip_id || null, action: r.action, truckRegistration: r.truck_registration || null, weightKg: r.weight_kg ?? null, entryQty: r.entry_qty ?? null, entryUnit: r.unit_label_snapshot || null, expenseDetail: r.expense_detail || null, desc: description, dr: money(debit), cr: money(credit), runningBalance: money(running), runningLabel: label(running), currentDue: source ? money(current.get(r.obligation_id)?.amount ?? zero) : null, source, obligation: ob, voided: false });
    }
    for (const r of byDate(rows, to)) {
        if (r.action === 'REFUND') {
            append(r, -cents(r.amount), ':return', 'Sale void — collected portion');
            append(r, cents(r.amount), ':refund', 'Refund paid');
        } else append(r, sign(r) * delta(r));
    }
    if (running !== cents(balances.net)) throw new Error('Party statement does not reconcile');
    let total = zero, carried = 0;
    for (const v of current.values()) { total += v.amount; if (from && v.date < from && v.amount > zero) carried++; }
    return { party: {...party, type:party.ledger_role}, balancesAsOfTo:balances, balanceForward:money(forward), balanceForwardLabel:label(forward), events, periodDebit:money(dr), periodCredit:money(cr), closingBalance:money(running), closingLabel:label(running), totalCurrentDue:money(total), carriedCount:carried };
}
export function paymentHistory(rows, to) {
    const result = new Map();
    for (const r of byDate(rows,to)) {
        const advance = r.action === 'ORIGIN' && ['PARTY_ADVANCE_PAID','PARTY_ADVANCE_RECEIVED'].includes(r.obligation_kind);
        if (!advance && !['SETTLEMENT','REVERSAL','REFUND'].includes(r.action)) continue;
        const id = r.voucher_id || r.document_id;
        const v = result.get(id) || {date:r.date, voucher:id, displayVoucher:r.voucher_code || r.display_code, account:r.account_name || '', bills:new Set(), paid:zero, received:zero};
        v.bills.add(r.source_code);
        const amt = cents(r.amount) * (r.action === 'REVERSAL' ? -1n : 1n);
        if (advance ? r.obligation_kind === 'PARTY_ADVANCE_PAID' : r.action === 'REFUND' || r.direction === 'AP') v.paid += amt; else v.received += amt;
        result.set(id,v);
    }
    return [...result.values()].map(v=>({...v,bills:[...v.bills],paid:money(v.paid),received:money(v.received)}));
}
export async function loadLedgerRows(db, partyIds) {
    if (!partyIds.length) return [];
    const {rows} = await db.query(`WITH obs AS (
        SELECT o.*, d.display_code AS source_code FROM public.obligations o JOIN public.business_documents d ON d.id=o.source_document_id WHERE o.party_id=ANY($1::uuid[])
    ), events AS (
        SELECT o.party_id,o.id AS obligation_id,o.trip_id,o.direction,o.obligation_kind,o.source_document_id AS source_id,o.source_code,
            e.id AS event_id,e.effective_date AS event_date,e.posting_seq,o.id AS row_id,d.id AS document_id,d.display_code,
            'ORIGIN'::text AS action,o.original_amount AS amount,o.obligation_kind AS description,NULL::uuid AS voucher_id,NULL::text AS voucher_code,NULL::text AS account_name
        FROM obs o JOIN public.posting_events e ON e.id=o.origin_event_id JOIN public.business_documents d ON d.id=o.source_document_id
        UNION ALL
        SELECT o.party_id,o.id,o.trip_id,o.direction,o.obligation_kind,o.source_document_id,o.source_code,e.id,e.effective_date,e.posting_seq,a.id,d.id,d.display_code,
            a.allocation_kind,a.amount,CASE WHEN a.allocation_kind='REVERSAL' THEN 'Settlement reversal' ELSE v.kind END || CASE WHEN NULLIF(BTRIM(v.narration), '') IS NOT NULL THEN ' · ' || BTRIM(v.narration) ELSE '' END,v.document_id,d.display_code,cb.name
        FROM obs o JOIN public.voucher_allocations a ON a.obligation_id=o.id JOIN public.vouchers v ON v.document_id=a.voucher_id
        JOIN public.posting_events e ON e.document_id=v.document_id AND e.event_kind IN ('VOUCHER_PAYMENT','VOUCHER_RECEIPT','VOUCHER_REVERSAL')
        JOIN public.business_documents d ON d.id=v.document_id JOIN public.cash_bank_accounts cb ON cb.id=v.cash_bank_account_id
        WHERE a.allocation_kind IN ('SETTLEMENT','REVERSAL')
        UNION ALL
        SELECT o.party_id,o.id,o.trip_id,o.direction,o.obligation_kind,o.source_document_id,o.source_code,e.id,e.effective_date,e.posting_seq,c.id,d.id,d.display_code,
            CASE WHEN e.event_kind='PARTY_ADVANCE_APPLICATION' THEN 'ADVANCE_APPLY' WHEN c.reversal_of_credit_id IS NULL THEN 'CREDIT' ELSE 'CREDIT_REVERSAL' END,c.amount,c.reason,NULL,NULL,NULL
        FROM obs o JOIN public.obligation_credits c ON c.obligation_id=o.id JOIN public.posting_events e ON e.id=c.credit_event_id JOIN public.business_documents d ON d.id=e.document_id
        UNION ALL
        SELECT v.party_id,NULL,sv.trip_id,'AR','SALE_REFUND',COALESCE(sv.invoice_id,sv.trip_id),src.display_code,e.id,e.effective_date,e.posting_seq,sv.document_id,d.id,d.display_code,
            'REFUND',sv.actual_refund,sv.reason,v.document_id,vd.display_code,cb.name
        FROM public.sale_voids sv JOIN public.vouchers v ON v.document_id=sv.refund_voucher_id JOIN public.business_documents vd ON vd.id=v.document_id
        JOIN public.posting_events e ON e.document_id=sv.document_id AND e.event_kind IN ('POS_SALE_VOID','SAAFI_BIKRI_VOID')
        JOIN public.business_documents d ON d.id=sv.document_id JOIN public.business_documents src ON src.id=COALESCE(sv.invoice_id,sv.trip_id)
        JOIN public.cash_bank_accounts cb ON cb.id=v.cash_bank_account_id WHERE v.party_id=ANY($1::uuid[]) AND sv.actual_refund>0
    ) SELECT ev.*, ev.event_date::text AS date,
        t.truck_registration,
        CASE
            WHEN ev.action = 'ORIGIN' AND ev.obligation_kind = 'SUPPLIER_PURCHASE' THEN COALESCE(pl.weight_kg, adj.new_weight_kg)
            WHEN ev.action = 'ORIGIN' AND ev.obligation_kind = 'BROKERAGE' THEN tb.weight_kg
            WHEN ev.action = 'ORIGIN' AND ev.obligation_kind = 'SAAFI_BIKRI' THEN rsu.sold_kg
            ELSE NULL
        END AS weight_kg,
        CASE
            WHEN ev.action = 'ORIGIN' AND ev.obligation_kind = 'SUPPLIER_PURCHASE' THEN COALESCE(pl.entry_qty, adj.new_entry_qty)
            WHEN ev.action = 'ORIGIN' AND ev.obligation_kind = 'BROKERAGE' THEN bpl.entry_qty
            WHEN ev.action = 'ORIGIN' AND ev.obligation_kind = 'SAAFI_BIKRI'
                 AND t.dispatch_load IS NOT NULL
                 AND COALESCE(t.dispatch_load->>'unitName', '') !~* '^kg$'
                 AND NULLIF(t.dispatch_load->>'kgPerUnit', '')::numeric > 0
                 AND mod(rsu.sold_kg, NULLIF(t.dispatch_load->>'kgPerUnit', '')::numeric) = 0
                THEN rsu.sold_kg / NULLIF(t.dispatch_load->>'kgPerUnit', '')::numeric
            ELSE NULL
        END AS entry_qty,
        CASE
            WHEN ev.action = 'ORIGIN' AND ev.obligation_kind = 'SUPPLIER_PURCHASE' THEN COALESCE(pl.unit_label_snapshot, adj.unit_label_snapshot)
            WHEN ev.action = 'ORIGIN' AND ev.obligation_kind = 'BROKERAGE' THEN bpl.unit_label_snapshot
            WHEN ev.action = 'ORIGIN' AND ev.obligation_kind = 'SAAFI_BIKRI'
                 AND t.dispatch_load IS NOT NULL
                 AND COALESCE(t.dispatch_load->>'unitName', '') !~* '^kg$'
                 AND NULLIF(t.dispatch_load->>'kgPerUnit', '')::numeric > 0
                 AND mod(rsu.sold_kg, NULLIF(t.dispatch_load->>'kgPerUnit', '')::numeric) = 0
                THEN t.dispatch_load->>'unitName'
            ELSE NULL
        END AS unit_label_snapshot,
        CASE
            WHEN ev.action = 'ORIGIN' AND ev.obligation_kind = 'TRIP_EXPENSE' THEN NULLIF(BTRIM(te.details), '')
            ELSE NULL
        END AS expense_detail
      FROM events ev
      LEFT JOIN public.trips t ON t.document_id = ev.trip_id
      LEFT JOIN public.trip_purchase_lines pl ON pl.document_id = ev.source_id
      LEFT JOIN public.trip_brokerage tb ON tb.document_id = ev.source_id
      LEFT JOIN public.trip_purchase_lines bpl ON bpl.document_id = tb.purchase_line_id
      LEFT JOIN public.trip_expenses te ON te.document_id = ev.source_id
      LEFT JOIN public.rd_sale_updates rsu ON rsu.document_id = ev.source_id
      LEFT JOIN LATERAL (
          SELECT (ch->>'newWeightKg')::numeric AS new_weight_kg,
                 (ch->>'newEntryQty')::numeric AS new_entry_qty,
                 COALESCE(NULLIF(ch->>'newUnitLabel', ''), apl.unit_label_snapshot) AS unit_label_snapshot
          FROM public.audit_events ae
          CROSS JOIN jsonb_array_elements(ae.safe_change_summary->'changes') ch
          LEFT JOIN public.trip_purchase_lines apl ON apl.document_id::text = ch->>'id'
          WHERE ae.action = 'REVISE_TRIP_POSTED_LINES'
            AND ae.target_document_id = ev.trip_id
            AND ch->>'docCode' = ev.source_code
            AND ch->>'newWeightKg' IS NOT NULL
          LIMIT 1
      ) adj ON ev.action = 'ORIGIN' AND ev.source_code LIKE 'ADJ-%'
      ORDER BY ev.event_date, ev.posting_seq, ev.row_id`, [partyIds]);
    return rows;
}
export async function assertJournalReconciliation(db, partyIds, rows, to) {
    if (!partyIds.length) return;
    const {rows: journals} = await db.query(`SELECT l.party_id,a.system_key,SUM(l.debit-l.credit)::numeric(18,2) AS balance FROM public.journal_lines l JOIN public.chart_accounts a ON a.id=l.chart_account_id JOIN public.journal_entries j ON j.id=l.journal_entry_id JOIN public.posting_events e ON e.id=j.posting_event_id WHERE j.sealed=TRUE AND l.party_id=ANY($1::uuid[]) AND a.system_key IN ('AR','AP') AND e.effective_date <= $2::date GROUP BY l.party_id,a.system_key`, [partyIds,to]);
    for (const id of partyIds) {
        const summary=summarizeParty(rows.filter(r=>r.party_id===id),to);
        const ar=cents(journals.find(r=>r.party_id===id&&r.system_key==='AR')?.balance ?? '0');
        const ap=-cents(journals.find(r=>r.party_id===id&&r.system_key==='AP')?.balance ?? '0');
        if(ar!==cents(summary.receivable)||ap!==cents(summary.payable)) throw new Error(`Party ledger does not reconcile to sealed journals (${id}); check posting records before settlement.`);
    }
}
