import { add, D, mul, round2, sub, toFixed2 } from '../utils/money.js';
import { ConflictError, NotFoundError, ValidationError } from '../utils/errors.js';
import { nextDocumentCode } from './sequenceService.js';
import { createBusinessDocument, createPostingEvent, recordAuditEvent } from './documentService.js';
import { postJournalEntry, resolveSystemAccounts } from './accountingService.js';
import { postSettlement } from './settlementService.js';
import { getCashBankBalance } from './financeService.js';
import { getIssueAllocations, inspectIssueHistory, planIssuePortion, insertReturnParts } from './tripReturnLots.js';

async function getWarehouseLocationId(client) {
    const res = await client.query("SELECT id FROM public.stock_locations WHERE kind = 'WAREHOUSE' LIMIT 1");
    if (res.rows.length) return res.rows[0].id;
    // Some older deployments have the table but lack the seeded warehouse.
    // The partial unique index permits only one warehouse, including concurrent requests.
    await client.query("INSERT INTO public.stock_locations (kind) VALUES ('WAREHOUSE') ON CONFLICT (kind) WHERE kind = 'WAREHOUSE' DO NOTHING");
    const warehouse = await client.query("SELECT id FROM public.stock_locations WHERE kind = 'WAREHOUSE' LIMIT 1");
    if (!warehouse.rows.length) throw new NotFoundError('Warehouse stock location not found');
    return warehouse.rows[0].id;
}

async function getOrCreateTripSiteLocationId(client, tripId) {
    const existing = await client.query(
        "SELECT id FROM public.stock_locations WHERE kind = 'TRIP_SITE' AND trip_id = $1 LIMIT 1",
        [tripId]
    );
    if (existing.rows.length > 0) return existing.rows[0].id;
    const ins = await client.query(
        "INSERT INTO public.stock_locations (kind, trip_id) VALUES ('TRIP_SITE', $1) RETURNING id",
        [tripId]
    );
    return ins.rows[0].id;
}

export async function listItemsWithStock(dbPool, { asOfDate = '9999-12-31' } = {}) {
    const res = await dbPool.query(
        `SELECT
            i.id, i.name, i.capacity_kg, i.rotation_policy, i.current_purchase_cost, i.retail_price, i.wholesale_price, i.active,
            COALESCE(SUM(
                l.original_qty - COALESCE((
                    SELECT SUM(
                        CASE WHEN m.movement_kind IN ('SALE','TRIP_ISSUE','SUPPLIER_RETURN','STOCK_LOSS') THEN a.quantity
                             WHEN m.movement_kind IN ('SALE_RESTORE','TRIP_RETURN') THEN -a.quantity
                             ELSE 0 END
                    )
                    FROM public.stock_allocations a
                    JOIN public.stock_movements m ON m.id = a.movement_id
                    JOIN public.posting_events me ON me.id = m.event_id
                    WHERE a.lot_id = l.id AND me.effective_date <= $1::date
                ), 0)
            ), 0)::bigint AS available_qty
         FROM public.bardana_items i
         LEFT JOIN public.stock_lots l ON l.item_id = i.id
         LEFT JOIN public.posting_events le ON le.id = l.received_event_id AND le.effective_date <= $1::date
         WHERE l.id IS NULL OR le.id IS NOT NULL
         GROUP BY i.id
         ORDER BY i.name ASC`,
        [asOfDate]
    );
    return res.rows;
}

export async function allocateFromWarehouseLots(client, { itemId, qty, effectiveDate, allowExpired = false }) {
    const itemRes = await client.query(
        'SELECT id, name, rotation_policy FROM public.bardana_items WHERE id = $1 FOR UPDATE',
        [itemId]
    );
    if (itemRes.rows.length === 0) throw new NotFoundError('Bardana item not found');
    const item = itemRes.rows[0];

    const orderBy =
        item.rotation_policy === 'FEFO'
            ? 'l.expiry_date ASC NULLS LAST, e.effective_date ASC, e.posting_seq ASC, l.id ASC'
            : 'e.effective_date ASC, e.posting_seq ASC, l.id ASC';

    const lotsRes = await client.query(
        `SELECT
            l.id, l.original_qty, l.original_unit_cost, l.expiry_date,
            (l.original_qty - COALESCE((
                SELECT SUM(
                    CASE WHEN m.movement_kind IN ('SALE','TRIP_ISSUE','SUPPLIER_RETURN','STOCK_LOSS') THEN a.quantity
                         WHEN m.movement_kind IN ('SALE_RESTORE','TRIP_RETURN') THEN -a.quantity
                         ELSE 0 END
                )
                FROM public.stock_allocations a
                JOIN public.stock_movements m ON m.id = a.movement_id
                WHERE a.lot_id = l.id
            ), 0))::bigint AS remaining_qty
         FROM public.stock_lots l
         JOIN public.posting_events e ON e.id = l.received_event_id
         WHERE l.item_id = $1 AND e.effective_date <= $2::date
         ORDER BY ${orderBy}`,
        [itemId, effectiveDate]
    );

    let need = Number(qty);
    const picked = [];
    for (const lot of lotsRes.rows) {
        if (need <= 0) break;
        const rem = Number(lot.remaining_qty);
        if (rem <= 0) continue;
        if (!allowExpired && lot.expiry_date && String(lot.expiry_date).slice(0, 10) < effectiveDate) {
            continue;
        }
        const take = Math.min(need, rem);
        const cost = round2(mul(take, lot.original_unit_cost));
        picked.push({
            lotId: lot.id,
            quantity: take,
            unitCost: lot.original_unit_cost,
            allocatedCost: toFixed2(cost)
        });
        need -= take;
    }

    if (need > 0) {
        throw new ValidationError(`Insufficient eligible stock for ${item.name} (short by ${need})`);
    }
    return picked;
}

