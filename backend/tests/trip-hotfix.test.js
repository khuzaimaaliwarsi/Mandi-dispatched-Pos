import test from 'node:test';
import assert from 'node:assert/strict';
import { createTripSchema, updateTripSchema } from '../src/routes/tripRoutes.js';
import { updateTrip } from '../src/services/tripService.js';

test('trip schemas preserve phone and distinct expense type; reject invalid edits', () => {
  const uuid = 'f7dff600-10b1-4e95-9bc3-f8f271551338';
  const data = createTripSchema.parse({registeredDate:'2026-12-08', truckRegistration:'ABC', originCity:'Multan', destinationCity:'Karachi', driverPhone:'03001234567', goods:[{commodity:'Onion',unitId:uuid,entryQty:1,entryRate:100}], expenses:[{expenseType:'AllahoAkbar',ledgerRole:'Other',amount:100,partyId:uuid}]});
  assert.equal(data.driverPhone,'03001234567');
  assert.equal(data.expenses[0].expenseType,'AllahoAkbar');
  assert.equal(data.expenses[0].ledgerRole,'Other');
  assert.equal(updateTripSchema.safeParse({version:'1',driverPhone:'030012345678'}).success,false);
  assert.equal(updateTripSchema.safeParse({version:'1',driverPhone:'abc'}).success,false);
  assert.equal(updateTripSchema.safeParse({version:'1',goods:[]}).success,false);
  assert.equal(updateTripSchema.parse({version:'1',driverPhone:'03001234567'}).driverPhone,'03001234567');
});

test('metadata edit binds driver phone and returns canonical ID, without rewriting financial rows', async () => {
  const id = 'f7dff600-10b1-4e95-9bc3-f8f271551338';
  const calls=[];
  const client={query:async(sql,params)=>{
    calls.push({sql,params});
    if(sql.includes('FOR UPDATE')) return {rows:[{status:'Arrived',version:'1',rd_party_id:null}]};
    if(sql.includes('FROM public.store_dispatch_trip_links')) return {rows:[]};
    if(sql.includes('UPDATE public.trips')) return {rows:[{document_id:id,driver_phone:params[8],version:'2'}]};
    if(sql.includes('INSERT INTO public.audit_events')) return {rows:[{id:'audit'}]};
    throw new Error('Unexpected SQL '+sql);
  }};
  const result=await updateTrip(client,{tripId:id,version:'1',driverPhone:'03001234567'});
  assert.equal(result.id,id); assert.equal(result.driver_phone,'03001234567');
  assert.equal(calls.find(c=>c.sql.includes('UPDATE public.trips')).params[8],'03001234567');
  assert.equal(calls.length,4);
  await assert.rejects(()=>updateTrip(client,{tripId:id,version:'2'}),/modified by another request/);
});

test('trip additions require an idempotency key and reject existing row IDs', () => {
  const id = 'f7dff600-10b1-4e95-9bc3-f8f271551338';
  const payload = { version: '1', additions: { effectiveDate:'2026-12-08', expenses:[{expenseType:'AllahoAkbar',ledgerRole:'Other',partyId:id,amount:200,paidAmount:0}] } };
  assert.equal(updateTripSchema.safeParse(payload).success,false);
  const good = updateTripSchema.parse({...payload,idempotencyKey:'add-test'});
  assert.equal(good.additions.expenses[0].expenseType,'AllahoAkbar');
  assert.deepEqual(good.additions.goods,[]);
  assert.equal(updateTripSchema.safeParse({...payload,idempotencyKey:'add-test',additions:{...payload.additions,expenses:[{...payload.additions.expenses[0],id}]}}).success,false);
});

