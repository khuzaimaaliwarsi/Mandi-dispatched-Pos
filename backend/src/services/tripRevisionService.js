import { D, sub, toFixed2, round2 } from '../utils/money.js';
import { NotFoundError, ValidationError } from '../utils/errors.js';
import { nextDocumentCode } from './sequenceService.js';
import { createBusinessDocument, createPostingEvent, recordAuditEvent } from './documentService.js';
import { postJournalEntry, resolveSystemAccounts } from './accountingService.js';
import { resolveTripPurchaseInput } from './tripPurchaseInput.mjs';
import { resolveTripBrokerageInput } from './tripBrokerageInput.mjs';
import { todayKarachi } from '../utils/dates.js';

async function getObligationBalance(client, obligationId) {
    const { rows } = await client.query(
        `SELECT
            o.original_amount,
            COALESCE((
                SELECT SUM(CASE WHEN va.allocation_kind = 'SETTLEMENT' THEN va.amount WHEN va.allocation_kind = 'REVERSAL' THEN -va.amount ELSE 0 END)
                FROM public.voucher_allocations va WHERE va.obligation_id = o.id
            ), 0)::numeric(18,2) AS paid,
            COALESCE((
                SELECT SUM(CASE WHEN c.reversal_of_credit_id IS NULL THEN c.amount ELSE -c.amount END)
                FROM public.obligation_credits c WHERE c.obligation_id = o.id
            ), 0)::numeric(18,2) AS credits
         FROM public.obligations o
         WHERE o.id = $1`,
        [obligationId]
    );
    const original = D(rows[0]?.original_amount || 0);
    const paid = D(rows[0]?.paid || 0);
    const credits = D(rows[0]?.credits || 0);
    const openDue = sub(sub(original, paid), credits);
    return { original, paid, credits, openDue };
}

/**
 * Pure append-only double-entry adjustment (ZERO UPDATE/DELETE on financial tables):
 * - Increase (delta > 0): new ADJ obligation (AP) for +delta, Dr WIP / Cr AP.
 * - Decrease (delta < 0):
 *     * Up to openDue: INSERT obligation_credits row on the original bill (Dr AP / Cr WIP).
 *     * Any excess beyond openDue (overpayment): new ADV/SUPPLIER_REFUND obligation (AR) (Dr AR / Cr WIP).
 */
