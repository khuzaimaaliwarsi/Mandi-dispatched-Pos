import { ConflictError, NotFoundError, ValidationError } from '../utils/errors.js';
import { createBusinessDocument, createPostingEvent, recordAuditEvent } from './documentService.js';
import { nextDocumentCode } from './sequenceService.js';
import { isValidIsoDate, todayKarachi } from '../utils/dates.js';
import { linkStoreDispatchToTrip } from './storeDispatchTripService.js';
import { EFFECTIVE_RECEIPT_WEIGHT_SQL } from './commodityStoreService.js';

const decimal = (value) => typeof value === 'number' || typeof value === 'string'
    ? String(value).trim() : '';

export function validateStoreDispatch(payload) {
    const weight = decimal(payload.dispatchedWeightKg);
    if (!/^\d{1,12}(?:\.\d{1,6})?$/.test(weight) || Number(weight) <= 0) {
        throw new ValidationError('Enter a positive dispatched weight in KG (up to 6 decimal places)');
    }
    const bags = Number(payload.actualLoadedBags);
    if (!Number.isSafeInteger(bags) || bags <= 0 || bags > 1000000000) {
        throw new ValidationError('Actual Loaded Bags must be a positive whole number');
    }
    const date = String(payload.dispatchedDate ?? '').trim();
    if (!isValidIsoDate(date) || date > todayKarachi()) {
        throw new ValidationError('Dispatch date must be valid and cannot be in the future');
    }
    const truck = String(payload.truckRegistration ?? '').trim();
    const destination = String(payload.destinationCity ?? '').trim();
    if (!truck || !destination) throw new ValidationError('Truck registration and destination are required');
    return { weight, bags, date, truck, destination };
}

