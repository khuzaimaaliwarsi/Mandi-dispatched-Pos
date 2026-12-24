import { add, D, minD, sub, toFixed2 } from '../utils/money.js';
import { ConflictError, NotFoundError, ValidationError } from '../utils/errors.js';
import { nextDocumentCode } from './sequenceService.js';
import { createBusinessDocument, createPostingEvent, recordAuditEvent } from './documentService.js';
import { postJournalEntry, resolveSystemAccounts, reverseJournalEntry } from './accountingService.js';
import { getCashBankBalance } from './financeService.js';

export async function listOpenObligations(dbPool, { partyId = null, direction = null, scopeType = 'ALL', tripId = null, obligationId = null, sourceDocumentId = null, effectiveDate = null, includeAdvances = false } = {}) {
    const params = [];
    const clauses = [];
    if (partyId) {
        params.push(partyId);
        clauses.push(`o.party_id = $${params.length}`);
    }
    if (direction) {
        params.push(direction);
        clauses.push(`o.direction = $${params.length}`);
    }
    if (scopeType === 'TRIP' && tripId) {
        params.push(tripId);
        clauses.push(`o.trip_id = $${params.length}`);
    }
    if (scopeType === 'SINGLE') {
        if (!obligationId && !sourceDocumentId) throw new ValidationError('Single bill scope requires an identifier');
        if (obligationId) { params.push(obligationId); clauses.push(`o.id = $${params.length}`); }
        if (sourceDocumentId) { params.push(sourceDocumentId); clauses.push(`o.source_document_id = $${params.length}`); }
    }
    if (scopeType === 'TRIP' && !tripId) throw new ValidationError('Trip scope requires a trip identifier');
    if (effectiveDate) { params.push(effectiveDate); clauses.push(`e.effective_date <= $${params.length}::date`); }
    if (!includeAdvances) clauses.push("o.obligation_kind NOT IN ('PARTY_ADVANCE_PAID','PARTY_ADVANCE_RECEIVED')");
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const res = await dbPool.query(
        `SELECT * FROM (
            SELECT
                o.id,
                o.source_document_id,
                d.display_code,
                to_char(e.effective_date, 'YYYY-MM-DD') AS effective_date,
                e.posting_seq,
                o.party_id,
                o.trip_id,
                o.direction,
                o.obligation_kind,
                o.original_amount,
                (
                    o.original_amount
                    - COALESCE((SELECT SUM(CASE WHEN va.allocation_kind='SETTLEMENT' THEN va.amount WHEN va.allocation_kind='REVERSAL' THEN -va.amount ELSE 0 END)
                                FROM public.voucher_allocations va WHERE va.obligation_id = o.id), 0)
                    - COALESCE((SELECT SUM(CASE WHEN oc.reversal_of_credit_id IS NULL THEN oc.amount ELSE -oc.amount END)
                                FROM public.obligation_credits oc WHERE oc.obligation_id = o.id), 0)
                )::numeric(18,2) AS due_amount
            FROM public.obligations o
            JOIN public.business_documents d ON d.id = o.source_document_id
            JOIN public.posting_events e ON e.id = o.origin_event_id
            ${where}
        ) sub
        WHERE sub.due_amount > 0
        ORDER BY sub.effective_date ASC, sub.posting_seq ASC, sub.id ASC`,
        params
    );
    return res.rows;
}

