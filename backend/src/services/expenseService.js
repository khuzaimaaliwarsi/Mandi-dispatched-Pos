import { D, toFixed2 } from '../utils/money.js';
import { ConflictError, NotFoundError, ValidationError } from '../utils/errors.js';
import { nextDocumentCode } from './sequenceService.js';
import { createBusinessDocument, createPostingEvent, recordAuditEvent } from './documentService.js';
import { postJournalEntry, resolveSystemAccounts, reverseJournalEntry } from './accountingService.js';
import { getCashBankBalance } from './financeService.js';

export async function listExpenses(dbPool, { from = '', to = '', categoryId = '', cashBankAccountId = '', search = '' } = {}) {
    const params = [];
    const clauses = [];
    if (from) {
        params.push(from);
        clauses.push(`e.effective_date >= $${params.length}::date`);
    }
    if (to) {
        params.push(to);
        clauses.push(`e.effective_date <= $${params.length}::date`);
    }
    if (categoryId) {
        params.push(categoryId);
        clauses.push(`b.category_id = $${params.length}`);
    }
    if (cashBankAccountId) {
        params.push(cashBankAccountId);
        clauses.push(`b.cash_bank_account_id = $${params.length}`);
    }
    if (search.trim()) {
        params.push(`%${search.trim().toLowerCase()}%`);
        clauses.push(`(lower(d.display_code) LIKE $${params.length} OR lower(b.payee) LIKE $${params.length} OR lower(b.description) LIKE $${params.length})`);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const res = await dbPool.query(
        `SELECT
            b.document_id AS id, d.display_code, e.effective_date, b.category_id, b.category_name_snapshot,
            b.payee, b.amount, b.cash_bank_account_id, b.reference, b.description AS narration,
            (r.document_id IS NOT NULL) AS reversed,
            cb.name AS account_name, u.display_name AS actor
         FROM public.business_expenses b
         JOIN public.business_documents d ON d.id = b.document_id
         JOIN public.posting_events e ON e.document_id = b.document_id
         JOIN public.cash_bank_accounts cb ON cb.id=b.cash_bank_account_id
         JOIN public.users u ON u.id=e.actor_user_id
         LEFT JOIN public.expense_reversals r ON r.original_expense_id = b.document_id
         ${where}
         ORDER BY e.effective_date DESC, e.posting_seq DESC`,
        params
    );
    return res.rows;
}

export async function recordExpense(
    client,
    { categoryId, payee, amount, cashBankAccountId, effectiveDate, reference = '', narration = '', actorUserId, requestId }
) {
    const amt = D(amount);
    if (amt.lte(0)) throw new ValidationError('Expense amount must be positive');

    const catRes = await client.query('SELECT id, name, active FROM public.expense_categories WHERE id = $1', [categoryId]);
    if (catRes.rows.length === 0 || !catRes.rows[0].active) throw new NotFoundError('Active expense category not found');

    const cbRes = await client.query('SELECT id, chart_account_id, name, active FROM public.cash_bank_accounts WHERE id = $1 FOR UPDATE', [cashBankAccountId]);
    if (cbRes.rows.length === 0 || !cbRes.rows[0].active) throw new NotFoundError('Active Cash/Bank account not found');
    const cb = cbRes.rows[0];

    const bal = D(await getCashBankBalance(client, cb.chart_account_id, effectiveDate));
    if (bal.lt(amt)) {
        throw new ValidationError(`Insufficient balance in ${cb.name} (Available: Rs. ${toFixed2(bal)})`);
    }

    const displayCode = await nextDocumentCode(client, 'EXP');
    const doc = await createBusinessDocument(client, { kind: 'BUSINESS_EXPENSE', displayCode, externalReference: reference, createdBy: actorUserId });
    const evt = await createPostingEvent(client, { documentId: doc.id, eventKind: 'BUSINESS_EXPENSE', effectiveDate, actorUserId, eventKey: `exp:${doc.id}` });

    await client.query(
        `INSERT INTO public.business_expenses (document_id, category_id, category_name_snapshot, payee, amount, cash_bank_account_id, reference, description)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [doc.id, categoryId, catRes.rows[0].name, payee, toFixed2(amt), cashBankAccountId, reference, narration]
    );

    const sys = await resolveSystemAccounts(client, ['OPEX']);
    await postJournalEntry(client, {
        postingEventId: evt.id,
        entryKind: 'BUSINESS_EXPENSE',
        lines: [
            { chartAccountId: sys.get('OPEX').id, debit: toFixed2(amt), credit: '0.00', description: `${catRes.rows[0].name} — ${payee}` },
            { chartAccountId: cb.chart_account_id, debit: '0.00', credit: toFixed2(amt), description: `${catRes.rows[0].name} — ${payee}` }
        ]
    });

    await recordAuditEvent(client, {
        actorUserId,
        action: 'RECORD_BUSINESS_EXPENSE',
        targetDocumentId: doc.id,
        targetEntity: 'business_expenses',
        targetId: doc.id,
        requestId,
        safeChangeSummary: { displayCode, amount: toFixed2(amt), category: catRes.rows[0].name }
    });

    return { documentId: doc.id, displayCode, amount: toFixed2(amt) };
}

export async function reverseExpense(client, { expenseId, effectiveDate, reason, actorUserId, requestId }) {
    if (!String(reason || '').trim()) throw new ValidationError('Reversal reason is required');

    await client.query(`SELECT pg_advisory_xact_lock(hashtext('expense:' || $1))`, [expenseId]);
    const expRes = await client.query(
        `SELECT b.document_id, e.id AS event_id, j.id AS journal_id
         FROM public.business_expenses b
         JOIN public.posting_events e ON e.document_id = b.document_id
         JOIN public.journal_entries j ON j.posting_event_id = e.id
         WHERE b.document_id = $1`,
        [expenseId]
    );
    if (expRes.rows.length === 0) throw new NotFoundError('Business expense not found');

    const existingRev = await client.query('SELECT document_id FROM public.expense_reversals WHERE original_expense_id = $1 LIMIT 1', [expenseId]);
    if (existingRev.rows.length > 0) throw new ConflictError('ALREADY_REVERSED', 'Expense already reversed');

    const displayCode = await nextDocumentCode(client, 'EREV');
    const doc = await createBusinessDocument(client, { kind: 'EXPENSE_REVERSAL', displayCode, createdBy: actorUserId });
    const evt = await createPostingEvent(client, {
        documentId: doc.id,
        eventKind: 'EXPENSE_REVERSAL',
        effectiveDate,
        actorUserId,
        reversalOfEventId: expRes.rows[0].event_id,
        eventKey: `erev:${doc.id}`
    });

    await client.query(
        'INSERT INTO public.expense_reversals (document_id, original_expense_id, reason) VALUES ($1, $2, $3)',
        [doc.id, expenseId, reason]
    );

    await reverseJournalEntry(client, {
        originalJournalId: expRes.rows[0].journal_id,
        postingEventId: evt.id,
        entryKind: 'EXPENSE_REVERSAL'
    });

    await recordAuditEvent(client, {
        actorUserId,
        action: 'REVERSE_BUSINESS_EXPENSE',
        targetDocumentId: doc.id,
        targetEntity: 'expense_reversals',
        targetId: expenseId,
        requestId,
        safeChangeSummary: { displayCode, originalExpenseId: expenseId, reason }
    });

    return { documentId: doc.id, displayCode, originalExpenseId: expenseId };
}
