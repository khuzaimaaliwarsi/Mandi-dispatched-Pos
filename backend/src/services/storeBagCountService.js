import { ConflictError, NotFoundError, ValidationError } from '../utils/errors.js';

export async function confirmStoreBags(client, { storeId, receiptId, bags, actorUserId }) {
    if (!Number.isSafeInteger(bags) || bags < 1 || bags > 1000000000) {
        throw new ValidationError('Enter a positive whole number of actual bags');
    }
    await client.query("SELECT pg_advisory_xact_lock(hashtext('store-dispatch'), hashtext($1::text))", [receiptId]);
    const { rows } = await client.query(`
        SELECT r.id, b.received_bags,
          COALESCE((SELECT SUM(d.actual_loaded_bags)
            FROM public.commodity_store_dispatch_lines l
            JOIN public.commodity_store_dispatches d ON d.document_id=l.dispatch_id
            WHERE l.receipt_id=r.id),0) AS sent_bags
        FROM public.commodity_store_receipts r
        LEFT JOIN public.commodity_store_bag_counts b ON b.receipt_id=r.id
        WHERE r.id=$1 AND r.store_id=$2
    `, [receiptId, storeId]);
    if (!rows.length) throw new NotFoundError('Store receipt not found');
    if (rows[0].received_bags != null) throw new ConflictError('BAGS_ALREADY_CONFIRMED', 'Actual bags already confirmed');
    if (bags < Number(rows[0].sent_bags)) throw new ValidationError('Actual bags cannot be below bags already dispatched');
    await client.query(`INSERT INTO public.commodity_store_bag_counts (receipt_id, received_bags, counted_by)
        VALUES ($1,$2,$3)`, [receiptId, bags, actorUserId]);
    return { receiptId, receivedBags: bags };
}
