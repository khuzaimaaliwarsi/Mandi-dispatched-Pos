import test from 'node:test';
import assert from 'node:assert/strict';
import { getPeriodTrialBalance, getLiquidityCashBook } from '../src/services/financeReadReports.js';

const period = { from: '0001-01-01', to: '2026-12-06' };
const tbRows = [
    { key: 'cash', code: '1', name: 'Main Cash', type: 'Asset', opening_net: '0', period_dr: '500000.00', period_cr: '50000.00' },
    { key: 'bank', code: '2', name: 'HBL Bank', type: 'Asset', opening_net: '0', period_dr: '250000.00', period_cr: '0' },
    { key: 'equity', code: '3', name: 'Opening Equity', type: 'Equity', opening_net: '0', period_dr: '0', period_cr: '700000.00' }
];
test('period trial balance reports gross movements and net closing balances separately', async () => {
    const db = { query: async (sql, args) => { assert.match(sql, /j\.sealed = TRUE/); assert.deepEqual(args, [period.from, period.to]); return { rows: tbRows }; } };
    const out = await getPeriodTrialBalance(db, period);
    assert.equal(out.rows[0].closingDr, '450000.00');
    assert.equal(out.rows[1].closingDr, '250000.00');
    assert.equal(out.totals.periodDr, '750000.00');
    assert.equal(out.totals.periodCr, '750000.00');
    assert.equal(out.totals.closingDr, '700000.00');
    assert.equal(out.totals.closingCr, '700000.00');
    assert.equal(out.closingDiff, '0.00');
    assert.equal(out.balanced, true);
});
const row = (id, date, account, event_kind, debit, credit) => ({ id, date, account, event_kind, debit, credit, display_code: id, description: event_kind });
const liquidity = [row('O1', '2026-12-05', 'Main Cash', 'CASH_BANK_OPENING', '500000.00','0'), row('O2', '2026-12-05','HBL Bank','CASH_BANK_OPENING','200000.00','0'), row('T1','2026-12-06','HBL Bank','CASH_TRANSFER','50000.00','0'), row('T2','2026-12-06','Main Cash','CASH_TRANSFER','0','50000.00')];
const fakeDb = { query: async (sql, args) => { assert.match(sql, /cash_bank_accounts c/); assert.match(sql, /j\.sealed = TRUE/); assert.match(sql, /ORDER BY e\.effective_date, e\.posting_seq/); return { rows: args[0] ? liquidity.filter(x => x.account === args[0]) : liquidity }; } };
test('cash book includes liquidity only and preserves transfer totals', async () => {
    const out = await getLiquidityCashBook(fakeDb, period);
    assert.equal(out.rows.length, 4); assert.equal(out.totalIn,'750000.00'); assert.equal(out.totalOut,'50000.00'); assert.equal(out.closing,'700000.00');
    assert.equal(out.rows[3].running, '700000.00');
});
test('date range and movement filter retain actual closing liquidity', async () => {
    const out = await getLiquidityCashBook(fakeDb, { ...period, from: '2026-12-06', stream: 'Transfer' });
    assert.equal(out.opening,'700000.00'); assert.equal(out.rows.length,2); assert.equal(out.totalIn,'50000.00'); assert.equal(out.totalOut,'50000.00'); assert.equal(out.closing,'700000.00');
});
test('individual cash scope reconciles after transfer', async () => {
    const out = await getLiquidityCashBook(fakeDb, { ...period, accountKey: 'Main Cash' });
    assert.equal(out.closing,'450000.00');
});
test('period opening and closing totals include pre-period balances', async () => {
    const rows = [{ ...tbRows[0], opening_net: '500000.00', period_dr: '0' }, { ...tbRows[1], opening_net: '200000.00', period_dr: '50000.00' }, { ...tbRows[2], opening_net: '-700000.00', period_cr: '0' }];
    const out = await getPeriodTrialBalance({ query: async () => ({ rows }) }, { ...period, from: '2026-12-06' });
    assert.equal(out.totals.openingDr,'700000.00'); assert.equal(out.totals.openingCr,'700000.00'); assert.equal(out.totals.periodDr,'50000.00'); assert.equal(out.totals.periodCr,'50000.00'); assert.equal(out.totals.closingDr,'700000.00'); assert.equal(out.balanced,true);
});
