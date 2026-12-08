import { PeriodLockedError } from '../utils/errors.js';

export async function assertPeriodOpen(client, effectiveDate) {
    const res = await client.query(
        `SELECT id, from_date, to_date
         FROM public.accounting_periods
         WHERE status = 'LOCKED'
           AND $1::date BETWEEN from_date AND to_date
         LIMIT 1`,
        [effectiveDate]
    );
    if (res.rows.length > 0) {
        throw new PeriodLockedError(
            `Posting date ${effectiveDate} falls inside a locked accounting period`
        );
    }
}

export async function createBusinessDocument(
    client,
    { kind, displayCode, externalReference = '', createdBy }
) {
    const res = await client.query(
        `INSERT INTO public.business_documents
            (kind, display_code, external_reference, created_by)
         VALUES ($1, $2, $3, $4)
         RETURNING id, kind, display_code, external_reference, created_at, created_by`,
        [kind, displayCode, externalReference, createdBy]
    );
    return res.rows[0];
}

export async function createPostingEvent(
    client,
    { documentId, eventKind, effectiveDate, actorUserId, reversalOfEventId = null, eventKey }
) {
    await assertPeriodOpen(client, effectiveDate);
    const res = await client.query(
        `INSERT INTO public.posting_events
            (document_id, event_kind, effective_date, actor_user_id, reversal_of_event_id, event_key)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, document_id, event_kind, effective_date, recorded_at, posting_seq, actor_user_id, reversal_of_event_id, event_key`,
        [documentId, eventKind, effectiveDate, actorUserId, reversalOfEventId, eventKey]
    );
    return res.rows[0];
}

export async function recordAuditEvent(
    client,
    {
        actorUserId,
        action,
        targetDocumentId = null,
        targetEntity,
        targetId = null,
        requestId = null,
        safeChangeSummary = {}
    }
) {
    const res = await client.query(
        `INSERT INTO public.audit_events
            (actor_user_id, action, target_document_id, target_entity, target_id, request_id, safe_change_summary)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id, recorded_at`,
        [
            actorUserId,
            action,
            targetDocumentId,
            targetEntity,
            targetId,
            requestId,
            JSON.stringify(safeChangeSummary)
        ]
    );
    return res.rows[0];
}
