// Local migration rehearsal only. Always rolls back; no production connection.
import pg from 'pg';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const connectionString = process.env.DATABASE_URL;
const url = new URL(connectionString || 'postgresql://invalid/invalid');
if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    url.pathname !== '/mandi_dispatch_erp' || url.search || url.hash ||
    !['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new Error('Only local mandi_dispatch_erp DATABASE_URL without URL options is allowed.');
}
const client = new pg.Client({ connectionString, connectionTimeoutMillis: 5000 });
let inTransaction = false;
const columnCount = async () => (await client.query(`SELECT count(*)::int AS n FROM information_schema.columns
    WHERE table_schema='public' AND table_name='trip_brokerage' AND column_name='manual_amount'`)).rows[0].n;
try {
    await client.connect();
    const { rows: [server] } = await client.query(`SELECT current_database() AS db, current_setting('server_version_num')::int AS version`);
    assert.equal(server.db, 'mandi_dispatch_erp');
    assert.ok(server.version >= 170000, 'PostgreSQL 17+ required.');
    assert.equal(await columnCount(), 0, 'Migration already exists; no changes attempted.');
    console.log('Local PostgreSQL version:', server.version);
    await client.query('BEGIN');
    inTransaction = true;
    await client.query("SET LOCAL lock_timeout = '5s'; SET LOCAL statement_timeout = '60s'");
    await client.query('LOCK TABLE public.trip_brokerage IN ACCESS EXCLUSIVE MODE');
    const { rows: cols } = await client.query(`SELECT column_name,numeric_precision,numeric_scale,is_generated,generation_expression FROM information_schema.columns
        WHERE table_schema='public' AND table_name='trip_brokerage' AND column_name IN ('amount','rate_per_kg','weight_kg')`);
    const amount = cols.find(c=>c.column_name==='amount');
    assert.equal(amount?.is_generated, 'ALWAYS');
    assert.equal(amount.numeric_precision, 18);
    assert.equal(amount.numeric_scale, 2);
    assert.match(amount.generation_expression.replace(/\s/g,''), /^round\(\(weight_kg\*rate_per_kg\),2\)$/);
    for (const name of ['rate_per_kg','weight_kg']) {
        const c=cols.find(x=>x.column_name===name);
        assert.equal(c?.numeric_precision,18);
        assert.equal(c?.numeric_scale,6);
    }
    const { rows: [constraint] } = await client.query(`SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint
        WHERE conrelid='public.trip_brokerage'::regclass AND conname='trip_brokerage_rate_per_kg_check'`);
    assert.ok(constraint?.definition.includes('rate_per_kg >') && constraint.definition.includes('1000000000000'), 'Unexpected rate constraint; review schema first.');
    await client.query('CREATE TEMP TABLE qa_broker_before ON COMMIT DROP AS SELECT document_id,to_jsonb(b) AS row_data FROM public.trip_brokerage b');
    const {rows:[before]} = await client.query('SELECT count(*)::int AS n,coalesce(sum((row_data->>\'amount\')::numeric),0)::text AS amount FROM qa_broker_before');
    await client.query(await readFile(new URL('../sql/trip-brokerage-manual.sql', import.meta.url), 'utf8'));
    const {rows:[comparison]} = await client.query(`SELECT count(*)::int AS changed FROM qa_broker_before a FULL JOIN public.trip_brokerage b ON a.document_id=b.document_id
        WHERE a.row_data IS DISTINCT FROM (to_jsonb(b)-'manual_amount')`);
    assert.equal(comparison.changed,0,'Historical brokerage rows changed');
    console.log(`Historical rows: ${before.n}; historical total PKR: ${before.amount}; changed: ${comparison.changed}`);
    // Tests use only a temporary table, never actual trip, party, obligation or journal records.
    await client.query('CREATE TEMP TABLE qa_broker_new (LIKE public.trip_brokerage INCLUDING DEFAULTS INCLUDING GENERATED INCLUDING CONSTRAINTS) ON COMMIT DROP');
    const insert = (weight,rate,manual) => client.query(`INSERT INTO qa_broker_new
        (document_id,purchase_line_id,broker_party_id,broker_name_snapshot,weight_kg,rate_per_kg,manual_amount)
        VALUES ($1,$2,$3,'QA broker',$4,$5,$6) RETURNING amount::text`,[randomUUID(),randomUUID(),randomUUID(),weight,rate,manual]);
    const cases = [
        ['12000','2',null,'24000.00'],
        ['12000','0','3500','3500.00'],
        ['10000','0','3500','3500.00'],
        ['12500','0','416.67','416.67'],
        ['1','0','0.01','0.01'],
        ['10','0.005',null,'0.05'],
    ];
    for (const [weight,rate,manual,expected] of cases) {
        const {rows:[row]} = await insert(weight,rate,manual);
        assert.equal(row.amount,expected);
        console.log(`PASS weight=${weight}, rate=${rate}, manual=${manual ?? 'NULL'} -> ${row.amount}`);
    }
    for (const [label,rate,manual] of [['negative manual','0','-1'],['zero manual','0','0'],['conflicting rate and manual','2','3500'],['zero legacy rate','0',null]]) {
        await client.query('SAVEPOINT qa_invalid');
        try {
            await assert.rejects(insert('12000',rate,manual),err=>err.code==='23514');
        } finally {
            await client.query('ROLLBACK TO SAVEPOINT qa_invalid');
            await client.query('RELEASE SAVEPOINT qa_invalid');
        }
        console.log(`PASS rejected ${label}`);
    }
    await client.query('ROLLBACK');
    inTransaction=false;
    assert.equal(await columnCount(),0,'Unexpected persisted migration');
    console.log('DRY RUN PASS — ROLLBACK confirmed; no permanent schema or data changes.');
} catch (error) {
    if (inTransaction) await client.query('ROLLBACK');
    console.error('DRY RUN FAILED:',error.message);
    process.exitCode=1;
} finally {
    await client.end();
}
