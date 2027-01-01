import { D, toFixed2 } from '../utils/money.js';
import { ConflictError, NotFoundError, ValidationError } from '../utils/errors.js';
import { nextDocumentCode } from './sequenceService.js';
import { createBusinessDocument, createPostingEvent, recordAuditEvent } from './documentService.js';
import { postJournalEntry, resolveSystemAccounts } from './accountingService.js';

export async function listParties(dbPool, { role = '', active = '', search = '' } = {}) {
    const params = [];
    const clauses = [];
    if (role) {
        params.push(role);
        clauses.push(`p.ledger_role = $${params.length}`);
    }
    if (active === 'true' || active === 'false') {
        params.push(active === 'true');
        clauses.push(`p.active = $${params.length}`);
    }
    if (search.trim()) {
        params.push(`%${search.trim().toLowerCase()}%`);
        clauses.push(`(lower(p.name) LIKE $${params.length} OR lower(p.business) LIKE $${params.length} OR p.phone LIKE $${params.length})`);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const res = await dbPool.query(
        `SELECT p.id, p.name, p.business, p.phone, p.address, p.ledger_role, p.active, p.created_at
         FROM public.parties p
         LEFT JOIN LATERAL (
           SELECT MAX(ev.event_at) AS last_event_at,
                  MAX(ev.posting_seq) AS last_posting_seq
           FROM (
             SELECT e.recorded_at AS event_at, e.posting_seq
             FROM public.obligations o
             JOIN public.posting_events e ON e.id = o.origin_event_id
             WHERE o.party_id = p.id
             UNION ALL
             SELECT e.recorded_at AS event_at, e.posting_seq
             FROM public.obligations o
             JOIN public.voucher_allocations a ON a.obligation_id = o.id
             JOIN public.posting_events e ON e.document_id = a.voucher_id
             WHERE o.party_id = p.id
               AND e.event_kind IN ('VOUCHER_PAYMENT','VOUCHER_RECEIPT','VOUCHER_REVERSAL')
             UNION ALL
             SELECT e.recorded_at AS event_at, e.posting_seq
             FROM public.obligations o
             JOIN public.obligation_credits c ON c.obligation_id = o.id
             JOIN public.posting_events e ON e.id = c.credit_event_id
             WHERE o.party_id = p.id
             UNION ALL
             SELECT e.recorded_at AS event_at, e.posting_seq
             FROM public.vouchers v
             JOIN public.sale_voids sv ON sv.refund_voucher_id = v.document_id
             JOIN public.posting_events e ON e.document_id = sv.document_id
             WHERE v.party_id = p.id
               AND e.event_kind IN ('POS_SALE_VOID','SAAFI_BIKRI_VOID')
           ) ev
         ) act ON TRUE
         ${where}
         ORDER BY GREATEST(p.created_at, COALESCE(act.last_event_at, p.created_at)) DESC,
                  COALESCE(act.last_posting_seq, 0) DESC,
                  p.created_at DESC,
                  p.name ASC`,
        params
    );
    return res.rows;
}

export async function createParty(client, { name, business = '', phone = '', address = '', ledgerRole, actorUserId, requestId }) {
    const dup = await client.query(
        `SELECT id FROM public.parties
         WHERE ledger_role = $1 AND lower(btrim(name)) = lower(btrim($2)) AND btrim(phone) = btrim($3)
         LIMIT 1`,
        [ledgerRole, name, phone]
    );
    if (dup.rows.length > 0) {
        throw new ConflictError('DUPLICATE_PARTY', 'A party with the same role, name, and phone already exists');
    }
    const res = await client.query(
        `INSERT INTO public.parties (name, business, phone, address, ledger_role)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, name, business, phone, address, ledger_role, active`,
        [name, business, phone, address, ledgerRole]
    );
    await recordAuditEvent(client, {
        actorUserId,
        action: 'CREATE_PARTY',
        targetEntity: 'parties',
        targetId: res.rows[0].id,
        requestId,
        safeChangeSummary: { name, ledgerRole }
    });
    return res.rows[0];
}

export async function updateParty(client, { id, name, business, phone, address, active, actorUserId, requestId }) {
    const existing = await client.query('SELECT id FROM public.parties WHERE id = $1 FOR UPDATE', [id]);
    if (existing.rows.length === 0) throw new NotFoundError('Party not found');
    const res = await client.query(
        `UPDATE public.parties
         SET name = COALESCE($2, name),
             business = COALESCE($3, business),
             phone = COALESCE($4, phone),
             address = COALESCE($5, address),
             active = COALESCE($6, active)
         WHERE id = $1
         RETURNING id, name, business, phone, address, ledger_role, active`,
        [id, name ?? null, business ?? null, phone ?? null, address ?? null, active ?? null]
    );
    await recordAuditEvent(client, {
        actorUserId,
        action: 'UPDATE_PARTY',
        targetEntity: 'parties',
        targetId: id,
        requestId,
        safeChangeSummary: { name, active }
    });
    return res.rows[0];
}

export async function listPartyBanks(dbPool, partyId) {
    const res = await dbPool.query(
        `SELECT id, party_id, bank_name, branch_name, account_title, account_number, iban, active
         FROM public.party_bank_accounts
         WHERE party_id = $1
         ORDER BY created_at ASC`,
        [partyId]
    );
    return res.rows;
}

export async function createPartyBank(client, { partyId, bankName, branchName = '', accountTitle = '', accountNumber = '', iban = '', actorUserId, requestId }) {
    const res = await client.query(
        `INSERT INTO public.party_bank_accounts (party_id, bank_name, branch_name, account_title, account_number, iban)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, party_id, bank_name, branch_name, account_title, account_number, iban, active`,
        [partyId, bankName, branchName, accountTitle, accountNumber, iban]
    );
    await recordAuditEvent(client, {
        actorUserId,
        action: 'CREATE_PARTY_BANK',
        targetEntity: 'party_bank_accounts',
        targetId: res.rows[0].id,
        requestId
    });
    return res.rows[0];
}

export async function addPartyOpeningBalance(
    client,
    { partyId, effectiveDate, side, amount, reference = '', actorUserId, requestId }
) {
    const amt = D(amount);
    if (amt.lte(0)) throw new ValidationError('Opening balance amount must be positive');

    const partyRes = await client.query('SELECT id, name, ledger_role FROM public.parties WHERE id = $1 FOR UPDATE', [partyId]);
    if (partyRes.rows.length === 0) throw new NotFoundError('Party not found');
    const party = partyRes.rows[0];

    const openingKind = side === 'DEBIT' ? 'PARTY_AR' : 'PARTY_AP';
    const dup = await client.query(
        'SELECT document_id FROM public.opening_balances WHERE party_id = $1 AND opening_kind = $2 LIMIT 1',
        [partyId, openingKind]
    );
    if (dup.rows.length > 0) {
        throw new ConflictError('DUPLICATE_OPENING', `Opening ${side === 'DEBIT' ? 'receivable' : 'payable'} balance already recorded for this party`);
    }

    const displayCode = await nextDocumentCode(client, 'OP');
    const doc = await createBusinessDocument(client, {
        kind: 'PARTY_OPENING',
        displayCode,
        externalReference: reference,
        createdBy: actorUserId
    });
    const evt = await createPostingEvent(client, {
        documentId: doc.id,
        eventKind: openingKind,
        effectiveDate,
        actorUserId,
        eventKey: `opening:party:${partyId}:${openingKind}`
    });

    await client.query(
        `INSERT INTO public.opening_balances (document_id, opening_kind, party_id, amount, side, reference)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [doc.id, openingKind, partyId, toFixed2(amt), side, reference]
    );

    const direction = side === 'DEBIT' ? 'AR' : 'AP';
    const obRes = await client.query(
        `INSERT INTO public.obligations (source_document_id, origin_event_id, party_id, direction, obligation_kind, original_amount)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id`,
        [doc.id, evt.id, partyId, direction, openingKind, toFixed2(amt)]
    );
    const obligationId = obRes.rows[0].id;

    const sys = await resolveSystemAccounts(client, [direction, 'EQ']);
    const lines =
        side === 'DEBIT'
            ? [
                  { chartAccountId: sys.get('AR').id, debit: toFixed2(amt), credit: '0.00', partyId, obligationId, description: `Opening AR — ${party.name}` },
                  { chartAccountId: sys.get('EQ').id, debit: '0.00', credit: toFixed2(amt), description: `Opening equity — ${party.name}` }
              ]
            : [
                  { chartAccountId: sys.get('EQ').id, debit: toFixed2(amt), credit: '0.00', description: `Opening equity — ${party.name}` },
                  { chartAccountId: sys.get('AP').id, debit: '0.00', credit: toFixed2(amt), partyId, obligationId, description: `Opening AP — ${party.name}` }
              ];

    await postJournalEntry(client, { postingEventId: evt.id, entryKind: openingKind, lines });

    await recordAuditEvent(client, {
        actorUserId,
        action: 'CREATE_PARTY_OPENING',
        targetDocumentId: doc.id,
        targetEntity: 'opening_balances',
        targetId: doc.id,
        requestId,
        safeChangeSummary: { displayCode, partyId, openingKind, amount: toFixed2(amt) }
    });

    return { documentId: doc.id, displayCode, obligationId, openingKind, amount: toFixed2(amt) };
}

export async function getPartyStatement(dbPool, partyId, { asOfDate = '9999-12-31' } = {}) {
    const res = await dbPool.query(
        `SELECT
            o.id AS obligation_id,
            d.display_code,
            e.effective_date,
            o.direction,
            o.obligation_kind,
            o.original_amount,
            (
                o.original_amount
                - COALESCE((SELECT SUM(CASE WHEN va.allocation_kind='SETTLEMENT' THEN va.amount WHEN va.allocation_kind='REVERSAL' THEN -va.amount ELSE 0 END)
                            FROM public.voucher_allocations va
                            JOIN public.vouchers v ON v.document_id = va.voucher_id
                            JOIN public.posting_events ve ON ve.document_id = v.document_id
                            WHERE va.obligation_id = o.id AND ve.effective_date <= $2::date), 0)
                - COALESCE((SELECT SUM(CASE WHEN oc.reversal_of_credit_id IS NULL THEN oc.amount ELSE -oc.amount END)
                            FROM public.obligation_credits oc
                            JOIN public.posting_events ce ON ce.id = oc.credit_event_id
                            WHERE oc.obligation_id = o.id AND ce.effective_date <= $2::date), 0)
            )::numeric(18,2) AS due_amount
         FROM public.obligations o
         JOIN public.business_documents d ON d.id = o.source_document_id
         JOIN public.posting_events e ON e.id = o.origin_event_id
         WHERE o.party_id = $1 AND e.effective_date <= $2::date
         ORDER BY e.effective_date ASC, e.posting_seq ASC`,
        [partyId, asOfDate]
    );
    return res.rows;
}
