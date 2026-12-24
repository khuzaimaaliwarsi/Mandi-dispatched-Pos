import { D, toFixed2, toFixed6 } from '../utils/money.js';
import { NotFoundError, ValidationError } from '../utils/errors.js';

export const readRoute = (key, fn) => async (req, res, next) => {
    try { return res.json({ [key]: await fn(req) }); } catch (err) { return next(err); }
};
export function isoDate(value, fallback) {
    if (value === undefined || value === null || value === '') return fallback;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new ValidationError('Expected YYYY-MM-DD');
    const parsed = new Date(value + 'T00:00:00Z');
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) throw new ValidationError('Invalid calendar date');
    return value;
}
export function range(q = {}) {
    const from = isoDate(q.from, '1900-01-01');
    const to = isoDate(q.to, '9999-12-31');
    if (from > to) throw new ValidationError('From date must not exceed to date');
    return [from, to];
}
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const sum = (rows, field) => toFixed2(rows.reduce((a, r) => a.plus(D(r[field])), D(0)));
export function totals(rows, fields) { return Object.fromEntries(fields.map(f => [f, sum(rows, f)])); }
const query = async (db, sql, args = []) => (await db.query(sql, args)).rows;
const text = (v) => typeof v === 'string' ? v : '';
const pattern = (v) => `%${text(v)}%`;
// Net obligations: valid settlement allocations less their reversals, and credits less their reversals.
const obligationAmounts = `SELECT o.source_document_id,
    SUM(o.original_amount) AS original,
    SUM(COALESCE((SELECT SUM(CASE WHEN a.allocation_kind='SETTLEMENT' THEN a.amount WHEN a.allocation_kind='REVERSAL' THEN -a.amount ELSE 0 END) FROM public.voucher_allocations a WHERE a.obligation_id=o.id),0)) AS paid,
    SUM(COALESCE((SELECT SUM(CASE WHEN c.reversal_of_credit_id IS NULL THEN c.amount ELSE -c.amount END) FROM public.obligation_credits c WHERE c.obligation_id=o.id),0)) AS credits
    FROM public.obligations o GROUP BY o.source_document_id`;

