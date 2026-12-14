// Read-only schema check. Refuses non-local connections; never prints credentials or rows of business data.
import pg from 'pg';
const url = process.env.DATABASE_URL;
if (!url || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname)) {
    console.error('Use a local PostgreSQL DATABASE_URL only. No production database inspection performed.');
    process.exit(1);
}
const client = new pg.Client({ connectionString: url });
try {
    await client.connect();
    await client.query('BEGIN READ ONLY');
    const { rows: columns } = await client.query(`SELECT table_name, column_name, data_type,
        numeric_precision, numeric_scale, is_nullable, column_default, is_generated, generation_expression
        FROM information_schema.columns WHERE table_schema = 'public'
        AND table_name IN ('trip_purchase_lines', 'trip_brokerage', 'units') ORDER BY table_name, ordinal_position`);
    const { rows: constraints } = await client.query(`SELECT r.relname AS table_name, c.conname,
        pg_get_constraintdef(c.oid) AS definition FROM pg_constraint c JOIN pg_class r ON r.oid=c.conrelid
        JOIN pg_namespace n ON n.oid=r.relnamespace WHERE n.nspname='public'
        AND r.relname IN ('trip_purchase_lines', 'trip_brokerage', 'units') ORDER BY r.relname,c.conname`);
    const { rows: triggers } = await client.query(`SELECT event_object_table AS table_name, trigger_name,
        action_timing, event_manipulation, action_statement FROM information_schema.triggers
        WHERE event_object_schema='public' AND event_object_table IN ('trip_purchase_lines','trip_brokerage','units')
        ORDER BY event_object_table,trigger_name,event_manipulation`);
    await client.query('ROLLBACK');
    if (!columns.some(c => c.table_name === 'trip_purchase_lines')) throw new Error('Trip purchase table not found');
    console.log(JSON.stringify({ columns, constraints, triggers }, null, 2));
} catch (err) {
    console.error('Schema inspection failed:', err.code || 'CHECK_LOCAL_DATABASE');
    process.exitCode = 1;
} finally {
    await client.end();
}