export async function previewSettlement(dbPool, { partyId, direction, scope = { type: 'ALL' }, mode = 'OLDEST_FIRST', amount, allocations = [], effectiveDate = null }) {
    const obDir = direction === 'RECEIPT' ? 'AR' : 'AP';
    const openObs = await listOpenObligations(dbPool, {
        partyId,
        direction: obDir,
        scopeType: scope?.type || 'ALL',
        tripId: scope?.tripId || null,
        obligationId: scope?.obligationId || null,
        sourceDocumentId: scope?.sourceDocumentId || null,
        effectiveDate
    });

    const reqAmt = D(amount || 0);
    if (reqAmt.lte(0)) throw new ValidationError('Settlement amount must be positive');

    const picked = [];
    const seen = new Set();
    if (mode === 'MANUAL') {
        let sum = D(0);
        for (const item of allocations) {
            if (seen.has(item.obligationId)) throw new ValidationError('Duplicate obligation allocation');
            seen.add(item.obligationId);
            const ob = openObs.find((o) => o.id === item.obligationId);
            if (!ob) throw new ValidationError(`Obligation ${item.obligationId} is not open or does not match scope`);
            const allocAmt = D(item.amount || 0);
            if (allocAmt.lte(0) || allocAmt.gt(ob.due_amount)) {
                throw new ValidationError(`Invalid allocation amount for ${ob.display_code}`);
            }
            sum = add(sum, allocAmt);
            picked.push({
                obligationId: ob.id,
                displayCode: ob.display_code,
                dueBefore: toFixed2(ob.due_amount),
                amount: toFixed2(allocAmt),
                dueAfter: toFixed2(sub(ob.due_amount, allocAmt))
            });
        }
        if (!sum.eq(reqAmt)) {
            throw new ValidationError(`Manual allocations (${toFixed2(sum)}) must equal voucher amount (${toFixed2(reqAmt)})`);
        }
    } else {
        let remaining = reqAmt;
        for (const ob of openObs) {
            if (remaining.lte(0)) break;
            const take = minD(remaining, ob.due_amount);
            if (take.gt(0)) {
                picked.push({
                    obligationId: ob.id,
                    displayCode: ob.display_code,
                    dueBefore: toFixed2(ob.due_amount),
                    amount: toFixed2(take),
                    dueAfter: toFixed2(sub(ob.due_amount, take))
                });
                remaining = sub(remaining, take);
            }
        }
        if (remaining.gt(0)) {
            throw new ValidationError(`Settlement amount (${toFixed2(reqAmt)}) exceeds total open due`);
        }
    }

    return { totalAmount: toFixed2(reqAmt), allocations: picked };
}

