import test from 'node:test';
import assert from 'node:assert/strict';
import { validateAttachmentSignature } from '../src/services/attachmentService.js';
import { recordExpense, reverseExpense } from '../src/services/expenseService.js';
import { getDashboardSummary } from '../src/services/reportService.js';

test('attachmentService validates magic bytes and rejects unsupported/spoofed files', () => {
    assert.doesNotThrow(() => validateAttachmentSignature('application/pdf', Buffer.from('%PDF-1.4\n')));
    assert.throws(() => validateAttachmentSignature('image/svg+xml', Buffer.from('<svg/>')), /Unsupported file type/);
    assert.throws(() => validateAttachmentSignature('application/pdf', Buffer.from('NOT_A_PDF')), /Invalid PDF file signature/);
});

test('recordExpense rejects insufficient cash balance and reverseExpense blocks double reversal', async () => {
    const fakeClient = {
        query: async (sql) => {
            if (sql.includes('FROM public.expense_categories')) return { rows: [{ id: 'c1', name: 'Rent', active: true }] };
            if (sql.includes('FROM public.cash_bank_accounts')) return { rows: [{ id: 'cb1', chart_account_id: 'coa1', name: 'Till', active: true }] };
            if (sql.includes('COALESCE(SUM(l.debit - l.credit)')) return { rows: [{ balance: '100.00' }] };
            if (sql.includes('FROM public.business_expenses b')) return { rows: [{ document_id: 'e1', event_id: 'ev1', journal_id: 'j1' }] };
            if (sql.includes('FROM public.expense_reversals')) return { rows: [{ document_id: 'rev1' }] };
            return { rows: [] };
        }
    };

    await assert.rejects(
        () => recordExpense(fakeClient, { categoryId: 'c1', payee: 'Ali', amount: '500.00', cashBankAccountId: 'cb1', effectiveDate: '2026-12-05', actorUserId: 'u1', requestId: 'r1' }),
        /Insufficient balance/
    );

    await assert.rejects(
        () => reverseExpense(fakeClient, { expenseId: 'e1', effectiveDate: '2026-12-05', reason: 'Duplicate', actorUserId: 'u1', requestId: 'r1' }),
        /already reversed/
    );
});

test('getDashboardSummary computes KPIs from DB aggregates', async () => {
    const fakePool = {
        query: async (sql) => {
            if (sql.includes('FROM public.trips')) return { rows: [{ active_trips: 2, closed_trips: 1 }] };
            return {
                rows: [
                    { system_key: null, account_type: 'Asset', account_group: 'Cash & Bank', total_debit: '1000.00', total_credit: '200.00' },
                    { system_key: 'AR', account_type: 'Asset', account_group: 'Current Assets', total_debit: '500.00', total_credit: '100.00' },
                    { system_key: 'TRREV', account_type: 'Income', account_group: 'Operating Revenue', total_debit: '0.00', total_credit: '700.00' },
                    { system_key: 'OPEX', account_type: 'Expense', account_group: 'Operating Expenses', total_debit: '150.00', total_credit: '0.00' }
                ]
            };
        }
    };

    const dash = await getDashboardSummary(fakePool, { asOfDate: '2026-12-05' });
    assert.equal(dash.kpis.activeTrips, 2);
    assert.equal(dash.kpis.closedTrips, 1);
    assert.equal(dash.kpis.liquidityTotal, '800.00');
    assert.equal(dash.kpis.partyReceivables, '400.00');
    assert.equal(dash.kpis.recognizedProfit, '550.00');
});
