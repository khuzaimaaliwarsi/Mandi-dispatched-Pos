import test from 'node:test';
import assert from 'node:assert/strict';
import { postJournalEntry } from '../src/services/accountingService.js';
import { createManualJournal } from '../src/services/financeService.js';

const lines = [{chartAccountId:'cash',debit:'5000.00',credit:'0.00'},
               {chartAccountId:'capital',debit:'0.00',credit:'5000.00'}];
function fakeClient() {
    const order = [];
    let sealed = false;
    let voucher = false;
    const client = { async query(sql, args = []) {
        const q = sql.replace(/\s+/g,' ').trim();
        if (q.startsWith('SELECT id FROM public.chart_accounts')) return {rows:lines.map(l=>({id:l.chartAccountId}))};
        if (q.startsWith('SELECT last_number')) return {rows:[{last_number:0}]};
        if (q.startsWith('UPDATE public.document_sequences')) return {rows:[]};
        if (q.startsWith('INSERT INTO public.business_documents')) return {rows:[{id:'doc'}]};
        if (q.includes('FROM public.accounting_periods')) return {rows:[]};
        if (q.startsWith('INSERT INTO public.posting_events')) return {rows:[{id:'event'}]};
        if (q.startsWith('INSERT INTO public.journal_entries')) {order.push('header'); return {rows:[{id:'journal',sealed:false}]};}
        if (q.startsWith('INSERT INTO public.journal_lines')) {assert.equal(sealed,false);order.push('line');return {rows:[]};}
        if (q.startsWith('INSERT INTO public.manual_journal_vouchers')) {
            assert.equal(sealed,false,'DB guard rejects linking an already sealed journal');
            assert.deepEqual(args,['doc','journal','QA capital','QA-JV-001']);
            assert.equal(voucher,false);voucher=true;order.push('voucher');return {rows:[]};
        }
        if (q.startsWith('UPDATE public.journal_entries SET sealed')) {sealed=true;order.push('seal');return {rows:[]};}
        if (q.startsWith('INSERT INTO public.audit_events')) {assert.equal(sealed,true);order.push('audit');return {rows:[{id:'audit'}]};}
        throw Error('Unexpected SQL: '+q);
    }};
    return {client,order};
}
test('manual voucher is inserted once before seal through actual service', async()=>{
    const {client,order}=fakeClient();
    const result=await createManualJournal(client,{effectiveDate:'2026-12-07',description:'QA capital',reference:'QA-JV-001',lines,actorUserId:'user',requestId:'request'});
    assert.deepEqual(order,['header','line','line','voucher','seal','audit']);
    assert.equal(result.totalDebit,'5000.00');
});
test('normal non-manual journal still seals without a manual voucher',async()=>{
    const {client,order}=fakeClient();
    await postJournalEntry(client,{postingEventId:'event',entryKind:'CASH_TRANSFER',lines});
    assert.deepEqual(order,['header','line','line','seal']);
});
test('manual journal without linkage rejects before any write',async()=>{
    const {client,order}=fakeClient();
    await assert.rejects(postJournalEntry(client,{postingEventId:'event',entryKind:'MANUAL',lines}),/requires its voucher/);
    assert.deepEqual(order,[]);
});
test('unbalanced manual journal rejects before header insert',async()=>{
    const {client,order}=fakeClient();
    await assert.rejects(postJournalEntry(client,{postingEventId:'event',entryKind:'MANUAL',manualVoucher:{documentId:'doc',description:'QA capital'},lines:[lines[0],{...lines[1],credit:'4999.00'}]}),/Unbalanced/);
    assert.deepEqual(order,[]);
});
