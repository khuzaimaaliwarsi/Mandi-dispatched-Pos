import { ConflictError, NotFoundError, ValidationError } from '../utils/errors.js';
import { recordAuditEvent } from './documentService.js';

export const EFFECTIVE_RECEIPT_WEIGHT_SQL = `COALESCE(
    (SELECT (ch->>'newWeightKg')::numeric
     FROM public.audit_events ae,
          jsonb_array_elements(ae.safe_change_summary->'changes') ch
     WHERE ae.action = 'REVISE_TRIP_POSTED_LINES'
       AND ae.target_document_id = r.source_trip_id
       AND ch->>'id' = r.purchase_line_id::text
       AND ch->>'newWeightKg' IS NOT NULL
     ORDER BY ae.recorded_at DESC
     LIMIT 1),
    r.received_weight_kg
)`;

function storeInput({ name, location = '' }) {
    const cleanedName = String(name ?? '').trim();
    const cleanedLocation = String(location ?? '').trim();
    if (!cleanedName) throw new ValidationError('Store name is required');
    return [cleanedName, cleanedLocation];
}

export async function listCommodityStores(db) {
    const result = await db.query(`
        SELECT s.id, s.name, s.location, s.created_at,
            (SELECT CASE WHEN COUNT(*) = COUNT(b.received_bags)
                THEN COALESCE(SUM(b.received_bags),0) ELSE NULL END
             FROM public.commodity_store_receipts r
             LEFT JOIN public.commodity_store_bag_counts b ON b.receipt_id=r.id
             WHERE r.store_id=s.id) AS stock_in_bags,
            (SELECT COALESCE(SUM(d.actual_loaded_bags),0)
             FROM public.commodity_store_dispatches d WHERE d.store_id=s.id) AS truck_out_bags,
            (SELECT CASE WHEN COUNT(*) = COUNT(b.received_bags)
                THEN COALESCE(SUM(b.received_bags - COALESCE((SELECT SUM(d.actual_loaded_bags)
                  FROM public.commodity_store_dispatch_lines dl JOIN public.commodity_store_dispatches d
                    ON d.document_id=dl.dispatch_id WHERE dl.receipt_id=r.id),0)),0) ELSE NULL END
             FROM public.commodity_store_receipts r JOIN public.trips t ON t.document_id=r.source_trip_id
             LEFT JOIN public.commodity_store_bag_counts b ON b.receipt_id=r.id
             WHERE r.store_id=s.id AND t.status='At Store') AS available_bags,
            (SELECT string_agg(DISTINCT NULLIF(l.lot_number, ''), ', ' ORDER BY NULLIF(l.lot_number, ''))
             FROM public.commodity_store_receipts r JOIN public.trip_purchase_lines l ON l.document_id = r.purchase_line_id
             WHERE r.store_id = s.id) AS lot_numbers,
            (SELECT string_agg(DISTINCT NULLIF(l.variety, ''), ', ' ORDER BY NULLIF(l.variety, ''))
             FROM public.commodity_store_receipts r JOIN public.trip_purchase_lines l ON l.document_id = r.purchase_line_id
             WHERE r.store_id = s.id) AS varieties,
            (SELECT string_agg(DISTINCT trk, ', ' ORDER BY trk)
             FROM (
                 SELECT d.truck_registration AS trk
                 FROM public.commodity_store_dispatches d
                 WHERE d.store_id = s.id AND NULLIF(d.truck_registration, '') IS NOT NULL
                 UNION
                 SELECT t.truck_registration AS trk
                 FROM public.commodity_store_receipts r
                 JOIN public.trips t ON t.document_id = r.source_trip_id
                 WHERE r.store_id = s.id AND NULLIF(t.truck_registration, '') IS NOT NULL
             ) trks) AS truck_numbers,
            (SELECT string_agg(DISTINCT l.commodity, ', ' ORDER BY l.commodity)
             FROM public.commodity_store_receipts r JOIN public.trip_purchase_lines l ON l.document_id = r.purchase_line_id
             WHERE r.store_id = s.id) AS commodities,
            COALESCE((SELECT SUM(${EFFECTIVE_RECEIPT_WEIGHT_SQL})
                FROM public.commodity_store_receipts r WHERE r.store_id = s.id), 0)::text AS stock_in_kg,
            COALESCE((SELECT SUM(dl.dispatched_weight_kg)
                FROM public.commodity_store_dispatch_lines dl
                JOIN public.commodity_store_receipts r ON r.id = dl.receipt_id
                WHERE r.store_id = s.id), 0)::text AS truck_out_kg,
            (SELECT COUNT(DISTINCT r.source_trip_id)::int
             FROM public.commodity_store_receipts r
             JOIN public.trips t ON t.document_id = r.source_trip_id
             WHERE r.store_id = s.id AND t.status = 'At Store'
               AND ${EFFECTIVE_RECEIPT_WEIGHT_SQL} > COALESCE((SELECT SUM(dl.dispatched_weight_kg)
                   FROM public.commodity_store_dispatch_lines dl WHERE dl.receipt_id = r.id), 0)
             ) AS held_trip_count,
            (SELECT COALESCE(SUM(${EFFECTIVE_RECEIPT_WEIGHT_SQL} - COALESCE(
                 (SELECT SUM(dl.dispatched_weight_kg) FROM public.commodity_store_dispatch_lines dl
                  WHERE dl.receipt_id = r.id), 0)), 0)::text
             FROM public.commodity_store_receipts r
             JOIN public.trips t ON t.document_id = r.source_trip_id
             WHERE r.store_id = s.id AND t.status = 'At Store') AS held_weight_kg
        FROM public.commodity_stores s
        ORDER BY GREATEST(
            s.created_at,
            COALESCE((SELECT MAX(r.created_at) FROM public.commodity_store_receipts r WHERE r.store_id = s.id), s.created_at),
            COALESCE((SELECT MAX(d.created_at) FROM public.commodity_store_dispatches d WHERE d.store_id = s.id), s.created_at)
        ) DESC, lower(s.name), lower(s.location), s.id DESC
    `);
    return result.rows;
}