export async function readMovements(db, q = {}) {
    const [from,to] = range(q);
    const rows = await query(db, `WITH warehouse_deltas AS (
        SELECT sm.id, sm.item_id, sm.movement_number, pe.effective_date, pe.posting_seq,
          CASE WHEN dst.kind='WAREHOUSE' THEN sm.quantity ELSE 0 END AS qty_in,
          CASE WHEN src.kind='WAREHOUSE' THEN sm.quantity ELSE 0 END AS qty_out,
          CASE WHEN dst.kind='WAREHOUSE' THEN sm.total_cost ELSE 0 END
            - CASE WHEN src.kind='WAREHOUSE' THEN sm.total_cost ELSE 0 END AS value_delta
        FROM public.stock_movements sm
        JOIN public.posting_events pe ON pe.id=sm.event_id
        LEFT JOIN public.stock_locations src ON src.id=sm.from_location_id
        LEFT JOIN public.stock_locations dst ON dst.id=sm.to_location_id
        WHERE pe.effective_date <= $2::date AND ($3='' OR sm.item_id::text=$3)
      ), warehouse_history AS (
        SELECT *,
          SUM(qty_in-qty_out) OVER history_order AS running_qty,
          SUM(value_delta) OVER history_order AS running_value
        FROM warehouse_deltas
        WINDOW history_order AS (PARTITION BY item_id ORDER BY effective_date, posting_seq, movement_number, id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
      )
      SELECT m.id, m.item_id AS "itemId", i.name AS "itemName", m.movement_kind AS "movementType",
        m.quantity AS qty, m.total_cost AS cost, m.total_cost / m.quantity AS rate,
        h.qty_in AS "qtyIn", h.qty_out AS "qtyOut", h.qty_in-h.qty_out AS "netQty",
        h.value_delta AS value, h.running_qty AS "runningQty", h.running_value AS "runningValue",
        e.effective_date::text AS date, e.recorded_at AS "recordedAt", d.display_code AS "displayRef",
        m.reason AS narration, u.display_name AS actor, m.movement_kind AS kind,
        m.from_location_id, m.to_location_id, e.document_id AS "documentId",
        bp.supplier_party_id AS "partyId", vendor.name AS party,
        COALESCE(refund.due, 0)::numeric(18,2) AS "refundDue"
        FROM public.stock_movements m JOIN warehouse_history h ON h.id=m.id JOIN public.bardana_items i ON i.id=m.item_id
        JOIN public.posting_events e ON e.id=m.event_id JOIN public.business_documents d ON d.id=e.document_id
        JOIN public.users u ON u.id=e.actor_user_id
        LEFT JOIN public.supplier_returns sr ON sr.out_movement_id=m.id
        LEFT JOIN public.bardana_purchases bp ON bp.document_id=sr.purchase_id
        LEFT JOIN public.parties vendor ON vendor.id=bp.supplier_party_id
        LEFT JOIN LATERAL (SELECT o.original_amount
          - COALESCE((SELECT SUM(CASE WHEN a.allocation_kind='SETTLEMENT' THEN a.amount WHEN a.allocation_kind='REVERSAL' THEN -a.amount ELSE 0 END) FROM public.voucher_allocations a WHERE a.obligation_id=o.id),0)
          - COALESCE((SELECT SUM(CASE WHEN c.reversal_of_credit_id IS NULL THEN c.amount ELSE -c.amount END) FROM public.obligation_credits c WHERE c.obligation_id=o.id),0) AS due
          FROM public.obligations o WHERE o.source_document_id=sr.document_id AND o.direction='AR' AND o.obligation_kind='SUPPLIER_REFUND' AND o.party_id=bp.supplier_party_id) refund ON TRUE
        WHERE e.effective_date BETWEEN $1::date AND $2::date AND ($3='' OR m.item_id::text=$3)
        AND ($4='' OR d.display_code ILIKE $4 OR i.name ILIKE $4 OR m.reason ILIKE $4)
        ORDER BY e.effective_date DESC,e.posting_seq DESC,m.movement_number DESC,m.id DESC`, [from,to,text(q.itemId),q.search ? pattern(q.search) : '']);
    return rows.map(r => ({...r, qty: Number(r.qty), qtyIn: Number(r.qtyIn), qtyOut: Number(r.qtyOut), netQty: Number(r.netQty), runningQty: Number(r.runningQty), effectiveDate:r.date, unitCost:r.rate, movementType:r.kind}));
}
export async function readPurchases(db, ref = '') {
    return query(db, `WITH balances AS (${obligationAmounts})
        SELECT p.document_id AS id,d.display_code AS "displayRef",d.display_code AS code,
        p.supplier_party_id AS "supplierPartyId",p.supplier_party_id AS "partyId",v.name AS party,v.name AS "supplierName",
        p.item_id AS "itemId",p.item_name_snapshot AS "itemName",p.quantity AS qty,p.quantity,
        p.unit_cost AS rate,p.unit_cost AS "unitCost",p.purchase_amount AS total,p.purchase_amount AS "totalCost",
        e.effective_date::text AS date,e.effective_date::text AS "effectiveDate",p.supplier_bill_ref AS reference,
        b.paid AS paid,b.credits AS credits,b.original-b.paid-b.credits AS due,
        p.batch,p.expiry_date::text AS expiry,u.display_name AS actor
        FROM public.bardana_purchases p JOIN public.business_documents d ON d.id=p.document_id
        JOIN public.posting_events e ON e.document_id=p.document_id AND e.event_kind='BARDANA_PURCHASE'
        JOIN public.parties v ON v.id=p.supplier_party_id JOIN public.users u ON u.id=e.actor_user_id
        LEFT JOIN balances b ON b.source_document_id=p.document_id
        WHERE ($1='' OR p.document_id::text=$1 OR d.display_code=$1)
        ORDER BY e.effective_date DESC,e.posting_seq DESC`, [ref]);
}
export async function readPurchaseInvoice(db, ref) {
    if (!ref) throw new NotFoundError('Bardana purchase not found');
    const rows = await readPurchases(db, ref);
    if (rows.length !== 1) throw new NotFoundError('Bardana purchase not found');
    const purchase = rows[0];
    const payments = await query(db, `SELECT e.effective_date::text AS date,d.display_code AS voucher,cb.name AS account,
        SUM(CASE WHEN a.allocation_kind='REVERSAL' THEN -a.amount ELSE a.amount END) AS amount
        FROM public.obligations o JOIN public.voucher_allocations a ON a.obligation_id=o.id
        JOIN public.vouchers v ON v.document_id=a.voucher_id JOIN public.business_documents d ON d.id=v.document_id
        JOIN public.posting_events e ON e.document_id=v.document_id AND e.event_kind IN ('VOUCHER_PAYMENT','VOUCHER_REVERSAL')
        JOIN public.cash_bank_accounts cb ON cb.id=v.cash_bank_account_id
        WHERE o.source_document_id=$1 AND o.direction='AP' AND o.obligation_kind='BARDANA_PURCHASE'
          AND a.allocation_kind IN ('SETTLEMENT','REVERSAL')
        GROUP BY e.effective_date,e.posting_seq,d.display_code,cb.name
        ORDER BY e.effective_date,e.posting_seq,d.display_code`, [purchase.id]);
    return {...purchase,payments};
}
const salesSelect = `WITH balances AS (${obligationAmounts}) SELECT s.document_id AS id,d.display_code AS "displayRef",d.display_code AS invoice,
    s.customer_party_id AS "customerPartyId",s.customer_party_id AS "partyId",s.customer_name_snapshot AS party,s.customer_name_snapshot AS "customerName",
    s.walk_in AS "walkIn",s.price_mode AS "priceMode",s.line_net_total AS "lineNetTotal",s.invoice_discount AS "invoiceDiscount",
    s.invoice_net AS "invoiceNet",s.cogs_total AS cogs,s.reference,s.narration,e.effective_date::text AS date,e.effective_date::text AS "effectiveDate",
    COALESCE(b.paid,0) AS received,COALESCE(b.paid,0) AS "grossReceived",
    COALESCE(v.actual_refund,0) AS refund,COALESCE(b.paid,0)-COALESCE(v.actual_refund,0) AS "netReceived",
    CASE WHEN v.document_id IS NOT NULL THEN 0 ELSE s.invoice_net END AS "activeNet",
    CASE WHEN v.document_id IS NOT NULL THEN 0 ELSE s.cogs_total END AS "activeCogs",
    CASE WHEN v.document_id IS NOT NULL THEN 0 ELSE s.invoice_net-s.cogs_total END AS "grossProfit",
    COALESCE(b.original-b.paid-b.credits,0) AS outstanding,
    CASE WHEN v.document_id IS NOT NULL THEN jsonb_build_object('date',ve.effective_date::text,'refund',v.actual_refund::text,'cancelled',v.cancelled_due::text,'reason',v.reason,'actor',vu.display_name,'actorUserId',ve.actor_user_id) END AS "voidRec",
    CASE WHEN v.document_id IS NOT NULL THEN 'Voided' WHEN COALESCE(b.original-b.paid-b.credits,0)=0 THEN 'Paid' WHEN b.paid>0 THEN 'Partial' ELSE 'Unpaid' END AS status,
    (v.document_id IS NOT NULL) AS voided,u.display_name AS actor,
    (SELECT string_agg(l.item_name_snapshot || ' × ' || l.quantity::text, ', ' ORDER BY l.line_number) FROM public.sales_lines l WHERE l.invoice_id=s.document_id) AS "itemSummary"
    FROM public.sales_invoices s JOIN public.business_documents d ON d.id=s.document_id
    JOIN public.posting_events e ON e.document_id=s.document_id AND e.event_kind='POS_SALE'
    JOIN public.users u ON u.id=e.actor_user_id LEFT JOIN balances b ON b.source_document_id=s.document_id
    LEFT JOIN public.sale_voids v ON v.invoice_id=s.document_id
    LEFT JOIN public.posting_events ve ON ve.document_id=v.document_id AND ve.event_kind='POS_SALE_VOID'
    LEFT JOIN public.users vu ON vu.id=ve.actor_user_id`;
