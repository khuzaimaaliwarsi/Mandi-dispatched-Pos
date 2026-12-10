import pg from 'pg';
import { getIssueAllocations, inspectIssueHistory, insertReturnParts } from '../src/services/tripReturnLots.js';
const url = new URL(process.env.TEST_DATABASE_URL || '');
if (url.hostname !== '127.0.0.1' || url.pathname !== '/mandi_dispatch_erp') {
    throw new Error('Only the local mandi_dispatch_erp database is allowed');
}
const pool = new pg.Pool({connectionString:url.href});
const client = await pool.connect();
try {
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout = '5s'");
    const db = await client.query('SELECT current_database() AS name');
    if (db.rows[0].name !== 'mandi_dispatch_erp') throw new Error('Unexpected database');
    // Local rollback-only verification; no persistent repair or production writes.
    await client.query('SELECT id FROM public.bardana_items ORDER BY id FOR UPDATE');
    const result = await client.query(`SELECT i.*,b.name AS item_name,d.display_code AS trip_ref
        FROM public.trip_stock_issues i JOIN public.bardana_items b ON b.id=i.item_id
        JOIN public.business_documents d ON d.id=i.trip_id ORDER BY i.document_id`);
    const plan=[];
    for (const issue of result.rows) {
        const allocations=await getIssueAllocations(client,issue);
        const history=await inspectIssueHistory(client,issue,allocations);
        for (const r of history.missing) plan.push({...r,itemId:issue.item_id,item:issue.item_name,trip:issue.trip_ref});
    }
    console.log('Missing return links (local database only):');
    console.table(plan.map(p=>({trip:p.trip,item:p.item,quantity:p.quantity,cost:p.cost,returnMovement:p.movementId})));
    const balances = async () => (await client.query(`SELECT i.name,
        COALESCE((SELECT SUM(CASE WHEN dst.kind='WAREHOUSE' THEN m.quantity ELSE 0 END-CASE WHEN src.kind='WAREHOUSE' THEN m.quantity ELSE 0 END)
         FROM public.stock_movements m LEFT JOIN public.stock_locations src ON src.id=m.from_location_id
         LEFT JOIN public.stock_locations dst ON dst.id=m.to_location_id WHERE m.item_id=i.id),0)::text AS warehouse,
        COALESCE((SELECT SUM(l.original_qty-COALESCE((SELECT SUM(CASE WHEN m.movement_kind IN ('SALE','TRIP_ISSUE','SUPPLIER_RETURN','STOCK_LOSS') THEN a.quantity
         WHEN m.movement_kind IN ('SALE_RESTORE','TRIP_RETURN') THEN -a.quantity ELSE 0 END) FROM public.stock_allocations a JOIN public.stock_movements m ON m.id=a.movement_id WHERE a.lot_id=l.id),0)) FROM public.stock_lots l WHERE l.item_id=i.id),0)::text AS lot_balance
        FROM public.bardana_items i ORDER BY i.name`)).rows;
    console.log('Before trial repair:'); console.table(await balances());
    for (const p of plan) await insertReturnParts(client,p.movementId,p.itemId,p.parts);
    await client.query('SET CONSTRAINTS ALL IMMEDIATE');
    console.log('After trial repair:'); console.table(await balances());
    for (const issue of result.rows) {
        const history=await inspectIssueHistory(client,issue,await getIssueAllocations(client,issue));
        if (history.missing.length) throw new Error('Missing links remain after trial repair');
    }
    console.log(`PASS: ${plan.length} missing return movement(s) tested; constraints passed. Rolling back all writes.`);
} catch (e) {
    console.error('STOP:', e.message); process.exitCode=1;
} finally {
    await client.query('ROLLBACK'); client.release(); await pool.end();
}
