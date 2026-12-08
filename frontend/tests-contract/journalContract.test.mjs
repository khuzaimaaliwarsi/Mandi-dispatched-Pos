import test from 'node:test';
import assert from 'node:assert/strict';
import { buildJournalPayload, isManualJournalAccount } from '../src/features/finance/journalContract.js';
const cash = { id: '123e4567-e89b-42d3-a456-426614174000', active: true, manual_post_allowed: true };
const capital = { id: '123e4567-e89b-42d3-a456-426614174001', active: true, manual_post_allowed: true };
const restricted = { id: '123e4567-e89b-42d3-a456-426614174002', active: true, manual_post_allowed: false };
const input = { date: '2026-12-07', today: '2026-12-07', desc: 'Capital', reference: 'QA-JV-001', accounts: [cash, capital, restricted], lines: [{ account: cash.id, debit: '5000', credit: '' }, { account: capital.id, debit: '', credit: '5000' }] };
test('maps UI fields to canonical API contract', () => {
  assert.deepEqual(buildJournalPayload(input), { effectiveDate: input.date, description: 'Capital', reference: 'QA-JV-001', lines: [{ chartAccountId: cash.id, debit: '5000.00', credit: '0.00' }, { chartAccountId: capital.id, debit: '0.00', credit: '5000.00' }] });
});
test('rejects restricted, inactive and non-UUID accounts', () => {
  for (const a of [restricted, {...cash, active: false}, {...cash, id: '1-101'}]) assert.equal(isManualJournalAccount(a), false);
  assert.throws(() => buildJournalPayload({...input, lines: [{...input.lines[0], account: restricted.id}, input.lines[1]]}), /manual posting/);
});
test('rejects unbalanced, zero and both-sided lines', () => {
  for (const line of [{...input.lines[0], debit:'4999'}, {...input.lines[0], debit:'0'}, {...input.lines[0], credit:'1'}, {...input.lines[0], debit:'5000.001'}]) assert.throws(() => buildJournalPayload({...input, lines:[line,input.lines[1]]}));
});
test('rejects missing narration, malformed dates and future dates', () => {
  for (const patch of [{desc:''}, {date:'2026-02-30'}, {date:'2026-12-08'}, {date:''}]) assert.throws(() => buildJournalPayload({...input,...patch}));
});