export async function readSales(db,q={}) {
    const [from,to]=range(q);
    return query(db,`${salesSelect} WHERE e.effective_date BETWEEN $1::date AND $2::date AND ($3='' OR d.display_code ILIKE $3 OR s.customer_name_snapshot ILIKE $3) ORDER BY e.effective_date DESC,e.posting_seq DESC`,[from,to,q.search?pattern(q.search):'']);
}
export async function readInvoice(db,id) {
    const rows=await query(db,`${salesSelect} WHERE s.document_id=$1`,[id]);
    if (!rows.length) throw new NotFoundError('Sale invoice not found');
    const lines=await query(db,`SELECT id,item_id AS "itemId",item_name_snapshot AS "itemName",quantity AS qty,rate,line_discount AS discount,line_net AS "lineNet",invoice_discount_share AS "invoiceDiscountShare",cogs FROM public.sales_lines WHERE invoice_id=$1 ORDER BY line_number`,[id]);
    const payments=await query(db,`SELECT e.effective_date::text AS date,d.display_code AS voucher,cb.name AS method,
        CASE WHEN a.allocation_kind='REVERSAL' THEN 'Receipt reversal' ELSE 'Receipt' END AS kind,
        SUM(CASE WHEN a.allocation_kind='REVERSAL' THEN -a.amount ELSE a.amount END) AS amount
        FROM public.obligations o JOIN public.voucher_allocations a ON a.obligation_id=o.id
        JOIN public.vouchers v ON v.document_id=a.voucher_id JOIN public.business_documents d ON d.id=v.document_id
        JOIN public.posting_events e ON e.document_id=v.document_id AND e.event_kind IN ('VOUCHER_RECEIPT','VOUCHER_REVERSAL')
        JOIN public.cash_bank_accounts cb ON cb.id=v.cash_bank_account_id
        WHERE o.source_document_id=$1 AND a.allocation_kind IN ('SETTLEMENT','REVERSAL')
        GROUP BY e.effective_date,e.posting_seq,d.display_code,cb.name,a.allocation_kind
        UNION ALL
        SELECT e.effective_date::text,d.display_code,cb.name,'Refund',-sv.actual_refund
        FROM public.sale_voids sv JOIN public.vouchers v ON v.document_id=sv.refund_voucher_id
        JOIN public.business_documents d ON d.id=v.document_id JOIN public.cash_bank_accounts cb ON cb.id=v.cash_bank_account_id
        JOIN public.posting_events e ON e.document_id=sv.document_id AND e.event_kind='POS_SALE_VOID'
        WHERE sv.invoice_id=$1 AND sv.actual_refund>0
        ORDER BY date,voucher`,[id]);
    return {...rows[0],lines:lines.map(l=>({...l,total:l.lineNet})),payments};
}
export async function readIssues(db,q={}) {
    const rows=await query(db,`SELECT s.document_id AS id,s.trip_id AS "tripId",td.display_code AS "tripCode",t.truck_registration AS truck,t.status AS "tripStatus",
        s.item_id AS "itemId",i.name AS "itemName",s.issued_qty AS sent,COALESCE(r.used,0) AS used,COALESCE(r.back,0) AS back,
        s.issued_qty-COALESCE(r.used,0)-COALESCE(r.back,0) AS pending,COALESCE(r.cost,0) AS "usedCost",m.total_cost AS "issuedCost",
        e.effective_date::text AS date,d.display_code AS "displayRef"
        FROM public.trip_stock_issues s JOIN public.trips t ON t.document_id=s.trip_id JOIN public.business_documents td ON td.id=t.document_id
        JOIN public.bardana_items i ON i.id=s.item_id JOIN public.business_documents d ON d.id=s.document_id
        JOIN public.stock_movements m ON m.id=s.issue_movement_id JOIN public.posting_events e ON e.id=m.event_id
        LEFT JOIN (SELECT issue_id,SUM(used_qty) AS used,SUM(returned_qty) AS back,SUM(used_cost) AS cost FROM public.trip_stock_reconciliations GROUP BY issue_id) r ON r.issue_id=s.document_id
        WHERE ($1='' OR td.display_code ILIKE $1 OR t.truck_registration ILIKE $1 OR i.name ILIKE $1)
        ORDER BY e.effective_date DESC,e.posting_seq DESC`,[q.search?pattern(q.search):'']);
    return rows.map(r=>({...r,sent:Number(r.sent),used:Number(r.used),back:Number(r.back),pending:Number(r.pending)}));
}
export async function readLots(db,q={},supplierOnly=false) {
    const asOf=isoDate(q.asOfDate,today());
    const rows=await query(db,`WITH balances AS (${obligationAmounts}), stock AS (
        SELECT a.lot_id, SUM(CASE WHEN dest.kind='WAREHOUSE' THEN a.quantity ELSE 0 END - CASE WHEN src.kind='WAREHOUSE' THEN a.quantity ELSE 0 END) AS qty
        FROM public.stock_allocations a JOIN public.stock_movements m ON m.id=a.movement_id JOIN public.posting_events e ON e.id=m.event_id
        LEFT JOIN public.stock_locations src ON src.id=m.from_location_id LEFT JOIN public.stock_locations dest ON dest.id=m.to_location_id
        WHERE e.effective_date <= $1::date AND m.movement_kind NOT IN ('OPENING','PURCHASE','EXCHANGE_IN','STOCK_GAIN') GROUP BY a.lot_id)
        SELECT l.id,l.item_id AS "itemId",i.name AS "itemName",l.batch,l.expiry_date::text AS expiry,l.expiry_date::text AS "expiryDate",
        (l.original_qty+COALESCE(st.qty,0)) AS qty,(l.original_qty+COALESCE(st.qty,0)) AS "remainingQty",l.original_unit_cost AS rate,l.original_unit_cost AS "unitCost",l.rotation_policy_snapshot AS policy,
        e.effective_date::text AS date,l.original_qty AS "originalQty",d.kind AS "sourceType",p.document_id AS "purchaseId",p.supplier_party_id AS "supplierPartyId",v.name AS "supplierName",v.name AS supplier,
        d.display_code AS "displayRef",COALESCE(b.original-b.paid-b.credits,0) AS "remainingPayable"
        FROM public.stock_lots l JOIN public.bardana_items i ON i.id=l.item_id JOIN public.posting_events e ON e.id=l.received_event_id
        JOIN public.business_documents d ON d.id=l.incoming_document_id LEFT JOIN stock st ON st.lot_id=l.id
        LEFT JOIN public.bardana_purchases p ON p.document_id=l.incoming_document_id LEFT JOIN public.parties v ON v.id=p.supplier_party_id LEFT JOIN balances b ON b.source_document_id=p.document_id
        WHERE e.effective_date<=$1::date AND l.original_qty+COALESCE(st.qty,0)>0 AND ($2='' OR l.item_id::text=$2) AND (NOT $3::boolean OR p.document_id IS NOT NULL)
        ORDER BY i.id,CASE WHEN i.rotation_policy='FEFO' THEN l.expiry_date END ASC NULLS LAST,e.effective_date,e.posting_seq,l.id`,[asOf,text(q.itemId),supplierOnly]);
    return rows.map(r=>({...r,qty:Number(r.qty),remainingQty:Number(r.remainingQty),originalQty:Number(r.originalQty),remainingValue:toFixed2(D(r.remainingQty).times(r.rate))}));
}

