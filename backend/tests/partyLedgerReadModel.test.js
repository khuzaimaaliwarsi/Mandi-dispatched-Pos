import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeParty, buildStatement, paymentHistory, assertJournalReconciliation } from '../src/services/partyLedgerReadModel.js';
const date='2026-12-06';
let seq=0;
function row(overrides={}) {
    const id=String(++seq);
    return { party_id:'p', obligation_id:'ob', direction:'AP', obligation_kind:'SUPPLIER_PURCHASE', date, action:'ORIGIN', amount:'200000.00', event_id:id, row_id:id, document_id:'d'+id, source_id:'source', display_code:'REF'+id, source_code:'BILL', description:'test', ...overrides };
}
const base=()=>[row(), row({action:'SETTLEMENT',amount:'50000.00',voucher_id:'v1'})];
test('supplier purchase and partial settlement reconcile',()=>{
    const b=summarizeParty(base(),date);
    assert.equal(b.grossBilled,'200000.00');assert.equal(b.totalPaid,'50000.00');assert.equal(b.payable,'150000.00');assert.equal(b.receivable,'0.00');
});
test('all payable roles use same read model; receipt roles use AR',()=>{
    for(const role of ['Supplier','Broker','Labour','Selector','Transporter','Direct Vendor','Other','Bardana Vendor','Receiver','Bardana Customer']) {
        const direction=['Receiver','Bardana Customer'].includes(role)?'AR':'AP';
        const s=buildStatement({id:'p',ledger_role:role},[row({direction}),row({direction,action:'SETTLEMENT',amount:'50000.00'})],{to:date,currentDate:date});
        assert.equal(s.party.type,role);assert.equal(s.closingBalance,direction==='AR'?'150000.00':'-150000.00');
        assert.equal(s.events[0].obligation.id,'ob');assert.equal(s.events[0].currentDue,'150000.00');
    }
});
test('paid labour has zero payable but retains expense and payment',()=>{
    const b=summarizeParty([row({amount:'5000.00'}),row({action:'SETTLEMENT',amount:'5000.00'})],date);
    assert.equal(b.grossBilled,'5000.00');assert.equal(b.totalPaid,'5000.00');assert.equal(b.payable,'0.00');
});
test('credit, settlement reversal and period cut-off',()=>{
    const rows=[row({date:'2026-12-05'}),row({action:'SETTLEMENT',amount:'50000.00'}),row({action:'CREDIT',amount:'10000.00'}),row({action:'REVERSAL',amount:'50000.00',date:'2026-12-07'})];
    assert.equal(summarizeParty(rows,date).payable,'140000.00');assert.equal(summarizeParty(rows,'2026-12-07').payable,'190000.00');
    const s=buildStatement({id:'p'},rows,{from:date,to:date,currentDate:'2026-12-07'});assert.equal(s.balanceForward,'-200000.00');assert.equal(s.periodDebit,'60000.00');assert.equal(s.closingBalance,'-140000.00');
});
test('supplier return creating refund receivable retains correct return total',()=>{
    const s=summarizeParty([...base(),row({action:'CREDIT',amount:'150000.00'}),row({obligation_id:'ref',direction:'AR',obligation_kind:'SUPPLIER_REFUND',amount:'10000.00'})],date);
    assert.equal(s.returnsTotal,'160000.00');assert.equal(s.payable,'0.00');assert.equal(s.receivable,'10000.00');
});
test('POS void due credit and collected refund offset without double counting',()=>{
    const rows=[row({direction:'AR'}),row({direction:'AR',action:'SETTLEMENT',amount:'50000.00'}),row({direction:'AR',action:'CREDIT',amount:'150000.00'}),row({direction:'AR',obligation_id:null,action:'REFUND',amount:'50000.00'})];
    const s=buildStatement({id:'p'},rows,{to:date,currentDate:date});assert.equal(s.balancesAsOfTo.totalBilled,'0.00');assert.equal(s.balancesAsOfTo.totalReceived,'0.00');assert.equal(s.closingBalance,'0.00');
});
test('voucher history groups multiple allocations without duplicating voucher total',()=>{
    const rows=[row({action:'SETTLEMENT',voucher_id:'v',amount:'20000.00'}),row({action:'SETTLEMENT',voucher_id:'v',amount:'30000.00',source_code:'BILL2'})];const v=paymentHistory(rows,date);assert.equal(v.length,1);assert.equal(v[0].paid,'50000.00');assert.equal(v[0].bills.length,2);
});
test('sealed journal guard rejects inconsistent balances and keeps parties separate',async()=>{
    const rows=[...base(),row({party_id:'other',obligation_id:'other',amount:'10000.00'})];
    const db={query:async()=>({rows:[{party_id:'p',system_key:'AP',balance:'-150000.00'},{party_id:'other',system_key:'AP',balance:'-10000.00'}]})};await assertJournalReconciliation(db,['p','other'],rows,date);
    await assert.rejects(assertJournalReconciliation({query:async()=>({rows:[]})},['p'],rows,date),/does not reconcile/);
});