test('append purchase, brokerage and AllahoAkbar credit expense without changing posted rows', async () => {
  const tripId='trip-1', calls=[];
  const client={query:async(sql,params=[])=>{
    calls.push({sql,params});
    if(sql.includes('SELECT * FROM public.trips') && sql.includes('FOR UPDATE')) return {rows:[{status:'At Store',version:'1',registered_date:'2020-01-01'}]};
    if(sql.includes('FROM public.store_dispatch_trip_links')) return {rows:[]};
    if(sql.includes('AS goods_offset')) return {rows:[{display_code:'TRP-00001',goods_offset:2,expense_offset:1}]};
    if(sql.includes('FROM public.accounting_periods')) return {rows:[]};
    if(sql.includes('INSERT INTO public.posting_events')) return {rows:[{id:`event-${params[1]}-${calls.length}`}]};
    if(sql.includes('FROM public.chart_accounts')) return {rows:[{id:'wip',system_key:'WIP'},{id:'ap',system_key:'AP'}]};
    if(sql.includes('FROM public.units')) return {rows:[{id:'kg',name:'KG',kg_per_unit:'1'}]};
    if(sql.includes('FROM public.parties')) return {rows:[{name:'QA Party'}]};
    if(sql.includes('INSERT INTO public.business_documents')) return {rows:[{id:params[1]}]};
    if(sql.includes('INSERT INTO public.trip_purchase_lines')) return {rows:[{purchase_amount:'1000.00',weight_kg:'2'}]};
    if(sql.includes('INSERT INTO public.trip_brokerage')) return {rows:[{amount:'100.00'}]};
    if(sql.includes('INSERT INTO public.trip_expenses')) return {rows:[]};
    if(sql.includes('INSERT INTO public.commodity_store_receipts')) return {rows:[]};
    if(sql.includes('INSERT INTO public.obligations')) return {rows:[{id:`ob-${params[0]}`}]};
    if(sql.includes('INSERT INTO public.journal_entries')) return {rows:[{id:'journal-1'}]};
    if(sql.includes('INSERT INTO public.journal_lines') || sql.includes('UPDATE public.journal_entries')) return {rows:[]};
    if(sql.includes('UPDATE public.trips')) return {rows:[{document_id:tripId,version:'2'}]};
    if(sql.includes('INSERT INTO public.audit_events')) return {rows:[{id:'audit'}]};
    throw new Error('Unexpected SQL '+sql);
  }};
  const additions={effectiveDate:'2020-01-02',goods:[{supplierId:'supplier',commodity:'Onion',unitId:'kg',entryQty:2,entryRate:500,paidAmount:0,brokerId:'broker',brokerageRatePerKg:50,brokerPaidAmount:0}],expenses:[{expenseType:'AllahoAkbar',ledgerRole:'Other',partyId:'other',amount:200,paidAmount:0}]};
  const result=await updateTrip(client,{tripId,version:'1',additions,actorUserId:'user'});
  assert.equal(result.documentId,tripId);
  assert.equal(calls.filter(c=>c.sql.includes('INSERT INTO public.commodity_store_receipts')).length,1);
  const docs=calls.filter(c=>c.sql.includes('INSERT INTO public.business_documents')).map(c=>c.params[1]);
  assert.deepEqual(docs,['TRP-00001-G3','TRP-00001-B3','TRP-00001-E2']);
  const expense=calls.find(c=>c.sql.includes('INSERT INTO public.trip_expenses'));
  assert.equal(expense.params[2],'AllahoAkbar'); assert.equal(expense.params[3],'Other');
  const journals=calls.filter(c=>c.sql.includes('INSERT INTO public.journal_lines'));
  assert.equal(journals.filter(c=>c.params[2]==='wip').reduce((n,c)=>n+Number(c.params[3]),0),1300);
  assert.equal(journals.filter(c=>c.params[2]==='ap').reduce((n,c)=>n+Number(c.params[4]),0),1300);
  assert.equal(calls.some(c=>/UPDATE public\.trip_(purchase_lines|expenses|brokerage)|DELETE FROM public\.trip_/.test(c.sql)),false);
});
