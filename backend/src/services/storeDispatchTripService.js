import { ConflictError, NotFoundError, ValidationError } from '../utils/errors.js';
import { D, add, sub, toFixed2 } from '../utils/money.js';
import { nextDocumentCode } from './sequenceService.js';
import { createBusinessDocument, createPostingEvent, recordAuditEvent } from './documentService.js';
import { postJournalEntry, resolveSystemAccounts } from './accountingService.js';
import { EFFECTIVE_RECEIPT_WEIGHT_SQL } from './commodityStoreService.js';

// Links an ALREADY POSTED stock-out to exactly one real Registered Trip.
// This runs inside the caller's transaction both for new trucks and for legacy SDP rows.
// In particular it NEVER re-posts stock, supplier purchases, AP, brokerage or cash payments.
export async function linkStoreDispatchToTrip(client, { storeId, dispatchId, tripLoad, dispatchTime, rdPartyId, actorUserId, requestId }) {
    const dispatchResult = await client.query(`
        SELECT d.document_id, d.store_id, d.dispatched_date::text AS dispatched_date,
            d.truck_registration, d.destination_city, d.driver_name, d.driver_phone, d.notes,
            d.actual_loaded_bags, dl.receipt_id, dl.dispatched_weight_kg,
            dl.material_cost_allocated, r.source_trip_id, r.received_weight_kg,
            t.origin_city AS purchase_origin, t.rd_party_id,
            h.location AS store_location, s.location AS directory_location
        FROM public.commodity_store_dispatches d
        JOIN public.commodity_store_dispatch_lines dl ON dl.dispatch_id = d.document_id
        JOIN public.commodity_store_receipts r ON r.id = dl.receipt_id
        JOIN public.trips t ON t.document_id = r.source_trip_id
        JOIN public.commodity_stores s ON s.id = d.store_id
        LEFT JOIN LATERAL (
            SELECT location FROM public.trip_store_holdings
            WHERE trip_id = r.source_trip_id AND store_id = d.store_id
            ORDER BY id LIMIT 1
        ) h ON TRUE
        WHERE d.document_id = $1 AND d.store_id = $2
    `, [dispatchId, storeId]);
    if (!dispatchResult.rows.length) throw new NotFoundError('Store dispatch not found');
    if (dispatchResult.rows.length !== 1) throw new ConflictError('MULTILINE_DISPATCH', 'Unexpected multiple lines for one dispatch');
    const d = dispatchResult.rows[0];

    // Serialize all cost allocations from the same purchase, including different lots.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('store-trip-cost'), hashtext($1::text))", [d.source_trip_id]);
    const existing = await client.query(`
        SELECT l.trip_id, b.display_code AS trip_code
        FROM public.store_dispatch_trip_links l
        JOIN public.business_documents b ON b.id = l.trip_id
        WHERE l.dispatch_id = $1
    `, [dispatchId]);
    if (existing.rows.length) return {
        tripId: existing.rows[0].trip_id, tripCode: existing.rows[0].trip_code,
        alreadyLinked: true
    };

    // New Start Trip modal may choose an RD different from the original purchase.
    // Legacy SDP links continue to use the original RD unchanged.
    const selectedRdId = rdPartyId === undefined ? d.rd_party_id : rdPartyId;
    if (rdPartyId !== undefined && selectedRdId) {
        const party = await client.query(
            "SELECT id FROM public.parties WHERE id=$1 AND ledger_role='Receiver' AND active=TRUE",
            [selectedRdId]
        );
        if (!party.rows.length) throw new ValidationError('Select an active RD (Receiver)');
    }
    const [initialCost, purchases, previous, receiptWeights, currentWip] = await Promise.all([
        client.query(`
            SELECT COALESCE(SUM(l.debit-l.credit),0)::numeric(18,2) AS source_total
            FROM public.journal_lines l
            JOIN public.journal_entries j ON j.id = l.journal_entry_id AND j.sealed = TRUE
            JOIN public.chart_accounts a ON a.id = l.chart_account_id AND a.system_key = 'WIP'
            WHERE l.trip_id = $1
        `, [d.source_trip_id]),
        client.query(`SELECT COALESCE(SUM(
            COALESCE(
                (SELECT (ch->>'newAmount')::numeric(18,2)
                 FROM public.audit_events ae,
                      jsonb_array_elements(ae.safe_change_summary->'changes') ch
                 WHERE ae.action = 'REVISE_TRIP_POSTED_LINES'
                   AND ae.target_document_id = l.trip_id
                   AND ch->>'id' = l.document_id::text
                   AND ch->>'newAmount' IS NOT NULL
                 ORDER BY ae.recorded_at DESC
                 LIMIT 1),
                l.purchase_amount
            )
        ), 0)::numeric(18,2) AS purchase_total FROM public.trip_purchase_lines l WHERE l.trip_id = $1`, [d.source_trip_id]),
        client.query(`SELECT COALESCE(SUM(allocated_material_cost),0)::numeric(18,2) AS material,
            COALESCE(SUM(allocated_overhead_cost),0)::numeric(18,2) AS overhead,
            COALESCE(SUM(dl.dispatched_weight_kg),0)::numeric(18,6) AS linked_kg
            FROM public.store_dispatch_trip_links l
            JOIN public.commodity_store_dispatch_lines dl ON dl.dispatch_id = l.dispatch_id
            WHERE l.source_trip_id = $1`, [d.source_trip_id]),
        client.query(`
            SELECT COALESCE(SUM(${EFFECTIVE_RECEIPT_WEIGHT_SQL}),0)::numeric(18,6) AS received,
                COALESCE(SUM((SELECT COALESCE(SUM(x.dispatched_weight_kg),0)
                    FROM public.commodity_store_dispatch_lines x WHERE x.receipt_id = r.id)),0)::numeric(18,6) AS sent
            FROM public.commodity_store_receipts r WHERE r.source_trip_id = $1
        `, [d.source_trip_id]),
        client.query('SELECT status FROM public.trips WHERE document_id=$1 FOR SHARE', [d.source_trip_id])
    ]);
    if (currentWip.rows[0]?.status !== 'At Store') throw new ConflictError('STOCK_NOT_HELD', 'Source purchase is not held at store');
    const totalSourceCost = add(initialCost.rows[0].source_total, add(previous.rows[0].material, previous.rows[0].overhead));
    const overheadPool = sub(totalSourceCost, purchases.rows[0].purchase_total);
    if (overheadPool.lt(0)) throw new ConflictError('NEGATIVE_OVERHEAD', 'Source cost needs reconciliation');
    const availableOverhead = sub(overheadPool, previous.rows[0].overhead);
    if (availableOverhead.lt(0)) throw new ConflictError('OVERHEAD_OVERALLOCATED', 'Source cost already overallocated');
    const receivedKg = D(receiptWeights.rows[0].received);
    const sentKg = D(receiptWeights.rows[0].sent);
    if (receivedKg.lte(0) || sentKg.gt(receivedKg)) throw new ConflictError('STOCK_RECONCILIATION', 'Source store receipts need reconciliation');
    // Last truck gets the residual cents; other trucks receive their proportional share.
    const alreadyLinkedKg = D(previous.rows[0].linked_kg);
    if (add(alreadyLinkedKg, d.dispatched_weight_kg).gt(receivedKg)) {
        throw new ConflictError('COST_WEIGHT_MISMATCH', 'More linked KG than original received stock');
    }
    const overheadShare = receivedKg.eq(add(alreadyLinkedKg, d.dispatched_weight_kg))
        ? availableOverhead
        : D(overheadPool.mul(d.dispatched_weight_kg).div(receivedKg).toDecimalPlaces(2));
    if (overheadShare.gt(availableOverhead) || overheadShare.lt(0)) {
        throw new ConflictError('OVERHEAD_ALLOCATION', 'Source overhead allocation requires review');
    }
    const allocated = add(d.material_cost_allocated, overheadShare);
    if (allocated.gt(D(initialCost.rows[0].source_total))) {
        throw new ConflictError('INSUFFICIENT_WIP', 'Source trip does not have enough unallocated WIP cost');
    }

    const tripCode = await nextDocumentCode(client, 'TRP');
    const tripDoc = await createBusinessDocument(client, { kind: 'TRIP', displayCode: tripCode, createdBy: actorUserId });
    const regEvent = await createPostingEvent(client, {
        documentId: tripDoc.id, eventKind: 'TRIP_REGISTER', effectiveDate: d.dispatched_date,
        actorUserId, eventKey: `trip:register:${tripDoc.id}`
    });
    const origin = d.store_location?.trim() || d.directory_location?.trim() || d.purchase_origin;
    await client.query(`
        INSERT INTO public.trips
            (document_id, registered_date, truck_registration, origin_city, destination_city,
             driver, driver_phone, notes, rd_party_id, dispatch_load, status)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,'Dispatched')
    `, [tripDoc.id, d.dispatched_date, d.truck_registration, origin, d.destination_city,
        d.driver_name, d.driver_phone, d.notes, selectedRdId, tripLoad ? JSON.stringify(tripLoad) : null]);
    await client.query(`
        INSERT INTO public.trip_events
            (trip_id, posting_event_id, event_type, from_status, to_status, actual_date, actual_at)
        VALUES ($1,$2,'REGISTER',NULL,'Open',$3,now())
    `, [tripDoc.id, regEvent.id, d.dispatched_date]);
    const departureEvent = await createPostingEvent(client, {
        documentId: tripDoc.id, eventKind: 'TRIP_DISPATCH', effectiveDate: d.dispatched_date,
        actorUserId, eventKey: `trip:dispatch:${tripDoc.id}`
    });
    await client.query(`
        INSERT INTO public.trip_events
            (trip_id, posting_event_id, event_type, from_status, to_status, actual_date, actual_at)
        VALUES ($1,$2,'DISPATCH','Open','Dispatched',$3,COALESCE($4::timestamptz, now()))
    `, [tripDoc.id, departureEvent.id, d.dispatched_date, dispatchTime ? `${d.dispatched_date}T${dispatchTime}:00+05:00` : null]);
    await client.query(`
        INSERT INTO public.store_dispatch_trip_links
            (dispatch_id, trip_id, source_trip_id, receipt_id, allocated_material_cost,
             allocated_overhead_cost, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7)
    `, [dispatchId, tripDoc.id, d.source_trip_id, d.receipt_id,
        toFixed2(d.material_cost_allocated), toFixed2(overheadShare), actorUserId]);
    // Cost movement stays within WIP: the source's supplier payable and the
    // company's total WIP remain unchanged. Child-trip COGS will post on closure.
    if (allocated.gt(0)) {
        const accounts = await resolveSystemAccounts(client, ['WIP']);
        const wip = accounts.get('WIP');
        await postJournalEntry(client, {
            postingEventId: regEvent.id, entryKind: 'STORE_TRIP_WIP_TRANSFER',
            lines: [
                { chartAccountId: wip.id, debit: toFixed2(allocated), credit: '0.00', tripId: tripDoc.id, description: `Store allocation from source ${d.source_trip_id}` },
                { chartAccountId: wip.id, debit: '0.00', credit: toFixed2(allocated), tripId: d.source_trip_id, description: `Store allocation to truck trip ${tripCode}` }
            ]
        });
    }
    await recordAuditEvent(client, {
        actorUserId, requestId, action: 'LINK_STORE_DISPATCH_TRIP',
        targetDocumentId: tripDoc.id, targetEntity: 'store_dispatch_trip_links', targetId: dispatchId,
        safeChangeSummary: { tripCode, dispatchId, sourceTripId: d.source_trip_id,
            loadedBags: d.actual_loaded_bags, loadedWeightKg: d.dispatched_weight_kg,
            materialCost: toFixed2(d.material_cost_allocated), overheadCost: toFixed2(overheadShare) }
    });
    return { tripId: tripDoc.id, tripCode, alreadyLinked: false };
}