export async function createStoreDispatch(client, {
    storeId, receiptId, dispatchedDate, dispatchedWeightKg, actualLoadedBags,
    truckRegistration, destinationCity, driverName = '', driverPhone = '', notes = '',
    tripLoad, dispatchTime, rdPartyId, actorUserId, requestId
}) {
    const input = validateStoreDispatch({ dispatchedDate, dispatchedWeightKg, actualLoadedBags, truckRegistration, destinationCity });
    // Serialize every dispatch for the same immutable receipt. The app role has
    // SELECT/INSERT only on receipts, so row FOR UPDATE is not permitted here.
    // PostgreSQL transaction advisory locks also protect the DB trigger below.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('store-dispatch'), hashtext($1::text))", [receiptId]);
    const { rows } = await client.query(`
        SELECT r.id, r.store_id, ${EFFECTIVE_RECEIPT_WEIGHT_SQL} AS received_weight_kg,
            (SELECT b.received_bags FROM public.commodity_store_bag_counts b WHERE b.receipt_id=r.id) AS received_bags,
            (SELECT COALESCE(SUM(d.actual_loaded_bags),0) FROM public.commodity_store_dispatch_lines dl
             JOIN public.commodity_store_dispatches d ON d.document_id=dl.dispatch_id WHERE dl.receipt_id=r.id) AS sent_bags,
            r.source_trip_id, r.received_date::text AS received_date,
            COALESCE(
                (SELECT (ch->>'newAmount')::numeric(18,2)
                 FROM public.audit_events ae,
                      jsonb_array_elements(ae.safe_change_summary->'changes') ch
                 WHERE ae.action = 'REVISE_TRIP_POSTED_LINES'
                   AND ae.target_document_id = r.source_trip_id
                   AND ch->>'id' = r.purchase_line_id::text
                   AND ch->>'newAmount' IS NOT NULL
                 ORDER BY ae.recorded_at DESC
                 LIMIT 1),
                l.purchase_amount
            ) AS purchase_amount
        FROM public.commodity_store_receipts r
        JOIN public.trip_purchase_lines l ON l.document_id = r.purchase_line_id
        WHERE r.id = $1 AND r.store_id = $2
    `, [receiptId, storeId]);
    if (!rows.length) throw new NotFoundError('Store lot not found');
    const receipt = rows[0];
    if (receipt.received_bags == null) throw new ConflictError('BAGS_NOT_CONFIRMED', 'Confirm actual received bags first');
    const remainingBags = Number(receipt.received_bags) - Number(receipt.sent_bags);
    if (input.bags > remainingBags) throw new ConflictError('INSUFFICIENT_STORE_BAGS', `Only ${remainingBags} bags available from this lot`);
    const { rows: trip } = await client.query(
        'SELECT status FROM public.trips WHERE document_id = $1 FOR SHARE',
        [receipt.source_trip_id]
    );
    if (trip[0]?.status !== 'At Store') throw new ConflictError('STOCK_NOT_HELD', 'This purchase is no longer held at store');
    const receiptDate = String(receipt.received_date).slice(0, 10);
    if (input.date < receiptDate) throw new ValidationError('Dispatch cannot precede stock receipt date');
    const { rows: totals } = await client.query(`
        SELECT COALESCE(SUM(dispatched_weight_kg), 0) AS dispatched_kg,
            COALESCE(SUM(material_cost_allocated), 0) AS allocated_cost
        FROM public.commodity_store_dispatch_lines WHERE receipt_id = $1
    `, [receiptId]);
    const { rows: calc } = await client.query(`
        SELECT $1::numeric(18,6) AS requested,
            ($2::numeric(18,6) - $3::numeric) AS available,
            CASE WHEN $1::numeric(18,6) = ($2::numeric(18,6)-$3::numeric)
                THEN $4::numeric(18,2)-$5::numeric
                ELSE ROUND($4::numeric(18,2)*$1::numeric(18,6)/$2::numeric(18,6), 2)
            END AS allocated_cost
    `, [input.weight, receipt.received_weight_kg, totals[0].dispatched_kg, receipt.purchase_amount, totals[0].allocated_cost]);
    if (Number(calc[0].requested) > Number(calc[0].available)) {
        throw new ConflictError('INSUFFICIENT_STORE_STOCK', `Only ${calc[0].available} KG available from this lot`);
    }
    if (Number(calc[0].allocated_cost) < 0) throw new ConflictError('INVALID_COST_ALLOCATION', 'Lot cost balance needs reconciliation');

    const displayCode = await nextDocumentCode(client, 'SDP');
    const doc = await createBusinessDocument(client, { kind: 'STORE_DISPATCH', displayCode, createdBy: actorUserId });
    await createPostingEvent(client, {
        documentId: doc.id, eventKind: 'STORE_TRUCK_DISPATCH', effectiveDate: input.date,
        actorUserId, eventKey: `store:dispatch:${doc.id}`
    });
    await client.query(`
        INSERT INTO public.commodity_store_dispatches
            (document_id, store_id, dispatched_date, truck_registration, destination_city,
             driver_name, driver_phone, actual_loaded_bags, notes, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
    `, [doc.id, storeId, input.date, input.truck, input.destination,
        driverName.trim(), driverPhone.trim(), input.bags, notes.trim(), actorUserId]);
    await client.query(`
        INSERT INTO public.commodity_store_dispatch_lines
            (dispatch_id, receipt_id, dispatched_weight_kg, material_cost_allocated)
        VALUES ($1,$2,$3,$4)
    `, [doc.id, receiptId, input.weight, calc[0].allocated_cost]);
    const linked = await linkStoreDispatchToTrip(client, {
        storeId, dispatchId: doc.id, tripLoad, dispatchTime, rdPartyId, actorUserId, requestId
    });
    await recordAuditEvent(client, {
        actorUserId, requestId, action: 'STORE_TRUCK_DISPATCH', targetDocumentId: doc.id,
        targetEntity: 'commodity_store_dispatches', targetId: doc.id,
        safeChangeSummary: { displayCode, storeId, receiptId, sourceTripId: receipt.source_trip_id,
            truckRegistration: input.truck, dispatchedWeightKg: input.weight, actualLoadedBags: input.bags }
    });
    return { documentId: doc.id, displayCode, storeId, receiptId,
        tripId: linked.tripId, tripCode: linked.tripCode,
        dispatchedWeightKg: input.weight, actualLoadedBags: input.bags,
        remainingWeightKg: String(Number(calc[0].available) - Number(input.weight)) };
}