async function postAppendOnlyDelta({
    client,
    tripId,
    sourceDocumentId,
    obligationKind,
    oldAmount,
    newAmount,
    effDate,
    actorUserId,
    requestId,
    label,
    reason
}) {
    const oldAmt = round2(oldAmount);
    const newAmt = round2(newAmount);
    const delta = sub(newAmt, oldAmt);
    if (delta.eq(0)) return { delta: '0.00', creditAmount: '0.00', excessCredit: '0.00', docCode: null, refundCode: null };

    const accounts = await resolveSystemAccounts(client, ['WIP', 'AP', 'AR']);
    const wipId = accounts.get('WIP').id;
    const apId = accounts.get('AP').id;
    const arId = accounts.get('AR').id;

    const obRes = await client.query(
        `SELECT id, party_id, original_amount
         FROM public.obligations
         WHERE source_document_id = $1 AND obligation_kind = $2
         LIMIT 1`,
        [sourceDocumentId, obligationKind]
    );
    if (!obRes.rows.length) {
        throw new ValidationError(`Cannot revise ${label}: no party obligation found.`);
    }

    const ob = obRes.rows[0];
    const partyId = ob.party_id;
    const { openDue } = await getObligationBalance(client, ob.id);

    let docCode = null;
    let refundCode = null;
    let creditAmount = D(0);
    let excessCredit = D(0);

    if (delta.gt(0)) {
        // Bill increased: post a new payable obligation for the difference.
        docCode = await nextDocumentCode(client, 'ADJ');
        const adjDoc = await createBusinessDocument(client, {
            kind: obligationKind,
            displayCode: docCode,
            externalReference: reason || label,
            createdBy: actorUserId
        });
        const adjEvt = await createPostingEvent(client, {
            documentId: adjDoc.id,
            eventKind: 'TRIP_COST_REVISION',
            effectiveDate: effDate,
            actorUserId,
            eventKey: `trip:adj-inc:${adjDoc.id}`
        });
        const adjOb = await client.query(
            `INSERT INTO public.obligations
             (source_document_id, origin_event_id, party_id, trip_id, direction, obligation_kind, original_amount)
             VALUES ($1, $2, $3, $4, 'AP', $5, $6)
             RETURNING id`,
            [adjDoc.id, adjEvt.id, partyId, tripId, obligationKind, toFixed2(delta)]
        );
        await postJournalEntry(client, {
            postingEventId: adjEvt.id,
            entryKind: 'TRIP_COST_REVISION',
            lines: [
                { chartAccountId: wipId, tripId, debit: toFixed2(delta), credit: '0.00', description: `Trip edit adjustment (${label})` },
                { chartAccountId: apId, partyId, obligationId: adjOb.rows[0].id, debit: '0.00', credit: toFixed2(delta), description: `Trip edit adjustment (${label})` }
            ]
        });
        await recordAuditEvent(client, {
            actorUserId,
            action: 'TRIP_COST_INCREASE',
            targetDocumentId: adjDoc.id,
            targetEntity: 'obligations',
            targetId: adjOb.rows[0].id,
            requestId,
            safeChangeSummary: { code: docCode, tripId, partyId, delta: toFixed2(delta), sourceLabel: label }
        });
    } else {
        // Bill decreased: reduce open dues across the original obligation AND any prior ADJ-xxxxx obligations
        // (oldest first), and move ONLY the remaining true overpayment to AR Advance/Refund Receivable.
        let remaining = delta.abs();
        const openObsRes = await client.query(
            `SELECT o.id
             FROM public.obligations o
             JOIN public.posting_events e ON e.id = o.origin_event_id
             WHERE o.trip_id = $1
               AND o.party_id = $2
               AND o.obligation_kind = $3
               AND o.direction = 'AP'
             ORDER BY (o.id = $4) DESC, e.effective_date ASC, e.posting_seq ASC, o.id ASC`,
            [tripId, partyId, obligationKind, ob.id]
        );
        const targetObligationIds = openObsRes.rows.length
            ? openObsRes.rows.map((r) => r.id)
            : [ob.id];

        for (const targetObId of targetObligationIds) {
            if (remaining.lte(0)) break;
            const bal = await getObligationBalance(client, targetObId);
            if (bal.openDue.lte(0)) continue;
            const apply = remaining.lte(bal.openDue) ? remaining : bal.openDue;
            const crCode = await nextDocumentCode(client, 'ADJ');
            if (!docCode) docCode = crCode;
            const crDoc = await createBusinessDocument(client, {
                kind: obligationKind,
                displayCode: crCode,
                externalReference: reason || label,
                createdBy: actorUserId
            });
            const crEvt = await createPostingEvent(client, {
                documentId: crDoc.id,
                eventKind: 'TRIP_COST_REVISION',
                effectiveDate: effDate,
                actorUserId,
                eventKey: `trip:adj-dec:${crDoc.id}`
            });
            await client.query(
                `INSERT INTO public.obligation_credits
                 (obligation_id, credit_event_id, amount, reason)
                 VALUES ($1, $2, $3, $4)`,
                [targetObId, crEvt.id, toFixed2(apply), reason || `Trip edit adjustment (${label})`]
            );
            await postJournalEntry(client, {
                postingEventId: crEvt.id,
                entryKind: 'TRIP_COST_REVISION',
                lines: [
                    { chartAccountId: apId, partyId, obligationId: targetObId, debit: toFixed2(apply), credit: '0.00', description: `Trip edit credit (${label})` },
                    { chartAccountId: wipId, tripId, debit: '0.00', credit: toFixed2(apply), description: `Trip edit credit (${label})` }
                ]
            });
            await recordAuditEvent(client, {
                actorUserId,
                action: 'TRIP_COST_DECREASE',
                targetDocumentId: crDoc.id,
                targetEntity: 'obligation_credits',
                targetId: targetObId,
                requestId,
                safeChangeSummary: { code: crCode, tripId, partyId, credit: toFixed2(apply), sourceLabel: label }
            });
            creditAmount = creditAmount.plus(apply);
            remaining = sub(remaining, apply);
        }

        excessCredit = remaining;

        if (excessCredit.gt(0)) {
            refundCode = await nextDocumentCode(client, 'ADV');
            const advDoc = await createBusinessDocument(client, {
                kind: 'SUPPLIER_REFUND',
                displayCode: refundCode,
                externalReference: reason || label,
                createdBy: actorUserId
            });
            const advEvt = await createPostingEvent(client, {
                documentId: advDoc.id,
                eventKind: 'TRIP_EDIT_OVERPAYMENT_CREDIT',
                effectiveDate: effDate,
                actorUserId,
                eventKey: `trip:edit-credit:${advDoc.id}`
            });
            const advOb = await client.query(
                `INSERT INTO public.obligations
                 (source_document_id, origin_event_id, party_id, trip_id, direction, obligation_kind, original_amount)
                 VALUES ($1, $2, $3, $4, 'AR', 'SUPPLIER_REFUND', $5)
                 RETURNING id`,
                [advDoc.id, advEvt.id, partyId, tripId, toFixed2(excessCredit)]
            );
            await postJournalEntry(client, {
                postingEventId: advEvt.id,
                entryKind: 'TRIP_EDIT_OVERPAYMENT_CREDIT',
                lines: [
                    { chartAccountId: arId, partyId, obligationId: advOb.rows[0].id, debit: toFixed2(excessCredit), credit: '0.00', description: `Advance credit from trip edit (${label})` },
                    { chartAccountId: wipId, tripId, debit: '0.00', credit: toFixed2(excessCredit), description: `Advance credit from trip edit (${label})` }
                ]
            });
            await recordAuditEvent(client, {
                actorUserId,
                action: 'TRIP_EDIT_OVERPAYMENT_CREDIT',
                targetDocumentId: advDoc.id,
                targetEntity: 'obligations',
                targetId: advOb.rows[0].id,
                requestId,
                safeChangeSummary: { code: refundCode, tripId, partyId, amount: toFixed2(excessCredit), sourceLabel: label }
            });
        }
    }

    return {
        delta: toFixed2(delta),
        creditAmount: toFixed2(creditAmount),
        excessCredit: toFixed2(excessCredit),
        docCode,
        refundCode
    };
}

