// One read-only statement gives a consistent snapshot of persisted record counts.
export async function getWorkspaceStatus(db) {
    const result = await db.query(`SELECT
        (SELECT count(*)::int FROM public.trips) AS trips,
        (SELECT count(*)::int FROM public.parties) AS parties,
        (SELECT count(*)::int FROM public.bardana_items) AS items,
        (SELECT count(*)::int FROM public.business_documents WHERE kind IN
            ('BARDANA_PURCHASE','POS_SALE','POS_SALE_VOID','STOCK_OPENING','STOCK_ADJUSTMENT','SUPPLIER_RETURN','TRIP_STOCK_ISSUE','TRIP_STOCK_RECONCILE')) AS docs,
        (SELECT count(*)::int FROM public.business_expenses) AS "businessExpenses",
        (SELECT count(*)::int FROM public.cash_bank_accounts) AS "bankAccounts"`);
    const counts = result.rows[0];
    const keys = ['trips','parties','items','docs','businessExpenses','bankAccounts'];
    if (!counts || keys.some(key => !Number.isSafeInteger(counts[key]) || counts[key] < 0)) {
        throw new Error('Invalid workspace counts from PostgreSQL');
    }
    return { ok: true, mode: 'server', counts, isEmpty: keys.every(key => counts[key] === 0),
        capabilities: { browserBackup: false, browserRestore: false, browserReset: false } };
}
