import { readFile } from 'node:fs/promises';
import pg from 'pg';

const connectionString = process.env.TEST_DATABASE_URL;
if (!connectionString) throw new Error('Local TEST_DATABASE_URL is required');
const url = new URL(connectionString);
if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.pathname !== '/mandi_dispatch_erp' || url.search) {
    throw new Error('This script only supports the local mandi_dispatch_erp database without URL options');
}
const client = new pg.Client({ connectionString });
try {
    await client.connect();
    const { rows } = await client.query('SELECT current_database() AS db');
    if (rows[0]?.db !== 'mandi_dispatch_erp') throw new Error('Unexpected database');
    await client.query(await readFile(new URL('../sql/trip-load-metadata.sql', import.meta.url), 'utf8'));
    const check = await client.query(`SELECT column_name, data_type FROM information_schema.columns WHERE table_schema='public' AND table_name='trips' AND column_name IN ('registered_load','dispatch_load') ORDER BY column_name`);
    if (check.rows.length !== 2 || check.rows.some(r => r.data_type !== 'jsonb')) throw new Error('Trip load column verification failed');
    console.log('Local trip load migration complete:', check.rows);
} finally {
    await client.end();
}