export async function purchaseBardana(
    client,
    {
        supplierPartyId,
        itemId,
        effectiveDate,
        quantity,
        unitCost,
        retailPrice = '0.00',
        wholesalePrice = '0.00',
        batch = '',
        expiryDate = null,
        supplierBillRef = '',
        payMode = 'unpaid',
        paidAmount = '0.00',
        cashBankAccountId = null,
        actorUserId,
        requestId
    }
) {
    const q = Number(quantity);
    const cost = D(unitCost);
    if (!Number.isInteger(q) || q <= 0 || cost.lte(0)) {
        throw new ValidationError('Purchase requires whole positive quantity and positive unit cost');
    }

    const itemRes = await client.query('SELECT id, name, rotation_policy FROM public.bardana_items WHERE id = $1 FOR UPDATE', [itemId]);
    if (itemRes.rows.length === 0) throw new NotFoundError('Bardana item not found');
    const item = itemRes.rows[0];
    if (item.rotation_policy === 'FEFO' && (!batch || !expiryDate)) {
        throw new ValidationError('FEFO items require batch and expiryDate');
    }

    const displayCode = await nextDocumentCode(client, 'BPUR');
    const doc = await createBusinessDocument(client, {
        kind: 'BARDANA_PURCHASE',
        displayCode,
        externalReference: supplierBillRef,
        createdBy: actorUserId
    });
    const evt = await createPostingEvent(client, {
        documentId: doc.id,
        eventKind: 'BARDANA_PURCHASE',
        effectiveDate,
        actorUserId,
        eventKey: `bpur:${doc.id}`
    });

    const purRes = await client.query(
        `INSERT INTO public.bardana_purchases
            (document_id, supplier_party_id, item_id, item_name_snapshot, quantity, unit_cost, retail_snapshot, wholesale_snapshot, batch, expiry_date, supplier_bill_ref)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING purchase_amount`,
        [doc.id, supplierPartyId, itemId, item.name, q, cost.toFixed(6), toFixed2(retailPrice), toFixed2(wholesalePrice), batch, expiryDate, supplierBillRef]
    );
    const total = D(purRes.rows[0].purchase_amount);

    const whId = await getWarehouseLocationId(client);
    await client.query(
        `INSERT INTO public.stock_lots (item_id, incoming_document_id, received_event_id, rotation_policy_snapshot, batch, expiry_date, original_qty, original_unit_cost, original_value)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [itemId, doc.id, evt.id, item.rotation_policy, batch, expiryDate, q, cost.toFixed(6), toFixed2(total)]
    );
    await client.query(
        `INSERT INTO public.stock_movements (event_id, movement_number, item_id, movement_kind, to_location_id, quantity, total_cost, reason)
         VALUES ($1, 1, $2, 'PURCHASE', $3, $4, $5, $6)`,
        [evt.id, itemId, whId, q, toFixed2(total), `Purchase ${displayCode}`]
    );

    const obRes = await client.query(
        `INSERT INTO public.obligations (source_document_id, origin_event_id, party_id, direction, obligation_kind, original_amount)
         VALUES ($1, $2, $3, 'AP', 'BARDANA_PURCHASE', $4)
         RETURNING id`,
        [doc.id, evt.id, supplierPartyId, toFixed2(total)]
    );

    const sys = await resolveSystemAccounts(client, ['STOCK', 'AP']);
    await postJournalEntry(client, {
        postingEventId: evt.id,
        entryKind: 'BARDANA_PURCHASE',
        lines: [
            { chartAccountId: sys.get('STOCK').id, debit: toFixed2(total), credit: '0.00', description: `Purchase ${item.name}` },
            { chartAccountId: sys.get('AP').id, debit: '0.00', credit: toFixed2(total), partyId: supplierPartyId, obligationId: obRes.rows[0].id, description: `Purchase ${item.name}` }
        ]
    });

    const paid = payMode === 'full' ? total : payMode === 'unpaid' ? D(0) : D(paidAmount || 0);
    if (paid.gt(total)) throw new ValidationError('Paid amount cannot exceed purchase total');
    if (paid.gt(0)) {
        await postSettlement(client, {
            partyId: supplierPartyId,
            direction: 'PAYMENT',
            scope: { type: 'SINGLE', obligationId: obRes.rows[0].id },
            mode: 'SINGLE',
            amount: toFixed2(paid),
            allocations: [{ obligationId: obRes.rows[0].id, amount: toFixed2(paid) }],
            effectiveDate,
            cashBankAccountId,
            narration: `Purchase payment ${displayCode}`,
            actorUserId,
            requestId
        });
    }

    await recordAuditEvent(client, {
        actorUserId,
        action: 'BARDANA_PURCHASE',
        targetDocumentId: doc.id,
        targetEntity: 'bardana_purchases',
        targetId: doc.id,
        requestId,
        safeChangeSummary: { displayCode, itemId, quantity: q, total: toFixed2(total) }
    });

    return { documentId: doc.id, displayCode, obligationId: obRes.rows[0].id, total: toFixed2(total) };
}

export async function postPosSale(
    client,
    {
        customerPartyId = null,
        walkIn = false,
        priceMode = 'Retail',
        effectiveDate,
        lines = [],
        invoiceDiscount = '0.00',
        amountReceived = '0.00',
        cashBankAccountId = null,
        reference = '',
        narration = '',
        actorUserId,
        requestId
    }
) {
    if (!Array.isArray(lines) || lines.length === 0) throw new ValidationError('At least one sale line is required');
    if (!walkIn && !customerPartyId) throw new ValidationError('Named customer is required for credit/partial sales');

    const whId = await getWarehouseLocationId(client);
    const displayCode = await nextDocumentCode(client, 'BINV');
    const doc = await createBusinessDocument(client, {
        kind: 'POS_SALE',
        displayCode,
        externalReference: reference,
        createdBy: actorUserId
    });
    const evt = await createPostingEvent(client, {
        documentId: doc.id,
        eventKind: 'POS_SALE',
        effectiveDate,
        actorUserId,
        eventKey: `binv:${doc.id}`
    });

    let lineNetTotal = D(0);
    let cogsTotal = D(0);
    const prepared = [];

    for (let i = 0; i < lines.length; i += 1) {
        const l = lines[i];
        const q = Number(l.qty);
        const rate = D(l.rate);
        const lineDisc = D(l.discount || 0);
        const gross = round2(mul(q, rate));
        const lineNet = sub(gross, lineDisc);
        if (q <= 0 || lineNet.lt(0)) throw new ValidationError(`Invalid quantity or discount on line ${i + 1}`);

        const allocs = await allocateFromWarehouseLots(client, { itemId: l.itemId, qty: q, effectiveDate, allowExpired: false });
        const lineCogs = allocs.reduce((acc, a) => add(acc, a.allocatedCost), D(0));

        lineNetTotal = add(lineNetTotal, lineNet);
        cogsTotal = add(cogsTotal, lineCogs);
        prepared.push({ ...l, q, rate: toFixed2(rate), lineDisc: toFixed2(lineDisc), lineNet: toFixed2(lineNet), lineCogs: toFixed2(lineCogs), allocs });
    }

    const invDisc = D(invoiceDiscount || 0);
    const invoiceNet = sub(lineNetTotal, invDisc);
    if (invoiceNet.lt(0)) throw new ValidationError('Invoice discount cannot exceed line net total');

    const received = D(amountReceived || 0);
    if (walkIn && !received.eq(invoiceNet)) {
        throw new ValidationError('Walk-in customers must pay the full invoice amount');
    }
    if (received.lt(0) || received.gt(invoiceNet)) {
        throw new ValidationError('Amount received must be between 0 and invoice net total');
    }

    let customerName = 'Walk-in';
    if (customerPartyId) {
        const pRes = await client.query('SELECT name FROM public.parties WHERE id = $1', [customerPartyId]);
        if (pRes.rows.length === 0) throw new NotFoundError('Customer party not found');
        customerName = pRes.rows[0].name;
    }

    await client.query(
        `INSERT INTO public.sales_invoices
            (document_id, customer_party_id, customer_name_snapshot, walk_in, price_mode, line_net_total, invoice_discount, cogs_total, reference, narration)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [doc.id, customerPartyId, customerName, walkIn, priceMode, toFixed2(lineNetTotal), toFixed2(invDisc), toFixed2(cogsTotal), reference, narration]
    );

    let remainingDisc = invDisc;
    for (let i = 0; i < prepared.length; i += 1) {
        const p = prepared[i];
        const share = i === prepared.length - 1 ? remainingDisc : round2(mul(invDisc, D(p.lineNet).div(lineNetTotal.gt(0) ? lineNetTotal : 1)));
        remainingDisc = sub(remainingDisc, share);

        const mvRes = await client.query(
            `INSERT INTO public.stock_movements (event_id, movement_number, item_id, movement_kind, from_location_id, quantity, total_cost, reason)
             VALUES ($1, $2, $3, 'SALE', $4, $5, $6, $7)
             RETURNING id`,
            [evt.id, i + 1, p.itemId, whId, p.q, p.lineCogs, `POS ${displayCode}`]
        );
        for (const a of p.allocs) {
            await client.query(
                `INSERT INTO public.stock_allocations (movement_id, lot_id, item_id, quantity, allocated_cost, unit_cost_snapshot)
                 VALUES ($1, $2, $3, $4, $5, $6)`,
                [mvRes.rows[0].id, a.lotId, p.itemId, a.quantity, a.allocatedCost, a.unitCost]
            );
        }

        const itemRes = await client.query('SELECT name FROM public.bardana_items WHERE id = $1', [p.itemId]);
        await client.query(
            `INSERT INTO public.sales_lines (invoice_id, line_number, item_id, item_name_snapshot, quantity, rate, line_discount, invoice_discount_share, cogs, movement_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
            [doc.id, i + 1, p.itemId, itemRes.rows[0].name, p.q, p.rate, p.lineDisc, toFixed2(share), p.lineCogs, mvRes.rows[0].id]
        );
    }

    const obRes = await client.query(
        `INSERT INTO public.obligations (source_document_id, origin_event_id, party_id, direction, obligation_kind, original_amount)
         VALUES ($1, $2, $3, 'AR', 'POS_SALE', $4)
         RETURNING id`,
        [doc.id, evt.id, customerPartyId, toFixed2(invoiceNet)]
    );

    const sys = await resolveSystemAccounts(client, ['AR', 'INVREV', 'INVCOGS', 'STOCK']);
    const jeLines = [
        { chartAccountId: sys.get('AR').id, debit: toFixed2(invoiceNet), credit: '0.00', partyId: customerPartyId, obligationId: obRes.rows[0].id, description: `POS ${displayCode}` },
        { chartAccountId: sys.get('INVREV').id, debit: '0.00', credit: toFixed2(invoiceNet), description: `POS ${displayCode}` }
    ];
    if (cogsTotal.gt(0)) {
        jeLines.push(
            { chartAccountId: sys.get('INVCOGS').id, debit: toFixed2(cogsTotal), credit: '0.00', description: `COGS ${displayCode}` },
            { chartAccountId: sys.get('STOCK').id, debit: '0.00', credit: toFixed2(cogsTotal), description: `COGS ${displayCode}` }
        );
    }
    await postJournalEntry(client, { postingEventId: evt.id, entryKind: 'POS_SALE', lines: jeLines });

    if (received.gt(0)) {
        await postSettlement(client, {
            partyId: customerPartyId,
            direction: 'RECEIPT',
            scope: { type: 'SINGLE', obligationId: obRes.rows[0].id },
            mode: 'SINGLE',
            amount: toFixed2(received),
            allocations: [{ obligationId: obRes.rows[0].id, amount: toFixed2(received) }],
            effectiveDate,
            cashBankAccountId,
            narration: `POS receipt ${displayCode}`,
            actorUserId,
            requestId
        });
    }

    return { documentId: doc.id, displayCode, invoiceNet: toFixed2(invoiceNet), cogsTotal: toFixed2(cogsTotal) };
}

export async function issueToTrip(client, { tripId, itemId, effectiveDate, quantity, actorUserId, requestId }) {
    const q = Number(quantity);
    if (!Number.isInteger(q) || q <= 0) throw new ValidationError('Issue quantity must be a whole positive integer');

    const tRes = await client.query('SELECT status FROM public.trips WHERE document_id = $1 FOR UPDATE', [tripId]);
    if (tRes.rows.length === 0) throw new NotFoundError('Trip not found');
    if (tRes.rows[0].status === 'Closed') throw new ValidationError('Cannot issue stock to a Closed trip');

    const whId = await getWarehouseLocationId(client);
    const siteId = await getOrCreateTripSiteLocationId(client, tripId);
    const allocs = await allocateFromWarehouseLots(client, { itemId, qty: q, effectiveDate, allowExpired: false });
    const totalCost = allocs.reduce((acc, a) => add(acc, a.allocatedCost), D(0));

    const displayCode = await nextDocumentCode(client, 'ISS');
    const doc = await createBusinessDocument(client, { kind: 'TRIP_STOCK_ISSUE', displayCode, createdBy: actorUserId });
    const evt = await createPostingEvent(client, { documentId: doc.id, eventKind: 'TRIP_STOCK_ISSUE', effectiveDate, actorUserId, eventKey: `iss:${doc.id}` });

    const mvRes = await client.query(
        `INSERT INTO public.stock_movements (event_id, movement_number, item_id, movement_kind, from_location_id, to_location_id, quantity, total_cost, reason)
         VALUES ($1, 1, $2, 'TRIP_ISSUE', $3, $4, $5, $6, $7)
         RETURNING id`,
        [evt.id, itemId, whId, siteId, q, toFixed2(totalCost), `Issue ${displayCode}`]
    );
    for (const a of allocs) {
        await client.query(
            `INSERT INTO public.stock_allocations (movement_id, lot_id, item_id, quantity, allocated_cost, unit_cost_snapshot)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [mvRes.rows[0].id, a.lotId, itemId, a.quantity, a.allocatedCost, a.unitCost]
        );
    }

    await client.query(
        `INSERT INTO public.trip_stock_issues (document_id, trip_id, item_id, issued_qty, issue_movement_id)
         VALUES ($1, $2, $3, $4, $5)`,
        [doc.id, tripId, itemId, q, mvRes.rows[0].id]
    );

    const sys = await resolveSystemAccounts(client, ['SITE', 'STOCK']);
    await postJournalEntry(client, {
        postingEventId: evt.id,
        entryKind: 'TRIP_STOCK_ISSUE',
        lines: [
            { chartAccountId: sys.get('SITE').id, debit: toFixed2(totalCost), credit: '0.00', tripId, description: `Issue ${displayCode}` },
            { chartAccountId: sys.get('STOCK').id, debit: '0.00', credit: toFixed2(totalCost), tripId, description: `Issue ${displayCode}` }
        ]
    });

    await recordAuditEvent(client, {
        actorUserId,
        action: 'TRIP_STOCK_ISSUE',
        targetDocumentId: doc.id,
        targetEntity: 'trip_stock_issues',
        targetId: doc.id,
        requestId,
        safeChangeSummary: { displayCode, tripId, itemId, quantity: q }
    });

    return { documentId: doc.id, displayCode, quantity: q, totalCost: toFixed2(totalCost) };
}

