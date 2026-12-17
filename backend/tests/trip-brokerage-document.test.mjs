import test from 'node:test';
import assert from 'node:assert/strict';
import { readBusinessDocument } from '../src/services/businessDocumentRead.js';
import { renderDocumentHtml } from '../../frontend/src/lib/documentHtml.js';

const original = {broker_name_snapshot:'QA Test Broker',manual_amount:'1000.00',rate_per_kg:'0.000000',weight_kg:'10000.000000',amount:'1000.00',commodity:'Potato',trip_ref:'TRP-00007',obligation_id:'bill-7',paid:'500.00',credits:'0.00',outstanding:'500.00'};
const journal = {date:'2026-12-17',journal_ref:'TRP-00007',wip_code:'1-001',wip_name:'Trip work in progress',wip_debit:'1000.00',wip_credit:'0.00',ap_code:'2-001',ap_name:'Party payables',ap_debit:'0.00',ap_credit:'1000.00'};
function fixture({source=original,postings=[journal],kind='TRIP_BROKERAGE'}={}) {
  const calls=[];
  const db={async query(sql,args) {
    calls.push({sql,args});
    if(sql.includes('FROM public.business_documents d JOIN public.users')) return {rows:[{id:'broker-doc',kind,display_code:'TRP-00007-B1',date:'2026-12-17',actor:'QA User'}]};
    if(sql.includes('FROM public.company_profile')) return {rows:[]};
    if(sql.includes('FROM public.trip_brokerage b')) return {rows:source?[source]:[]};
    if(sql.includes('FROM public.obligations o')&&sql.includes('JOIN public.journal_lines a')) return {rows:postings};
    if(sql.includes('FROM public.posting_events e JOIN public.journal_entries')) return {rows:[]};
    throw new Error('Unexpected query: '+sql);
  }};
  return {db,calls};
}
const value=(doc,label)=>doc.summary.find(x=>x.label===label)?.value;
test('manual bill prints persisted brokerage, party, current balances and actual journal lines in both formats',async()=>{
  const {db,calls}=fixture();
  const doc=await readBusinessDocument(db,'TRP-00007-B1');
  assert.equal(doc.partyName,'QA Test Broker'); assert.equal(doc.status,'Posted');
  assert.equal(value(doc,'Total brokerage'),'Rs. 1,000.00');
  assert.equal(value(doc,'Net paid (current)'),'Rs. 500.00');
  assert.equal(value(doc,'Outstanding (current)'),'Rs. 500.00');
  assert.equal(doc.metadata.find(x=>x.label==='Brokerage method').value,'Manual Amount');
  assert.ok(!doc.details.some(x=>x.label==='Rate per KG'));
  assert.deepEqual(calls.at(-1).args,['bill-7']);
  assert.match(calls.at(-1).sql,/a\.obligation_id=o\.id/);
  assert.match(calls.at(-1).sql,/j\.sealed/);
  assert.match(calls.at(-1).sql,/w\.line_number=a\.line_number-1/);
  assert.match(calls.at(-1).sql,/w\.debit=a\.credit/);
  assert.match(calls.at(-2).sql,/a\.allocation_kind='REVERSAL'/);
  assert.match(calls.at(-2).sql,/c\.reversal_of_credit_id IS NULL/);
  for(const format of ['80mm','A4']) {
    const html=renderDocumentHtml(doc,format);
    for(const text of ['QA Test Broker','Manual Amount','Rs. 1,000.00','Rs. 500.00','Trip work in progress','Party payables','TRP-00007-B1','10,000 KG']) assert.ok(html.includes(text),`${format}: missing ${text}`);
  }
});
test('historical per KG document retains original amount and rate',async()=>{
  const {db}=fixture({source:{...original,manual_amount:null,rate_per_kg:'2.000000',weight_kg:'12000.000000',amount:'24000.00',paid:'0.00',outstanding:'24000.00'},postings:[{...journal,wip_debit:'24000.00',ap_credit:'24000.00'}]});
  const doc=await readBusinessDocument(db,'legacy');
  assert.equal(doc.metadata.find(x=>x.label==='Brokerage method').value,'Per KG');
  assert.equal(doc.details.find(x=>x.label==='Rate per KG').value,'Rs. 2.000000');
  assert.equal(value(doc,'Total brokerage'),'Rs. 24,000.00');
});
test('fully paid and credit-adjusted obligations use current stored totals, not estimated amounts',async()=>{
  const {db}=fixture({source:{...original,paid:'800.00',credits:'200.00',outstanding:'0.00'}});
  const doc=await readBusinessDocument(db,'paid');
  assert.equal(value(doc,'Outstanding (current)'),'Rs. 0.00');
  assert.equal(value(doc,'Net credits (current)'),'Rs. 200.00');
});
test('no matching sealed journal never fabricates a posting',async()=>{
  for(const postings of [[],[journal,journal]]) {
    const {db}=fixture({postings});
    const doc=await readBusinessDocument(db,'missing-posting');
    assert.equal(doc.status,'Posting not verified');
    assert.ok(!doc.details.some(x=>x.value.startsWith('Dr ')));
  }
});
test('missing brokerage source fails instead of producing a blank financial document',async()=>{
  const {db}=fixture({source:null});
  await assert.rejects(readBusinessDocument(db,'missing'),err=>err.statusCode===404);
});
test('other posting documents retain existing generic reader',async()=>{
  const {db}=fixture({kind:'TRIP_EXPENSE'});
  const doc=await readBusinessDocument(db,'other');
  assert.equal(doc.title,'Trip Expense — Posting Record');
  assert.equal(doc.status,'Registered');
});

test('purchased weight removes trailing decimal zeros without rounding or changing the stored weight',async()=>{
  for(const [weight,expected] of [['10000.000000','10,000 KG'],['12500.250000','12,500.25 KG'],['0.000001','0.000001 KG'],['123456789012.123456','123,456,789,012.123456 KG'],['10000','10,000 KG']]) {
    const source={...original,weight_kg:weight};
    const {db}=fixture({source});
    const doc=await readBusinessDocument(db,'weight');
    assert.equal(doc.details.find(x=>x.label==='Purchased weight').value,expected);
    assert.equal(source.weight_kg,weight);
    assert.equal(value(doc,'Total brokerage'),'Rs. 1,000.00');
    for(const format of ['80mm','A4']) assert.ok(renderDocumentHtml(doc,format).includes(expected));
  }
});