export async function readTripReport(db,q={}) {
    const [from,to]=range(q);
    const rows=await query(db,`SELECT t.document_id AS id,d.display_code AS "displayRef",t.truck_registration AS truck,
        t.origin_city || ' → ' || t.destination_city AS route,p.name AS "rdName",t.registered_date::text AS "registeredDate",t.status,
        (SELECT MAX(x.actual_date)::text FROM public.trip_events x WHERE x.trip_id=t.document_id AND x.event_type='DISPATCH') AS "dispatchDate",
        COALESCE((SELECT SUM(x.purchase_amount) FROM public.trip_purchase_lines x WHERE x.trip_id=t.document_id),0) AS "purchaseCost",
        COALESCE((SELECT SUM(x.amount) FROM public.trip_expenses x WHERE x.trip_id=t.document_id),0)+COALESCE((SELECT SUM(b.amount) FROM public.trip_brokerage b JOIN public.trip_purchase_lines x ON x.document_id=b.purchase_line_id WHERE x.trip_id=t.document_id),0) AS "otherCost",
        COALESCE((SELECT SUM(r.used_cost) FROM public.trip_stock_reconciliations r JOIN public.trip_stock_issues i ON i.document_id=r.issue_id WHERE i.trip_id=t.document_id),0) AS "bardanaCost",
        COALESCE((SELECT SUM(l.allocated_material_cost+l.allocated_overhead_cost)
            FROM public.store_dispatch_trip_links l WHERE l.trip_id=t.document_id),0)
          - COALESCE((SELECT SUM(l.allocated_material_cost+l.allocated_overhead_cost)
            FROM public.store_dispatch_trip_links l WHERE l.source_trip_id=t.document_id),0) AS "storeCostTransfer",
        COALESCE((SELECT SUM(s.net_amount) FROM public.rd_sale_updates s WHERE s.trip_id=t.document_id),0)-COALESCE((SELECT SUM(v.original_net) FROM public.sale_voids v WHERE v.trip_id=t.document_id),0) AS "netSaafiBikri",
        EXISTS(SELECT 1 FROM public.rd_sale_updates s WHERE s.trip_id=t.document_id) AS "hasSales"
        FROM public.trips t JOIN public.business_documents d ON d.id=t.document_id LEFT JOIN public.parties p ON p.id=t.rd_party_id
        WHERE (t.registered_date BETWEEN $1::date AND $2::date OR EXISTS (SELECT 1 FROM public.trip_events te WHERE te.trip_id=t.document_id AND te.actual_date BETWEEN $1::date AND $2::date) OR EXISTS (SELECT 1 FROM public.rd_sale_updates rs JOIN public.posting_events pe ON pe.document_id=rs.document_id WHERE rs.trip_id=t.document_id AND pe.effective_date BETWEEN $1::date AND $2::date) OR EXISTS (SELECT 1 FROM public.sale_voids sv JOIN public.posting_events pe ON pe.document_id=sv.document_id WHERE sv.trip_id=t.document_id AND pe.effective_date BETWEEN $1::date AND $2::date)) AND ($3='' OR t.status=$3) AND ($4='' OR d.display_code ILIKE $4 OR t.truck_registration ILIKE $4 OR t.origin_city ILIKE $4 OR t.destination_city ILIKE $4)
        ORDER BY t.registered_date DESC,d.created_at DESC`,[from,to,text(q.status),q.search?pattern(q.search):'']);
    for(const r of rows){r.totalCost=toFixed2(D(r.purchaseCost).plus(r.otherCost).plus(r.bardanaCost).plus(r.storeCostTransfer));r.profitLoss=r.hasSales?toFixed2(D(r.netSaafiBikri).minus(r.totalCost)):'0.00';r.resultLabel=!r.hasSales?'Sale Pending':D(r.profitLoss).lt(0)?'Loss':'Profit';}
    return {rows,totals:totals(rows,['purchaseCost','otherCost','bardanaCost','storeCostTransfer','totalCost','netSaafiBikri','profitLoss'])};
}

export async function readStockReport(db,q={}) {
    const [from,to]=range(q);
    const rows=await query(db,`WITH movements AS (
        SELECT m.item_id,m.movement_kind,m.quantity,m.total_cost,e.effective_date,
        CASE WHEN dst.kind='WAREHOUSE' THEN m.quantity ELSE 0 END-CASE WHEN src.kind='WAREHOUSE' THEN m.quantity ELSE 0 END AS delta_qty,
        CASE WHEN dst.kind='WAREHOUSE' THEN m.total_cost ELSE 0 END-CASE WHEN src.kind='WAREHOUSE' THEN m.total_cost ELSE 0 END AS delta_cost
        FROM public.stock_movements m JOIN public.posting_events e ON e.id=m.event_id LEFT JOIN public.stock_locations src ON src.id=m.from_location_id LEFT JOIN public.stock_locations dst ON dst.id=m.to_location_id WHERE e.effective_date<=$2::date),
        sales AS (SELECT l.item_id,e.effective_date,l.quantity AS qty,l.line_net-l.invoice_discount_share AS net,l.cogs FROM public.sales_lines l JOIN public.posting_events e ON e.document_id=l.invoice_id AND e.event_kind='POS_SALE'
        UNION ALL SELECT l.item_id,e.effective_date,-l.quantity,-(l.line_net-l.invoice_discount_share),-l.cogs FROM public.sales_lines l JOIN public.sale_voids v ON v.invoice_id=l.invoice_id JOIN public.posting_events e ON e.document_id=v.document_id AND e.event_kind='POS_SALE_VOID'),
        sn AS (SELECT item_id,SUM(qty) AS qty,SUM(net) AS net,SUM(cogs) AS cogs FROM sales WHERE effective_date BETWEEN $1::date AND $2::date GROUP BY item_id),
        ag AS (SELECT item_id,
        COALESCE(SUM(delta_qty) FILTER(WHERE effective_date<$1::date OR (effective_date>=$1::date AND movement_kind='OPENING')),0) AS opening_qty,
        COALESCE(SUM(delta_cost) FILTER(WHERE effective_date<$1::date OR (effective_date>=$1::date AND movement_kind='OPENING')),0) AS opening_value,
        COALESCE(SUM(quantity) FILTER(WHERE effective_date>=$1::date AND movement_kind='PURCHASE'),0) AS purchased_qty,
        COALESCE(SUM(total_cost) FILTER(WHERE effective_date>=$1::date AND movement_kind='PURCHASE'),0) AS purchase_value,
        COALESCE(SUM(quantity) FILTER(WHERE effective_date>=$1::date AND movement_kind='TRIP_USE'),0) AS used_qty,
        COALESCE(SUM(total_cost) FILTER(WHERE effective_date>=$1::date AND movement_kind='TRIP_USE'),0) AS used_cost,
        COALESCE(SUM(quantity) FILTER(WHERE effective_date>=$1::date AND movement_kind='SUPPLIER_RETURN'),0) AS return_qty,
        COALESCE(SUM(quantity) FILTER(WHERE effective_date>=$1::date AND movement_kind='STOCK_LOSS'),0) AS damage_qty,
        COALESCE(SUM(total_cost) FILTER(WHERE effective_date>=$1::date AND movement_kind='STOCK_LOSS'),0) AS damage_value,
        COALESCE(SUM(quantity) FILTER(WHERE effective_date>=$1::date AND movement_kind='STOCK_GAIN'),0) AS gain_qty,
        COALESCE(SUM(total_cost) FILTER(WHERE effective_date>=$1::date AND movement_kind='STOCK_GAIN'),0) AS gain_value,
        COALESCE(SUM(delta_qty) FILTER(WHERE effective_date>=$1::date AND delta_qty>0 AND movement_kind<>'OPENING'),0) AS in_qty,
        COALESCE(-SUM(delta_qty) FILTER(WHERE effective_date>=$1::date AND delta_qty<0),0) AS out_qty,
        SUM(delta_qty) AS available_qty,SUM(delta_cost) AS stock_value FROM movements GROUP BY item_id)
        SELECT i.id,i.name,COALESCE(a.opening_qty,0) AS "openingQty",COALESCE(a.opening_value,0) AS "openingValue",COALESCE(a.purchased_qty,0) AS "purchasedQty",COALESCE(a.purchase_value,0) AS "purchaseValue",
        COALESCE(sn.qty,0) AS "soldQty",COALESCE(sn.net,0) AS "netSaleValue",COALESCE(sn.cogs,0) AS cogs,COALESCE(sn.net-sn.cogs,0) AS profit,
        COALESCE(a.used_qty,0) AS "tripUsedQty",COALESCE(a.used_cost,0) AS "tripUsedCost",COALESCE(a.return_qty,0) AS "supplierReturnQty",
        COALESCE(a.damage_qty,0) AS "damageQty",COALESCE(a.damage_value,0) AS "damageValue",COALESCE(a.gain_qty,0) AS "gainQty",COALESCE(a.gain_value,0) AS "gainValue",
        COALESCE(a.in_qty,0) AS "totalStockInQty",COALESCE(a.out_qty,0) AS "totalStockOutQty",COALESCE(a.available_qty,0) AS "availableQty",COALESCE(a.stock_value,0) AS "stockValue"
        FROM public.bardana_items i LEFT JOIN ag a ON a.item_id=i.id LEFT JOIN sn ON sn.item_id=i.id WHERE ($3='' OR i.id::text=$3) AND ($4='' OR i.name ILIKE $4) ORDER BY i.name`,[from,to,text(q.itemId),q.search?pattern(q.search):'']);
    for(const r of rows){r.avgPurchaseRate=D(r.purchasedQty).gt(0)?toFixed6(D(r.purchaseValue).div(r.purchasedQty)):null;r.avgSaleRate=D(r.soldQty).gt(0)?toFixed6(D(r.netSaleValue).div(r.soldQty)):null;}
    const fields=['openingQty','openingValue','purchasedQty','purchaseValue','soldQty','netSaleValue','cogs','profit','tripUsedQty','tripUsedCost','supplierReturnQty','damageQty','damageValue','gainQty','gainValue','totalStockInQty','totalStockOutQty','availableQty','stockValue'];
    return {rows,totals:totals(rows,fields)};
}