// Idempotent within the same trip transaction. Does not create a second purchase/payment.
export async function ensureCommodityStore(client, { name, location, actorUserId, requestId }) {
    const [cleanName, cleanLocation] = storeInput({ name, location });
    const inserted = await client.query(`
        INSERT INTO public.commodity_stores (name, location, created_by)
        VALUES ($1, $2, $3) ON CONFLICT DO NOTHING
        RETURNING id, name, location
    `, [cleanName, cleanLocation, actorUserId]);
    if (inserted.rows.length) {
        const store = inserted.rows[0];
        await recordAuditEvent(client, {
            actorUserId, requestId, action: 'AUTO_REGISTER_COMMODITY_STORE',
            targetEntity: 'commodity_stores', targetId: store.id,
            safeChangeSummary: { name: store.name, location: store.location }
        });
        return store;
    }
    const existing = await client.query(`
        SELECT id, name, location FROM public.commodity_stores
        WHERE lower(btrim(name)) = lower($1) AND lower(btrim(location)) = lower($2)
        LIMIT 1
    `, [cleanName, cleanLocation]);
    if (!existing.rows.length) throw new ConflictError('STORE_LOOKUP_CONFLICT', 'Store lookup needs retry');
    return existing.rows[0];
}

export async function listStoreHeldTrips(db, storeId) {
    const storeResult = await db.query('SELECT id FROM public.commodity_stores WHERE id=$1', [storeId]);
    if (!storeResult.rows.length) throw new NotFoundError('Store not found');
    const result = await db.query(`
        SELECT h.trip_id, d.display_code AS trip_code, t.registered_date::text AS registered_date,
            t.truck_registration,
            COALESCE(SUM(l.weight_kg), 0)::text AS recorded_weight_kg
        FROM public.trip_store_holdings h
        JOIN public.trips t ON t.document_id = h.trip_id
        JOIN public.business_documents d ON d.id = h.trip_id
        JOIN public.trip_purchase_lines l ON l.trip_id = h.trip_id
        WHERE h.store_id = $1 AND t.status = 'At Store'
        GROUP BY h.trip_id, d.display_code, t.registered_date, t.truck_registration
        ORDER BY t.registered_date DESC, d.display_code DESC
    `, [storeId]);
    return result.rows;
}

// Called inside the existing create/update Trip transaction AFTER purchase lines
// are posted. This records physical store receipt references only; it must never
// create obligations, vouchers, supplier bills, or a second accounting journal.
export async function recordStoreReceiptsForTrip(client, { tripId, actorUserId }) {
    const result = await client.query(`
        INSERT INTO public.commodity_store_receipts
            (store_id, purchase_line_id, source_trip_id, received_weight_kg, received_date, created_by)
        SELECT DISTINCT ON (l.document_id)
            h.store_id, l.document_id, l.trip_id, l.weight_kg, e.effective_date, $2::uuid
        FROM public.trip_store_holdings h
        JOIN public.trips t ON t.document_id = h.trip_id AND t.status = 'At Store'
        JOIN public.trip_purchase_lines l ON l.trip_id = t.document_id
        JOIN public.posting_events e ON e.document_id = l.document_id AND e.event_kind = 'TRIP_PURCHASE_LINE'
        WHERE h.trip_id = $1
        ORDER BY l.document_id, h.id
        ON CONFLICT (purchase_line_id) DO NOTHING
        RETURNING id, purchase_line_id
    `, [tripId, actorUserId]);
    return result.rows;
}

