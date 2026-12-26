import { liquidityPartyName, liquidityPartyJoins } from './liquidityParty.js';
import { D, toFixed2 } from '../utils/money.js';
import { ConflictError, NotFoundError, ValidationError } from '../utils/errors.js';
import { nextDocumentCode } from './sequenceService.js';
import { createBusinessDocument, createPostingEvent, recordAuditEvent } from './documentService.js';
import { getAccountBalances, postJournalEntry, resolveSystemAccounts } from './accountingService.js';

export async function listChartAccounts(dbPool) {
    const res = await dbPool.query(
        `SELECT id, code, system_key, name, account_type, account_group, parent_id, system, manual_post_allowed, active
         FROM public.chart_accounts
         ORDER BY code ASC`
    );
    return res.rows;
}

export async function createChartAccount(client, { code, name, accountType, accountGroup, parentId = null, actorUserId, requestId }) {
    const dup = await client.query(
        'SELECT id FROM public.chart_accounts WHERE code = $1 OR lower(btrim(name)) = lower(btrim($2)) LIMIT 1',
        [code, name]
    );
    if (dup.rows.length > 0) {
        throw new ConflictError('DUPLICATE_ACCOUNT', 'Chart account code or name already exists');
    }
    const res = await client.query(
        `INSERT INTO public.chart_accounts (code, name, account_type, account_group, parent_id, system, manual_post_allowed, active)
         VALUES ($1, $2, $3, $4, $5, FALSE, TRUE, TRUE)
         RETURNING id, code, name, account_type, account_group, parent_id, system, manual_post_allowed, active`,
        [code, name, accountType, accountGroup, parentId]
    );
    await recordAuditEvent(client, {
        actorUserId,
        action: 'CREATE_CHART_ACCOUNT',
        targetEntity: 'chart_accounts',
        targetId: res.rows[0].id,
        requestId,
        safeChangeSummary: { code, name, accountType, accountGroup }
    });
    return res.rows[0];
}

export async function getCashBankBalance(client, chartAccountId, asOfDate = '9999-12-31') {
    const res = await client.query(
        `SELECT COALESCE(SUM(l.debit - l.credit), 0)::numeric(18,2) AS balance
         FROM public.journal_lines l
         JOIN public.journal_entries j ON j.id = l.journal_entry_id AND j.sealed = TRUE
         JOIN public.posting_events e ON e.id = j.posting_event_id
         WHERE l.chart_account_id = $1 AND e.effective_date <= $2::date`,
        [chartAccountId, asOfDate]
    );
    return res.rows[0].balance;
}

export async function listCashBankAccounts(dbPool, { asOfDate = '9999-12-31' } = {}) {
    const res = await dbPool.query(
        `SELECT
            c.id, c.chart_account_id, c.kind, c.name, c.bank_or_location, c.account_number, c.opening_date, c.active,
            a.code AS chart_code,
            CASE WHEN c.opening_date <= $1::date THEN COALESCE(o.amount, 0) ELSE 0 END::numeric(18,2) AS opening_balance,
            COALESCE(SUM(l.debit - l.credit), 0)::numeric(18,2) AS balance
         FROM public.cash_bank_accounts c
         JOIN public.chart_accounts a ON a.id = c.chart_account_id
         LEFT JOIN public.opening_balances o ON o.cash_bank_account_id = c.id AND o.opening_kind = 'CASH_BANK'
         LEFT JOIN (public.journal_lines l
             JOIN public.journal_entries j ON j.id = l.journal_entry_id AND j.sealed = TRUE
             JOIN public.posting_events e ON e.id = j.posting_event_id AND e.effective_date <= $1::date)
             ON l.chart_account_id = c.chart_account_id
         GROUP BY c.id, c.chart_account_id, c.kind, c.name, c.bank_or_location, c.account_number, c.opening_date, c.active, a.code, o.amount
         ORDER BY c.kind ASC, c.name ASC`,
        [asOfDate]
    );
    return res.rows;
}

