import { cents, summarizeParty, loadLedgerRows, assertJournalReconciliation } from './partyLedgerReadModel.js';
const zero = 0n;
const money = n => `${n<zero?'-':''}${(n<zero?-n:n)/100n}.${String((n<zero?-n:n)%100n).padStart(2,'0')}`;
const label = n => n===zero?'0.00 Balanced':`${money(n<zero?-n:n).replace(/\B(?=(\d{3})+\.)/g, ',')} ${n>zero?'Receivable':'Payable'}`;
const roles = {Receiver:'RD','Bardana Vendor':'Bardana Supplier','Bardana Customer':'Bardana Client'};
const fields = ['openingNet','grossBilled','returnsTotal','totalBilled','totalPaid','grossReceived','refundPaid','totalReceived','receivable','payable'];
export function projectPartyGeneralLedger(parties, events, {from='',to,role='',balanceType='',search=''}) {
  const grouped = new Map();
  for (const e of events) { if(!grouped.has(e.party_id)) grouped.set(e.party_id,[]); grouped.get(e.party_id).push(e); }
  const rows=[];
  for(const p of parties) {
    if(role && p.ledger_role!==role) continue;
    const history=(grouped.get(p.id)||[]).filter(e=>e.date<=to);
    const summary=summarizeParty(history,to);
    const ar=cents(summary.receivable), ap=cents(summary.payable);
    if(balanceType==='r'&&ar===zero || balanceType==='p'&&ap===zero || balanceType==='z'&&(ar!==zero||ap!==zero)) continue;
    const roleLabel=roles[p.ledger_role]||p.ledger_role;
    if(search && ![p.name,p.business,p.phone,p.ledger_role,roleLabel,...history.flatMap(e=>[e.source_code,e.display_code])].some(x=>String(x||'').toLowerCase().includes(search.toLowerCase()))) continue;
    const opening=from?cents(summarizeParty(history.filter(e=>e.date<from),to).net):cents(summary.openingBalance);
    let gross=zero, returns=zero, paid=zero, received=zero, refunds=zero;
    for(const e of history.filter(e=>!from||e.date>=from)) {
      const a=cents(e.amount);
      if(e.action==='ORIGIN') {
        if(e.obligation_kind==='PARTY_ADVANCE_PAID') paid+=a;
        else if(e.obligation_kind==='PARTY_ADVANCE_RECEIVED') received+=a;
        else if(e.obligation_kind==='SUPPLIER_REFUND') returns+=a;
        else if(!['PARTY_AR','PARTY_AP'].includes(e.obligation_kind)) gross+=a;
      } else if(e.action==='ADVANCE_APPLY') { /* no cash or return */ } else if(e.action==='CREDIT'||e.action==='CREDIT_REVERSAL') returns+=e.action==='CREDIT'?a:-a;
      else if(e.action==='REFUND') { returns+=a; refunds+=a; }
      else if(['SETTLEMENT','REVERSAL'].includes(e.action)) {
        const net=e.action==='REVERSAL'?-a:a;
        if(e.direction==='AR') received+=net; else paid+=net;
      }
    }
    rows.push({id:p.id,name:p.name,business:p.business||'',phone:p.phone||'',role:p.ledger_role,roleLabel,openingNet:money(opening),openingLabel:label(opening),grossBilled:money(gross),returnsTotal:money(returns),totalBilled:money(gross-returns),totalPaid:money(paid),grossReceived:money(received),refundPaid:money(refunds),totalReceived:money(received-refunds),receivable:money(ar),payable:money(ap),outstandingLabel:label(ar-ap)});
  }
  const totals=Object.fromEntries(fields.map(f=>[f,money(rows.reduce((n,row)=>n+cents(row[f]),zero))]));
  totals.openingLabel=label(cents(totals.openingNet)); totals.outstandingLabel=label(cents(totals.receivable)-cents(totals.payable));
  return {rows,totals};
}
export async function readPartyGeneralLedger(db, filters) {
  const {rows:parties}=await db.query(`
    SELECT p.id, p.name, p.business, p.phone, p.ledger_role, p.created_at,
           act.last_event_at, act.last_posting_seq
    FROM public.parties p
    LEFT JOIN LATERAL (
      SELECT MAX(ev.event_at) AS last_event_at,
             MAX(ev.posting_seq) AS last_posting_seq
      FROM (
        SELECT e.recorded_at AS event_at, e.posting_seq
        FROM public.obligations o
        JOIN public.posting_events e ON e.id = o.origin_event_id
        WHERE o.party_id = p.id
        UNION ALL
        SELECT e.recorded_at AS event_at, e.posting_seq
        FROM public.obligations o
        JOIN public.voucher_allocations a ON a.obligation_id = o.id
        JOIN public.posting_events e ON e.document_id = a.voucher_id
        WHERE o.party_id = p.id
          AND e.event_kind IN ('VOUCHER_PAYMENT','VOUCHER_RECEIPT','VOUCHER_REVERSAL')
        UNION ALL
        SELECT e.recorded_at AS event_at, e.posting_seq
        FROM public.obligations o
        JOIN public.obligation_credits c ON c.obligation_id = o.id
        JOIN public.posting_events e ON e.id = c.credit_event_id
        WHERE o.party_id = p.id
        UNION ALL
        SELECT e.recorded_at AS event_at, e.posting_seq
        FROM public.vouchers v
        JOIN public.sale_voids sv ON sv.refund_voucher_id = v.document_id
        JOIN public.posting_events e ON e.document_id = sv.document_id
        WHERE v.party_id = p.id
          AND e.event_kind IN ('POS_SALE_VOID','SAAFI_BIKRI_VOID')
      ) ev
    ) act ON TRUE
    ORDER BY GREATEST(p.created_at, COALESCE(act.last_event_at, p.created_at)) DESC,
             COALESCE(act.last_posting_seq, 0) DESC,
             p.created_at DESC,
             p.id DESC
  `);
  const ids=parties.map(p=>p.id);
  const events=await loadLedgerRows(db,ids);
  await assertJournalReconciliation(db,ids,events,filters.to);
  return projectPartyGeneralLedger(parties,events,filters);
}