// Phase 2B exposes source receipts including historical full-trip departures.
// Receipt history is immutable; only active At Store trips count as held KG.
// Partial dispatch deductions and the complete stock ledger are not active yet.
export async function listStoreReceivedLots(db, storeId) {
    const store = await db.query('SELECT id FROM public.commodity_stores WHERE id = $1', [storeId]);
    if (!store.rows.length) throw new NotFoundError('Store not found');
    const result = await db.query(`
        SELECT r.id AS receipt_id, r.source_trip_id AS trip_id,
            d.display_code AS trip_code,
            r.received_date::text AS received_date,
            l.document_id AS purchase_line_id,
            l.commodity, COALESCE(l.lot_number, '') AS lot_number,
            l.supplier_name_snapshot AS supplier,
            l.unit_label_snapshot AS unit_label,
            l.entry_qty::text AS purchased_qty,
            (${EFFECTIVE_RECEIPT_WEIGHT_SQL})::text AS received_weight_kg,
            (SELECT b.received_bags FROM public.commodity_store_bag_counts b WHERE b.receipt_id=r.id) AS received_bags,
            (SELECT COALESCE(SUM(d.actual_loaded_bags),0)::bigint
                FROM public.commodity_store_dispatch_lines dl JOIN public.commodity_store_dispatches d ON d.document_id=dl.dispatch_id
                WHERE dl.receipt_id=r.id) AS dispatched_bags,
            (SELECT b.received_bags - COALESCE((SELECT SUM(d.actual_loaded_bags)
                FROM public.commodity_store_dispatch_lines dl JOIN public.commodity_store_dispatches d ON d.document_id=dl.dispatch_id
                WHERE dl.receipt_id=r.id),0) FROM public.commodity_store_bag_counts b WHERE b.receipt_id=r.id) AS available_bags,
            l.purchase_amount::text AS purchase_amount,
            COALESCE((SELECT SUM(dl.dispatched_weight_kg)
                FROM public.commodity_store_dispatch_lines dl WHERE dl.receipt_id = r.id), 0)::text AS dispatched_weight_kg,
            (CASE WHEN t.status = 'At Store' THEN
                ${EFFECTIVE_RECEIPT_WEIGHT_SQL} - COALESCE((SELECT SUM(dl.dispatched_weight_kg)
                    FROM public.commodity_store_dispatch_lines dl WHERE dl.receipt_id = r.id), 0)
                ELSE 0 END)::text AS available_weight_kg,
            h.owner_name AS store_owner, h.phone AS store_contact,
            t.status AS trip_status
        FROM public.commodity_store_receipts r
        JOIN public.trips t ON t.document_id = r.source_trip_id
        JOIN public.trip_purchase_lines l ON l.document_id = r.purchase_line_id
        JOIN public.business_documents d ON d.id = r.source_trip_id
        JOIN LATERAL (
            SELECT owner_name, phone FROM public.trip_store_holdings h
            WHERE h.trip_id = r.source_trip_id AND h.store_id = r.store_id
            ORDER BY h.id LIMIT 1
        ) h ON TRUE
        WHERE r.store_id = $1
        ORDER BY r.received_date DESC, d.display_code DESC, l.line_number ASC, r.id
    `, [storeId]);
    return result.rows;
}

// Read-only stock selection for the familiar Registered Trips -> Start Trip dialog.
// A source Trip remains At Store until all its immutable receipts are exhausted.
export async function listTripStoreAvailableLots(db, sourceTripId) {
    const { rows } = await db.query(`
        SELECT r.id AS receipt_id, r.store_id, s.name AS store_name, s.location AS store_location,
            l.commodity, COALESCE(l.lot_number, '') AS lot_number,
            l.unit_id, l.unit_label_snapshot, l.kg_per_unit::text AS kg_per_unit,
            r.received_date::text AS received_date,
            (${EFFECTIVE_RECEIPT_WEIGHT_SQL})::text AS received_weight_kg,
            (SELECT b.received_bags FROM public.commodity_store_bag_counts b WHERE b.receipt_id=r.id) AS received_bags,
            (SELECT COALESCE(SUM(d.actual_loaded_bags),0)::bigint
                FROM public.commodity_store_dispatch_lines dl JOIN public.commodity_store_dispatches d ON d.document_id=dl.dispatch_id
                WHERE dl.receipt_id=r.id) AS dispatched_bags,
            (SELECT b.received_bags - COALESCE((SELECT SUM(d.actual_loaded_bags)
                FROM public.commodity_store_dispatch_lines dl JOIN public.commodity_store_dispatches d ON d.document_id=dl.dispatch_id
                WHERE dl.receipt_id=r.id),0) FROM public.commodity_store_bag_counts b WHERE b.receipt_id=r.id) AS available_bags,
            COALESCE((SELECT SUM(dl.dispatched_weight_kg) FROM public.commodity_store_dispatch_lines dl
                WHERE dl.receipt_id = r.id), 0)::text AS dispatched_weight_kg,
            (${EFFECTIVE_RECEIPT_WEIGHT_SQL} - COALESCE((SELECT SUM(dl.dispatched_weight_kg)
                FROM public.commodity_store_dispatch_lines dl WHERE dl.receipt_id = r.id), 0))::text AS available_weight_kg
        FROM public.commodity_store_receipts r
        JOIN public.commodity_stores s ON s.id = r.store_id
        JOIN public.trip_purchase_lines l ON l.document_id = r.purchase_line_id
        JOIN public.trips t ON t.document_id = r.source_trip_id
        WHERE r.source_trip_id = $1 AND t.status = 'At Store'
        ORDER BY r.received_date, l.line_number, r.id
    `, [sourceTripId]);
    return rows;
}