export async function readBalanceSheet(db,q={}) {
    const asOf=isoDate(q.asOfDate,today());
    const rows=await query(db,`SELECT a.id AS key,a.name,a.account_type,COALESCE(SUM(l.debit-l.credit),0) AS net
        FROM public.chart_accounts a LEFT JOIN (public.journal_lines l JOIN public.journal_entries j ON j.id=l.journal_entry_id AND j.sealed JOIN public.posting_events e ON e.id=j.posting_event_id AND e.effective_date<=$1::date) ON l.chart_account_id=a.id GROUP BY a.id ORDER BY a.code`,[asOf]);
    const group=(type,sign)=>rows.filter(r=>r.account_type===type).map(r=>({key:r.key,name:r.name,amount:toFixed2(D(r.net).times(sign))}));
    const assets=group('Asset',1),liabilities=group('Liability',-1),equity=group('Equity',-1);
    const accumulatedResult=toFixed2(D(sum(group('Income',-1),'amount')).minus(sum(group('Expense',1),'amount')));
    const totalAssets=sum(assets,'amount'),totalLiabilities=sum(liabilities,'amount'),totalEquity=toFixed2(D(sum(equity,'amount')).plus(accumulatedResult));
    const totalLiabilitiesAndEquity=toFixed2(D(totalLiabilities).plus(totalEquity)),difference=toFixed2(D(totalAssets).minus(totalLiabilitiesAndEquity));
    return {asOfDate:asOf,assets,liabilities,equity,accumulatedResult,totalAssets,totalLiabilities,totalEquity,totalLiabilitiesAndEquity,difference,balanced:D(difference).eq(0)};
}
export async function readOperatingPL(db,q={}) {
    const [from,to]=range(q);
    const rows=await query(db,`SELECT a.id AS key,a.name,a.account_type,a.account_group,SUM(CASE WHEN a.account_type='Income' THEN l.credit-l.debit ELSE l.debit-l.credit END) AS amount
        FROM public.journal_lines l JOIN public.journal_entries j ON j.id=l.journal_entry_id AND j.sealed JOIN public.posting_events e ON e.id=j.posting_event_id JOIN public.chart_accounts a ON a.id=l.chart_account_id
        WHERE e.effective_date BETWEEN $1::date AND $2::date AND a.account_type IN ('Income','Expense') GROUP BY a.id ORDER BY a.code`,[from,to]);
    const group=k=>rows.filter(r=>r.account_group===k);
    const operatingRevenue=group('Operating Revenue'),directCosts=group('Direct Costs'),operatingExpenses=group('Operating Expenses'),otherIncome=group('Non-Operating Income'),otherExpenses=group('Finance & Other Expenses');
    const totalOperatingRevenue=sum(operatingRevenue,'amount'),grossProfit=toFixed2(D(totalOperatingRevenue).minus(sum(directCosts,'amount'))),operatingProfit=toFixed2(D(grossProfit).minus(sum(operatingExpenses,'amount'))),netProfit=toFixed2(D(operatingProfit).plus(sum(otherIncome,'amount')).minus(sum(otherExpenses,'amount')));
    return {operatingRevenue,directCosts,operatingExpenses,otherIncome,otherExpenses,totalOperatingRevenue,grossProfit,operatingProfit,netProfit};
}