export async function createCashBankAccount(
    client,
    { kind, name, bankOrLocation = '', accountNumber = '', openingDate, openingBalance = '0.00', actorUserId, requestId }
) {
    const seqRes = await client.query(
        "SELECT code FROM public.chart_accounts WHERE account_type = 'Asset' AND account_group = 'Cash & Bank' AND code ~ '^1-[0-9]{3}$' ORDER BY code DESC LIMIT 1"
    );
    const lastNum = seqRes.rows.length ? Number(seqRes.rows[0].code.split('-')[1]) : 100;
    const nextCode = `1-${String(Math.max(101, lastNum + 1)).padStart(3, '0')}`;
    const coaName = `${kind === 'CASH' ? 'Cash' : 'Bank'} · ${name}`;

    const coaRes = await client.query(
        `INSERT INTO public.chart_accounts (code, name, account_type, account_group, system, manual_post_allowed, active)
         VALUES ($1, $2, 'Asset', 'Cash & Bank', FALSE, TRUE, TRUE)
         RETURNING id, code, name`,
        [nextCode, coaName]
    );
    const chartAccount = coaRes.rows[0];

    const cbRes = await client.query(
        `INSERT INTO public.cash_bank_accounts (chart_account_id, kind, name, bank_or_location, account_number, opening_date)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, chart_account_id, kind, name, bank_or_location, account_number, opening_date, active`,
        [chartAccount.id, kind, name, bankOrLocation, accountNumber, openingDate]
    );
    const account = cbRes.rows[0];

    const openAmt = D(openingBalance || 0);
    if (openAmt.lt(0)) {
        throw new ValidationError('Opening balance cannot be negative');
    }

    if (openAmt.gt(0)) {
        const displayCode = await nextDocumentCode(client, 'OP');
        const doc = await createBusinessDocument(client, {
            kind: 'CASH_BANK_OPENING',
            displayCode,
            createdBy: actorUserId
        });
        const evt = await createPostingEvent(client, {
            documentId: doc.id,
            eventKind: 'CASH_BANK_OPENING',
            effectiveDate: openingDate,
            actorUserId,
            eventKey: `opening:cash_bank:${account.id}`
        });
        await client.query(
            `INSERT INTO public.opening_balances (document_id, opening_kind, cash_bank_account_id, amount, side, reference)
             VALUES ($1, 'CASH_BANK', $2, $3, 'DEBIT', $4)`,
            [doc.id, account.id, toFixed2(openAmt), displayCode]
        );
        const sys = await resolveSystemAccounts(client, ['EQ']);
        await postJournalEntry(client, {
            postingEventId: evt.id,
            entryKind: 'CASH_BANK_OPENING',
            lines: [
                { chartAccountId: chartAccount.id, debit: toFixed2(openAmt), credit: '0.00', description: `Opening ${coaName}` },
                { chartAccountId: sys.get('EQ').id, debit: '0.00', credit: toFixed2(openAmt), description: `Opening equity ${coaName}` }
            ]
        });
    }

    await recordAuditEvent(client, {
        actorUserId,
        action: 'CREATE_CASH_BANK_ACCOUNT',
        targetEntity: 'cash_bank_accounts',
        targetId: account.id,
        requestId,
        safeChangeSummary: { kind, name, openingDate, openingBalance: toFixed2(openAmt) }
    });

    return { ...account, chart_code: chartAccount.code, opening_balance: toFixed2(openAmt), balance: toFixed2(openAmt) };
}

