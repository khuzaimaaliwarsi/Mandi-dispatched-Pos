import { confirmStoreBags } from './storeBagCountService.js';
import { add, D, mul, round2, sub, toFixed2 } from '../utils/money.js';
import { ConflictError, NotFoundError, ValidationError } from '../utils/errors.js';
import { nextDocumentCode } from './sequenceService.js';
import { createBusinessDocument, createPostingEvent, recordAuditEvent } from './documentService.js';
import { postJournalEntry, resolveSystemAccounts } from './accountingService.js';
import { postSettlement } from './settlementService.js';
import { issueToTrip, reconcileTripIssue } from './inventoryService.js';
import { resolveTripLoad } from './tripLoad.js';
import { EFFECTIVE_RECEIPT_WEIGHT_SQL, ensureCommodityStore, recordStoreReceiptsForTrip } from './commodityStoreService.js';
import { resolveTripPurchaseInput } from './tripPurchaseInput.mjs';
import { resolveTripBrokerageInput } from './tripBrokerageInput.mjs';
import { enrichTripRead } from './tripReadModel.js';
import { getCashBankBalance } from './financeService.js';
import { isValidIsoDate, todayKarachi } from '../utils/dates.js';

export async function listTrips(dbPool, { status = '', search = '' } = {}) {
    const params = [];
    const clauses = [];
    if (status) {
        params.push(status);
        clauses.push(`t.status = $${params.length}`);
    }
    if (search.trim()) {
        params.push(`%${search.trim().toLowerCase()}%`);
        clauses.push(`(lower(d.display_code) LIKE $${params.length} OR lower(t.truck_registration) LIKE $${params.length} OR lower(t.origin_city) LIKE $${params.length} OR lower(t.destination_city) LIKE $${params.length})`);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const res = await dbPool.query(
        `SELECT t.document_id AS id, d.display_code, t.registered_date, t.truck_registration, t.origin_city, t.destination_city, t.driver, t.status, t.rd_party_id, t.version
         FROM public.trips t
         JOIN public.business_documents d ON d.id = t.document_id
         ${where}
         ORDER BY t.registered_date DESC, d.created_at DESC`,
        params
    );
    // Use the same populated read model for list and detail.
    const trips = [];
    for (const row of res.rows) trips.push(await getTrip(dbPool, row.id));
    return trips;
}

export async function getTrip(dbPool, tripId) {
    const tRes = await dbPool.query(
        `SELECT t.*, d.display_code
         FROM public.trips t
         JOIN public.business_documents d ON d.id = t.document_id
         WHERE t.document_id = $1`,
        [tripId]
    );
    if (tRes.rows.length === 0) throw new NotFoundError('Trip not found');

    const [goods, brokerage, expenses, sales, events, bills] = await Promise.all([
        dbPool.query('SELECT * FROM public.trip_purchase_lines WHERE trip_id = $1 ORDER BY line_number ASC', [tripId]),
        dbPool.query('SELECT b.* FROM public.trip_brokerage b JOIN public.trip_purchase_lines l ON l.document_id = b.purchase_line_id WHERE l.trip_id = $1', [tripId]),
        dbPool.query('SELECT * FROM public.trip_expenses WHERE trip_id = $1', [tripId]),
        dbPool.query('SELECT * FROM public.rd_sale_updates WHERE trip_id = $1 ORDER BY sale_number ASC', [tripId]),
        dbPool.query('SELECT * FROM public.trip_events WHERE trip_id = $1 ORDER BY actual_date ASC', [tripId]),
        dbPool.query(`SELECT a.id, a.file_name AS name, a.byte_size AS size, a.uploaded_at::date::text AS date
            FROM public.trip_bill_attachments b JOIN public.attachments a ON a.id = b.attachment_id
            WHERE b.trip_id = $1 AND b.active = TRUE`, [tripId])
    ]);

    const tripRead = await enrichTripRead(dbPool, tripId, {
        ...tRes.rows[0],
        saafiBill: bills.rows[0] || null,
        goods: goods.rows,
        brokerage: brokerage.rows,
        expenses: expenses.rows,
        sales: sales.rows,
        events: events.rows
    });
    const linked = await dbPool.query(`
        SELECT l.source_trip_id, l.dispatch_id, l.allocated_material_cost,
            l.allocated_overhead_cost, src.display_code AS source_trip_code,
            sd.display_code AS dispatch_code, d.actual_loaded_bags,
            dl.dispatched_weight_kg, p.commodity, p.variety, p.lot_number, st.name AS store_name
        FROM public.store_dispatch_trip_links l
        JOIN public.commodity_store_dispatches d ON d.document_id=l.dispatch_id
        JOIN public.commodity_store_dispatch_lines dl ON dl.dispatch_id=l.dispatch_id
        JOIN public.commodity_store_receipts r ON r.id=l.receipt_id
        JOIN public.trip_purchase_lines p ON p.document_id=r.purchase_line_id
        JOIN public.commodity_stores st ON st.id=d.store_id
        JOIN public.business_documents src ON src.id=l.source_trip_id
        JOIN public.business_documents sd ON sd.id=l.dispatch_id
        WHERE l.trip_id=$1
    `, [tripId]);
    // Original At Store purchase remains visible until the last KG is dispatched.
    // This is informational stock, not another purchase or financial posting.
    if (!linked.rows.length && tripRead.status === 'At Store') {
        const stock = await dbPool.query(`
            SELECT COALESCE(SUM(${EFFECTIVE_RECEIPT_WEIGHT_SQL} - COALESCE((
                SELECT SUM(dl.dispatched_weight_kg)
                FROM public.commodity_store_dispatch_lines dl WHERE dl.receipt_id = r.id
            ), 0)), 0)::text AS available_kg
            FROM public.commodity_store_receipts r
            WHERE r.source_trip_id = $1
        `, [tripId]);
        const bags = await dbPool.query(`
            SELECT CASE WHEN COUNT(*) = 0 OR COUNT(b.receipt_id) <> COUNT(*) THEN NULL
                ELSE SUM(b.received_bags - COALESCE((
                    SELECT SUM(d.actual_loaded_bags)
                    FROM public.commodity_store_dispatch_lines l
                    JOIN public.commodity_store_dispatches d ON d.document_id=l.dispatch_id
                    WHERE l.receipt_id=r.id
                ),0))::text END AS available_bags
            FROM public.commodity_store_receipts r
            LEFT JOIN public.commodity_store_bag_counts b ON b.receipt_id=r.id
            WHERE r.source_trip_id=$1
        `, [tripId]);
        return { ...tripRead, storeAvailableKg: stock.rows[0]?.available_kg || '0',
            storeAvailableBags: bags.rows[0]?.available_bags ?? null };
    }
    if (!linked.rows.length) return tripRead;
    const d = linked.rows[0];
    const cost = add(d.allocated_material_cost, d.allocated_overhead_cost);
    const total = add(tripRead.totals.tripCost, cost);
    return {
        ...tripRead,
        storeDispatch: {
            sourceTripId: d.source_trip_id, sourceTripCode: d.source_trip_code,
            dispatchId: d.dispatch_id, dispatchCode: d.dispatch_code,
            storeName: d.store_name, commodity: d.commodity, variety: d.variety, lotNumber: d.lot_number,
            actualLoadedBags: d.actual_loaded_bags, dispatchedWeightKg: d.dispatched_weight_kg,
            allocatedMaterialCost: toFixed2(d.allocated_material_cost),
            allocatedOverheadCost: toFixed2(d.allocated_overhead_cost)
        },
        totals: { ...tripRead.totals, tripCost: toFixed2(total),
            tripResult: toFixed2(sub(tripRead.totals.netSaafiBikri, total)) }
    };
}

async function partyName(client, id, role) {
    const res = await client.query('SELECT name FROM public.parties WHERE id = $1 AND ledger_role = $2 AND active = TRUE', [id, role]);
    if (!res.rows.length) throw new ValidationError(`Select an active ${role} party`);
    return res.rows[0].name;
}

export async function validateRdAllocations(client, rows = [], load) {
    if (!rows.length) return [];
    if (!load) throw new ValidationError('Enter trip load before allocating RDs');
    const seen = new Set();
    let total = D(0);
    const result = [];
    for (const row of rows) {
        const q = String(row.quantityKg ?? '').trim();
        if (!row.rdPartyId || seen.has(row.rdPartyId) || !/^\d{1,12}(?:\.\d{1,6})?$/.test(q) || D(q).lte(0)) {
            throw new ValidationError('Select distinct RDs and enter positive allocated KG');
        }
        await partyName(client, row.rdPartyId, 'Receiver');
        seen.add(row.rdPartyId);
        total = add(total, q);
        if (row.bagCount != null && (!Number.isSafeInteger(row.bagCount) || row.bagCount < 1 || row.bagCount > 1000000000)) {
            throw new ValidationError('RD bags must be positive whole numbers');
        }
        result.push({ rdPartyId: row.rdPartyId, quantityKg: D(q).toFixed(), ...(row.bagCount != null ? { bagCount: row.bagCount } : {}) });
    }
    if (!total.eq(D(load.quantity).mul(load.kgPerUnit))) throw new ValidationError('RD allocations must equal the trip load in KG');
    return result;
}

export async function createTrip(
    client,
    {
        registeredDate,
        truckRegistration,
        originCity,
        destinationCity,
        driver = '',
        driverPhone = '',
        notes = '',
        rdPartyId = null,
        rdAllocations = [],
        tripLoad,
        position = 'Dispatched',
        storeHolding = null,
        dispatchDate = registeredDate,
        dispatchTime = null,
        goods = [],
        expenses = [],
        bardanaItems = [],
        actorUserId,
        requestId
    }
) {
    if (!Array.isArray(goods) || goods.length === 0) {
        throw new ValidationError('At least one commodity purchase line is required');
    }

    if (position === 'Dispatched' && dispatchDate < registeredDate) throw new ValidationError('Departure cannot precede registration');
    const load = await resolveTripLoad(client, tripLoad);
    if (position === 'At Store' && load?.bagCount && goods.length !== 1) {
        throw new ValidationError('For multiple commodity lines, confirm actual bags separately for each store lot after registration.');
    }
    if (load && rdPartyId) await partyName(client, rdPartyId, 'Receiver');
    const allocations = await validateRdAllocations(client, rdAllocations, load);
    if (allocations.length) rdPartyId = allocations[0].rdPartyId;
    const displayCode = await nextDocumentCode(client, 'TRP');
    const tripDoc = await createBusinessDocument(client, {
        kind: 'TRIP',
        displayCode,
        createdBy: actorUserId
    });
    const regEvt = await createPostingEvent(client, {
        documentId: tripDoc.id,
        eventKind: 'TRIP_REGISTER',
        effectiveDate: registeredDate,
        actorUserId,
        eventKey: `trip:register:${tripDoc.id}`
    });

    const regStatus = position === 'At Store' ? 'At Store' : 'Open';
    const finalStatus = position === 'At Store' ? 'At Store' : 'Dispatched';
    await client.query(
        `INSERT INTO public.trips
            (document_id, registered_date, truck_registration, origin_city, destination_city, driver, notes, rd_party_id, status, driver_phone)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [tripDoc.id, registeredDate, truckRegistration, originCity, destinationCity, driver, notes, rdPartyId, finalStatus, driverPhone]
    );

    if (allocations.length) await client.query('UPDATE public.trips SET rd_allocations=$2::jsonb WHERE document_id=$1', [tripDoc.id, JSON.stringify(allocations)]);
    if (load) {
        await client.query(`UPDATE public.trips SET registered_load=$2::jsonb, dispatch_load=$3::jsonb WHERE document_id=$1`,
            [tripDoc.id, JSON.stringify(load), finalStatus === 'Dispatched' ? JSON.stringify(load) : null]);
    }

    const teRes = await client.query(
        `INSERT INTO public.trip_events (trip_id, posting_event_id, event_type, from_status, to_status, actual_date, actual_at)
         VALUES ($1, $2, 'REGISTER', NULL, $3, $4, now())
         RETURNING id`,
        [tripDoc.id, regEvt.id, regStatus, registeredDate]
    );

    if (finalStatus === 'At Store') {
        if (!storeHolding?.storeName) throw new ValidationError('Store name is required for At Store holding');
        const store = await ensureCommodityStore(client, {
            name: storeHolding.storeName, location: storeHolding.location || '', actorUserId, requestId
        });
        await client.query(
            `INSERT INTO public.trip_store_holdings (trip_id, store_name, owner_name, phone, event_id, location, store_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [tripDoc.id, storeHolding.storeName, storeHolding.ownerName || '', storeHolding.phone || '', teRes.rows[0].id, storeHolding.location || '', store.id]
        );
    } else {
        const dispEvt = await createPostingEvent(client, {
            documentId: tripDoc.id,
            eventKind: 'TRIP_DISPATCH',
            effectiveDate: dispatchDate,
            actorUserId,
            eventKey: `trip:dispatch:${tripDoc.id}`
        });
        await client.query(
            `INSERT INTO public.trip_events (trip_id, posting_event_id, event_type, from_status, to_status, actual_date, actual_at)
             VALUES ($1, $2, 'DISPATCH', 'Open', 'Dispatched', $3, COALESCE($4::timestamptz, now()))`,
            [tripDoc.id, dispEvt.id, dispatchDate, dispatchTime ? `${dispatchDate}T${dispatchTime}:00+05:00` : null]
        );
    }

    const totalWip = await postTripCostLines(client, { tripDoc, displayCode, registeredDate, goods, expenses, bardanaItems, actorUserId, requestId, postingEventId: regEvt.id });
    if (finalStatus === 'At Store') {
        const receipts = await recordStoreReceiptsForTrip(client, { tripId: tripDoc.id, actorUserId });
        if (load?.bagCount && receipts.length === 1) {
            const store = await client.query('SELECT store_id FROM public.commodity_store_receipts WHERE id=$1', [receipts[0].id]);
            await confirmStoreBags(client, {
                storeId: store.rows[0].store_id, receiptId: receipts[0].id,
                bags: load.bagCount, actorUserId
            });
        }
    }

    await recordAuditEvent(client, {
        actorUserId,
        action: 'CREATE_TRIP',
        targetDocumentId: tripDoc.id,
        targetEntity: 'trips',
        targetId: tripDoc.id,
        requestId,
        safeChangeSummary: { displayCode, status: finalStatus, totalWip: toFixed2(totalWip), ...(load ? { registeredLoad: load } : {}) }
    });

    return { id: tripDoc.id, documentId: tripDoc.id, displayCode, status: finalStatus };
}

// Both registration and later additions use the same posting engine. Never rewrite posted rows.
async function postTripCostLines(client, {
    tripDoc, displayCode, registeredDate, goods = [], expenses = [], bardanaItems = [],
    actorUserId, requestId, postingEventId, goodsOffset = 0, expenseOffset = 0
}) {
    const sys = await resolveSystemAccounts(client, ['WIP', 'AP']);
    let totalWip = D(0);
    const journalLines = [];

    for (let i = 0; i < goods.length; i += 1) {
        const g = goods[i];
        const unitRes = await client.query('SELECT id, name, kg_per_unit FROM public.units WHERE id = $1 AND active = TRUE', [g.unitId]);
        if (unitRes.rows.length === 0) throw new ValidationError(`Unit ${g.unitId} not found`);
        const unit = unitRes.rows[0];
        if (!unit.kg_per_unit || D(unit.kg_per_unit).lte(0)) throw new ValidationError('Unit must have a positive KG factor');
        const kgPerUnit = unit.kg_per_unit;
        let purchaseInput;
        try {
            purchaseInput = resolveTripPurchaseInput(g, kgPerUnit);
        } catch (error) {
            if (!(error instanceof RangeError)) throw error;
            throw new ValidationError(error.message);
        }
        const supplierName = g.supplierId ? await partyName(client, g.supplierId, 'Supplier') : 'Cash Purchase';

        const lineDoc = await createBusinessDocument(client, {
            kind: 'TRIP_PURCHASE_LINE',
            displayCode: `${displayCode}-G${goodsOffset + i + 1}`,
            createdBy: actorUserId
        });
        const lineEvt = await createPostingEvent(client, {
            documentId: lineDoc.id,
            eventKind: 'TRIP_PURCHASE_LINE',
            effectiveDate: registeredDate,
            actorUserId,
            eventKey: `trip:goods:${lineDoc.id}`
        });

        const lineRes = await client.query(
            `INSERT INTO public.trip_purchase_lines
                (document_id, trip_id, line_number, supplier_party_id, supplier_name_snapshot, commodity, variety, unit_id, unit_label_snapshot, entry_qty, kg_per_unit, entry_rate, supplier_bill_ref, input_weight_kg, lot_number)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
             RETURNING weight_kg, purchase_amount`,
            [
                lineDoc.id,
                tripDoc.id,
                goodsOffset + i + 1,
                g.supplierId || null,
                supplierName,
                g.commodity,
                g.variety || '',
                unit.id,
                unit.name,
                purchaseInput.entryQty,
                kgPerUnit,
                purchaseInput.entryRate,
                g.supplierBillRef || '',
                purchaseInput.inputWeightKg,
                g.lotNumber || null
            ]
        );

        const purchaseAmt = D(lineRes.rows[0].purchase_amount);
        const weightKg = lineRes.rows[0].weight_kg;
        if (purchaseInput.inputWeightKg !== null && (
            !purchaseAmt.eq(purchaseInput.expectedAmount) || !D(weightKg).eq(purchaseInput.inputWeightKg)
        )) throw new Error('Purchase weight/amount parity failed; transaction must roll back');

        const initialPaid = D(g.paidAmount ?? (g.supplierId ? 0 : purchaseAmt));
        if (initialPaid.lt(0) || initialPaid.gt(purchaseAmt) || (!g.supplierId && !initialPaid.eq(purchaseAmt))) throw new ValidationError('Invalid supplier payment amount');
        if (purchaseAmt.gt(0)) {
            totalWip = add(totalWip, purchaseAmt);
            const obRes = await client.query(
                `INSERT INTO public.obligations (source_document_id, origin_event_id, party_id, trip_id, direction, obligation_kind, original_amount)
                 VALUES ($1, $2, $3, $4, 'AP', 'SUPPLIER_PURCHASE', $5)
                 RETURNING id`,
                [lineDoc.id, lineEvt.id, g.supplierId || null, tripDoc.id, toFixed2(purchaseAmt)]
            );
            journalLines.push(
                { chartAccountId: sys.get('WIP').id, debit: toFixed2(purchaseAmt), credit: '0.00', tripId: tripDoc.id, description: `${g.commodity} — ${displayCode}` },
                { chartAccountId: sys.get('AP').id, debit: '0.00', credit: toFixed2(purchaseAmt), partyId: g.supplierId || null, obligationId: obRes.rows[0].id, tripId: tripDoc.id, description: `${g.commodity} — ${displayCode}` }
            );

            if (!g.supplierId) {
                if (!g.cashBankAccountId) throw new ValidationError('Anonymous cash purchase requires cashBankAccountId');
                await postSettlement(client, {
                    partyId: null,
                    direction: 'PAYMENT',
                    scope: { type: 'TRIP', tripId: tripDoc.id },
                    mode: 'MANUAL',
                    amount: toFixed2(purchaseAmt),
                    allocations: [{ obligationId: obRes.rows[0].id, amount: toFixed2(purchaseAmt) }],
                    effectiveDate: registeredDate,
                    cashBankAccountId: g.cashBankAccountId,
                    narration: `Immediate cash purchase ${displayCode}`,
                    actorUserId,
                    requestId
                });
            } else if (D(g.paidAmount || 0).gt(0)) {
                await postSettlement(client, {
                    partyId: g.supplierId,
                    direction: 'PAYMENT',
                    scope: { type: 'TRIP', tripId: tripDoc.id },
                    mode: 'MANUAL',
                    amount: toFixed2(g.paidAmount),
                    allocations: [{ obligationId: obRes.rows[0].id, amount: toFixed2(g.paidAmount) }],
                    effectiveDate: registeredDate,
                    cashBankAccountId: g.cashBankAccountId,
                    narration: `Initial payment ${displayCode}`,
                    actorUserId,
                    requestId
                });
            }
        }

        let brokerageInput;
        try {
            brokerageInput = resolveTripBrokerageInput(g, weightKg);
        } catch (error) {
            if (!(error instanceof RangeError)) throw error;
            throw new ValidationError(error.message);
        }
        if (brokerageInput) {
            const brokerName = await partyName(client, g.brokerId, 'Broker');
            const brkDoc = await createBusinessDocument(client, {
                kind: 'TRIP_BROKERAGE',
                displayCode: `${displayCode}-B${goodsOffset + i + 1}`,
                createdBy: actorUserId
            });
            const brkEvt = await createPostingEvent(client, {
                documentId: brkDoc.id,
                eventKind: 'TRIP_BROKERAGE',
                effectiveDate: registeredDate,
                actorUserId,
                eventKey: `trip:broker:${brkDoc.id}`
            });
            const brkRes = await client.query(
                `INSERT INTO public.trip_brokerage (document_id, purchase_line_id, broker_party_id, broker_name_snapshot, rate_per_kg, weight_kg, manual_amount)
                 VALUES ($1, $2, $3, $4, $5, $6, $7)
                 RETURNING amount`,
                [brkDoc.id, lineDoc.id, g.brokerId, brokerName, brokerageInput.ratePerKg, weightKg, brokerageInput.manualAmount]
            );
            const brkAmt = D(brkRes.rows[0].amount);
            if (!brkAmt.eq(brokerageInput.expectedAmount)) throw new Error('Brokerage amount parity failed; transaction must roll back');
            totalWip = add(totalWip, brkAmt);
            const brkOb = await client.query(
                `INSERT INTO public.obligations (source_document_id, origin_event_id, party_id, trip_id, direction, obligation_kind, original_amount)
                 VALUES ($1, $2, $3, $4, 'AP', 'BROKERAGE', $5)
                 RETURNING id`,
                [brkDoc.id, brkEvt.id, g.brokerId, tripDoc.id, toFixed2(brkAmt)]
            );
            journalLines.push(
                { chartAccountId: sys.get('WIP').id, debit: toFixed2(brkAmt), credit: '0.00', tripId: tripDoc.id, description: `Brokerage — ${displayCode}` },
                { chartAccountId: sys.get('AP').id, debit: '0.00', credit: toFixed2(brkAmt), partyId: g.brokerId, obligationId: brkOb.rows[0].id, tripId: tripDoc.id, description: `Brokerage — ${displayCode}` }
            );
            const brokerPaid = D(g.brokerPaidAmount || 0);
            if (brokerPaid.lt(0) || brokerPaid.gt(brkAmt)) throw new ValidationError('Invalid broker payment amount');
            if (brokerPaid.gt(0)) await postSettlement(client, {
                partyId: g.brokerId, direction: 'PAYMENT', scope: { type: 'TRIP', tripId: tripDoc.id }, mode: 'MANUAL',
                amount: toFixed2(brokerPaid), allocations: [{ obligationId: brkOb.rows[0].id, amount: toFixed2(brokerPaid) }],
                effectiveDate: registeredDate, cashBankAccountId: g.brokerCashBankAccountId,
                narration: `Initial brokerage payment ${displayCode}`, actorUserId, requestId
            });
        } else if (!D(g.brokerPaidAmount || 0).eq(0)) throw new ValidationError('Broker payment requires brokerage');
    }

    for (let i = 0; i < expenses.length; i += 1) {
        const ex = expenses[i];
        const exAmt = round2(ex.amount);
        if (exAmt.lte(0)) throw new ValidationError('Trip expense amount must be positive');
        const expensePaid = D(ex.paidAmount ?? (ex.partyId ? 0 : exAmt));
        if (expensePaid.lt(0) || expensePaid.gt(exAmt) || (!ex.partyId && !expensePaid.eq(exAmt))) throw new ValidationError('Invalid trip expense payment');
        const expenseParty = ex.partyId ? await partyName(client, ex.partyId, ex.ledgerRole) : 'Cash Expense';

        const exDoc = await createBusinessDocument(client, {
            kind: 'TRIP_EXPENSE',
            displayCode: `${displayCode}-E${expenseOffset + i + 1}`,
            createdBy: actorUserId
        });
        const exEvt = await createPostingEvent(client, {
            documentId: exDoc.id,
            eventKind: 'TRIP_EXPENSE',
            effectiveDate: registeredDate,
            actorUserId,
            eventKey: `trip:exp:${exDoc.id}`
        });
        await client.query(
            `INSERT INTO public.trip_expenses (document_id, trip_id, expense_type, ledger_role, party_id, party_name_snapshot, details, amount)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [exDoc.id, tripDoc.id, ex.expenseType, ex.ledgerRole, ex.partyId || null, expenseParty, ex.details || '', toFixed2(exAmt)]
        );
        const exOb = await client.query(
            `INSERT INTO public.obligations (source_document_id, origin_event_id, party_id, trip_id, direction, obligation_kind, original_amount)
             VALUES ($1, $2, $3, $4, 'AP', 'TRIP_EXPENSE', $5)
             RETURNING id`,
            [exDoc.id, exEvt.id, ex.partyId || null, tripDoc.id, toFixed2(exAmt)]
        );
        journalLines.push(
            { chartAccountId: sys.get('WIP').id, debit: toFixed2(exAmt), credit: '0.00', tripId: tripDoc.id, description: `${ex.expenseType} — ${displayCode}` },
            { chartAccountId: sys.get('AP').id, debit: '0.00', credit: toFixed2(exAmt), partyId: ex.partyId || null, obligationId: exOb.rows[0].id, tripId: tripDoc.id, description: `${ex.expenseType} — ${displayCode}` }
        );
        if (expensePaid.gt(0)) {
            await postSettlement(client, {
                partyId: ex.partyId || null,
                direction: 'PAYMENT',
                scope: { type: 'TRIP', tripId: tripDoc.id },
                mode: 'MANUAL',
                amount: toFixed2(expensePaid),
                allocations: [{ obligationId: exOb.rows[0].id, amount: toFixed2(expensePaid) }],
                effectiveDate: registeredDate,
                cashBankAccountId: ex.cashBankAccountId,
                narration: `Cash expense ${displayCode}`,
                actorUserId,
                requestId
            });
        }
    }

    if (journalLines.length >= 2) {
        await postJournalEntry(client, {
            postingEventId,
            entryKind: 'TRIP_WIP',
            lines: journalLines
        });
    }

    for (const b of bardanaItems) {
        if (b.usedQty + b.returnQty > b.quantity) throw new ValidationError('Bardana reconciliation exceeds issued quantity');
        const issue = await issueToTrip(client, { tripId: tripDoc.id, itemId: b.itemId, effectiveDate: registeredDate, quantity: b.quantity, actorUserId, requestId });
        if (b.usedQty || b.returnQty) await reconcileTripIssue(client, { issueId: issue.documentId, effectiveDate: registeredDate, usedQty: b.usedQty, returnQty: b.returnQty, actorUserId, requestId });
    }

    return totalWip;
}

export async function appendSaafiBikri(
    client,
    { tripId, effectiveDate, netAmount, soldKg = null, rdPartyId, confirmArrival = false, actorUserId, requestId }
) {
    const tRes = await client.query('SELECT * FROM public.trips WHERE document_id = $1 FOR UPDATE', [tripId]);
    if (tRes.rows.length === 0) throw new NotFoundError('Trip not found');
    const trip = tRes.rows[0];
    if (trip.status === 'Closed') throw new ValidationError('Cannot add Saafi Bikri to a Closed trip');
    const allocations = trip.rd_allocations || [];
    const selectedRd = rdPartyId || trip.rd_party_id;
    if (!selectedRd) throw new ValidationError('Assign an RD party before posting Saafi Bikri');
    if (allocations.length && !allocations.some(a => a.rdPartyId === selectedRd)) throw new ValidationError('Select an allocated RD');
    if (!allocations.length && selectedRd !== trip.rd_party_id) throw new ValidationError('RD is not assigned to this trip');
    if (allocations.length) {
        if (soldKg == null || !/^\d{1,12}(?:\.\d{1,6})?$/.test(String(soldKg)) || D(soldKg).lte(0)) throw new ValidationError('Positive sold KG is required for allocated RDs');
        const used = await client.query('SELECT COALESCE(SUM(sold_kg),0) AS kg FROM public.rd_sale_updates WHERE trip_id=$1 AND rd_party_id=$2', [tripId, selectedRd]);
        const limit = allocations.find(a => a.rdPartyId === selectedRd).quantityKg;
        if (add(used.rows[0].kg, soldKg).gt(limit)) throw new ValidationError('Sold KG exceeds this RD allocation');
    }

    if (trip.status === 'Dispatched') {
        if (!confirmArrival) throw new ValidationError('Confirm trip arrival before posting Saafi Bikri');
        const arrEvt = await createPostingEvent(client, {
            documentId: tripId,
            eventKind: 'TRIP_ARRIVE',
            effectiveDate,
            actorUserId,
            eventKey: `trip:arrive:${tripId}`
        });
        await client.query(
            `INSERT INTO public.trip_events (trip_id, posting_event_id, event_type, from_status, to_status, actual_date, actual_at)
             VALUES ($1, $2, 'ARRIVE', 'Dispatched', 'Arrived', $3, now())`,
            [tripId, arrEvt.id, effectiveDate]
        );
        await client.query("UPDATE public.trips SET status = 'Arrived' WHERE document_id = $1", [tripId]);
    }

    const storeLinked = await client.query(`
        SELECT dl.dispatched_weight_kg FROM public.store_dispatch_trip_links link
        JOIN public.commodity_store_dispatch_lines dl ON dl.dispatch_id=link.dispatch_id
        WHERE link.trip_id=$1
    `, [tripId]);
    if (storeLinked.rows.length && soldKg !== null) {
        const previousSales = await client.query(
            'SELECT COALESCE(SUM(sold_kg),0) AS sold_kg FROM public.rd_sale_updates WHERE trip_id=$1', [tripId]
        );
        if (add(previousSales.rows[0].sold_kg, soldKg).gt(D(storeLinked.rows[0].dispatched_weight_kg))) {
            throw new ValidationError('Sold KG cannot exceed this truck dispatch weight');
        }
    }

    const rdRes = await client.query('SELECT name FROM public.parties WHERE id = $1', [selectedRd]);
    const cntRes = await client.query('SELECT COALESCE(MAX(sale_number), 0)::int AS max_num FROM public.rd_sale_updates WHERE trip_id = $1', [tripId]);
    const saleNumber = cntRes.rows[0].max_num + 1;

    const dRes = await client.query('SELECT display_code FROM public.business_documents WHERE id = $1', [tripId]);
    const sbCode = `${dRes.rows[0].display_code}-S${saleNumber}`;

    const sbDoc = await createBusinessDocument(client, {
        kind: 'SAAFI_BIKRI',
        displayCode: sbCode,
        createdBy: actorUserId
    });
    const sbEvt = await createPostingEvent(client, {
        documentId: sbDoc.id,
        eventKind: 'SAAFI_BIKRI',
        effectiveDate,
        actorUserId,
        eventKey: `trip:sb:${sbDoc.id}`
    });

    const amt = toFixed2(netAmount);
    await client.query(
        `INSERT INTO public.rd_sale_updates (document_id, trip_id, rd_party_id, rd_name_snapshot, sale_number, sold_kg, net_amount)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [sbDoc.id, tripId, selectedRd, rdRes.rows[0].name, saleNumber, soldKg, amt]
    );

    const obRes = await client.query(
        `INSERT INTO public.obligations (source_document_id, origin_event_id, party_id, trip_id, direction, obligation_kind, original_amount)
         VALUES ($1, $2, $3, $4, 'AR', 'SAAFI_BIKRI', $5)
         RETURNING id`,
        [sbDoc.id, sbEvt.id, selectedRd, tripId, amt]
    );

    const sys = await resolveSystemAccounts(client, ['AR', 'DEFER']);
    await postJournalEntry(client, {
        postingEventId: sbEvt.id,
        entryKind: 'SAAFI_BIKRI',
        lines: [
            { chartAccountId: sys.get('AR').id, debit: amt, credit: '0.00', partyId: selectedRd, obligationId: obRes.rows[0].id, tripId, description: `Saafi Bikri ${sbCode}` },
            { chartAccountId: sys.get('DEFER').id, debit: '0.00', credit: amt, tripId, description: `Deferred Saafi Bikri ${sbCode}` }
        ]
    });

    return { documentId: sbDoc.id, displayCode: sbCode, obligationId: obRes.rows[0].id, netAmount: amt };
}

export async function closeTrip(client, { tripId, effectiveDate, actorUserId, requestId }) {
    const tRes = await client.query('SELECT * FROM public.trips WHERE document_id = $1 FOR UPDATE', [tripId]);
    if (tRes.rows.length === 0) throw new NotFoundError('Trip not found');
    const trip = tRes.rows[0];
    if (trip.status === 'Closed') throw new ConflictError('ALREADY_CLOSED', 'Trip is already closed');
    if (trip.status !== 'Arrived') throw new ValidationError('Trip must be Arrived before closing');

    const salesRes = await client.query('SELECT COALESCE(SUM(net_amount), 0)::numeric(18,2) AS total_sales, COUNT(*)::int AS cnt FROM public.rd_sale_updates WHERE trip_id = $1', [tripId]);
    if (salesRes.rows[0].cnt === 0) throw new ValidationError('At least one Saafi Bikri update is required before closing');

    const bardanaRes = await client.query(
        `SELECT
            COALESCE((SELECT SUM(issued_qty) FROM public.trip_stock_issues WHERE trip_id = $1), 0)::bigint AS issued,
            COALESCE((SELECT SUM(r.used_qty + r.returned_qty) FROM public.trip_stock_reconciliations r JOIN public.trip_stock_issues i ON i.document_id = r.issue_id WHERE i.trip_id = $1), 0)::bigint AS reconciled`,
        [tripId]
    );
    if (Number(bardanaRes.rows[0].issued) > Number(bardanaRes.rows[0].reconciled)) {
        throw new ValidationError('Reconcile all pending Bardana before closing trip');
    }

    const laterAdditions = await client.query(`SELECT 1 FROM public.posting_events
        WHERE document_id = $1 AND event_kind = 'TRIP_COST_ADDITION' AND effective_date > $2::date LIMIT 1`, [tripId, effectiveDate]);
    if (laterAdditions.rows.length) throw new ValidationError('Closure date cannot precede added trip costs');

    const wipRes = await client.query(
        `SELECT COALESCE(SUM(l.debit - l.credit), 0)::numeric(18,2) AS wip_bal
         FROM public.journal_lines l
         JOIN public.chart_accounts a ON a.id = l.chart_account_id AND a.system_key = 'WIP'
         JOIN public.journal_entries j ON j.id = l.journal_entry_id AND j.sealed = TRUE
         WHERE l.trip_id = $1`,
        [tripId]
    );

    const totalRevenue = toFixed2(salesRes.rows[0].total_sales);
    const totalCost = toFixed2(wipRes.rows[0].wip_bal);

    const closeEvt = await createPostingEvent(client, {
        documentId: tripId,
        eventKind: 'TRIP_CLOSE',
        effectiveDate,
        actorUserId,
        eventKey: `trip:close:${tripId}`
    });
    await client.query(
        `INSERT INTO public.trip_events (trip_id, posting_event_id, event_type, from_status, to_status, actual_date, actual_at)
         VALUES ($1, $2, 'CLOSE', 'Arrived', 'Closed', $3, now())`,
        [tripId, closeEvt.id, effectiveDate]
    );
    await client.query("UPDATE public.trips SET status = 'Closed', version = version + 1 WHERE document_id = $1", [tripId]);

    const sys = await resolveSystemAccounts(client, ['DEFER', 'TRREV', 'TRCOGS', 'WIP']);
    const lines = [
        { chartAccountId: sys.get('DEFER').id, debit: totalRevenue, credit: '0.00', tripId, description: 'Recognize Saafi Bikri revenue' },
        { chartAccountId: sys.get('TRREV').id, debit: '0.00', credit: totalRevenue, tripId, description: 'Recognize Saafi Bikri revenue' }
    ];
    if (D(totalCost).gt(0)) {
        lines.push(
            { chartAccountId: sys.get('TRCOGS').id, debit: totalCost, credit: '0.00', tripId, description: 'Recognize trip cost of sales' },
            { chartAccountId: sys.get('WIP').id, debit: '0.00', credit: totalCost, tripId, description: 'Recognize trip cost of sales' }
        );
    }

    await postJournalEntry(client, { postingEventId: closeEvt.id, entryKind: 'TRIP_CLOSE', lines });

    await recordAuditEvent(client, {
        actorUserId,
        action: 'CLOSE_TRIP',
        targetDocumentId: tripId,
        targetEntity: 'trips',
        targetId: tripId,
        requestId,
        safeChangeSummary: { totalRevenue, totalCost }
    });

    return { tripId, status: 'Closed', totalRevenue, totalCost };
}

export async function updateTrip(
    client,
    { tripId, truckRegistration, originCity, destinationCity, driver, driverPhone, notes, rdPartyId, rdAllocations, tripLoad, version, additions, actorUserId, requestId }
) {
    const tRes = await client.query('SELECT * FROM public.trips WHERE document_id = $1 FOR UPDATE', [tripId]);
    if (tRes.rows.length === 0) throw new NotFoundError('Trip not found');
    const trip = tRes.rows[0];
    if (trip.status === 'Closed') throw new ValidationError('Closed trip cannot be edited');
    if (version !== undefined && String(trip.version) !== String(version)) {
        throw new ConflictError('VERSION_CONFLICT', 'Trip was modified by another request');
    }

    const linkedDispatch = await client.query('SELECT dispatch_id FROM public.store_dispatch_trip_links WHERE trip_id=$1', [tripId]);
    if (linkedDispatch.rows.length) {
        if (truckRegistration !== undefined && truckRegistration !== trip.truck_registration ||
            originCity !== undefined && originCity !== trip.origin_city ||
            destinationCity !== undefined && destinationCity !== trip.destination_city ||
            driver !== undefined && driver !== trip.driver ||
            driverPhone !== undefined && driverPhone !== trip.driver_phone) {
            throw new ValidationError('Linked store truck details are immutable; edit RD, notes or add trip expenses instead');
        }
        if (additions?.goods?.length) {
            throw new ValidationError('Do not create another supplier purchase on a store-dispatch Trip');
        }
    }

    if (rdPartyId !== undefined && rdPartyId !== trip.rd_party_id) {
        const sales = await client.query('SELECT 1 FROM public.rd_sale_updates WHERE trip_id = $1 LIMIT 1', [tripId]);
        if (sales.rows.length) throw new ValidationError('RD cannot be changed after Saafi Bikri has been posted');
        if (rdPartyId) await partyName(client, rdPartyId, 'Receiver');
    }
    const load = await resolveTripLoad(client, tripLoad);
    if (rdAllocations !== undefined) {
        const previous = trip.rd_allocations || [];
        const normalized = await validateRdAllocations(client, rdAllocations, load || trip.dispatch_load || trip.registered_load);
        const sales = await client.query('SELECT 1 FROM public.rd_sale_updates WHERE trip_id=$1 LIMIT 1', [tripId]);
        if (sales.rows.length && JSON.stringify(previous) !== JSON.stringify(normalized)) {
            throw new ValidationError('RD allocations cannot change after Saafi Bikri has been posted');
        }
        await client.query('UPDATE public.trips SET rd_allocations=$2::jsonb WHERE document_id=$1', [tripId, JSON.stringify(normalized)]);
        if (normalized.length) await client.query('UPDATE public.trips SET rd_party_id=$2 WHERE document_id=$1', [tripId, normalized[0].rdPartyId]);
    }
    if (load && !['Open', 'At Store'].includes(trip.status)) throw new ValidationError('Registered load can only be edited before dispatch');
    if (load && trip.rd_allocations?.length && rdAllocations === undefined) await validateRdAllocations(client, trip.rd_allocations, load);
    if (load) await client.query('UPDATE public.trips SET registered_load=$2::jsonb WHERE document_id=$1', [tripId, JSON.stringify(load)]);
    if (additions) {
        const { effectiveDate, goods = [], expenses = [], bardanaItems = [] } = additions;
        if (goods.length || expenses.length || bardanaItems.length) {
            const registration = trip.registered_date instanceof Date ? trip.registered_date.toISOString().slice(0, 10) : String(trip.registered_date).slice(0, 10);
            const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
            if (effectiveDate < registration || effectiveDate > today) throw new ValidationError('New cost date must be between trip registration and today');
            const offsets = await client.query(`SELECT d.display_code,
                (SELECT COALESCE(MAX(line_number), 0)::int FROM public.trip_purchase_lines WHERE trip_id = d.id) AS goods_offset,
                (SELECT COUNT(*)::int FROM public.trip_expenses WHERE trip_id = d.id) AS expense_offset
                FROM public.business_documents d WHERE d.id = $1`, [tripId]);
            const row = offsets.rows[0];
            if (!row) throw new NotFoundError('Trip document not found');
            const event = await createPostingEvent(client, {
                documentId: tripId, eventKind: 'TRIP_COST_ADDITION', effectiveDate, actorUserId,
                eventKey: `trip:additions:${tripId}:${trip.version}`
            });
            await postTripCostLines(client, {
                tripDoc: { id: tripId }, displayCode: row.display_code, registeredDate: effectiveDate,
                goods, expenses, bardanaItems, actorUserId, requestId, postingEventId: event.id,
                goodsOffset: Number(row.goods_offset), expenseOffset: Number(row.expense_offset)
            });
            if (trip.status === 'At Store' && goods.length) {
                await recordStoreReceiptsForTrip(client, { tripId, actorUserId });
            }
        }
    }
    const res = await client.query(
        `UPDATE public.trips
         SET truck_registration = COALESCE($2, truck_registration),
             origin_city = COALESCE($3, origin_city),
             destination_city = COALESCE($4, destination_city),
             driver = COALESCE($5, driver),
             notes = COALESCE($6, notes),
             rd_party_id = CASE WHEN $8::boolean THEN $7::uuid ELSE rd_party_id END,
             driver_phone = COALESCE($9, driver_phone),
             version = version + 1
         WHERE document_id = $1
         RETURNING *`,
        [tripId, truckRegistration ?? null, originCity ?? null, destinationCity ?? null, driver ?? null, notes ?? null, rdPartyId ?? null, rdPartyId !== undefined, driverPhone ?? null]
    );
    await recordAuditEvent(client, { actorUserId, action: 'UPDATE_TRIP', targetDocumentId: tripId, targetEntity: 'trips', targetId: tripId, requestId, safeChangeSummary: { ...(additions ? { effectiveDate: additions.effectiveDate, newGoods: additions.goods?.length || 0, newExpenses: additions.expenses?.length || 0, newBardanaIssues: additions.bardanaItems?.length || 0 } : {}), ...(load ? { registeredLoad: load } : {}) } });
    const row = res.rows[0];
    return { ...row, id: row.document_id, documentId: row.document_id };
}

export async function dispatchTrip(client, { tripId, effectiveDate, dispatchTime, tripLoad, rdPartyId, actorUserId, requestId }) {
    const tRes = await client.query('SELECT status, registered_date, rd_party_id, rd_allocations FROM public.trips WHERE document_id = $1 FOR UPDATE', [tripId]);
    if (tRes.rows.length === 0) throw new NotFoundError('Trip not found');
    const registration = tRes.rows[0].registered_date;
    const registeredDate = registration instanceof Date ? registration.toISOString().slice(0, 10) : String(registration).slice(0, 10);
    if (effectiveDate < registeredDate) throw new ValidationError('Departure cannot precede registration');
    const fromStatus = tRes.rows[0].status;
    if (!['Open', 'At Store'].includes(fromStatus)) throw new ValidationError(`Cannot dispatch trip from status ${fromStatus}`);
    // An At Store receipt is stock, not a single vehicle departure. The old
    // Start Trip endpoint must not mark the entire lot as dispatched while
    // independent truck dispatches still have stock to allocate.
    if (fromStatus === 'At Store') {
        const receipt = await client.query('SELECT 1 FROM public.commodity_store_receipts WHERE source_trip_id = $1 LIMIT 1', [tripId]);
        if (receipt.rows.length) throw new ValidationError('Use Store Management to dispatch this stored purchase truck by truck');
    }

    const load = await resolveTripLoad(client, tripLoad);
    if (tRes.rows[0].rd_allocations?.length) {
        if (rdPartyId !== undefined && rdPartyId !== tRes.rows[0].rd_party_id) throw new ValidationError('Edit RD allocations in Trip Information');
        await validateRdAllocations(client, tRes.rows[0].rd_allocations, load);
    }
    if (rdPartyId !== undefined && rdPartyId !== tRes.rows[0].rd_party_id) {
        const sales = await client.query('SELECT 1 FROM public.rd_sale_updates WHERE trip_id=$1 LIMIT 1', [tripId]);
        if (sales.rows.length) throw new ValidationError('RD cannot be changed after Saafi Bikri has been posted');
        if (rdPartyId) await partyName(client, rdPartyId, 'Receiver');
        await client.query('UPDATE public.trips SET rd_party_id=$2 WHERE document_id=$1', [tripId, rdPartyId]);
    }
    if (load) await client.query('UPDATE public.trips SET dispatch_load=$2::jsonb WHERE document_id=$1', [tripId, JSON.stringify(load)]);

    const evt = await createPostingEvent(client, { documentId: tripId, eventKind: 'TRIP_DISPATCH', effectiveDate, actorUserId, eventKey: `trip:dispatch:${tripId}` });
    await client.query(
        `INSERT INTO public.trip_events (trip_id, posting_event_id, event_type, from_status, to_status, actual_date, actual_at)
         VALUES ($1, $2, 'DISPATCH', $3, 'Dispatched', $4, COALESCE($5::timestamptz, now()))`,
        [tripId, evt.id, fromStatus, effectiveDate, dispatchTime ? `${effectiveDate}T${dispatchTime}:00+05:00` : null]
    );
    await client.query("UPDATE public.trips SET status = 'Dispatched', version = version + 1 WHERE document_id = $1", [tripId]);
    await recordAuditEvent(client, { actorUserId, action: 'DISPATCH_TRIP', targetDocumentId: tripId, targetEntity: 'trips', targetId: tripId, requestId, safeChangeSummary: { ...(load ? { dispatchLoad: load } : {}), ...(rdPartyId !== undefined ? { rdPartyId } : {}) } });
    return { tripId, status: 'Dispatched' };
}

export async function arriveTrip(client, { tripId, effectiveDate, actorUserId, requestId }) {
    const tRes = await client.query('SELECT status FROM public.trips WHERE document_id = $1 FOR UPDATE', [tripId]);
    if (tRes.rows.length === 0) throw new NotFoundError('Trip not found');
    if (tRes.rows[0].status !== 'Dispatched') throw new ValidationError('Trip must be Dispatched before arrival');

    const evt = await createPostingEvent(client, { documentId: tripId, eventKind: 'TRIP_ARRIVE', effectiveDate, actorUserId, eventKey: `trip:arrive:${tripId}` });
    await client.query(
        `INSERT INTO public.trip_events (trip_id, posting_event_id, event_type, from_status, to_status, actual_date, actual_at)
         VALUES ($1, $2, 'ARRIVE', 'Dispatched', 'Arrived', $3, now())`,
        [tripId, evt.id, effectiveDate]
    );
    await client.query("UPDATE public.trips SET status = 'Arrived', version = version + 1 WHERE document_id = $1", [tripId]);
    await recordAuditEvent(client, { actorUserId, action: 'ARRIVE_TRIP', targetDocumentId: tripId, targetEntity: 'trips', targetId: tripId, requestId });
    return { tripId, status: 'Arrived' };
}

export async function voidSaafiBikri(client, { tripId, effectiveDate, reason, cashBankAccountId = null, actorUserId, requestId }) {
    if (!String(reason || '').trim()) throw new ValidationError('Void reason is required');
    const tRes = await client.query('SELECT status, rd_party_id FROM public.trips WHERE document_id = $1 FOR UPDATE', [tripId]);
    if (tRes.rows.length === 0) throw new NotFoundError('Trip not found');
    if (tRes.rows[0].status !== 'Closed') throw new ValidationError('Only Closed trips can void Saafi Bikri');

    const distinctRds = await client.query('SELECT COUNT(DISTINCT rd_party_id)::int AS count FROM public.rd_sale_updates WHERE trip_id=$1', [tripId]);
    if (distinctRds.rows[0].count > 1) throw new ValidationError('Multi-RD trip void requires separate party refunds and is unavailable');
    const dup = await client.query('SELECT document_id FROM public.sale_voids WHERE trip_id = $1 LIMIT 1', [tripId]);
    if (dup.rows.length > 0) throw new ConflictError('ALREADY_VOIDED', 'Trip Saafi Bikri already voided');

    if (!isValidIsoDate(effectiveDate) || effectiveDate > todayKarachi()) {
        throw new ValidationError('Select a valid void effective date');
    }
    const close = await client.query(`SELECT effective_date::text AS date FROM public.posting_events
        WHERE document_id=$1 AND event_kind='TRIP_CLOSE'`, [tripId]);
    if (close.rows.length !== 1 || effectiveDate < close.rows[0].date) {
        throw new ValidationError('Void date cannot precede trip closure');
    }

    // Match POS void and settlement lock order: cash account, then sorted obligations.
    let refundAccount = null;
    if (cashBankAccountId) {
        const cb = await client.query('SELECT id, chart_account_id, active FROM public.cash_bank_accounts WHERE id=$1 FOR UPDATE', [cashBankAccountId]);
        refundAccount = cb.rows[0];
        if (!refundAccount || !refundAccount.active) throw new ValidationError('Select an active refund cash/bank account');
    }
    const saleKeys = await client.query(`SELECT s.document_id AS sale_id, s.net_amount, s.rd_party_id, o.id AS obligation_id
        FROM public.rd_sale_updates s LEFT JOIN public.obligations o
          ON o.source_document_id=s.document_id AND o.trip_id=s.trip_id AND o.obligation_kind='SAAFI_BIKRI' AND o.direction='AR'
        WHERE s.trip_id=$1 ORDER BY s.sale_number`, [tripId]);
    if (!saleKeys.rows.length || saleKeys.rows.some(s => !s.obligation_id || s.rd_party_id !== tRes.rows[0].rd_party_id)) {
        throw new ConflictError('VOID_OBLIGATION_MISSING', 'Trip sale obligations need reconciliation');
    }
    const ids = saleKeys.rows.map(s => s.obligation_id).sort();
    for (const id of ids) {
        await client.query(`SELECT pg_advisory_xact_lock(hashtext('obligation:' || $1))`, [id]);
    }
    // Re-read after locking. Existing receipt allocations are immutable; SALE_REFUND
    // links them without reopening AR. Only the unpaid portion is cancelled by credits.
    const obRes = await client.query(`SELECT o.id, o.party_id, o.original_amount, e.effective_date::text AS date,
        COALESCE((SELECT SUM(CASE WHEN a.allocation_kind='SETTLEMENT' THEN a.amount WHEN a.allocation_kind='REVERSAL' THEN -a.amount ELSE 0 END)
            FROM public.voucher_allocations a WHERE a.obligation_id=o.id),0)::numeric(18,2) AS settled,
        COALESCE((SELECT SUM(CASE WHEN c.reversal_of_credit_id IS NULL THEN c.amount ELSE -c.amount END)
            FROM public.obligation_credits c WHERE c.obligation_id=o.id),0)::numeric(18,2) AS credits
        FROM public.obligations o JOIN public.posting_events e ON e.id=o.origin_event_id
        WHERE o.id=ANY($1::uuid[]) ORDER BY o.id`, [ids]);
    const saleByOb = new Map(saleKeys.rows.map(s => [s.obligation_id, s]));
    if (obRes.rows.length !== ids.length) throw new ConflictError('VOID_OBLIGATION_MISSING', 'Trip sale obligations need reconciliation');
    const originalNet = saleKeys.rows.reduce((sum, s) => add(sum, s.net_amount), D(0));
    if (originalNet.lte(0)) throw new ValidationError('Trip has no positive Saafi Bikri to void');
    let cancelledDue = D(0);
    let actualRefund = D(0);
    const dueByOb = new Map();
    for (const ob of obRes.rows) {
        const due = sub(sub(ob.original_amount, ob.settled), ob.credits);
        if (!D(ob.original_amount).eq(saleByOb.get(ob.id).net_amount) || ob.party_id !== tRes.rows[0].rd_party_id ||
            !D(ob.credits).eq(0) || D(ob.settled).lt(0) || due.lt(0)) {
            throw new ConflictError('VOID_BALANCE_INVALID', 'Trip sale balance needs reconciliation');
        }
        if (ob.date > effectiveDate) throw new ValidationError('Void date cannot precede a sale date');
        dueByOb.set(ob.id, due);
        cancelledDue = add(cancelledDue, due);
        actualRefund = add(actualRefund, ob.settled);
    }
    const laterSettlement = await client.query(`SELECT 1 FROM public.voucher_allocations a
        JOIN public.posting_events e ON e.document_id=a.voucher_id
        WHERE a.obligation_id=ANY($1::uuid[]) AND a.allocation_kind IN ('SETTLEMENT','REVERSAL')
          AND e.effective_date>$2::date LIMIT 1`, [ids, effectiveDate]);
    if (laterSettlement.rows.length) throw new ValidationError('Void date cannot precede a receipt or reversal date');
    const receipts = await client.query(`SELECT a.id, a.obligation_id, a.amount, e.effective_date::text AS date
        FROM public.voucher_allocations a
        JOIN public.vouchers v ON v.document_id=a.voucher_id AND v.kind='RECEIPT'
        JOIN public.posting_events e ON e.document_id=v.document_id AND e.event_kind='VOUCHER_RECEIPT'
        WHERE a.obligation_id=ANY($1::uuid[]) AND a.allocation_kind='SETTLEMENT'
          AND NOT EXISTS (SELECT 1 FROM public.voucher_allocations r WHERE r.reversal_of_allocation_id=a.id)
          AND NOT EXISTS (SELECT 1 FROM public.voucher_allocations r WHERE r.refunded_receipt_allocation_id=a.id)
        ORDER BY e.posting_seq,a.allocation_number,a.id`, [ids]);
    const refundedByOb = new Map();
    for (const r of receipts.rows) {
        refundedByOb.set(r.obligation_id, add(refundedByOb.get(r.obligation_id) || 0, r.amount));
    }
    if (obRes.rows.some(ob => !D(refundedByOb.get(ob.id) || 0).eq(ob.settled)) ||
        !add(actualRefund, cancelledDue).eq(originalNet)) {
        throw new ConflictError('VOID_RECEIPT_MISMATCH', 'Receipt allocations do not reconcile to refund amount');
    }
    if (actualRefund.gt(0)) {
        if (!refundAccount) throw new ValidationError('Refund cash/bank account is required');
        if (D(await getCashBankBalance(client, refundAccount.chart_account_id, effectiveDate)).lt(actualRefund)) {
            throw new ValidationError('Insufficient refund account balance');
        }
    }

    const displayCode = await nextDocumentCode(client, 'VOID');
    const doc = await createBusinessDocument(client, { kind: 'SAAFI_BIKRI_VOID', displayCode, createdBy: actorUserId });
    const evt = await createPostingEvent(client, { documentId: doc.id, eventKind: 'SAAFI_BIKRI_VOID', effectiveDate, actorUserId, eventKey: `void:trip:${tripId}` });

    let refundVoucherId = null;
    if (actualRefund.gt(0)) {
        if (!cashBankAccountId) throw new ValidationError('cashBankAccountId is required when refunding collected cash');
        const vCode = await nextDocumentCode(client, 'VCH');
        const vDoc = await createBusinessDocument(client, { kind: 'VOUCHER_REFUND', displayCode: vCode, createdBy: actorUserId });
        refundVoucherId = vDoc.id;
        await client.query(
            `INSERT INTO public.vouchers (document_id, kind, cash_direction, party_id, cash_bank_account_id, amount, scope_trip_id, narration)
             VALUES ($1, 'REFUND', 'OUT', $2, $3, $4, $5, $6)`,
            [vDoc.id, tRes.rows[0].rd_party_id, cashBankAccountId, toFixed2(actualRefund), tripId, reason]
        );
        // Migration 011 requires sum(allocation.amount) == voucher.amount at commit.
        for (const [index, receipt] of receipts.rows.entries()) {
            await client.query(`INSERT INTO public.voucher_allocations
                (voucher_id, obligation_id, allocation_number, allocation_kind, amount, due_before, due_after, refunded_receipt_allocation_id)
                VALUES ($1,$2,$3,'SALE_REFUND',$4,$5,$5,$6)`,
                [vDoc.id, receipt.obligation_id, index + 1, receipt.amount, toFixed2(dueByOb.get(receipt.obligation_id)), receipt.id]);
        }
    }
    for (const ob of obRes.rows) {
        const due = dueByOb.get(ob.id);
        if (due.gt(0)) {
            await client.query('INSERT INTO public.obligation_credits (obligation_id, credit_event_id, amount, reason) VALUES ($1,$2,$3,$4)',
                [ob.id, evt.id, toFixed2(due), `Saafi Bikri void credit cancellation: ${reason}`]);
        }
    }

    await client.query(
        `INSERT INTO public.sale_voids (document_id, trip_id, original_net, actual_refund, cancelled_due, restored_cogs, physical_return_confirmed, reason, refund_voucher_id)
         VALUES ($1, $2, $3, $4, $5, 0, FALSE, $6, $7)`,
        [doc.id, tripId, toFixed2(originalNet), toFixed2(actualRefund), toFixed2(cancelledDue), reason, refundVoucherId]
    );

    const sys = await resolveSystemAccounts(client, ['TRREV', 'AR']);
    const lines = [{ chartAccountId: sys.get('TRREV').id, debit: toFixed2(originalNet), credit: '0.00', tripId, description: `Void Saafi Bikri ${displayCode}` }];
    for (const ob of obRes.rows) {
        const due = dueByOb.get(ob.id);
        if (due.gt(0)) lines.push({ chartAccountId: sys.get('AR').id, debit: '0.00', credit: toFixed2(due), partyId: ob.party_id, obligationId: ob.id, tripId, description: `Cancel RD AR ${displayCode}` });
    }
    if (actualRefund.gt(0)) {
        lines.push({ chartAccountId: refundAccount.chart_account_id, debit: '0.00', credit: toFixed2(actualRefund), description: `Refund RD ${displayCode}` });
    }
    await postJournalEntry(client, { postingEventId: evt.id, entryKind: 'SAAFI_BIKRI_VOID', lines });
    await recordAuditEvent(client, { actorUserId, action: 'VOID_SAAFI_BIKRI', targetDocumentId: doc.id, targetEntity: 'sale_voids', targetId: doc.id, requestId });

    return { documentId: doc.id, displayCode, originalNet: toFixed2(originalNet), actualRefund: toFixed2(actualRefund), cancelledDue: toFixed2(cancelledDue) };
}