// Registers keep booked transactions distinct from recognized P&L and actual cash postings.
export async function readDailyRegister(db,q={},mode='combined') {
    const [from,to]=range(q);
    const rows=await query(db,`WITH booked AS (
        SELECT document_id,trip_id,supplier_party_id AS party_id,supplier_name_snapshot AS party,commodity AS description,purchase_amount AS amount,'Trip Purchase' AS category,'expense' AS side,'Trip' AS source FROM public.trip_purchase_lines
        UNION ALL SELECT b.document_id,p.trip_id,b.broker_party_id,b.broker_name_snapshot,'Brokerage',b.amount,'Brokerage','expense','Trip' FROM public.trip_brokerage b JOIN public.trip_purchase_lines p ON p.document_id=b.purchase_line_id
        UNION ALL SELECT document_id,trip_id,party_id,party_name_snapshot,details,amount,expense_type,'expense','Trip' FROM public.trip_expenses
        UNION ALL SELECT document_id,trip_id,rd_party_id,rd_name_snapshot,'Saafi Bikri',net_amount,'Saafi Bikri','income','Trip' FROM public.rd_sale_updates
        UNION ALL SELECT p.document_id,NULL,p.supplier_party_id,v.name,p.item_name_snapshot,p.purchase_amount,'Bardana Purchase','expense','Purchase' FROM public.bardana_purchases p JOIN public.parties v ON v.id=p.supplier_party_id
        UNION ALL SELECT document_id,NULL,customer_party_id,customer_name_snapshot,narration,invoice_net,'Bardana Sale','income','Bardana' FROM public.sales_invoices
        UNION ALL SELECT document_id,NULL,NULL,payee,description,amount,category_name_snapshot,'expense','Expense' FROM public.business_expenses
        UNION ALL SELECT r.document_id,NULL,NULL,b.payee,r.reason,-b.amount,b.category_name_snapshot,'expense','ExpenseReversal' FROM public.expense_reversals r JOIN public.business_expenses b ON b.document_id=r.original_expense_id
        UNION ALL SELECT v.document_id,v.trip_id,s.customer_party_id,COALESCE(s.customer_name_snapshot,p.name),v.reason,-v.original_net,'Sale Void','income','BardanaVoid' FROM public.sale_voids v LEFT JOIN public.sales_invoices s ON s.document_id=v.invoice_id LEFT JOIN public.trips t ON t.document_id=v.trip_id LEFT JOIN public.parties p ON p.id=t.rd_party_id
        UNION ALL SELECT r.document_id,NULL,p.supplier_party_id,v.name,r.reason,-r.amount,'Supplier Return','expense','Return' FROM public.supplier_returns r JOIN public.bardana_purchases p ON p.document_id=r.purchase_id JOIN public.parties v ON v.id=p.supplier_party_id WHERE r.mode='CREDIT_REFUND'
        ), financial AS (
        SELECT j.posting_event_id,
        SUM(CASE WHEN a.account_type='Income' THEN l.credit-l.debit ELSE 0 END) AS income,
        SUM(CASE WHEN a.account_type='Expense' THEN l.debit-l.credit ELSE 0 END) AS expense,
        SUM(CASE WHEN a.account_group='Cash & Bank' THEN l.debit ELSE 0 END) AS cash_in,
        SUM(CASE WHEN a.account_group='Cash & Bank' THEN l.credit ELSE 0 END) AS cash_out,
        string_agg(DISTINCT a.name,', ') FILTER(WHERE a.account_group='Cash & Bank') AS account,
        string_agg(DISTINCT l.narration, '; ') AS description
        FROM public.journal_entries j JOIN public.journal_lines l ON l.journal_entry_id=j.id JOIN public.chart_accounts a ON a.id=l.chart_account_id WHERE j.sealed GROUP BY j.posting_event_id),
        balances AS (${obligationAmounts})
        SELECT e.effective_date::text AS date,d.id AS ref,d.display_code AS "displayRef",COALESCE(b.category,e.event_kind) AS kind,
        COALESCE(b.source,e.event_kind) AS "sourceKind",COALESCE(b.trip_id,v.scope_trip_id) AS "tripId",COALESCE(b.party_id,v.party_id) AS "partyId",
        COALESCE(b.party,vp.name) AS "partyName",COALESCE(b.description,f.description,v.narration,'') AS "desc",
        f.account,COALESCE(b.amount,0) AS booked,COALESCE(f.income,0) AS "recognizedIncome",COALESCE(f.expense,0) AS "recognizedExpense",
        COALESCE(f.cash_in,0) AS "cashIn",COALESCE(f.cash_out,0) AS "cashOut",bal.original-bal.paid-bal.credits AS "billDueNow",
        b.side,v.cash_direction AS "cashDirection",u.display_name AS actor
        FROM public.posting_events e JOIN public.business_documents d ON d.id=e.document_id JOIN public.users u ON u.id=e.actor_user_id
        LEFT JOIN booked b ON b.document_id=d.id LEFT JOIN financial f ON f.posting_event_id=e.id LEFT JOIN balances bal ON bal.source_document_id=d.id
        LEFT JOIN public.vouchers v ON v.document_id=d.id LEFT JOIN public.parties vp ON vp.id=v.party_id
        WHERE e.effective_date BETWEEN $1::date AND $2::date AND e.event_kind NOT IN ('STOCK_OPENING','OPENING_BALANCE','CASH_TRANSFER','ACCOUNT_OPENING')
        AND (b.document_id IS NOT NULL OR COALESCE(f.income,0)<>0 OR COALESCE(f.expense,0)<>0 OR v.document_id IS NOT NULL)
        ORDER BY e.effective_date DESC,e.posting_seq DESC`,[from,to]);
    const relevant=rows.filter(r=>mode==='combined'||(mode==='income'&&(r.side==='income'||D(r.recognizedIncome).eq(0)===false||r.cashDirection==='IN'))||(mode==='expense'&&(r.side==='expense'||D(r.recognizedExpense).eq(0)===false||r.cashDirection==='OUT')));
    const categories=[...new Set(relevant.map(r=>r.kind))].sort();
    const accounts=[...new Set(relevant.map(r=>r.account).filter(Boolean))].sort();
    const filtered=relevant.filter(r=>(!q.category||r.kind===q.category)&&(!q.account||r.account===q.account)&&(!q.search||[r.displayRef,r.partyName,r.desc,r.kind].some(v=>String(v||'').toLowerCase().includes(String(q.search).toLowerCase()))));
    return {rows:filtered,categories,accounts,totals:totals(filtered,['booked','recognizedIncome','recognizedExpense','cashIn','cashOut'])};
}
export async function readRefunds(db,q={}) {
    const [from,to]=range(q);
    const rows=await query(db,`WITH supplier_receipts AS (
        SELECT v.document_id,o.source_document_id AS original_id,v.scope_trip_id AS trip_id,p.name AS party,
        SUM(a.amount) AS amount, v.cash_direction,v.narration,cb.name AS account
        FROM public.voucher_allocations a JOIN public.obligations o ON o.id=a.obligation_id
        JOIN public.vouchers v ON v.document_id=a.voucher_id JOIN public.parties p ON p.id=o.party_id
        JOIN public.cash_bank_accounts cb ON cb.id=v.cash_bank_account_id
        WHERE o.obligation_kind='SUPPLIER_REFUND' AND a.allocation_kind IN ('SETTLEMENT','REVERSAL')
        GROUP BY v.document_id,o.source_document_id,v.scope_trip_id,p.name,v.cash_direction,v.narration,cb.name
    ), refunds AS (
        SELECT v.document_id,COALESCE(v.invoice_id,v.trip_id) AS original_id,v.trip_id,CASE WHEN v.trip_id IS NULL THEN 'Bardana Void' ELSE 'Trip Void' END AS type,
        COALESCE(s.customer_name_snapshot,p.name) AS party,v.original_net AS value,v.actual_refund AS cash_out,0::numeric AS cash_in,0::numeric AS payable,v.cancelled_due AS receivable,v.reason,cb.name AS account
        FROM public.sale_voids v LEFT JOIN public.sales_invoices s ON s.document_id=v.invoice_id LEFT JOIN public.trips t ON t.document_id=v.trip_id LEFT JOIN public.parties p ON p.id=t.rd_party_id
        LEFT JOIN public.vouchers rv ON rv.document_id=v.refund_voucher_id LEFT JOIN public.cash_bank_accounts cb ON cb.id=rv.cash_bank_account_id
        UNION ALL SELECT r.document_id,r.purchase_id,NULL,CASE WHEN r.mode='EXCHANGE' THEN 'Equal-Value Exchange' ELSE 'Supplier Return' END,p.name,r.amount,0,0,r.payable_credit,0,r.reason,NULL FROM public.supplier_returns r JOIN public.bardana_purchases b ON b.document_id=r.purchase_id JOIN public.parties p ON p.id=b.supplier_party_id
        UNION ALL SELECT r.document_id,r.original_expense_id,NULL,'Expense Reversal',b.payee,b.amount,0,b.amount,0,0,r.reason,cb.name FROM public.expense_reversals r JOIN public.business_expenses b ON b.document_id=r.original_expense_id JOIN public.cash_bank_accounts cb ON cb.id=b.cash_bank_account_id
        UNION ALL SELECT document_id,original_id,trip_id,CASE WHEN cash_direction='IN' THEN 'Supplier Refund Collection' ELSE 'Supplier Refund Reversal' END,party,0,CASE WHEN cash_direction='OUT' THEN amount ELSE 0 END,CASE WHEN cash_direction='IN' THEN amount ELSE 0 END,0,0,narration,account FROM supplier_receipts
        UNION ALL SELECT v.document_id,v.reversal_of_voucher_id,v.scope_trip_id,'Voucher Reversal',p.name,rem.amount,CASE WHEN v.cash_direction='OUT' THEN rem.amount ELSE 0 END,CASE WHEN v.cash_direction='IN' THEN rem.amount ELSE 0 END,0,0,v.narration,cb.name FROM public.vouchers v LEFT JOIN public.parties p ON p.id=v.party_id JOIN public.cash_bank_accounts cb ON cb.id=v.cash_bank_account_id
        CROSS JOIN LATERAL (SELECT v.amount-COALESCE((SELECT SUM(sr.amount) FROM supplier_receipts sr WHERE sr.document_id=v.document_id),0) AS amount) rem WHERE v.kind='REVERSAL' AND rem.amount>0)
        SELECT r.document_id::text||':'||COALESCE(r.original_id::text,'')||':'||r.type AS id,r.document_id AS ref,d.display_code AS "displayRef",r.original_id AS "originalBill",o.display_code AS "displayOriginalBill",r.trip_id AS "tripId",r.type AS "typeLabel",r.party,r.value AS "creditVoidAmount",r.cash_out AS "cashOut",r.cash_in AS "cashIn",r.payable AS "payableCancelled",r.receivable AS "receivableCancelled",r.account,r.reason AS narration,e.effective_date::text AS "effectiveDate",e.recorded_at AS "recordedAt",u.display_name AS actor
        FROM refunds r JOIN public.business_documents d ON d.id=r.document_id LEFT JOIN public.business_documents o ON o.id=r.original_id JOIN public.posting_events e ON e.document_id=r.document_id JOIN public.users u ON u.id=e.actor_user_id
        WHERE e.effective_date BETWEEN $1::date AND $2::date ORDER BY e.effective_date DESC,e.posting_seq DESC,r.original_id`,[from,to]);
    const aliases={sale:'Bardana Void',trip:'Trip Void',return:'Supplier Return',receipt:'Supplier Refund Collection'};
    const type=aliases[q.type]||q.type;
    const filtered=rows.filter(r=>(!type||type===r.typeLabel)&&(!q.search||[r.displayRef,r.displayOriginalBill,r.party,r.narration].some(v=>String(v||'').toLowerCase().includes(String(q.search).toLowerCase()))));
    for(const r of filtered)r.sourceLink=r.tripId?`/trips/${r.tripId}`:r.typeLabel==='Bardana Void'?`/bardana/invoices/${r.originalBill}`:r.typeLabel==='Expense Reversal'?`/documents/expense/${r.originalBill}`:['Supplier Return','Equal-Value Exchange','Supplier Refund Collection','Supplier Refund Reversal'].includes(r.typeLabel)?'/bardana/purchases':'/finance/journals';
    return {rows:filtered,totals:totals(filtered,['creditVoidAmount','cashOut','cashIn','payableCancelled','receivableCancelled'])};
}

