import test from 'node:test';
import assert from 'node:assert/strict';
import { journalSchema } from '../src/routes/financeRoutes.js';
import { buildJournalPayload } from '../../frontend/src/features/finance/journalContract.js';
import { createManualJournal } from '../src/services/financeService.js';
const a = {id:'123e4567-e89b-42d3-a456-426614174000',active:true,manual_post_allowed:true};
const b = {...a,id:'123e4567-e89b-42d3-a456-426614174001'};
test('frontend submission passes actual backend Zod schema', () => {
  const body = buildJournalPayload({date:'2026-12-07',desc:'Capital',reference:'QA-JV-001',accounts:[a,b],lines:[{account:a.id,debit:'5000'},{account:b.id,credit:'5000'}]});
  assert.deepEqual(journalSchema.parse({...body,idempotencyKey:'qa-jv-contract'}), {...body,idempotencyKey:'qa-jv-contract'});
  assert.equal(journalSchema.safeParse({date:'2026-12-07',desc:'Capital',lines:[{account:a.id},{account:b.id}]}).success,false);
});
test('backend rejects restricted accounts before posting anything', async () => {
  let calls = 0;
  const client = {query: async () => { calls++; return {rows:[{id:a.id}]}; }};
  await assert.rejects(createManualJournal(client,{effectiveDate:'2026-12-07',description:'QA',lines:[{chartAccountId:a.id},{chartAccountId:b.id}]}), /restricted, inactive, or unknown/);
  assert.equal(calls,1);
});
