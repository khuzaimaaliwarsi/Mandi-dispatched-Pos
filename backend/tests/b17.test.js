import test from 'node:test';
import assert from 'node:assert/strict';
import { postJournalEntry, reverseJournalEntry } from '../src/services/accountingService.js';
import { updateUnit } from '../src/services/settingsService.js';
import { createParty } from '../src/services/partyService.js';
import { createCashTransfer, getTrialBalance } from '../src/services/financeService.js';

test('accountingService rejects unbalanced journals and seals balanced journals', async () => {
    const queries = [];
    const fakeClient = {
        query: async (sql, params) => {
            queries.push({ sql, params });
            if (sql.includes('INSERT INTO public.journal_entries')) {
                return { rows: [{ id: 'je-1', posting_event_id: params[0], entry_kind: params[1], sealed: false }] };
            }
            return { rows: [] };
        }
    };

    await assert.rejects(
        () => postJournalEntry(fakeClient, { postingEventId: 'pe-1', entryKind: 'TEST', lines: [{ chartAccountId: 'a1', debit: '10.00' }] }),
        /at least 2 lines/
    );

    await assert.rejects(
        () =>
            postJournalEntry(fakeClient, {
                postingEventId: 'pe-1',
                entryKind: 'TEST',
                lines: [
                    { chartAccountId: 'a1', debit: '100.00' },
                    { chartAccountId: 'a2', credit: '90.00' }
                ]
            }),
        /Unbalanced journal entry/
    );

    const je = await postJournalEntry(fakeClient, {
        postingEventId: 'pe-1',
        entryKind: 'TEST',
        lines: [
            { chartAccountId: 'a1', debit: '100.00' },
            { chartAccountId: 'a2', credit: '100.00' }
        ]
    });
    assert.equal(je.sealed, true);
    assert.equal(je.totalDebit, '100.00');
    assert.ok(queries.some((q) => q.sql.includes('SET sealed = TRUE')));
});

test('accountingService.reverseJournalEntry inverts lines and blocks double reversal', async () => {
    let reversed = false;
    const fakeClient = {
        query: async (sql, params) => {
            if (sql.includes('WHERE reversal_of_entry_id = $1')) {
                return { rows: reversed ? [{ id: 'je-rev' }] : [] };
            }
            if (sql.includes('FROM public.journal_lines')) {
                return {
                    rows: [
                        { chart_account_id: 'a1', debit: '250.00', credit: '0.00', party_id: 'p1', obligation_id: null, trip_id: null, lot_id: null, narration: 'Orig' },
                        { chart_account_id: 'a2', debit: '0.00', credit: '250.00', party_id: null, obligation_id: null, trip_id: null, lot_id: null, narration: 'Orig' }
                    ]
                };
            }
            if (sql.includes('INSERT INTO public.journal_entries')) {
                reversed = true;
                return { rows: [{ id: 'je-rev', posting_event_id: params[0], entry_kind: params[1], sealed: false }] };
            }
            return { rows: [] };
        }
    };

    const rev = await reverseJournalEntry(fakeClient, { originalJournalId: 'je-1', postingEventId: 'pe-2', entryKind: 'REV' });
    assert.equal(rev.lines[0].credit, '250.00');
    assert.equal(rev.lines[1].debit, '250.00');

    await assert.rejects(
        () => reverseJournalEntry(fakeClient, { originalJournalId: 'je-1', postingEventId: 'pe-3', entryKind: 'REV' }),
        /already been reversed/
    );
});

test('settingsService.updateUnit blocks system unit modification', async () => {
    const fakeClient = {
        query: async () => ({ rows: [{ id: 'u-kg', system: true }] })
    };
    await assert.rejects(
        () => updateUnit(fakeClient, { id: 'u-kg', name: 'Changed', actorUserId: 'u-1', requestId: 'r-1' }),
        /System units cannot be modified/
    );
});

test('partyService.createParty blocks duplicate role+name+phone', async () => {
    const fakeClient = {
        query: async () => ({ rows: [{ id: 'p-1' }] })
    };
    await assert.rejects(
        () => createParty(fakeClient, { name: 'Ali', phone: '0300', ledgerRole: 'Supplier', actorUserId: 'u-1', requestId: 'r-1' }),
        /already exists/
    );
});

test('financeService.createCashTransfer blocks same account and insufficient balance', async () => {
    const fakeClient = {
        query: async (sql) => {
            if (sql.includes('FROM public.cash_bank_accounts')) {
                return {
                    rows: [
                        { id: 'c1', chart_account_id: 'coa-1', name: 'Till', active: true },
                        { id: 'c2', chart_account_id: 'coa-2', name: 'Bank', active: true }
                    ]
                };
            }
            if (sql.includes('COALESCE(SUM(l.debit - l.credit)')) {
                return { rows: [{ balance: '50.00' }] };
            }
            return { rows: [] };
        }
    };

    await assert.rejects(
        () => createCashTransfer(fakeClient, { fromAccountId: 'c1', toAccountId: 'c1', amount: '10.00', effectiveDate: '2026-12-05', actorUserId: 'u-1', requestId: 'r-1' }),
        /must be different/
    );

    await assert.rejects(
        () => createCashTransfer(fakeClient, { fromAccountId: 'c1', toAccountId: 'c2', amount: '100.00', effectiveDate: '2026-12-05', actorUserId: 'u-1', requestId: 'r-1' }),
        /Insufficient balance/
    );
});

test('financeService.getTrialBalance reconciles totalDebit and totalCredit', async () => {
    const fakePool = {
        query: async () => ({
            rows: [
                { chart_account_id: '1', code: '1-101', name: 'Cash', total_debit: '500.00', total_credit: '0.00' },
                { chart_account_id: '2', code: '4-001', name: 'EQ', total_debit: '0.00', total_credit: '500.00' }
            ]
        })
    };
    const tb = await getTrialBalance(fakePool, { asOfDate: '2026-12-05' });
    assert.equal(tb.balanced, true);
    assert.equal(tb.difference, '0.00');
});