export async function readDashboard(db,q={}) {
    const asOf=isoDate(q.asOfDate,today());
    const [summary,trips,months,progress,issues]=await Promise.all([
        readBalanceSheet(db,{asOfDate:asOf}),
        readTripReport(db,{to:asOf}),
        query(db,`WITH months AS (SELECT generate_series(date_trunc('month',$1::date)-interval '5 months',date_trunc('month',$1::date),interval '1 month') AS month),
            recognized AS (SELECT date_trunc('month',e.effective_date) AS month,SUM(CASE WHEN a.account_type='Income' THEN l.credit-l.debit ELSE 0 END) AS income,SUM(CASE WHEN a.account_type='Expense' THEN l.debit-l.credit ELSE 0 END) AS expense
            FROM public.journal_lines l JOIN public.journal_entries j ON j.id=l.journal_entry_id AND j.sealed JOIN public.posting_events e ON e.id=j.posting_event_id JOIN public.chart_accounts a ON a.id=l.chart_account_id
            WHERE e.effective_date<=$1::date AND e.effective_date>=date_trunc('month',$1::date)-interval '5 months' GROUP BY 1)
            SELECT to_char(m.month,'Mon YY') AS label,COALESCE(r.income,0) AS income,COALESCE(r.expense,0) AS expense FROM months m LEFT JOIN recognized r ON r.month=m.month ORDER BY m.month`,[asOf]),
        query(db,`SELECT o.direction,SUM(o.original_amount) AS original,
            SUM(COALESCE((SELECT SUM(CASE WHEN a.allocation_kind='SETTLEMENT' THEN a.amount WHEN a.allocation_kind='REVERSAL' THEN -a.amount ELSE 0 END) FROM public.voucher_allocations a JOIN public.posting_events ve ON ve.document_id=a.voucher_id WHERE a.obligation_id=o.id AND ve.effective_date<=$1::date),0)) AS settled,
            SUM(COALESCE((SELECT SUM(CASE WHEN c.reversal_of_credit_id IS NULL THEN c.amount ELSE -c.amount END) FROM public.obligation_credits c JOIN public.posting_events ce ON ce.id=c.credit_event_id WHERE c.obligation_id=o.id AND ce.effective_date<=$1::date),0)) AS credits
            , CASE WHEN o.direction='AR' THEN (
                SELECT COALESCE(SUM(sv.actual_refund),0)
                FROM public.sale_voids sv
                JOIN public.vouchers v ON v.document_id=sv.refund_voucher_id
                WHERE v.party_id IS NOT NULL AND sv.actual_refund>0
                AND EXISTS (SELECT 1 FROM public.posting_events ve
                    WHERE ve.document_id=sv.document_id
                    AND ve.event_kind IN ('POS_SALE_VOID','SAAFI_BIKRI_VOID')
                    AND ve.effective_date<=$1::date)
            ) ELSE 0 END AS refunds
            FROM public.obligations o JOIN public.posting_events e ON e.id=o.origin_event_id WHERE e.effective_date<=$1::date AND o.party_id IS NOT NULL GROUP BY o.direction`,[asOf]),
        readIssues(db)
    ]);
    // Ledger classifications are authoritative. Do not infer balances from paid/free-text fields.
    const balances=await query(db,`SELECT a.system_key,a.account_type,a.account_group,COALESCE(SUM(l.debit-l.credit),0) AS net FROM public.chart_accounts a
        LEFT JOIN (public.journal_lines l JOIN public.journal_entries j ON j.id=l.journal_entry_id AND j.sealed JOIN public.posting_events e ON e.id=j.posting_event_id AND e.effective_date<=$1::date) ON l.chart_account_id=a.id GROUP BY a.id`,[asOf]);
    const ledger=(fn,sign=1)=>toFixed2(balances.filter(fn).reduce((a,r)=>a.plus(D(r.net).times(sign)),D(0)));
    const statuses=[['Open','#64748b'],['At Store','#d97706'],['Dispatched','#2563eb'],['Arrived','#0891b2'],['Closed','#15803d']];
    const statusBreakdown=statuses.map(([status,color])=>({status,color,count:trips.rows.filter(t=>t.status===status).length}));
    const makeProgress=direction=>{
        const r=progress.find(v=>v.direction===direction);
        // SETTLEMENT minus REVERSAL determines obligation due. SALE_REFUND does not
        // reopen the obligation, so subtract it from collections only, not from due.
        const allocated=D(r?.settled||0);
        const remaining=D(r?.original||0).minus(r?.credits||0).minus(allocated);
        const settled=direction==='AR'?allocated.minus(r?.refunds||0):allocated;
        const total=settled.plus(remaining);
        return {settled:toFixed2(settled),remaining:toFixed2(remaining),percent:total.gt(0)?Number(settled.div(total).times(100).toFixed(2)):0};
    };
    return {metrics:{asOfDate:asOf,kpis:{activeTripsCount:trips.rows.filter(t=>t.status!=='Closed').length,closedTripsCount:trips.rows.filter(t=>t.status==='Closed').length,
        liquidityTotal:ledger(r=>r.account_group==='Cash & Bank'),partyReceivables:ledger(r=>r.system_key==='AR'),partyPayables:ledger(r=>r.system_key==='AP',-1),warehouseBookValue:ledger(r=>r.system_key==='STOCK'),tripWipValue:ledger(r=>r.system_key==='WIP'),recognizedProfit:summary.accumulatedResult},
        trend6Months:months.map(r=>({...r,income:Number(r.income),expense:Number(r.expense)})),totalTripsCount:trips.rows.length,statusBreakdown,paymentProgress:makeProgress('AP'),collectionProgress:makeProgress('AR'),
        alerts:[{id:'pending-issues',label:'Pending Bardana issues',count:issues.filter(r=>r.pending>0).length,to:'/bardana/trip-issues'},{id:'arrived-trips',label:'Arrived trips awaiting closure',count:trips.rows.filter(r=>r.status==='Arrived').length,to:'/trips?status=Arrived'}],
        recentTrips:trips.rows.slice(0,5).map(r=>({...r,tripCost:r.totalCost}))}};
}