export async function listStoreDispatches(db, storeId) {
    const { rows } = await db.query(`
        SELECT d.document_id AS id, b.display_code, d.dispatched_date::text AS dispatched_date,
            d.truck_registration, d.destination_city, d.driver_name, d.actual_loaded_bags,
            l.receipt_id, l.dispatched_weight_kg::text, l.material_cost_allocated::text,
            r.source_trip_id, src.display_code AS source_trip_code,
            p.commodity, p.lot_number, link.trip_id, trp.display_code AS trip_code
        FROM public.commodity_store_dispatches d
        JOIN public.business_documents b ON b.id = d.document_id
        JOIN public.commodity_store_dispatch_lines l ON l.dispatch_id = d.document_id
        JOIN public.commodity_store_receipts r ON r.id = l.receipt_id
        JOIN public.trip_purchase_lines p ON p.document_id = r.purchase_line_id
        JOIN public.business_documents src ON src.id = r.source_trip_id
        LEFT JOIN public.store_dispatch_trip_links link ON link.dispatch_id = d.document_id
        LEFT JOIN public.business_documents trp ON trp.id = link.trip_id
        WHERE d.store_id = $1
        ORDER BY d.dispatched_date DESC, d.created_at DESC, d.document_id DESC
    `, [storeId]);
    return rows;
}

// Immutable source receipts + truck dispatch events, ordered by posted event sequence.
// Running balance is computed from movements, not editable current-stock fields.
export async function listStoreStockLedger(db, storeId) {
    const { rows } = await db.query(`
        WITH movements AS (
            SELECT r.store_id, r.id AS receipt_id, r.received_date AS movement_date,
                e.posting_seq, 'STOCK_IN'::text AS movement_type,
                source.display_code AS reference, source.display_code AS source_trip_code,
                l.commodity, l.variety, l.lot_number,
                t.truck_registration AS truck_registration,
                ${EFFECTIVE_RECEIPT_WEIGHT_SQL} AS in_kg, 0::numeric AS out_kg,
                bc.received_bags::bigint AS in_bags, 0::bigint AS out_bags,
                ${EFFECTIVE_RECEIPT_WEIGHT_SQL} AS delta_kg
            FROM public.commodity_store_receipts r
            JOIN public.trip_purchase_lines l ON l.document_id = r.purchase_line_id
            JOIN public.business_documents source ON source.id = r.source_trip_id
            JOIN public.trips t ON t.document_id = r.source_trip_id
            LEFT JOIN public.commodity_store_bag_counts bc ON bc.receipt_id=r.id
            JOIN public.posting_events e ON e.document_id = r.purchase_line_id AND e.event_kind = 'TRIP_PURCHASE_LINE'
            WHERE r.store_id = $1
            UNION ALL
            SELECT d.store_id, r.id AS receipt_id, d.dispatched_date AS movement_date,
                e.posting_seq, 'TRUCK_OUT'::text AS movement_type,
                document.display_code AS reference, source.display_code AS source_trip_code,
                l.commodity, l.variety, l.lot_number,
                d.truck_registration,
                0::numeric AS in_kg, dl.dispatched_weight_kg AS out_kg,
                0::bigint AS in_bags, d.actual_loaded_bags::bigint AS out_bags,
                -dl.dispatched_weight_kg AS delta_kg
            FROM public.commodity_store_dispatch_lines dl
            JOIN public.commodity_store_dispatches d ON d.document_id = dl.dispatch_id
            JOIN public.commodity_store_receipts r ON r.id = dl.receipt_id
            JOIN public.trip_purchase_lines l ON l.document_id = r.purchase_line_id
            JOIN public.business_documents document ON document.id = d.document_id
            JOIN public.business_documents source ON source.id = r.source_trip_id
            JOIN public.posting_events e ON e.document_id = d.document_id AND e.event_kind = 'STORE_TRUCK_DISPATCH'
            WHERE d.store_id = $1
        )
        SELECT receipt_id, movement_date::text AS movement_date, movement_type, reference,
            source_trip_code, commodity, variety, lot_number, truck_registration,
            in_kg::text, out_kg::text, in_bags, out_bags,
            SUM(delta_kg) OVER (PARTITION BY receipt_id ORDER BY posting_seq)::text AS lot_balance_kg,
            SUM(delta_kg) OVER (ORDER BY posting_seq)::text AS store_balance_kg
        FROM movements ORDER BY posting_seq DESC
    `, [storeId]);
    return rows;
}
