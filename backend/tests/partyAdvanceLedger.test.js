import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeParty, buildStatement, paymentHistory } from '../src/services/partyLedgerReadModel.js';

const row = (id, action, direction, kind, amount, date) => ({
  obligation_id: id, row_id: id + action, event_id: id + action, document_id: id,
  source_id: id, source_code: id, display_code: id, action, direction,
  obligation_kind: kind, amount, date, description: kind
});
test('supplier advance and later adjustment preserve cash and payable', () => {
  const rows = [
    row('bill1','ORIGIN','AP','SUPPLIER_PURCHASE','5000.00','2026-12-01'),
    row('bill1','SETTLEMENT','AP','SUPPLIER_PURCHASE','5000.00','2026-12-01'),
    row('adv','ORIGIN','AR','PARTY_ADVANCE_PAID','2000.00','2026-12-01'),
    row('bill2','ORIGIN','AP','SUPPLIER_PURCHASE','4000.00','2026-12-02'),
    row('adv','ADVANCE_APPLY','AR','PARTY_ADVANCE_PAID','2000.00','2026-12-02'),
    row('bill2','ADVANCE_APPLY','AP','SUPPLIER_PURCHASE','2000.00','2026-12-02')
  ];
  const before = summarizeParty(rows, '2026-12-01');
  assert.equal(before.advancePaid, '2000.00');
  const after = summarizeParty(rows, '2026-12-02');
  assert.equal(after.advancePaid, '0.00');
  assert.equal(after.payable, '2000.00');
  assert.equal(after.receivable, '0.00');
  assert.equal(after.grossBilled, '9000.00');
  assert.equal(after.totalPaid, '7000.00');
  assert.equal(buildStatement({id:'party'}, rows, {to:'2026-12-02',currentDate:'2026-12-02'}).closingBalance, '-2000.00');
});
test('received advance offsets a later receivable without counting another receipt', () => {
  const rows = [
    row('adv','ORIGIN','AP','PARTY_ADVANCE_RECEIVED','2000.00','2026-12-01'),
    row('bill','ORIGIN','AR','SAAFI_BIKRI','4000.00','2026-12-02'),
    row('adv','ADVANCE_APPLY','AP','PARTY_ADVANCE_RECEIVED','2000.00','2026-12-02'),
    row('bill','ADVANCE_APPLY','AR','SAAFI_BIKRI','2000.00','2026-12-02')
  ];
  const s = summarizeParty(rows, '2026-12-02');
  assert.equal(s.receivable, '2000.00');
  assert.equal(s.payable, '0.00');
  assert.equal(s.grossReceived, '2000.00');
  assert.equal(paymentHistory(rows, '2026-12-02').length, 1);
});