export async function readInventoryItems(db,q={}) {
    const asOf=isoDate(q.asOfDate,today());
    const [items,lots]=await Promise.all([query(db,`SELECT i.id,i.name,i.capacity_kg,i.rotation_policy,i.current_purchase_cost,i.retail_price,i.wholesale_price,i.active,i.unit_id,
        COALESCE((SELECT SUM(CASE WHEN dst.kind='WAREHOUSE' THEN m.quantity ELSE 0 END-CASE WHEN src.kind='WAREHOUSE' THEN m.quantity ELSE 0 END) FROM public.stock_movements m JOIN public.posting_events e ON e.id=m.event_id LEFT JOIN public.stock_locations src ON src.id=m.from_location_id LEFT JOIN public.stock_locations dst ON dst.id=m.to_location_id WHERE m.item_id=i.id AND e.effective_date<=$1::date),0) AS available_qty,
        COALESCE((SELECT SUM(CASE WHEN dst.kind='WAREHOUSE' THEN m.total_cost ELSE 0 END-CASE WHEN src.kind='WAREHOUSE' THEN m.total_cost ELSE 0 END) FROM public.stock_movements m JOIN public.posting_events e ON e.id=m.event_id LEFT JOIN public.stock_locations src ON src.id=m.from_location_id LEFT JOIN public.stock_locations dst ON dst.id=m.to_location_id WHERE m.item_id=i.id AND e.effective_date<=$1::date),0) AS warehouse_value FROM public.bardana_items i ORDER BY i.name`,[asOf]),readLots(db,{asOfDate:asOf})]);
    return items.map(i=>({...i,warehouseValue:toFixed2(i.warehouse_value),avgCost:D(i.available_qty).gt(0)?toFixed6(D(i.warehouse_value).div(i.available_qty)):null,nextUnitCost:lots.find(l=>l.itemId===i.id&&(!l.expiry||l.expiry>=asOf))?.rate??null}));
}