async function loadLatestLineStates(client, tripId) {
    const { rows } = await client.query(
        `SELECT safe_change_summary
         FROM public.audit_events
         WHERE action = 'REVISE_TRIP_POSTED_LINES'
           AND target_document_id = $1
         ORDER BY recorded_at ASC`,
        [tripId]
    );
    const byLineId = new Map();
    for (const row of rows) {
        const changes = row.safe_change_summary?.changes;
        if (!Array.isArray(changes)) continue;
        for (const ch of changes) {
            if (!ch?.id) continue;
            const prev = byLineId.get(ch.id) || {};
            byLineId.set(ch.id, { ...prev, ...ch });
        }
    }
    return byLineId;
}

export async function reviseTripPostedLines(
    client,
    {
        tripId,
        goodsEdits = [],
        brokerageEdits = [],
        expenseEdits = [],
        effectiveDate,
        actorUserId,
        requestId
    }
) {
    if (!goodsEdits.length && !brokerageEdits.length && !expenseEdits.length) {
        return { changes: [], creditsCreated: [] };
    }

    const tRes = await client.query(
        'SELECT t.*, d.display_code FROM public.trips t JOIN public.business_documents d ON d.id = t.document_id WHERE t.document_id = $1 FOR UPDATE OF t',
        [tripId]
    );
    if (!tRes.rows.length) throw new NotFoundError('Trip not found');
    const trip = tRes.rows[0];
    if (trip.status === 'Closed') {
        throw new ValidationError('Closed trip cannot be edited');
    }

    const today = todayKarachi();
    const effDate = effectiveDate && effectiveDate <= today ? effectiveDate : today;
    const latestStates = await loadLatestLineStates(client, tripId);

    const changes = [];
    const creditsCreated = [];

    // 1. Existing Supplier Purchase Lines (amount adjustment via append-only delta)
    for (const edit of goodsEdits) {
        const gRes = await client.query(
            'SELECT * FROM public.trip_purchase_lines WHERE document_id = $1 AND trip_id = $2',
            [edit.id, tripId]
        );
        if (!gRes.rows.length) throw new NotFoundError('Purchase line not found on this trip');
        const old = gRes.rows[0];
        const prevState = latestStates.get(old.document_id) || {};

        const unitRes = await client.query(
            'SELECT id, name, kg_per_unit FROM public.units WHERE id = $1',
            [edit.unitId || old.unit_id]
        );
        if (!unitRes.rows.length) throw new ValidationError('Unit not found');
        const unit = unitRes.rows[0];

        const prevInputWeight = prevState.newInputWeightKg !== undefined ? prevState.newInputWeightKg : old.input_weight_kg;
        const prevEntryQty = prevState.newEntryQty !== undefined ? prevState.newEntryQty : old.entry_qty;
        const prevEntryRate = prevState.newEntryRate !== undefined ? prevState.newEntryRate : old.entry_rate;

        const useWeightInput = edit.inputWeightKg !== undefined
            ? edit.inputWeightKg !== null && edit.inputWeightKg !== ''
            : prevInputWeight !== null && prevInputWeight !== undefined;
        const resolved = resolveTripPurchaseInput(
            {
                ...(useWeightInput
                    ? { inputWeightKg: edit.inputWeightKg ?? prevInputWeight }
                    : { entryQty: edit.entryQty ?? prevEntryQty }),
                entryRate: edit.entryRate ?? prevEntryRate
            },
            unit.kg_per_unit
        );

        const newWeightKg = useWeightInput
            ? round2(D(resolved.inputWeightKg))
            : round2(D(resolved.entryQty).mul(unit.kg_per_unit));
        const newAmount = resolved.expectedAmount != null
            ? round2(D(resolved.expectedAmount))
            : round2(D(resolved.entryQty).mul(resolved.entryRate));
        const oldAmount = round2(prevState.newAmount ?? old.purchase_amount);

        // Guard against reducing weight below already dispatched store stock
        const rcptRes = await client.query(
            `SELECT r.id, COALESCE(SUM(dl.dispatched_weight_kg), 0)::numeric(18,6) AS dispatched_kg
             FROM public.commodity_store_receipts r
             LEFT JOIN public.commodity_store_dispatch_lines dl ON dl.receipt_id = r.id
             WHERE r.purchase_line_id = $1
             GROUP BY r.id`,
            [old.document_id]
        );
        if (rcptRes.rows.length) {
            const dispatchedKg = D(rcptRes.rows[0].dispatched_kg || 0);
            if (newWeightKg.lt(dispatchedKg)) {
                throw new ValidationError(
                    `Weight (${toFixed2(newWeightKg)} KG) cannot be less than already dispatched store stock (${toFixed2(dispatchedKg)} KG).`
                );
            }
        }

        const res = await postAppendOnlyDelta({
            client,
            tripId,
            sourceDocumentId: old.document_id,
            obligationKind: 'SUPPLIER_PURCHASE',
            oldAmount,
            newAmount,
            effDate,
            actorUserId,
            requestId,
            label: `${trip.display_code} purchase (${old.commodity})`,
            reason: `Trip edit purchase: ${toFixed2(oldAmount)} -> ${toFixed2(newAmount)}`
        });
        if (res.refundCode) {
            creditsCreated.push({ code: res.refundCode, amount: res.excessCredit, type: 'Supplier Purchase' });
        }
        changes.push({
            type: 'purchase',
            id: old.document_id,
            oldAmount: toFixed2(oldAmount),
            newAmount: toFixed2(newAmount),
            delta: res.delta,
            docCode: res.docCode,
            refundCode: res.refundCode,
            newWeightKg: toFixed2(newWeightKg),
            newEntryQty: String(resolved.entryQty),
            newEntryRate: String(resolved.entryRate),
            newInputWeightKg: resolved.inputWeightKg != null ? String(resolved.inputWeightKg) : null,
            newUnitId: unit.id,
            newUnitLabel: unit.name,
            newKgPerUnit: String(unit.kg_per_unit)
        });
    }

    // 2. Existing Brokerage Lines
    for (const edit of brokerageEdits) {
        const bRes = await client.query(
            `SELECT b.*, l.weight_kg AS line_weight_kg
             FROM public.trip_brokerage b
             JOIN public.trip_purchase_lines l ON l.document_id = b.purchase_line_id
             WHERE b.document_id = $1 AND l.trip_id = $2`,
            [edit.id, tripId]
        );
        if (!bRes.rows.length) throw new NotFoundError('Brokerage line not found on this trip');
        const old = bRes.rows[0];
        const prevState = latestStates.get(old.document_id) || {};
        const method = edit.brokerageMethod === 'MANUAL' ? 'MANUAL' : 'PER_KG';
        const resolved = resolveTripBrokerageInput(
            {
                brokerId: old.broker_party_id,
                brokerageRatePerKg: method === 'PER_KG' ? edit.brokerageRatePerKg : 0,
                brokerageManualAmount: method === 'MANUAL' ? edit.brokerageManualAmount : null
            },
            old.line_weight_kg
        );
        if (!resolved) throw new ValidationError('Brokerage amount must be greater than 0');
        const oldAmount = round2(prevState.newAmount ?? old.amount);
        const newAmount = round2(resolved.expectedAmount);
        if (newAmount.lte(0)) throw new ValidationError('Brokerage amount must be greater than 0');

        const res = await postAppendOnlyDelta({
            client,
            tripId,
            sourceDocumentId: old.document_id,
            obligationKind: 'BROKERAGE',
            oldAmount,
            newAmount,
            effDate,
            actorUserId,
            requestId,
            label: `${trip.display_code} brokerage`,
            reason: `Trip edit brokerage: ${toFixed2(oldAmount)} -> ${toFixed2(newAmount)}`
        });
        if (res.refundCode) {
            creditsCreated.push({ code: res.refundCode, amount: res.excessCredit, type: 'Brokerage' });
        }
        changes.push({
            type: 'brokerage',
            id: old.document_id,
            oldAmount: toFixed2(oldAmount),
            newAmount: toFixed2(newAmount),
            delta: res.delta,
            docCode: res.docCode,
            refundCode: res.refundCode,
            newMethod: method,
            newRatePerKg: String(resolved.ratePerKg),
            newManualAmount: resolved.manualAmount != null ? String(resolved.manualAmount) : null
        });
    }

    // 3. Existing Trip Expense Lines
    for (const edit of expenseEdits) {
        const eRes = await client.query(
            'SELECT * FROM public.trip_expenses WHERE document_id = $1 AND trip_id = $2',
            [edit.id, tripId]
        );
        if (!eRes.rows.length) throw new NotFoundError('Expense line not found on this trip');
        const old = eRes.rows[0];
        const prevState = latestStates.get(old.document_id) || {};
        const newAmount = round2(edit.amount);
        if (newAmount.lte(0)) throw new ValidationError('Expense amount must be greater than 0');
        const oldAmount = round2(prevState.newAmount ?? old.amount);

        const res = await postAppendOnlyDelta({
            client,
            tripId,
            sourceDocumentId: old.document_id,
            obligationKind: 'TRIP_EXPENSE',
            oldAmount,
            newAmount,
            effDate,
            actorUserId,
            requestId,
            label: `${trip.display_code} expense (${old.expense_type})`,
            reason: `Trip edit expense: ${toFixed2(oldAmount)} -> ${toFixed2(newAmount)}`
        });
        if (res.refundCode) {
            creditsCreated.push({ code: res.refundCode, amount: res.excessCredit, type: 'Expense' });
        }
        changes.push({
            type: 'expense',
            id: old.document_id,
            oldAmount: toFixed2(oldAmount),
            newAmount: toFixed2(newAmount),
            delta: res.delta,
            docCode: res.docCode,
            refundCode: res.refundCode
        });
    }

    await client.query('UPDATE public.trips SET version = version + 1 WHERE document_id = $1', [tripId]);
    await recordAuditEvent(client, {
        actorUserId,
        action: 'REVISE_TRIP_POSTED_LINES',
        targetDocumentId: tripId,
        targetEntity: 'trips',
        targetId: tripId,
        requestId,
        safeChangeSummary: { code: trip.display_code, effectiveDate: effDate, changes, creditsCreated }
    });

    return { tripId, code: trip.display_code, changes, creditsCreated };
}