export async function addOpeningStock(client, { itemId, effectiveDate, quantity, unitCost, batch = '', expiryDate = null, actorUserId, requestId }) {
    const q = Number(quantity);
    const cost = D(unitCost);
    if (!Number.isInteger(q) || q <= 0 || cost.lt(0)) throw new ValidationError('Invalid opening stock quantity or cost');

    const itemRes = await client.query('SELECT id, name, rotation_policy FROM public.bardana_items WHERE id = $1 FOR UPDATE', [itemId]);
    if (itemRes.rows.length === 0) throw new NotFoundError('Bardana item not found');
    const item = itemRes.rows[0];

    const displayCode = await nextDocumentCode(client, 'OST');
    const doc = await createBusinessDocument(client, { kind: 'STOCK_OPENING', displayCode, createdBy: actorUserId });
    const evt = await createPostingEvent(client, { documentId: doc.id, eventKind: 'STOCK_OPENING', effectiveDate, actorUserId, eventKey: `ost:${doc.id}` });

    const openRes = await client.query(
        `INSERT INTO public.stock_openings (document_id, item_id, quantity, unit_cost, batch, expiry_date)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING value`,
        [doc.id, itemId, q, cost.toFixed(6), batch, expiryDate]
    );
    const val = toFixed2(openRes.rows[0].value);
    const whId = await getWarehouseLocationId(client);

    await client.query(
        `INSERT INTO public.stock_lots (item_id, incoming_document_id, received_event_id, rotation_policy_snapshot, batch, expiry_date, original_qty, original_unit_cost, original_value)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [itemId, doc.id, evt.id, item.rotation_policy, batch, expiryDate, q, cost.toFixed(6), val]
    );
    await client.query(
        `INSERT INTO public.stock_movements (event_id, movement_number, item_id, movement_kind, to_location_id, quantity, total_cost, reason)
         VALUES ($1, 1, $2, 'OPENING', $3, $4, $5, $6)`,
        [evt.id, itemId, whId, q, val, `Opening ${displayCode}`]
    );

    if (D(val).gt(0)) {
        const sys = await resolveSystemAccounts(client, ['STOCK', 'EQ']);
        await postJournalEntry(client, {
            postingEventId: evt.id,
            entryKind: 'STOCK_OPENING',
            lines: [
                { chartAccountId: sys.get('STOCK').id, debit: val, credit: '0.00', description: `Opening ${item.name}` },
                { chartAccountId: sys.get('EQ').id, debit: '0.00', credit: val, description: `Opening ${item.name}` }
            ]
        });
    }
    await recordAuditEvent(client, { actorUserId, action: 'STOCK_OPENING', targetDocumentId: doc.id, targetEntity: 'stock_openings', targetId: doc.id, requestId });
    return { documentId: doc.id, displayCode, value: val };
}

export async function reconcileTripIssue(client, { issueId, effectiveDate, usedQty = 0, returnQty = 0, actorUserId, requestId }) {
    const u = Number(usedQty || 0);
    const r = Number(returnQty || 0);
    if (!Number.isInteger(u) || !Number.isInteger(r) || u < 0 || r < 0 || u + r <= 0) {
        throw new ValidationError('usedQty + returnQty must be positive whole numbers');
    }
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('trip_issue:' || $1))`, [issueId]);
    const issRes = await client.query('SELECT * FROM public.trip_stock_issues WHERE document_id = $1', [issueId]);
    if (issRes.rows.length === 0) throw new NotFoundError('Trip stock issue not found');
    const iss = issRes.rows[0];

    const recRes = await client.query('SELECT COALESCE(SUM(used_qty + returned_qty), 0)::bigint AS done FROM public.trip_stock_reconciliations WHERE issue_id = $1', [issueId]);
    const pending = Number(iss.issued_qty) - Number(recRes.rows[0].done);
    if (u + r > pending) throw new ValidationError(`Cannot reconcile ${u + r}; pending is ${pending}`);

    const whId = await getWarehouseLocationId(client);
    const siteId = await getOrCreateTripSiteLocationId(client, iss.trip_id);
    const displayCode = await nextDocumentCode(client, 'ADJ');
    const doc = await createBusinessDocument(client, { kind: 'TRIP_STOCK_RECONCILE', displayCode, createdBy: actorUserId });
    const evt = await createPostingEvent(client, { documentId: doc.id, eventKind: 'TRIP_STOCK_RECONCILE', effectiveDate, actorUserId, eventKey: `trec:${doc.id}` });

    // Serialize returns with sales and other item allocations. Preserve lot lineage.
    await client.query('SELECT id FROM public.bardana_items WHERE id=$1 FOR UPDATE', [iss.item_id]);
    const issueAllocations = await getIssueAllocations(client, iss);
    const history = await inspectIssueHistory(client, iss, issueAllocations);
    if (history.missing.length) throw new ValidationError('Existing trip return lot links require repair before further reconciliation');
    const usedPlan = planIssuePortion(issueAllocations, history.offset, u);
    const returnPlan = planIssuePortion(issueAllocations, history.offset + u, r);
    const usedCost = usedPlan.cost;
    const retCost = returnPlan.cost;

    let useMvId = null;
    let retMvId = null;
    const sys = await resolveSystemAccounts(client, ['WIP', 'STOCK', 'SITE']);
    const jeLines = [];

    if (u > 0) {
        const um = await client.query(
            `INSERT INTO public.stock_movements (event_id, movement_number, item_id, movement_kind, from_location_id, quantity, total_cost, reason)
             VALUES ($1, 1, $2, 'TRIP_USE', $3, $4, $5, $6) RETURNING id`,
            [evt.id, iss.item_id, siteId, u, usedCost, `Trip use ${displayCode}`]
        );
        useMvId = um.rows[0].id;
        jeLines.push(
            { chartAccountId: sys.get('WIP').id, debit: usedCost, credit: '0.00', tripId: iss.trip_id, description: `Trip Bardana used` },
            { chartAccountId: sys.get('SITE').id, debit: '0.00', credit: usedCost, tripId: iss.trip_id, description: `Trip Bardana used` }
        );
    }
    if (r > 0) {
        const rm = await client.query(
            `INSERT INTO public.stock_movements (event_id, movement_number, item_id, movement_kind, from_location_id, to_location_id, quantity, total_cost, reason)
             VALUES ($1, 2, $2, 'TRIP_RETURN', $3, $4, $5, $6, $7) RETURNING id`,
            [evt.id, iss.item_id, siteId, whId, r, retCost, `Trip return ${displayCode}`]
        );
        retMvId = rm.rows[0].id;
        await insertReturnParts(client, retMvId, iss.item_id, returnPlan.parts);
        jeLines.push(
            { chartAccountId: sys.get('STOCK').id, debit: retCost, credit: '0.00', tripId: iss.trip_id, description: `Trip Bardana returned` },
            { chartAccountId: sys.get('SITE').id, debit: '0.00', credit: retCost, tripId: iss.trip_id, description: `Trip Bardana returned` }
        );
    }

    await client.query(
        `INSERT INTO public.trip_stock_reconciliations (document_id, issue_id, used_qty, returned_qty, used_cost, returned_cost, use_movement_id, return_movement_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [doc.id, issueId, u, r, usedCost, retCost, useMvId, retMvId]
    );
    await postJournalEntry(client, { postingEventId: evt.id, entryKind: 'TRIP_STOCK_RECONCILE', lines: jeLines });
    await recordAuditEvent(client, { actorUserId, action: 'TRIP_STOCK_RECONCILE', targetDocumentId: doc.id, targetEntity: 'trip_stock_reconciliations', targetId: doc.id, requestId });
    return { documentId: doc.id, displayCode, usedQty: u, returnQty: r };
}

export async function postStockAdjustment(
    client,
    { itemId, effectiveDate, adjustmentKind, quantity = 0, countedQty = null, valuationRate = '0.00', reason, batch = '', expiryDate = null, actorUserId, requestId }
) {
    const allowed = new Set(['Damage', 'Breakage', 'Expiry', 'Loss', 'Tally Loss', 'Tally Gain']);
    if (!allowed.has(adjustmentKind)) throw new ValidationError(`Unsupported adjustmentKind: ${adjustmentKind}`);
    if (!String(reason || '').trim()) throw new ValidationError('Adjustment reason is required');

    // Validate physical count against locked, authoritative warehouse stock.
    if (adjustmentKind === 'Tally Loss' || adjustmentKind === 'Tally Gain') {
        if (typeof effectiveDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) {
            throw new ValidationError('A valid tally date is required');
        }
        const lockedItem = await client.query(
            'SELECT id, rotation_policy FROM public.bardana_items WHERE id = $1 FOR UPDATE', [itemId]
        );
        if (!lockedItem.rows.length) throw new NotFoundError('Bardana item not found');
        const tallyStockRows = await listItemsWithStock(client, { asOfDate: effectiveDate });
        const tallyRow = tallyStockRows.find((row) => row.id === itemId);
        const expected = Number(tallyRow?.available_qty ?? 0);
        const counted = Number(countedQty);
        const magnitude = Number(quantity);
        const delta = adjustmentKind === 'Tally Gain' ? magnitude : -magnitude;
        if (countedQty == null || String(countedQty).trim() === '' || !Number.isSafeInteger(counted) || counted < 0 ||
            !Number.isSafeInteger(expected) || expected < 0 || !Number.isSafeInteger(magnitude) || magnitude <= 0 || expected + delta !== counted) {
            throw new ValidationError('Physical count does not match current warehouse stock adjustment. Refresh and retry.');
        }
        if (adjustmentKind === 'Tally Gain') {
            if (!Number.isFinite(Number(valuationRate)) || Number(valuationRate) <= 0) throw new ValidationError('Positive gain unit cost is required');
            if (lockedItem.rows[0].rotation_policy === 'FEFO' && (!String(batch || '').trim() || !expiryDate || expiryDate < effectiveDate)) {
                throw new ValidationError('FEFO gain requires a batch and non-expired expiry date');
            }
        }
    }

    const whId = await getWarehouseLocationId(client);
    const displayCode = await nextDocumentCode(client, adjustmentKind.startsWith('Tally') ? 'TLY' : 'SOUT');
    const doc = await createBusinessDocument(client, { kind: 'STOCK_ADJUSTMENT', displayCode, createdBy: actorUserId });
    const evt = await createPostingEvent(client, { documentId: doc.id, eventKind: 'STOCK_ADJUSTMENT', effectiveDate, actorUserId, eventKey: `adj:${doc.id}` });

    const isGain = adjustmentKind === 'Tally Gain';
    const q = Number(quantity);
    if (!Number.isInteger(q) || q <= 0) throw new ValidationError('Adjustment quantity must be positive');
    const deltaQty = isGain ? q : -q;

    let amount;
    let rate;
    let mvId;
    if (isGain) {
        rate = D(valuationRate);
        amount = toFixed2(mul(q, rate));
        const mvRes = await client.query(
            `INSERT INTO public.stock_movements (event_id, movement_number, item_id, movement_kind, to_location_id, quantity, total_cost, reason)
             VALUES ($1, 1, $2, 'STOCK_GAIN', $3, $4, $5, $6) RETURNING id`,
            [evt.id, itemId, whId, q, amount, reason]
        );
        mvId = mvRes.rows[0].id;
        await client.query(
            `INSERT INTO public.stock_lots (item_id, incoming_document_id, received_event_id, rotation_policy_snapshot, batch, expiry_date, original_qty, original_unit_cost, original_value)
             SELECT id, $2, $3, rotation_policy, $4, $5, $6, $7, $8 FROM public.bardana_items WHERE id = $1`,
            [itemId, doc.id, evt.id, batch, expiryDate, q, rate.toFixed(6), amount]
        );
    } else {
        const allocs = await allocateFromWarehouseLots(client, { itemId, qty: q, effectiveDate, allowExpired: true });
        const totalCost = allocs.reduce((acc, a) => add(acc, a.allocatedCost), D(0));
        amount = toFixed2(totalCost);
        rate = totalCost.div(q);
        const mvRes = await client.query(
            `INSERT INTO public.stock_movements (event_id, movement_number, item_id, movement_kind, from_location_id, quantity, total_cost, reason)
             VALUES ($1, 1, $2, 'STOCK_LOSS', $3, $4, $5, $6) RETURNING id`,
            [evt.id, itemId, whId, q, amount, reason]
        );
        mvId = mvRes.rows[0].id;
        for (const a of allocs) {
            await client.query(
                `INSERT INTO public.stock_allocations (movement_id, lot_id, item_id, quantity, allocated_cost, unit_cost_snapshot)
                 VALUES ($1, $2, $3, $4, $5, $6)`,
                [mvId, a.lotId, itemId, a.quantity, a.allocatedCost, a.unitCost]
            );
        }
    }

    const isTally = adjustmentKind.startsWith('Tally');
    await client.query(
        `INSERT INTO public.stock_adjustments (document_id, item_id, adjustment_kind, expected_qty, counted_qty, delta_qty, valuation_rate, amount, reason, movement_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [doc.id, itemId, adjustmentKind, isTally ? (countedQty ?? q) - deltaQty : null, isTally ? countedQty ?? q : null, deltaQty, rate.toFixed(6), amount, reason, mvId]
    );

    if (D(amount).gt(0)) {
        const sys = await resolveSystemAccounts(client, ['STOCK', 'ADJ']);
        const lines = isGain
            ? [
                  { chartAccountId: sys.get('STOCK').id, debit: amount, credit: '0.00', description: reason },
                  { chartAccountId: sys.get('ADJ').id, debit: '0.00', credit: amount, description: reason }
              ]
            : [
                  { chartAccountId: sys.get('ADJ').id, debit: amount, credit: '0.00', description: reason },
                  { chartAccountId: sys.get('STOCK').id, debit: '0.00', credit: amount, description: reason }
              ];
        await postJournalEntry(client, { postingEventId: evt.id, entryKind: 'STOCK_ADJUSTMENT', lines });
    }
    await recordAuditEvent(client, { actorUserId, action: 'STOCK_ADJUSTMENT', targetDocumentId: doc.id, targetEntity: 'stock_adjustments', targetId: doc.id, requestId });
    return { documentId: doc.id, displayCode, adjustmentKind, amount };
}

export async function supplierReturn(
    client,
    { purchaseId, effectiveDate, quantity, mode = 'CREDIT_REFUND', reason, exchangeBatch = '', exchangeExpiry = null, actorUserId, requestId }
) {
    const q = Number(quantity);
    if (!Number.isInteger(q) || q <= 0) throw new ValidationError('Return quantity must be positive');
    if (!String(reason || '').trim()) throw new ValidationError('Return reason is required');

    await client.query(`SELECT pg_advisory_xact_lock(hashtext('purchase:' || $1))`, [purchaseId]);
    const purRes = await client.query('SELECT * FROM public.bardana_purchases WHERE document_id = $1', [purchaseId]);
    if (purRes.rows.length === 0) throw new NotFoundError('Purchase not found');
    const pur = purRes.rows[0];

    // Share the same item-row lock as warehouse allocation; validate the original lot after locking.
    await client.query('SELECT id FROM public.bardana_items WHERE id = $1 FOR UPDATE', [pur.item_id]);
    const lotRes = await client.query(`SELECT l.*,
        (l.original_qty - COALESCE((SELECT SUM(CASE
            WHEN m.movement_kind IN ('SALE','TRIP_ISSUE','SUPPLIER_RETURN','STOCK_LOSS') THEN a.quantity
            WHEN m.movement_kind IN ('SALE_RESTORE','TRIP_RETURN') THEN -a.quantity ELSE 0 END)
            FROM public.stock_allocations a JOIN public.stock_movements m ON m.id = a.movement_id WHERE a.lot_id = l.id), 0))::bigint AS remaining_qty,
        e.effective_date::text AS received_date
        FROM public.stock_lots l JOIN public.posting_events e ON e.id = l.received_event_id
        WHERE l.incoming_document_id = $1`, [purchaseId]);
    if (lotRes.rows.length === 0) throw new NotFoundError('Purchase lot not found');
    if (lotRes.rows.length !== 1) throw new ValidationError('Purchase return requires exactly one original lot');
    const lot = lotRes.rows[0];
    if (q > Number(lot.remaining_qty)) throw new ValidationError('Return quantity exceeds remaining original lot stock');
    if (effectiveDate < lot.received_date) throw new ValidationError('Return date precedes purchase date');

    const whId = await getWarehouseLocationId(client);
    const displayCode = await nextDocumentCode(client, 'RET');
    const doc = await createBusinessDocument(client, { kind: 'SUPPLIER_RETURN', displayCode, createdBy: actorUserId });
    const evt = await createPostingEvent(client, { documentId: doc.id, eventKind: 'SUPPLIER_RETURN', effectiveDate, actorUserId, eventKey: `ret:${doc.id}` });

    const amount = toFixed2(mul(q, pur.unit_cost));
    const outMv = await client.query(
        `INSERT INTO public.stock_movements (event_id, movement_number, item_id, movement_kind, from_location_id, quantity, total_cost, reason)
         VALUES ($1, 1, $2, 'SUPPLIER_RETURN', $3, $4, $5, $6) RETURNING id`,
        [evt.id, pur.item_id, whId, q, amount, reason]
    );
    await client.query(
        `INSERT INTO public.stock_allocations (movement_id, lot_id, item_id, quantity, allocated_cost, unit_cost_snapshot)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [outMv.rows[0].id, lot.id, pur.item_id, q, amount, pur.unit_cost]
    );

    let payableCredit = '0.00';
    let refundReceivable = '0.00';
    let replMvId = null;

    if (mode === 'EXCHANGE') {
        const replMv = await client.query(
            `INSERT INTO public.stock_movements (event_id, movement_number, item_id, movement_kind, to_location_id, quantity, total_cost, reason)
             VALUES ($1, 2, $2, 'EXCHANGE_IN', $3, $4, $5, $6) RETURNING id`,
            [evt.id, pur.item_id, whId, q, amount, `Exchange ${displayCode}`]
        );
        replMvId = replMv.rows[0].id;
        await client.query(
            `INSERT INTO public.stock_lots (item_id, incoming_document_id, received_event_id, origin_lot_id, rotation_policy_snapshot, batch, expiry_date, original_qty, original_unit_cost, original_value)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
            [pur.item_id, doc.id, evt.id, lot.id, lot.rotation_policy_snapshot, exchangeBatch, exchangeExpiry, q, pur.unit_cost, amount]
        );
    } else {
        const ids = await client.query("SELECT id FROM public.obligations WHERE source_document_id = $1 AND obligation_kind = 'BARDANA_PURCHASE' ORDER BY id", [purchaseId]);
        for (const ob of ids.rows) await client.query(`SELECT pg_advisory_xact_lock(hashtext('obligation:' || $1))`, [ob.id]);
        const obRes = await client.query(
            `SELECT o.id, (o.original_amount - COALESCE((SELECT SUM(CASE WHEN va.allocation_kind='SETTLEMENT' THEN va.amount WHEN va.allocation_kind='REVERSAL' THEN -va.amount ELSE 0 END) FROM public.voucher_allocations va WHERE va.obligation_id = o.id), 0) - COALESCE((SELECT SUM(CASE WHEN oc.reversal_of_credit_id IS NULL THEN oc.amount ELSE -oc.amount END) FROM public.obligation_credits oc WHERE oc.obligation_id = o.id), 0))::numeric(18,2) AS due
             FROM public.obligations o WHERE o.source_document_id = $1 AND o.obligation_kind = 'BARDANA_PURCHASE'`,
            [purchaseId]
        );
        const apDue = D(obRes.rows[0]?.due || 0);
        const retAmt = D(amount);
        const creditAmt = retAmt.lte(apDue) ? retAmt : apDue;
        const excessAmt = sub(retAmt, creditAmt);
        payableCredit = toFixed2(creditAmt);
        refundReceivable = toFixed2(excessAmt);

        const sys = await resolveSystemAccounts(client, ['AP', 'AR', 'STOCK']);
        const jeLines = [{ chartAccountId: sys.get('STOCK').id, debit: '0.00', credit: amount, description: `Return ${displayCode}` }];
        if (creditAmt.gt(0)) {
            await client.query(
                'INSERT INTO public.obligation_credits (obligation_id, credit_event_id, amount, reason) VALUES ($1, $2, $3, $4)',
                [obRes.rows[0].id, evt.id, payableCredit, reason]
            );
            jeLines.push({ chartAccountId: sys.get('AP').id, debit: payableCredit, credit: '0.00', partyId: pur.supplier_party_id, obligationId: obRes.rows[0].id, description: `Return credit ${displayCode}` });
        }
        if (excessAmt.gt(0)) {
            const arOb = await client.query(
                `INSERT INTO public.obligations (source_document_id, origin_event_id, party_id, direction, obligation_kind, original_amount)
                 VALUES ($1, $2, $3, 'AR', 'SUPPLIER_REFUND', $4) RETURNING id`,
                [doc.id, evt.id, pur.supplier_party_id, refundReceivable]
            );
            jeLines.push({ chartAccountId: sys.get('AR').id, debit: refundReceivable, credit: '0.00', partyId: pur.supplier_party_id, obligationId: arOb.rows[0].id, description: `Supplier refund ${displayCode}` });
        }
        await postJournalEntry(client, { postingEventId: evt.id, entryKind: 'SUPPLIER_RETURN', lines: jeLines });
    }

    await client.query(
        `INSERT INTO public.supplier_returns (document_id, purchase_id, original_lot_id, mode, quantity, original_rate, payable_credit, refund_receivable, reason, out_movement_id, replacement_movement_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [doc.id, purchaseId, lot.id, mode, q, pur.unit_cost, payableCredit, refundReceivable, reason, outMv.rows[0].id, replMvId]
    );
    await recordAuditEvent(client, { actorUserId, action: 'SUPPLIER_RETURN', targetDocumentId: doc.id, targetEntity: 'supplier_returns', targetId: doc.id, requestId });
    return { documentId: doc.id, displayCode, payableCredit, refundReceivable };
}

export async function voidPosSale(client, { invoiceId, effectiveDate, reason, cashBankAccountId = null, confirmPhysicalReturn, actorUserId, requestId }) {
    if (confirmPhysicalReturn !== true) throw new ValidationError('Confirm physical return before voiding.');
    if (!String(reason || '').trim()) throw new ValidationError('Void reason is required');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('pos_sale:' || $1))`, [invoiceId]);
    const invRes = await client.query('SELECT * FROM public.sales_invoices WHERE document_id = $1', [invoiceId]);
    if (invRes.rows.length === 0) throw new NotFoundError('Sales invoice not found');
    const inv = invRes.rows[0];

    const dup = await client.query('SELECT document_id FROM public.sale_voids WHERE invoice_id = $1 LIMIT 1', [invoiceId]);
    if (dup.rows.length > 0) throw new ConflictError('ALREADY_VOIDED', 'Sales invoice already voided');

    // Lock cash account before obligation, matching settlement lock order.
    let refundAccount = null;
    if (cashBankAccountId) {
        const cb = await client.query('SELECT id, chart_account_id, active FROM public.cash_bank_accounts WHERE id=$1 FOR UPDATE', [cashBankAccountId]);
        refundAccount = cb.rows[0];
        if (!refundAccount || !refundAccount.active) throw new ValidationError('Select an active refund cash/bank account');
    }
    const origin = await client.query(`SELECT effective_date::text AS date FROM public.posting_events WHERE document_id=$1 AND event_kind='POS_SALE'`, [invoiceId]);
    if (!origin.rows[0] || effectiveDate < origin.rows[0].date) throw new ValidationError('Void date cannot precede the sale date');
    const obKey = await client.query(`SELECT id FROM public.obligations WHERE source_document_id=$1 AND obligation_kind='POS_SALE'`, [invoiceId]);
    if (obKey.rows.length !== 1) throw new ConflictError('VOID_OBLIGATION_MISSING', 'Sale obligation needs reconciliation');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('obligation:' || $1))`, [obKey.rows[0].id]);
    const obRes = await client.query(
        `SELECT o.id, o.original_amount, (o.original_amount - COALESCE((SELECT SUM(CASE WHEN va.allocation_kind='SETTLEMENT' THEN va.amount WHEN va.allocation_kind='REVERSAL' THEN -va.amount ELSE 0 END) FROM public.voucher_allocations va WHERE va.obligation_id = o.id), 0) - COALESCE((SELECT SUM(CASE WHEN oc.reversal_of_credit_id IS NULL THEN oc.amount ELSE -oc.amount END) FROM public.obligation_credits oc WHERE oc.obligation_id = o.id), 0))::numeric(18,2) AS due
         FROM public.obligations o WHERE o.source_document_id = $1 AND o.obligation_kind = 'POS_SALE'`,
        [invoiceId]
    );
    const ob = obRes.rows[0];
    const cancelledDue = D(ob.due);
    const actualRefund = sub(inv.invoice_net, cancelledDue);
    if (cancelledDue.lt(0) || actualRefund.lt(0)) throw new ConflictError('VOID_BALANCE_INVALID', 'Sale balance needs reconciliation');
    // Refund links must refer to the original, still-valid receipt allocations.
    const receipts = await client.query(`SELECT a.id, a.amount, e.effective_date::text AS date
        FROM public.voucher_allocations a
        JOIN public.vouchers v ON v.document_id=a.voucher_id AND v.kind='RECEIPT'
        JOIN public.posting_events e ON e.document_id=v.document_id AND e.event_kind='VOUCHER_RECEIPT'
        WHERE a.obligation_id=$1 AND a.allocation_kind='SETTLEMENT'
          AND NOT EXISTS (SELECT 1 FROM public.voucher_allocations r WHERE r.reversal_of_allocation_id=a.id)
          AND NOT EXISTS (SELECT 1 FROM public.voucher_allocations r WHERE r.refunded_receipt_allocation_id=a.id)
        ORDER BY e.posting_seq,a.allocation_number`, [ob.id]);
    const refundable = receipts.rows.reduce((total, r) => add(total, r.amount), D(0));
    if (!refundable.eq(actualRefund)) throw new ConflictError('VOID_RECEIPT_MISMATCH', 'Receipt allocations do not reconcile to refund amount');
    if (receipts.rows.some(r => r.date > effectiveDate)) throw new ValidationError('Void date cannot precede a receipt date');
    if (actualRefund.gt(0)) {
        if (!refundAccount) throw new ValidationError('Refund cash/bank account is required');
        if (D(await getCashBankBalance(client, refundAccount.chart_account_id, effectiveDate)).lt(actualRefund)) throw new ValidationError('Insufficient refund account balance');
    }

    const displayCode = await nextDocumentCode(client, 'VOID');
    const doc = await createBusinessDocument(client, { kind: 'POS_SALE_VOID', displayCode, createdBy: actorUserId });
    const evt = await createPostingEvent(client, { documentId: doc.id, eventKind: 'POS_SALE_VOID', effectiveDate, actorUserId, eventKey: `void:pos:${invoiceId}` });

    let refundVoucherId = null;
    if (actualRefund.gt(0)) {
        if (!cashBankAccountId) throw new ValidationError('cashBankAccountId is required when refunding collected cash');
        const vCode = await nextDocumentCode(client, 'VCH');
        const vDoc = await createBusinessDocument(client, { kind: 'VOUCHER_REFUND', displayCode: vCode, createdBy: actorUserId });
        refundVoucherId = vDoc.id;
        await client.query(
            `INSERT INTO public.vouchers (document_id, kind, cash_direction, party_id, cash_bank_account_id, amount, narration)
             VALUES ($1, 'REFUND', 'OUT', $2, $3, $4, $5)`,
            [vDoc.id, inv.customer_party_id, cashBankAccountId, toFixed2(actualRefund), reason]
        );
        for (const [index, receipt] of receipts.rows.entries()) {
            await client.query(`INSERT INTO public.voucher_allocations
                (voucher_id, obligation_id, allocation_number, allocation_kind, amount, due_before, due_after, refunded_receipt_allocation_id)
                VALUES ($1,$2,$3,'SALE_REFUND',$4,$5,$5,$6)`,
                [vDoc.id, ob.id, index + 1, receipt.amount, toFixed2(cancelledDue), receipt.id]);
        }
    }

    if (cancelledDue.gt(0) && ob?.id) {
        await client.query(
            'INSERT INTO public.obligation_credits (obligation_id, credit_event_id, amount, reason) VALUES ($1, $2, $3, $4)',
            [ob.id, evt.id, toFixed2(cancelledDue), `POS void credit cancellation: ${reason}`]
        );
    }

    const whId = await getWarehouseLocationId(client);
    const linesRes = await client.query('SELECT * FROM public.sales_lines WHERE invoice_id = $1 ORDER BY line_number ASC', [invoiceId]);
    for (let i = 0; i < linesRes.rows.length; i += 1) {
        const sl = linesRes.rows[i];
        const mvRes = await client.query(
            `INSERT INTO public.stock_movements (event_id, movement_number, item_id, movement_kind, to_location_id, quantity, total_cost, reason)
             VALUES ($1, $2, $3, 'SALE_RESTORE', $4, $5, $6, $7) RETURNING id`,
            [evt.id, i + 1, sl.item_id, whId, sl.quantity, sl.cogs, `Void ${displayCode}`]
        );
        const origAllocs = await client.query('SELECT * FROM public.stock_allocations WHERE movement_id = $1', [sl.movement_id]);
        for (const a of origAllocs.rows) {
            await client.query(
                `INSERT INTO public.stock_allocations (movement_id, lot_id, item_id, quantity, allocated_cost, unit_cost_snapshot, originating_allocation_id)
                 VALUES ($1, $2, $3, $4, $5, $6, $7)`,
                [mvRes.rows[0].id, a.lot_id, a.item_id, a.quantity, a.allocated_cost, a.unit_cost_snapshot, a.id]
            );
        }
    }

    await client.query(
        `INSERT INTO public.sale_voids (document_id, invoice_id, original_net, actual_refund, cancelled_due, restored_cogs, physical_return_confirmed, reason, refund_voucher_id)
         VALUES ($1, $2, $3, $4, $5, $6, TRUE, $7, $8)`,
        [doc.id, invoiceId, inv.invoice_net, toFixed2(actualRefund), toFixed2(cancelledDue), inv.cogs_total, reason, refundVoucherId]
    );

    const sys = await resolveSystemAccounts(client, ['INVREV', 'AR', 'STOCK', 'INVCOGS']);
    const jeLines = [{ chartAccountId: sys.get('INVREV').id, debit: inv.invoice_net, credit: '0.00', description: `Void ${displayCode}` }];
    if (cancelledDue.gt(0)) jeLines.push({ chartAccountId: sys.get('AR').id, debit: '0.00', credit: toFixed2(cancelledDue), partyId: inv.customer_party_id, obligationId: ob.id, description: `Void ${displayCode}` });
    if (actualRefund.gt(0)) {
        const cb = await client.query('SELECT chart_account_id FROM public.cash_bank_accounts WHERE id = $1', [cashBankAccountId]);
        jeLines.push({ chartAccountId: cb.rows[0].chart_account_id, debit: '0.00', credit: toFixed2(actualRefund), description: `Refund ${displayCode}` });
    }
    if (D(inv.cogs_total).gt(0)) {
        jeLines.push(
            { chartAccountId: sys.get('STOCK').id, debit: inv.cogs_total, credit: '0.00', description: `Restore COGS ${displayCode}` },
            { chartAccountId: sys.get('INVCOGS').id, debit: '0.00', credit: inv.cogs_total, description: `Restore COGS ${displayCode}` }
        );
    }
    await postJournalEntry(client, { postingEventId: evt.id, entryKind: 'POS_SALE_VOID', lines: jeLines });
    await recordAuditEvent(client, { actorUserId, action: 'VOID_POS_SALE', targetDocumentId: doc.id, targetEntity: 'sale_voids', targetId: doc.id, requestId });

    return { documentId: doc.id, displayCode, actualRefund: toFixed2(actualRefund), cancelledDue: toFixed2(cancelledDue), restoredCogs: inv.cogs_total };
}
