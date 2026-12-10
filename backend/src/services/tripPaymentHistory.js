import { NotFoundError } from '../utils/errors.js';

// Read-only: show the portion of each voucher allocated to this trip's RD bills.
// Never use open obligations as payment history; settled/voided bills still have history.
export async function getTripPaymentHistory(db, tripId) {
    const trip = await db.query('SELECT document_id FROM public.trips WHERE document_id=$1', [tripId]);
    if (!trip.rows.length) throw new NotFoundError('Trip not found');
    const { rows } = await db.query(`WITH receipts AS (
        SELECT e.effective_date::text AS date, e.posting_seq, v.document_id AS voucher,
            d.display_code AS "displayVoucher", cb.name AS method,
            array_agg(DISTINCT src.display_code ORDER BY src.display_code) AS allocations,
            SUM(CASE WHEN a.allocation_kind='REVERSAL' THEN -a.amount ELSE a.amount END)::numeric(18,2)::text AS amount
        FROM public.obligations o
        JOIN public.voucher_allocations a ON a.obligation_id=o.id
        JOIN public.vouchers v ON v.document_id=a.voucher_id
        JOIN public.business_documents d ON d.id=v.document_id
        JOIN public.business_documents src ON src.id=o.source_document_id
        JOIN public.cash_bank_accounts cb ON cb.id=v.cash_bank_account_id
        JOIN public.posting_events e ON e.document_id=v.document_id AND
            ((a.allocation_kind='SETTLEMENT' AND e.event_kind='VOUCHER_RECEIPT') OR
             (a.allocation_kind='REVERSAL' AND e.event_kind='VOUCHER_REVERSAL'))
        WHERE o.trip_id=$1 AND o.direction='AR' AND o.obligation_kind='SAAFI_BIKRI'
        GROUP BY e.effective_date,e.posting_seq,v.document_id,d.display_code,cb.name
    ), refunds AS (
        SELECT e.effective_date::text AS date,e.posting_seq,v.document_id AS voucher,
            d.display_code AS "displayVoucher",cb.name AS method,
            COALESCE(bills.refs,ARRAY[td.display_code]) AS allocations,
            (-sv.actual_refund)::numeric(18,2)::text AS amount
        FROM public.sale_voids sv
        JOIN public.vouchers v ON v.document_id=sv.refund_voucher_id
        JOIN public.business_documents d ON d.id=v.document_id
        JOIN public.business_documents td ON td.id=sv.trip_id
        JOIN public.cash_bank_accounts cb ON cb.id=v.cash_bank_account_id
        JOIN public.posting_events e ON e.document_id=sv.document_id AND e.event_kind='SAAFI_BIKRI_VOID'
        LEFT JOIN LATERAL (
            SELECT array_agg(DISTINCT src.display_code ORDER BY src.display_code) AS refs
            FROM public.voucher_allocations a
            JOIN public.obligations o ON o.id=a.obligation_id
            JOIN public.business_documents src ON src.id=o.source_document_id
            WHERE a.voucher_id=v.document_id AND a.allocation_kind='SALE_REFUND'
                AND o.trip_id=sv.trip_id AND o.direction='AR' AND o.obligation_kind='SAAFI_BIKRI'
        ) bills ON TRUE
        WHERE sv.trip_id=$1 AND sv.actual_refund>0
    ) SELECT date,voucher,"displayVoucher",method,allocations,amount
        FROM (SELECT * FROM receipts UNION ALL SELECT * FROM refunds) history
        ORDER BY date,posting_seq,voucher`, [tripId]);
    return rows;
}
