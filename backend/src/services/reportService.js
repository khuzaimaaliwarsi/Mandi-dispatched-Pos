import { D, sub, toFixed2 } from '../utils/money.js';
import { getAccountBalances } from './accountingService.js';

export async function getDashboardSummary(dbPool, { asOfDate = '9999-12-31' } = {}) {
    const [tripsRes, balances] = await Promise.all([
        dbPool.query(
            `SELECT
                COUNT(*) FILTER (WHERE status <> 'Closed')::int AS active_trips,
                COUNT(*) FILTER (WHERE status = 'Closed')::int AS closed_trips
             FROM public.trips`
        ),
        getAccountBalances(dbPool, { asOfDate })
    ]);

    let liquidity = D(0);
    let ar = D(0);
    let ap = D(0);
    let stockVal = D(0);
    let revenue = D(0);
    let expense = D(0);

    for (const row of balances) {
        const dr = D(row.total_debit);
        const cr = D(row.total_credit);
        const net = sub(dr, cr);
        if (row.account_group === 'Cash & Bank') liquidity = liquidity.plus(net);
        if (row.system_key === 'AR') ar = ar.plus(net);
        if (row.system_key === 'AP') ap = ap.plus(sub(cr, dr));
        if (row.system_key === 'STOCK') stockVal = stockVal.plus(net);
        if (row.account_type === 'Income') revenue = revenue.plus(sub(cr, dr));
        if (row.account_type === 'Expense') expense = expense.plus(net);
    }

    return {
        asOfDate,
        kpis: {
            activeTrips: tripsRes.rows[0].active_trips,
            closedTrips: tripsRes.rows[0].closed_trips,
            liquidityTotal: toFixed2(liquidity),
            partyReceivables: toFixed2(ar),
            partyPayables: toFixed2(ap),
            warehouseBookValue: toFixed2(stockVal),
            recognizedProfit: toFixed2(sub(revenue, expense))
        }
    };
}

export async function getGeneralLedgerReport(dbPool, { from = '1900-01-01', to = '9999-12-31' } = {}) {
    const res = await dbPool.query(
        `SELECT
            e.effective_date,
            e.posting_seq,
            d.display_code,
            j.entry_kind,
            a.code AS account_code,
            a.name AS account_name,
            l.debit,
            l.credit,
            l.narration AS description
         FROM public.journal_lines l
         JOIN public.journal_entries j ON j.id = l.journal_entry_id AND j.sealed = TRUE
         JOIN public.posting_events e ON e.id = j.posting_event_id
         JOIN public.business_documents d ON d.id = e.document_id
         JOIN public.chart_accounts a ON a.id = l.chart_account_id
         WHERE e.effective_date BETWEEN $1::date AND $2::date
         ORDER BY e.effective_date ASC, e.posting_seq ASC, l.line_number ASC`,
        [from, to]
    );
    return { rows: res.rows, filters: { from, to } };
}