export async function createCashTransfer(
    client,
    { fromAccountId, toAccountId, amount, effectiveDate, reference = '', narration = '', actorUserId, requestId }
) {
    if (fromAccountId === toAccountId) {
        throw new ValidationError('Source and destination accounts must be different');
    }
    const amt = D(amount);
    if (amt.lte(0)) throw new ValidationError('Transfer amount must be positive');

    const accs = await client.query(
        `SELECT id, chart_account_id, name, active
         FROM public.cash_bank_accounts
         WHERE id = ANY($1::uuid[])
         ORDER BY id ASC
         FOR UPDATE`,
        [[fromAccountId, toAccountId]]
    );
    const fromAcc = accs.rows.find((a) => a.id === fromAccountId);
    const toAcc = accs.rows.find((a) => a.id === toAccountId);
    if (!fromAcc || !toAcc) throw new NotFoundError('Cash/Bank account not found');
    if (!fromAcc.active || !toAcc.active) throw new ValidationError('Inactive account cannot be used');

    const currentBal = D(await getCashBankBalance(client, fromAcc.chart_account_id, effectiveDate));
    if (currentBal.lt(amt)) {
        throw new ValidationError(
            `Insufficient balance in ${fromAcc.name} (Available: Rs. ${toFixed2(currentBal)})`
        );
    }

    const displayCode = await nextDocumentCode(client, 'TRF');
    const doc = await createBusinessDocument(client, {
        kind: 'CASH_TRANSFER',
        displayCode,
        externalReference: reference,
        createdBy: actorUserId
    });
    const evt = await createPostingEvent(client, {
        documentId: doc.id,
        eventKind: 'CASH_TRANSFER',
        effectiveDate,
        actorUserId,
        eventKey: `transfer:${doc.id}`
    });

    await client.query(
        `INSERT INTO public.cash_transfers (document_id, from_account_id, to_account_id, amount, reference, narration)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [doc.id, fromAccountId, toAccountId, toFixed2(amt), reference, narration]
    );

    await postJournalEntry(client, {
        postingEventId: evt.id,
        entryKind: 'CASH_TRANSFER',
        lines: [
            { chartAccountId: toAcc.chart_account_id, debit: toFixed2(amt), credit: '0.00', description: narration || `Transfer from ${fromAcc.name}` },
            { chartAccountId: fromAcc.chart_account_id, debit: '0.00', credit: toFixed2(amt), description: narration || `Transfer to ${toAcc.name}` }
        ]
    });

    await recordAuditEvent(client, {
        actorUserId,
        action: 'CREATE_CASH_TRANSFER',
        targetDocumentId: doc.id,
        targetEntity: 'cash_transfers',
        targetId: doc.id,
        requestId,
        safeChangeSummary: { displayCode, fromAccountId, toAccountId, amount: toFixed2(amt) }
    });

    return { documentId: doc.id, displayCode, amount: toFixed2(amt), effectiveDate };
}

export async function listManualJournals(dbPool) {
    const result = await dbPool.query(`
        SELECT d.id, d.display_code AS "displayRef", e.effective_date::text AS date,
               v.reference, v.description AS "desc", SUM(l.debit)::numeric(18,2) AS amount,
               json_agg(json_build_object('account', a.id, 'accountName', a.name,
                   'debit', l.debit, 'credit', l.credit) ORDER BY l.line_number) AS lines
        FROM public.manual_journal_vouchers v
        JOIN public.business_documents d ON d.id = v.document_id
        JOIN public.journal_entries j ON j.id = v.journal_entry_id AND j.sealed = TRUE
        JOIN public.posting_events e ON e.id = j.posting_event_id
        JOIN public.journal_lines l ON l.journal_entry_id = j.id
        JOIN public.chart_accounts a ON a.id = l.chart_account_id
        GROUP BY d.id, d.display_code, e.effective_date, e.posting_seq, v.reference, v.description
        ORDER BY e.effective_date DESC, e.posting_seq DESC`);
    return result.rows;
}

export async function createManualJournal(client, { effectiveDate, description, reference = '', lines, actorUserId, requestId }) {
    const ids = [...new Set(lines.map(line => line.chartAccountId))];
    const eligible = await client.query(
        'SELECT id FROM public.chart_accounts WHERE id = ANY($1::uuid[]) AND active = TRUE AND manual_post_allowed = TRUE',
        [ids]
    );
    if (eligible.rows.length !== ids.length) {
        throw new ValidationError('Manual journal contains a restricted, inactive, or unknown account');
    }
    const displayCode = await nextDocumentCode(client, 'JV');
    const doc = await createBusinessDocument(client, {
        kind: 'MANUAL_JOURNAL',
        displayCode,
        createdBy: actorUserId
    });
    const evt = await createPostingEvent(client, {
        documentId: doc.id,
        eventKind: 'MANUAL_JOURNAL',
        effectiveDate,
        actorUserId,
        eventKey: `manual_jv:${doc.id}`
    });

    const journal = await postJournalEntry(client, {
        postingEventId: evt.id,
        entryKind: 'MANUAL',
        lines,
        manualVoucher: { documentId: doc.id, description, reference }
    });

    await recordAuditEvent(client, {
        actorUserId,
        action: 'CREATE_MANUAL_JOURNAL',
        targetDocumentId: doc.id,
        targetEntity: 'manual_journal_vouchers',
        targetId: doc.id,
        requestId,
        safeChangeSummary: { displayCode, totalDebit: journal.totalDebit }
    });

    return { documentId: doc.id, displayCode, journalId: journal.id, totalDebit: journal.totalDebit };
}

export async function getTrialBalance(dbPool, { asOfDate = '9999-12-31' } = {}) {
    const rows = await getAccountBalances(dbPool, { asOfDate });
    let sumDr = D(0);
    let sumCr = D(0);
    for (const r of rows) {
        sumDr = sumDr.plus(D(r.total_debit));
        sumCr = sumCr.plus(D(r.total_credit));
    }
    return {
        asOfDate,
        rows,
        totalDebit: toFixed2(sumDr),
        totalCredit: toFixed2(sumCr),
        difference: toFixed2(sumDr.minus(sumCr)),
        balanced: sumDr.eq(sumCr)
    };
}

// Statement is read from sealed accounting lines only, scoped to this liquidity account.
export async function getCashBankStatement(dbPool, { accountId, from = '1900-01-01', to = '9999-12-31' }) {
    const result = await dbPool.query(
        `SELECT c.name AS account_name, x.*
         FROM public.cash_bank_accounts c
         LEFT JOIN LATERAL (
             SELECT l.id, e.effective_date::text AS date, e.posting_seq, l.line_number,
                 d.display_code, j.entry_kind, ${liquidityPartyName} AS party, l.narration,
                 l.debit, l.credit
             FROM public.journal_lines l
             JOIN public.journal_entries j ON j.id = l.journal_entry_id AND j.sealed = TRUE
             JOIN public.posting_events e ON e.id = j.posting_event_id
             JOIN public.business_documents d ON d.id = e.document_id
             LEFT JOIN public.parties p ON p.id = l.party_id
             ${liquidityPartyJoins}
             WHERE l.chart_account_id = c.chart_account_id AND e.effective_date <= $2::date
         ) x ON TRUE
         WHERE c.id = $1
         ORDER BY x.date, x.posting_seq, x.line_number`,
        [accountId, to]
    );
    if (!result.rows.length) throw new NotFoundError('Cash / bank account not found');
    let opening = D(0), running = D(0), debit = D(0), credit = D(0);
    const rows = [];
    for (const line of result.rows) {
        if (!line.id) continue;
        const dr = D(line.debit), cr = D(line.credit);
        running = running.plus(dr).minus(cr);
        if (line.date < from) { opening = running; continue; }
        debit = debit.plus(dr); credit = credit.plus(cr);
        rows.push({ id: line.id, date: line.date, displayRef: line.display_code,
            stream: line.entry_kind, party: line.party || '', desc: line.narration || '',
            debit: toFixed2(dr), credit: toFixed2(cr), running: toFixed2(running) });
    }
    return { accountName: result.rows[0].account_name, opening: toFixed2(opening),
        rows, totalDebit: toFixed2(debit), totalCredit: toFixed2(credit), closing: toFixed2(running) };
}