export async function postSettlement(
    client,
    {
        partyId = null,
        direction,
        scope = { type: 'ALL' },
        mode = 'OLDEST_FIRST',
        amount,
        allocations = [],
        effectiveDate,
        cashBankAccountId,
        reference = '',
        narration = '',
        actorUserId,
        requestId
    }
) {
    const kind = direction === 'RECEIPT' ? 'RECEIPT' : 'PAYMENT';
    const cashDirection = kind === 'RECEIPT' ? 'IN' : 'OUT';
    const obDir = kind === 'RECEIPT' ? 'AR' : 'AP';

    const cbRes = await client.query(
        'SELECT id, chart_account_id, name, active FROM public.cash_bank_accounts WHERE id = $1 FOR UPDATE',
        [cashBankAccountId]
    );
    if (cbRes.rows.length === 0) throw new NotFoundError('Cash/Bank account not found');
    const cb = cbRes.rows[0];
    if (!cb.active) throw new ValidationError('Inactive Cash/Bank account cannot be used');

    const amt = D(amount);
    if (amt.lte(0)) throw new ValidationError('Settlement amount must be positive');

    if (cashDirection === 'OUT') {
        const bal = D(await getCashBankBalance(client, cb.chart_account_id, effectiveDate));
        if (bal.lt(amt)) {
            throw new ValidationError(`Insufficient balance in ${cb.name} (Available: Rs. ${toFixed2(bal)})`);
        }
    }

    // Lock candidate obligations
    const preview = await previewSettlement(client, { partyId, direction, scope, mode, amount, allocations, effectiveDate });
    const obIds = preview.allocations.map((a) => a.obligationId);
    for (const id of [...obIds].sort()) {
        await client.query(`SELECT pg_advisory_xact_lock(hashtext('obligation:' || $1))`, [id]);
    }

    const lockedPreview = await previewSettlement(client, { partyId, direction, scope, mode, amount, allocations, effectiveDate });
    if (JSON.stringify(lockedPreview.allocations) !== JSON.stringify(preview.allocations)) {
        throw new ConflictError('STALE_SETTLEMENT', 'Outstanding amounts changed. Refresh and retry settlement.');
    }

    const prefix = kind === 'RECEIPT' ? 'RCT' : 'VCH';
    const displayCode = await nextDocumentCode(client, prefix);
    const doc = await createBusinessDocument(client, {
        kind: `VOUCHER_${kind}`,
        displayCode,
        externalReference: reference,
        createdBy: actorUserId
    });
    const evt = await createPostingEvent(client, {
        documentId: doc.id,
        eventKind: `VOUCHER_${kind}`,
        effectiveDate,
        actorUserId,
        eventKey: `voucher:${doc.id}`
    });

    await client.query(
        `INSERT INTO public.vouchers
            (document_id, kind, cash_direction, party_id, cash_bank_account_id, amount, allocation_mode, scope_trip_id, reference, narration)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
            doc.id,
            kind,
            cashDirection,
            partyId,
            cashBankAccountId,
            toFixed2(amt),
            mode,
            scope?.tripId || null,
            reference,
            narration
        ]
    );

    for (let i = 0; i < preview.allocations.length; i += 1) {
        const a = preview.allocations[i];
        await client.query(
            `INSERT INTO public.voucher_allocations
                (voucher_id, obligation_id, allocation_number, allocation_kind, amount, due_before, due_after)
             VALUES ($1, $2, $3, 'SETTLEMENT', $4, $5, $6)`,
            [doc.id, a.obligationId, i + 1, a.amount, a.dueBefore, a.dueAfter]
        );
    }

    const sys = await resolveSystemAccounts(client, [obDir]);
    const lines =
        kind === 'RECEIPT'
            ? [
                  { chartAccountId: cb.chart_account_id, debit: toFixed2(amt), credit: '0.00', description: narration || `Receipt ${displayCode}` },
                  { chartAccountId: sys.get('AR').id, debit: '0.00', credit: toFixed2(amt), partyId, description: narration || `Receipt ${displayCode}` }
              ]
            : [
                  { chartAccountId: sys.get('AP').id, debit: toFixed2(amt), credit: '0.00', partyId, description: narration || `Payment ${displayCode}` },
                  { chartAccountId: cb.chart_account_id, debit: '0.00', credit: toFixed2(amt), description: narration || `Payment ${displayCode}` }
              ];

    await postJournalEntry(client, { postingEventId: evt.id, entryKind: `VOUCHER_${kind}`, lines });

    await recordAuditEvent(client, {
        actorUserId,
        action: `POST_${kind}_VOUCHER`,
        targetDocumentId: doc.id,
        targetEntity: 'vouchers',
        targetId: doc.id,
        requestId,
        safeChangeSummary: { displayCode, partyId, amount: toFixed2(amt), allocations: preview.allocations.length }
    });

    return { documentId: doc.id, displayCode, kind, amount: toFixed2(amt), allocations: preview.allocations };
}

export async function reverseSettlement(client, { voucherId, effectiveDate, reason, actorUserId, requestId }) {
    if (!String(reason || '').trim()) throw new ValidationError('Reversal reason is required');

    await client.query(`SELECT pg_advisory_xact_lock(hashtext('voucher:' || $1))`, [voucherId]);
    const vRes = await client.query(
        `SELECT v.*, e.id AS event_id, j.id AS journal_id
         FROM public.vouchers v
         JOIN public.posting_events e ON e.document_id = v.document_id
         JOIN public.journal_entries j ON j.posting_event_id = e.id
         WHERE v.document_id = $1`,
        [voucherId]
    );
    if (vRes.rows.length === 0) throw new NotFoundError('Voucher not found');
    const orig = vRes.rows[0];
    if (orig.kind === 'REVERSAL') throw new ValidationError('Cannot reverse a reversal voucher');

    const alreadyRev = await client.query(
        'SELECT document_id FROM public.vouchers WHERE reversal_of_voucher_id = $1 LIMIT 1',
        [voucherId]
    );
    if (alreadyRev.rows.length > 0) throw new ConflictError('ALREADY_REVERSED', 'Voucher already reversed');

    const allocs = await client.query(
        'SELECT * FROM public.voucher_allocations WHERE voucher_id = $1 ORDER BY allocation_number ASC',
        [voucherId]
    );

    const displayCode = await nextDocumentCode(client, 'REV');
    const doc = await createBusinessDocument(client, {
        kind: 'VOUCHER_REVERSAL',
        displayCode,
        createdBy: actorUserId
    });
    const evt = await createPostingEvent(client, {
        documentId: doc.id,
        eventKind: 'VOUCHER_REVERSAL',
        effectiveDate,
        actorUserId,
        reversalOfEventId: orig.event_id,
        eventKey: `voucher_rev:${doc.id}`
    });

    const revCashDir = orig.cash_direction === 'IN' ? 'OUT' : 'IN';
    await client.query(
        `INSERT INTO public.vouchers
            (document_id, kind, cash_direction, party_id, cash_bank_account_id, amount, narration, reversal_of_voucher_id)
         VALUES ($1, 'REVERSAL', $2, $3, $4, $5, $6, $7)`,
        [doc.id, revCashDir, orig.party_id, orig.cash_bank_account_id, orig.amount, reason, voucherId]
    );

    for (let i = 0; i < allocs.rows.length; i += 1) {
        const a = allocs.rows[i];
        await client.query(`SELECT pg_advisory_xact_lock(hashtext('obligation:' || $1))`, [a.obligation_id]);
        // A sale refund already consumed this receipt. Reversing it would pay twice
        // and reopen an obligation belonging to a voided sale.
        const refunded = await client.query(`SELECT 1 FROM public.voucher_allocations
            WHERE refunded_receipt_allocation_id=$1 LIMIT 1`, [a.id]);
        if (refunded.rows.length) throw new ConflictError('RECEIPT_ALREADY_REFUNDED', 'Cannot reverse a receipt already refunded by a sale void');
        const dueRes = await client.query(
            `SELECT (
                o.original_amount
                - COALESCE((SELECT SUM(CASE WHEN va.allocation_kind='SETTLEMENT' THEN va.amount WHEN va.allocation_kind='REVERSAL' THEN -va.amount ELSE 0 END)
                            FROM public.voucher_allocations va WHERE va.obligation_id = o.id), 0)
                - COALESCE((SELECT SUM(CASE WHEN oc.reversal_of_credit_id IS NULL THEN oc.amount ELSE -oc.amount END)
                            FROM public.obligation_credits oc WHERE oc.obligation_id = o.id), 0)
            )::numeric(18,2) AS current_due
            FROM public.obligations o WHERE o.id = $1`,
            [a.obligation_id]
        );
        const dueBefore = dueRes.rows[0].current_due;
        const dueAfter = toFixed2(add(dueBefore, a.amount));
        await client.query(
            `INSERT INTO public.voucher_allocations
                (voucher_id, obligation_id, allocation_number, allocation_kind, amount, due_before, due_after, reversal_of_allocation_id)
             VALUES ($1, $2, $3, 'REVERSAL', $4, $5, $6, $7)`,
            [doc.id, a.obligation_id, i + 1, a.amount, dueBefore, dueAfter, a.id]
        );
    }

    await reverseJournalEntry(client, {
        originalJournalId: orig.journal_id,
        postingEventId: evt.id,
        entryKind: 'VOUCHER_REVERSAL'
    });

    await recordAuditEvent(client, {
        actorUserId,
        action: 'REVERSE_VOUCHER',
        targetDocumentId: doc.id,
        targetEntity: 'vouchers',
        targetId: voucherId,
        requestId,
        safeChangeSummary: { displayCode, reversedVoucherId: voucherId, reason }
    });

    return { documentId: doc.id, displayCode, reversedVoucherId: voucherId };
}
