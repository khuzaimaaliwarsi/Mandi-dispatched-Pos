// Local migration rehearsal only. Never commits, never uses a production URL.
import pg from 'pg';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { calculatePurchaseByWeight } from '../src/services/purchaseByWeight.mjs';

const connectionString = process.env.DATABASE_URL;
const url = new URL(connectionString || 'postgresql://invalid/invalid');
if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    url.pathname !== '/mandi_dispatch_erp' || url.search || url.hash ||
    !['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new Error('Only local mandi_dispatch_erp DATABASE_URL without URL options is allowed.');
}
const client = new pg.Client({ connectionString, connectionTimeoutMillis: 5000 });
let inTransaction = false;
try {
    await client.connect();
    const { rows: [server] } = await client.query(`SELECT current_database() AS db, current_setting('server_version_num')::int AS version`);
    assert.equal(server.db, 'mandi_dispatch_erp');
    console.log('Local PostgreSQL version:', server.version);
    assert.ok(server.version >= 170000, 'PostgreSQL 17+ required for SET EXPRESSION; no migration attempted on older servers.');
    await client.query('BEGIN');
    inTransaction = true;
    await client.query("SET LOCAL lock_timeout = '5s'; SET LOCAL statement_timeout = '60s'");
    await client.query('LOCK TABLE public.trip_purchase_lines IN ACCESS EXCLUSIVE MODE');
    await client.query('CREATE TEMP TABLE qa_purchase_before ON COMMIT DROP AS SELECT document_id, to_jsonb(p) AS row_data FROM public.trip_purchase_lines p');
    const { rows: [before] } = await client.query('SELECT count(*)::int AS count FROM qa_purchase_before');
    await client.query(await readFile(new URL('../sql/trip-purchase-weight.sql', import.meta.url), 'utf8'));
    const { rows: [comparison] } = await client.query(`SELECT count(*)::int AS changed FROM qa_purchase_before b
        FULL JOIN public.trip_purchase_lines p ON p.document_id=b.document_id
        WHERE b.row_data IS DISTINCT FROM (to_jsonb(p) - 'input_weight_kg')`);
    assert.equal(comparison.changed, 0, 'Historical purchase rows changed');
    console.log(`Historical purchase rows: ${before.count}; changed: ${comparison.changed}`);
    // Clone the resulting table's generated expressions and checks only.
    // No actual business documents, journals, party rows or ledger entries are inserted.
    await client.query(`CREATE TEMP TABLE qa_purchase_new (LIKE public.trip_purchase_lines INCLUDING DEFAULTS INCLUDING GENERATED INCLUDING CONSTRAINTS) ON COMMIT DROP`);
    const cases = [
        ['12000', '60', '1000', '200000.00'],
        ['12000', '70', '100', '17142.86'],
        ['1', '3', '100000', '33333.33'],
        ['1', '8', '0.04', '0.01'],
        ['1', '8', '0.0399', '0.00'],
        ['12000', '1', '20', '240000.00'],
        ['1', '60', '0', '0.00'],
    ];
    for (const [weight, factor, rate, expected] of cases) {
        const calc = calculatePurchaseByWeight({ weightKg: weight, kgPerUnit: factor, ratePerUnit: rate });
        assert.equal(calc.purchaseAmount, expected);
        const { rows: [row] } = await client.query(`INSERT INTO qa_purchase_new
            (document_id, trip_id, line_number, commodity, unit_id, unit_label_snapshot, entry_qty, kg_per_unit, entry_rate, input_weight_kg)
            VALUES ($1,$2,1,'QA Potato',$3,'QA unit',$4,$5,$6,$7)
            RETURNING weight_kg::text, purchase_amount::text`,
            [randomUUID(), randomUUID(), randomUUID(), calc.equivalentUnitsDisplay, factor, rate, weight]);
        assert.equal(row.weight_kg, Number(weight).toFixed(6));
        assert.equal(row.purchase_amount, expected);
        console.log(`PASS ${weight} KG / ${factor} x ${rate} = ${row.purchase_amount}`);
    }
    const { rows: [legacy] } = await client.query(`INSERT INTO qa_purchase_new
        (document_id,trip_id,line_number,commodity,unit_id,unit_label_snapshot,entry_qty,kg_per_unit,entry_rate)
        VALUES ($1,$2,1,'QA legacy',$3,'QA unit',200,60,1000) RETURNING weight_kg::text,purchase_amount::text`,
        [randomUUID(),randomUUID(),randomUUID()]);
    assert.deepEqual(legacy, { weight_kg:'12000.000000', purchase_amount:'200000.00' });
    console.log('PASS legacy unit-count calculation');
    await client.query('ROLLBACK');
    inTransaction = false;
    const { rows: [check] } = await client.query(`SELECT count(*)::int AS count FROM information_schema.columns WHERE table_schema='public' AND table_name='trip_purchase_lines' AND column_name='input_weight_kg'`);
    assert.equal(check.count, 0, 'Unexpected persistent migration column');
    console.log('DRY RUN PASS — ROLLBACK confirmed; no permanent schema or data changes.');
} catch (err) {
    if (inTransaction) {
        await client.query('ROLLBACK');
        inTransaction = false;
        console.error('Migration rehearsal rolled back.');
    }
    console.error('DRY RUN FAILED:', err.code || '', err.message);
    process.exitCode = 1;
} finally {
    await client.end();
}
