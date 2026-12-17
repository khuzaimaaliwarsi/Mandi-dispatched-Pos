import { NotFoundError, ValidationError } from '../utils/errors.js';
import { getCompanyProfile } from './settingsService.js';
const money = v => v == null ? '—' : String(v).replace(/^-?\d+/,n=>n.replace(/\B(?=(\d{3})+(?!\d))/g, ','));
const amt = v => `Rs. ${money(v)}`;
const pair = (label,value) => ({label,value:String(value ?? '—')});
const total = (label,value,emphasize=false) => ({...pair(label,amt(value)),emphasize});
const title = s => String(s).toLowerCase().replace(/_/g,' ').replace(/\b\w/g,c=>c.toUpperCase());
export async function readBusinessDocument(db, ref, { readInvoice } = {}) {
  if(typeof ref !== 'string' || !ref.trim() || ref.length>120) throw new ValidationError('Invalid document reference');
  const rows = async (sql,args=[ref]) => (await db.query(sql,args)).rows;
  const one = async (sql,args) => (await rows(sql,args))[0];
  const h=await one(`SELECT d.id,d.kind,d.display_code,d.external_reference,
      COALESCE(e.effective_date,ve.effective_date)::text AS date,
      COALESCE(u.display_name,vu.display_name,creator.display_name) AS actor
    FROM public.business_documents d JOIN public.users creator ON creator.id=d.created_by
    LEFT JOIN LATERAL (SELECT * FROM public.posting_events x WHERE x.document_id=d.id ORDER BY x.posting_seq LIMIT 1) e ON true
    LEFT JOIN public.users u ON u.id=e.actor_user_id
    LEFT JOIN public.sale_voids sv ON sv.refund_voucher_id=d.id
    LEFT JOIN LATERAL (SELECT * FROM public.posting_events x WHERE x.document_id=sv.document_id ORDER BY x.posting_seq LIMIT 1) ve ON true
    LEFT JOIN public.users vu ON vu.id=ve.actor_user_id
    WHERE d.id::text=$1 OR d.display_code=$1`,[ref.trim()]);
  if(!h) throw new NotFoundError('Business document not found');
  const id=[h.id];
  if(h.kind==='BARDANA_PURCHASE') return {kind:'bardana-purchase',id:h.id}; // use existing purchase read model
  const company=await getCompanyProfile(db);
  const profile=company ? {name:company.name,address:company.address,phone:company.phone,email:company.email,logo:company.logo} : null;
  const doc={kind:'business-record',id:h.id,ref:h.display_code,date:h.date,actor:h.actor,profile:profile||{},title:title(h.kind),metadata:[],items:[],details:[],payments:[],summary:[],generatedAt:new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Karachi',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())};
  if(h.external_reference) doc.metadata.push(pair('External reference',h.external_reference));
  if(h.kind==='POS_SALE') {
    const s=await readInvoice(db,h.id);
    return {...doc,kind:'bardana-sale',title:'Bardana Sale Invoice',partyName:s.party,status:s.status,voidNotice:s.voidRec||null,
      metadata:[...doc.metadata,pair('Price mode',s.priceMode)],
      items:s.lines.map(l=>({name:l.itemName,qty:String(l.qty),rate:money(l.rate),discount:money(l.discount),total:money(l.lineNet??l.total)})),
      payments:s.payments.map(p=>({date:p.date,voucher:p.voucher,account:`${p.method} · ${p.kind||'Receipt'}`,amount:money(p.amount)})),
      summary:[total('Subtotal after line discounts',s.lineNetTotal),total('Invoice discount',s.invoiceDiscount),total('Original invoice net',s.invoiceNet,true),total('Received before refund',s.grossReceived??s.received),total('Refund',s.refund),total('Net received',s.netReceived),total('Net sale',s.activeNet),total('Outstanding',s.outstanding,true)]};
  }
  if(h.kind==='BUSINESS_EXPENSE'||h.kind==='EXPENSE_REVERSAL') {
    const x=await one(`SELECT b.category_name_snapshot,b.payee,b.amount,b.reference,b.description,cb.name AS account,
      original.display_code AS original_ref,rev.display_code AS reversal_ref,r.reason,re.effective_date::text AS reversal_date,ru.display_name AS reversal_actor
      FROM public.business_expenses b JOIN public.business_documents original ON original.id=b.document_id
      JOIN public.cash_bank_accounts cb ON cb.id=b.cash_bank_account_id
      LEFT JOIN public.expense_reversals r ON r.original_expense_id=b.document_id
      LEFT JOIN public.business_documents rev ON rev.id=r.document_id
      LEFT JOIN public.posting_events re ON re.document_id=r.document_id AND re.event_kind='EXPENSE_REVERSAL'
      LEFT JOIN public.users ru ON ru.id=re.actor_user_id
      WHERE b.document_id=$1 OR r.document_id=$1`,id);
    if(!x) throw new NotFoundError('Expense source not found');
    const reversed=h.kind==='EXPENSE_REVERSAL';
    return {...doc,kind:'expense',title:reversed?'Expense Reversal Voucher':'Expense Voucher',partyName:x.payee,status:reversed?'Reversal posted':x.reversal_ref?'Voided':'Paid',
      metadata:[...doc.metadata,pair('Category',x.category_name_snapshot),pair('Cash / Bank',x.account),pair('Original expense',x.original_ref),...(x.reversal_ref?[pair('Reversal reference',x.reversal_ref),pair('Reversal date',x.reversal_date),pair('Reversed by',x.reversal_actor)]:[])],
      details:[pair('Narration',x.description),...(x.reason?[pair('Reversal reason',x.reason)]:[])],
      summary:[total(reversed?'Cash received on reversal':'Original amount paid',x.amount,true),...(!reversed&&x.reversal_ref?[total('Net active expense','0.00',true)]:[])]};
  }
  if(h.kind.startsWith('VOUCHER_')) {
    const v=await one(`SELECT v.kind,v.cash_direction,v.amount,v.narration,v.reference,p.name AS party,cb.name AS account,
      original.display_code AS original_ref,rev.display_code AS reversal_ref,svd.display_code AS void_ref
      FROM public.vouchers v JOIN public.cash_bank_accounts cb ON cb.id=v.cash_bank_account_id
      LEFT JOIN public.parties p ON p.id=v.party_id
      LEFT JOIN public.business_documents original ON original.id=v.reversal_of_voucher_id
      LEFT JOIN public.vouchers rv ON rv.reversal_of_voucher_id=v.document_id LEFT JOIN public.business_documents rev ON rev.id=rv.document_id
      LEFT JOIN public.sale_voids sv ON sv.refund_voucher_id=v.document_id LEFT JOIN public.business_documents svd ON svd.id=sv.document_id
      WHERE v.document_id=$1`,id);
    if(!v) throw new NotFoundError('Voucher source not found');
    const a=await rows(`SELECT d.display_code,o.obligation_kind,a.amount,a.due_before,a.due_after,a.allocation_kind
      FROM public.voucher_allocations a JOIN public.obligations o ON o.id=a.obligation_id JOIN public.business_documents d ON d.id=o.source_document_id
      WHERE a.voucher_id=$1 ORDER BY a.allocation_number`,id);
    return {...doc,kind:'business-record',title:`${title(v.kind)} Voucher`,partyName:v.party||'—',status:v.reversal_ref?'Reversed':'Posted',
      metadata:[...doc.metadata,pair('Cash / Bank',v.account),pair('Direction',v.cash_direction==='IN'?'Received':'Paid'),...(v.original_ref?[pair('Original voucher',v.original_ref)]:[]),...(v.reversal_ref?[pair('Reversal voucher',v.reversal_ref)]:[]),...(v.void_ref?[pair('Sale void',v.void_ref)]:[])],
      details:[pair('Narration',v.narration),...a.map(x=>pair(`${x.display_code} · ${title(x.obligation_kind)}`,`${title(x.allocation_kind)}: ${amt(x.amount)} · Due before: ${amt(x.due_before)} · Due after: ${amt(x.due_after)}`))],summary:[total(v.cash_direction==='IN'?'Amount received':'Amount paid',v.amount,true)]};
  }
  if(h.kind==='SUPPLIER_RETURN') {
    const x=await one(`SELECT r.mode,r.quantity,r.original_rate,r.amount,r.payable_credit,r.refund_receivable,r.reason,d.display_code AS purchase_ref,p.name AS party,b.item_name_snapshot
      FROM public.supplier_returns r JOIN public.bardana_purchases b ON b.document_id=r.purchase_id JOIN public.business_documents d ON d.id=b.document_id JOIN public.parties p ON p.id=b.supplier_party_id WHERE r.document_id=$1`,id);
    if(!x) throw new NotFoundError('Supplier return source not found');
    const receipts=await rows(`SELECT d.display_code AS voucher,e.effective_date::text AS date,cb.name AS account,
      SUM(CASE WHEN a.allocation_kind='REVERSAL' THEN -a.amount ELSE a.amount END)::text AS amount
      FROM public.obligations o JOIN public.voucher_allocations a ON a.obligation_id=o.id JOIN public.vouchers v ON v.document_id=a.voucher_id
      JOIN public.business_documents d ON d.id=v.document_id JOIN public.cash_bank_accounts cb ON cb.id=v.cash_bank_account_id
      JOIN public.posting_events e ON e.document_id=v.document_id AND e.event_kind IN ('VOUCHER_RECEIPT','VOUCHER_REVERSAL')
      WHERE o.source_document_id=$1 AND o.obligation_kind='SUPPLIER_REFUND' AND a.allocation_kind IN ('SETTLEMENT','REVERSAL') GROUP BY d.display_code,e.effective_date,e.posting_seq,cb.name ORDER BY e.effective_date,e.posting_seq`,id);
    return {...doc,title:x.mode==='EXCHANGE'?'Equal-Value Exchange':'Supplier Return',partyName:x.party,status:'Posted',metadata:[...doc.metadata,pair('Purchase invoice',x.purchase_ref)],
      items:[{name:x.item_name_snapshot,qty:String(x.quantity),rate:money(x.original_rate),discount:'0.00',total:money(x.amount)}],details:[pair('Reason',x.reason)],payments:receipts.map(p=>({...p,amount:money(p.amount)})),summary:[total('Return / exchange value',x.amount,true),total('Payable credit',x.payable_credit),total('Original refund receivable',x.refund_receivable)]};
  }
  if(h.kind==='POS_SALE_VOID'||h.kind==='SAAFI_BIKRI_VOID') {
    const x=await one(`SELECT v.original_net,v.actual_refund,v.cancelled_due,v.reason,d.display_code AS original_ref,rd.display_code AS refund_ref,cb.name AS account
      FROM public.sale_voids v JOIN public.business_documents d ON d.id=COALESCE(v.invoice_id,v.trip_id) LEFT JOIN public.vouchers rv ON rv.document_id=v.refund_voucher_id LEFT JOIN public.business_documents rd ON rd.id=rv.document_id LEFT JOIN public.cash_bank_accounts cb ON cb.id=rv.cash_bank_account_id WHERE v.document_id=$1`,id);
    if(!x) throw new NotFoundError('Sale void source not found');
    return {...doc,title:'Sale Void / Refund',status:'Posted',metadata:[...doc.metadata,pair('Original reference',x.original_ref),pair('Refund voucher',x.refund_ref),pair('Cash / Bank',x.account)],details:[pair('Reason',x.reason)],summary:[total('Original net',x.original_net),total('Refund paid',x.actual_refund,true),total('Receivable cancelled',x.cancelled_due)]};
  }
  if(h.kind==='TRIP_BROKERAGE') {
    // Brokerage has its own obligation but its original journal is sealed against the parent trip.
    // Read the persisted amount and bill-wise allocations, not the current master rate or party total.
    const b=await one(`SELECT b.broker_name_snapshot,b.manual_amount,b.rate_per_kg,b.weight_kg,b.amount,
      g.commodity,t.display_code AS trip_ref,o.id AS obligation_id,
      p.paid::numeric(18,2) AS paid,c.credits::numeric(18,2) AS credits,
      (o.original_amount-p.paid-c.credits)::numeric(18,2) AS outstanding
      FROM public.trip_brokerage b
      JOIN public.trip_purchase_lines g ON g.document_id=b.purchase_line_id
      JOIN public.business_documents t ON t.id=g.trip_id
      JOIN public.obligations o ON o.source_document_id=b.document_id AND o.party_id=b.broker_party_id
        AND o.trip_id=g.trip_id AND o.direction='AP' AND o.obligation_kind='BROKERAGE'
        AND o.original_amount=b.amount
      CROSS JOIN LATERAL (SELECT COALESCE(SUM(CASE WHEN a.allocation_kind='SETTLEMENT' THEN a.amount WHEN a.allocation_kind='REVERSAL' THEN -a.amount ELSE 0 END),0) AS paid
        FROM public.voucher_allocations a WHERE a.obligation_id=o.id) p
      CROSS JOIN LATERAL (SELECT COALESCE(SUM(CASE WHEN c.reversal_of_credit_id IS NULL THEN c.amount ELSE -c.amount END),0) AS credits
        FROM public.obligation_credits c WHERE c.obligation_id=o.id) c
      WHERE b.document_id=$1`,id);
    if(!b) throw new NotFoundError('Brokerage source or matching obligation not found');
    // The posting engine inserts WIP debit immediately before its matching AP credit.
    // Verify the original sealed pair using the exact obligation, trip, amount and account keys.
    const postings=await rows(`SELECT e.effective_date::text AS date, d.display_code AS journal_ref,
      wa.code AS wip_code,wa.name AS wip_name,w.debit AS wip_debit,w.credit AS wip_credit,
      aa.code AS ap_code,aa.name AS ap_name,a.debit AS ap_debit,a.credit AS ap_credit
      FROM public.obligations o
      JOIN public.journal_lines a ON a.obligation_id=o.id AND a.trip_id=o.trip_id AND a.party_id=o.party_id
        AND a.credit=o.original_amount AND a.debit=0
      JOIN public.chart_accounts aa ON aa.id=a.chart_account_id AND aa.system_key='AP'
      JOIN public.journal_entries j ON j.id=a.journal_entry_id AND j.sealed AND j.entry_kind='TRIP_WIP' AND j.reversal_of_entry_id IS NULL
      JOIN public.posting_events e ON e.id=j.posting_event_id AND e.document_id=o.trip_id
        AND e.event_kind IN ('TRIP_REGISTER','TRIP_COST_ADDITION')
      JOIN public.business_documents d ON d.id=e.document_id
      JOIN public.journal_lines w ON w.journal_entry_id=j.id AND w.line_number=a.line_number-1
        AND w.trip_id=o.trip_id AND w.obligation_id IS NULL AND w.debit=a.credit AND w.credit=0
        AND w.narration=a.narration
      JOIN public.chart_accounts wa ON wa.id=w.chart_account_id AND wa.system_key='WIP'
      WHERE o.id=$1`,[b.obligation_id]);
    const posting=postings.length===1?postings[0]:null;
    const manual=b.manual_amount!=null;
    return {...doc,title:'Trip Brokerage — Posting Record',partyName:b.broker_name_snapshot,status:posting?'Posted':'Posting not verified',
      metadata:[...doc.metadata,pair('Trip reference',b.trip_ref),pair('Brokerage method',manual?'Manual Amount':'Per KG')],
      details:[pair('Commodity',b.commodity),pair('Purchased weight',`${money(String(b.weight_kg).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, ''))} KG`),
        ...(!manual?[pair('Rate per KG',amt(b.rate_per_kg))]:[]),
        ...(posting?[pair('Original journal reference',posting.journal_ref),
          pair(`${posting.date} · ${posting.wip_code} ${posting.wip_name}`,`Dr ${amt(posting.wip_debit)} / Cr ${amt(posting.wip_credit)}`),
          pair(`${posting.date} · ${posting.ap_code} ${posting.ap_name}`,`Dr ${amt(posting.ap_debit)} / Cr ${amt(posting.ap_credit)}`)]:[pair('Original journal','Matching sealed WIP/AP posting not verified')])],
      summary:[total('Total brokerage',b.amount,true),total('Net paid (current)',b.paid),total('Net credits (current)',b.credits),total('Outstanding (current)',b.outstanding,true)]};
  }
  // Clearly labelled financial posting record, not a fabricated invoice for other kinds.
  const lines=await rows(`SELECT e.effective_date::text AS date,a.code,a.name,l.debit,l.credit,l.narration
    FROM public.posting_events e JOIN public.journal_entries j ON j.posting_event_id=e.id AND j.sealed
    JOIN public.journal_lines l ON l.journal_entry_id=j.id JOIN public.chart_accounts a ON a.id=l.chart_account_id
    WHERE e.document_id=$1 ORDER BY e.posting_seq,j.id,l.line_number`,id);
  return {...doc,title:`${title(h.kind)} — Posting Record`,status:lines.length?'Posted':'Registered',details:[pair('Document type',title(h.kind)),...lines.map(l=>pair(`${l.date} · ${l.code} ${l.name}`,`Dr ${amt(l.debit)} / Cr ${amt(l.credit)}${l.narration?' · '+l.narration:''}`))]};
}
