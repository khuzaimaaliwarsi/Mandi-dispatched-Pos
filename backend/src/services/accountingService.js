import { add, D, toFixed2 } from '../utils/money.js';
import { ConflictError, NotFoundError, ValidationError } from '../utils/errors.js';

export async function resolveSystemAccounts(client, keys = []) {
    const res = await client.query(
        `SELECT id, code, system_key, name, account_type, account_group, manual_post_allowed, active
         FROM public.chart_accounts
         WHERE system_key = ANY($1::text[])`,
        [keys]
    );
    const map = new Map();
    for (const row of res.rows) {
        map.set(row.system_key, row);
    }
    for (const key of keys) {
        if (!map.has(key)) {
            throw new NotFoundError(`System chart account '${key}' not found`);
        }
    }
    return map;
}

export async function postJournalEntry(
    client,
    { postingEventId, entryKind, lines = [], reversalOfJournalId = null, manualVoucher = null }
) {
    if (entryKind === 'MANUAL' && (!manualVoucher?.documentId || !String(manualVoucher.description || '').trim())) {
        throw new ValidationError('Manual journal requires its voucher document and description');
    }
    if (entryKind !== 'MANUAL' && manualVoucher !== null) {
        throw new ValidationError('Manual voucher is only valid for a manual journal');
    }
    if (!Array.isArray(lines) || lines.length < 2) {
        throw new ValidationError('Journal entry must contain at least 2 lines');
    }

    let totalDebit = D(0);
    let totalCredit = D(0);
    const normalizedLines = lines.map((line, idx) => {
        const debit = D(line.debit || 0);
        const credit = D(line.credit || 0);
        if (debit.lt(0) || credit.lt(0)) {
            throw new ValidationError(`Line ${idx + 1}: debit and credit must be non-negative`);
        }
        if ((debit.gt(0) && credit.gt(0)) || (debit.eq(0) && credit.eq(0))) {
            throw new ValidationError(`Line ${idx + 1}: exactly one of debit or credit must be > 0`);
        }
        totalDebit = add(totalDebit, debit);
        totalCredit = add(totalCredit, credit);
        return {
            lineNumber: idx + 1,
            chartAccountId: line.chartAccountId,
            debit: toFixed2(debit),
            credit: toFixed2(credit),
            partyId: line.partyId || null,
            obligationId: line.obligationId || null,
            tripId: line.tripId || null,
            stockLotId: line.stockLotId || null,
            description: String(line.description || '').trim()
        };
    });

    if (totalDebit.lte(0) || !totalDebit.eq(totalCredit)) {
        throw new ValidationError(
            `Unbalanced journal entry: debit ${toFixed2(totalDebit)} != credit ${toFixed2(totalCredit)}`
        );
    }

    const headerRes = await client.query(
        `INSERT INTO public.journal_entries (posting_event_id, entry_kind, reversal_of_entry_id, sealed)
         VALUES ($1, $2, $3, FALSE)
         RETURNING id, posting_event_id, entry_kind, reversal_of_entry_id, sealed`,
        [postingEventId, entryKind, reversalOfJournalId]
    );
    const journal = headerRes.rows[0];

    for (const l of normalizedLines) {
        await client.query(
            `INSERT INTO public.journal_lines
                (journal_entry_id, line_number, chart_account_id, debit, credit, party_id, obligation_id, trip_id, lot_id, narration)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
            [
                journal.id,
                l.lineNumber,
                l.chartAccountId,
                l.debit,
                l.credit,
                l.partyId,
                l.obligationId,
                l.tripId,
                l.stockLotId,
                l.description
            ]
        );
    }

    // The database guard requires the manual voucher to be linked while the journal is unsealed.
    // All writes use the caller's transaction; the deferred balance trigger validates at commit.
    if (entryKind === 'MANUAL') {
        await client.query(
            `INSERT INTO public.manual_journal_vouchers (document_id, journal_entry_id, description, reference)
             VALUES ($1, $2, $3, $4)`,
            [manualVoucher.documentId, journal.id, manualVoucher.description, manualVoucher.reference || '']
        );
    }
    await client.query('UPDATE public.journal_entries SET sealed = TRUE WHERE id = $1', [journal.id]);
    return { ...journal, sealed: true, totalDebit: toFixed2(totalDebit), totalCredit: toFixed2(totalCredit), lines: normalizedLines };
}

export async function reverseJournalEntry(client, { originalJournalId, postingEventId, entryKind }) {
    const existingRev = await client.query(
        'SELECT id FROM public.journal_entries WHERE reversal_of_entry_id = $1 LIMIT 1',
        [originalJournalId]
    );
    if (existingRev.rows.length > 0) {
        throw new ConflictError('ALREADY_REVERSED', 'Journal entry has already been reversed');
    }

    const linesRes = await client.query(
        `SELECT chart_account_id, debit, credit, party_id, obligation_id, trip_id, lot_id, narration
         FROM public.journal_lines
         WHERE journal_entry_id = $1
         ORDER BY line_number ASC`,
        [originalJournalId]
    );
    if (linesRes.rows.length === 0) {
        throw new NotFoundError('Original journal entry not found');
    }

    const reversedLines = linesRes.rows.map((r) => ({
        chartAccountId: r.chart_account_id,
        debit: r.credit,
        credit: r.debit,
        partyId: r.party_id,
        obligationId: r.obligation_id,
        tripId: r.trip_id,
        stockLotId: r.lot_id,
        description: r.narration ? `Reversal: ${r.narration}` : 'Reversal'
    }));

    return postJournalEntry(client, {
        postingEventId,
        entryKind,
        lines: reversedLines,
        reversalOfJournalId: originalJournalId
    });
}

export async function getAccountBalances(client, { asOfDate = '9999-12-31' } = {}) {
    const res = await client.query(
        `SELECT
            a.id AS chart_account_id,
            a.code,
            a.system_key,
            a.name,
            a.account_type,
            a.account_group,
            COALESCE(SUM(l.debit), 0)::numeric(18,2) AS total_debit,
            COALESCE(SUM(l.credit), 0)::numeric(18,2) AS total_credit
         FROM public.chart_accounts a
         LEFT JOIN (public.journal_lines l
             JOIN public.journal_entries j ON j.id = l.journal_entry_id AND j.sealed = TRUE
             JOIN public.posting_events e ON e.id = j.posting_event_id AND e.effective_date <= $1::date)
             ON l.chart_account_id = a.id
         GROUP BY a.id, a.code, a.system_key, a.name, a.account_type, a.account_group
         ORDER BY a.code ASC`,
        [asOfDate]
    );
    return res.rows;
}
