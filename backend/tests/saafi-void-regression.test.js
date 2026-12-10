import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { createTrip, appendSaafiBikri, closeTrip, voidSaafiBikri } from '../src/services/tripService.js';
import { postSettlement, reverseSettlement, listOpenObligations } from '../src/services/settlementService.js';
import { createParty } from '../src/services/partyService.js';
import { createCashBankAccount, getCashBankBalance } from '../src/services/financeService.js';
import { loadLedgerRows, summarizeParty, assertJournalReconciliation } from '../src/services/partyLedgerReadModel.js';
import { getPeriodTrialBalance } from '../src/services/financeReadReports.js';
import { readOperatingPL, readBalanceSheet, readRefunds, readDashboard } from '../src/services/readModels.js';
import { todayKarachi } from '../src/utils/dates.js';
import { getTripPaymentHistory } from '../src/services/tripPaymentHistory.js';

// Explicit opt-in; never connect to a remote or production database.
const url = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
const enabled = process.env.RUN_SAAFI_VOID_QA === '1';
const expectedDatabases = ['mandi_dispatch_erp', 'mandi_dispatch_erp_test'];
const cents = value => Math.round(Number(value) * 100); // Only for small test fixture assertions.

test('Saafi void: full, partial and unpaid; receipt links, AR credits, journals and duplicate protection', { skip: !enabled }, async () => {
    assert.ok(url, 'Local database URL required');
    const parsed = new URL(url);
    assert.ok(['postgres:', 'postgresql:'].includes(parsed.protocol));
    assert.equal(parsed.hostname, '127.0.0.1', 'Only literal 127.0.0.1 is allowed');
    assert.ok(expectedDatabases.includes(parsed.pathname.slice(1)), 'Unexpected database name');
    // Use explicit parameters rather than accepting URL query options that could redirect a connection.
    const pool = new pg.Pool({ host: '127.0.0.1', port: Number(parsed.port || 5432),
        database: parsed.pathname.slice(1), user: decodeURIComponent(parsed.username),
        password: decodeURIComponent(parsed.password), ssl: false, connectionTimeoutMillis: 5000 });
    let client;
    try {
        client = await pool.connect();
        const actual = (await client.query('SELECT current_database() AS db, host(inet_server_addr()) AS host')).rows[0];
        assert.ok(expectedDatabases.includes(actual.db));
        assert.equal(actual.host, '127.0.0.1');
        await client.query('BEGIN');
        const actor = (await client.query('SELECT id FROM public.users LIMIT 1')).rows[0];
        assert.ok(actor, 'An existing local user is required');
        const unit = (await client.query("SELECT id FROM public.units WHERE code='UNIT-KG' AND active")).rows[0];
        assert.ok(unit, 'Active KG unit required');
        const date = todayKarachi();
        const context = { actorUserId: actor.id, requestId: `void-qa-${randomUUID()}` };
        const suffix = randomUUID().slice(0,8);
        const supplier = await createParty(client, { ...context, name: `Void QA Supplier ${suffix}`, ledgerRole:'Supplier' });
        const bank = await createCashBankAccount(client, { ...context, kind:'BANK', name:`Void QA Bank ${suffix}`, openingDate:date, openingBalance:'1000.00' });
        const empty = await createCashBankAccount(client, { ...context, kind:'CASH', name:`Void QA Empty ${suffix}`, openingDate:date, openingBalance:'0.00' });
        const filters = {from:date,to:date};
        for (const [label, payment] of [['full',120000], ['partial',75000], ['unpaid',0]]) {
            const rd = await createParty(client, { ...context, name:`Void QA RD ${label} ${suffix}`, ledgerRole:'Receiver' });
            const trip = await createTrip(client, { ...context, registeredDate:date, truckRegistration:`QA-${label}-${suffix}`, originCity:'Multan', destinationCity:'Karachi', rdPartyId:rd.id, goods:[{commodity:'Potato',unitId:unit.id,entryQty:100,entryRate:500,supplierId:supplier.id,paidAmount:0}] });
            // Multiple sale obligations. The first receipt spans both bills in the partial case.
            await appendSaafiBikri(client, { ...context, tripId:trip.id,effectiveDate:date,netAmount:'60000.00',soldKg:50,confirmArrival:true });
            await appendSaafiBikri(client, { ...context, tripId:trip.id,effectiveDate:date,netAmount:'60000.00',soldKg:50 });
            await closeTrip(client, { ...context,tripId:trip.id,effectiveDate:date });
            const vouchers = [];
            if (payment) {
                const parts = payment === 120000 ? [75000,45000] : [payment];
                for (const amount of parts) vouchers.push(await postSettlement(client,{...context,partyId:rd.id,direction:'RECEIPT',scope:{type:'TRIP',tripId:trip.id},mode:'OLDEST_FIRST',amount:String(amount),effectiveDate:date,cashBankAccountId:bank.id}));
            }
            await client.query('SET CONSTRAINTS ALL IMMEDIATE');
            await client.query('SET CONSTRAINTS ALL DEFERRED');
            const beforeHistory = await getTripPaymentHistory(client, trip.id);
            assert.equal(beforeHistory.length, vouchers.length);
            assert.equal(beforeHistory.reduce((n,v)=>n+cents(v.amount),0), payment*100);
            assert.ok(beforeHistory.every(v=>v.date===date && v.voucher && v.displayVoucher && v.method && v.allocations.length));
            const beforePL = await readOperatingPL(client,filters);
            const beforeCash = await getCashBankBalance(client,bank.chart_account_id,date);
            const beforeBS = await readBalanceSheet(client,{asOfDate:date});
            const beforeDue = 120000-payment;
            const beforeDashboard=(await readDashboard(client,{asOfDate:date})).metrics;
            const priorDate=new Date(Date.parse(date+'T00:00:00Z')-86400000).toISOString().slice(0,10);
            const priorCollection=(await readDashboard(client,{asOfDate:priorDate})).metrics.collectionProgress;
            if (payment) {
                await assert.rejects(() => voidSaafiBikri(client,{...context,tripId:trip.id,effectiveDate:date,reason:'Insufficient cash test',cashBankAccountId:empty.id}),/Insufficient refund account balance/);
                assert.equal((await client.query('SELECT 1 FROM public.sale_voids WHERE trip_id=$1',[trip.id])).rowCount,0);
            }
            const result=await voidSaafiBikri(client,{...context,tripId:trip.id,effectiveDate:date,reason:`QA ${label} void`,cashBankAccountId:payment?bank.id:null});
            // This executes the same deferred constraint that caused HTTP 500 / 23514.
            await client.query('SET CONSTRAINTS ALL IMMEDIATE');
            await client.query('SET CONSTRAINTS ALL DEFERRED');
            assert.equal(cents(result.actualRefund),payment*100);
            assert.equal(cents(result.cancelledDue),beforeDue*100);
            const allocations=await client.query(`SELECT a.amount, a.refunded_receipt_allocation_id, r.amount AS original_amount, r.obligation_id=a.obligation_id AS same_bill
                FROM public.sale_voids sv JOIN public.voucher_allocations a ON a.voucher_id=sv.refund_voucher_id
                JOIN public.voucher_allocations r ON r.id=a.refunded_receipt_allocation_id WHERE sv.document_id=$1 AND a.allocation_kind='SALE_REFUND'`,[result.documentId]);
            assert.equal(allocations.rows.reduce((sum,a)=>sum+cents(a.amount),0),payment*100);
            assert.equal(allocations.rows.length,payment===120000?3:payment?2:0);
            assert.ok(allocations.rows.every(a=>a.same_bill&&a.amount===a.original_amount));
            const history = await getTripPaymentHistory(client, trip.id);
            assert.equal(history.length, vouchers.length+(payment ? 1 : 0));
            assert.equal(history.reduce((n,v)=>n+cents(v.amount),0),0);
            assert.ok(history.every(v=>v.date===date && v.voucher && v.displayVoucher && v.method && v.allocations.length));
            if (payment) {
                const refund = history.find(v=>cents(v.amount)<0);
                assert.equal(cents(refund.amount),-payment*100);
                assert.equal(refund.allocations.length,2);
                assert.ok(refund.allocations.every(ref=>/-S[0-9]+$/.test(ref)));
            }
            const ledger=await loadLedgerRows(client,[rd.id]);
            const summary=summarizeParty(ledger,date);
            assert.equal(summary.receivable,'0.00'); assert.equal(summary.totalReceived,'0.00');
            assert.equal(summary.totalBilled,'0.00');
            await assertJournalReconciliation(client,[rd.id],ledger,date);
            assert.equal((await listOpenObligations(client,{partyId:rd.id,direction:'AR'})).length,0);
            const afterDashboard=(await readDashboard(client,{asOfDate:date})).metrics;
            const beforeCollection=beforeDashboard.collectionProgress;
            const afterCollection=afterDashboard.collectionProgress;
            assert.equal(cents(beforeCollection.settled)-cents(afterCollection.settled),payment*100);
            assert.equal(cents(beforeCollection.remaining)-cents(afterCollection.remaining),beforeDue*100);
            const denominator=cents(afterCollection.settled)+cents(afterCollection.remaining);
            assert.equal(afterCollection.percent,denominator>0?Number((cents(afterCollection.settled)*100/denominator).toFixed(2)):0);
            assert.deepEqual(afterDashboard.paymentProgress,beforeDashboard.paymentProgress);
            assert.deepEqual((await readDashboard(client,{asOfDate:priorDate})).metrics.collectionProgress,priorCollection);
            console.log(`PASS: dashboard net collection ${label} void, refund=${payment}, cancelled due=${beforeDue}`);
            const afterPL=await readOperatingPL(client,filters);
            assert.equal(cents(beforePL.netProfit)-cents(afterPL.netProfit),12000000);
            assert.deepEqual(afterPL.directCosts,beforePL.directCosts);
            assert.equal(cents(beforeCash)-cents(await getCashBankBalance(client,bank.chart_account_id,date)),payment*100);
            const afterBS=await readBalanceSheet(client,{asOfDate:date});
            assert.equal(afterBS.balanced,true);
            assert.equal(afterBS.totalLiabilities,beforeBS.totalLiabilities);
            assert.equal(cents(beforeBS.totalAssets)-cents(afterBS.totalAssets),12000000);
            assert.equal((await getPeriodTrialBalance(client,filters)).balanced,true);
            const refundReport=await readRefunds(client,filters);
            assert.equal(refundReport.rows.filter(r=>r.ref===result.documentId).length,1);
            await assert.rejects(()=>voidSaafiBikri(client,{...context,tripId:trip.id,effectiveDate:date,reason:'Duplicate',cashBankAccountId:bank.id}),err=>err.code==='ALREADY_VOIDED');
            if (vouchers.length) {
                await client.query('SAVEPOINT refund_reversal_check');
                await assert.rejects(()=>reverseSettlement(client,{...context,voucherId:vouchers[0].documentId,effectiveDate:date,reason:'Duplicate payout'}),err=>err.code==='RECEIPT_ALREADY_REFUNDED');
                await client.query('ROLLBACK TO SAVEPOINT refund_reversal_check');
                await client.query('RELEASE SAVEPOINT refund_reversal_check');
            }
            console.log(`PASS: ${label} Saafi Bikri void, refund=${payment}, cancelled AR=${beforeDue}`);
        }
    } finally {
        if(client){try{await client.query('ROLLBACK');}finally{client.release();}}
        await pool.end();
    }
});
