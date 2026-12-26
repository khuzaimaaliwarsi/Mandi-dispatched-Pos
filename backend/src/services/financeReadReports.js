// Read-only financial projections. PostgreSQL returns NUMERIC as exact decimal strings.
function cents(value) {
    const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));
    if (!match) throw new Error('Invalid monetary value in financial report');
    const amount = BigInt(match[2]) * 100n + BigInt((match[3] || '').padEnd(2, '0'));
    return match[1] ? -amount : amount;
}
function money(value) {
    const abs = value < 0n ? -value : value;
    return `${value < 0n ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}
const positive = (value) => value > 0n ? value : 0n;

export async function getPeriodTrialBalance(db, { from, to }) {
    const { rows } = await db.query(`
        SELECT a.id AS key, a.code, a.name, a.account_type AS type,
          COALESCE(SUM(l.debit - l.credit) FILTER (WHERE e.effective_date < $1::date), 0)::text AS opening_net,
          COALESCE(SUM(l.debit) FILTER (WHERE e.effective_date >= $1::date), 0)::text AS period_dr,
          COALESCE(SUM(l.credit) FILTER (WHERE e.effective_date >= $1::date), 0)::text AS period_cr
        FROM public.chart_accounts a
        LEFT JOIN (public.journal_lines l
          JOIN public.journal_entries j ON j.id = l.journal_entry_id AND j.sealed = TRUE
          JOIN public.posting_events e ON e.id = j.posting_event_id AND e.effective_date <= $2::date)
          ON l.chart_account_id = a.id
        GROUP BY a.id, a.code, a.name, a.account_type
        ORDER BY a.code, a.id`, [from, to]);
    const totals = { openingDr: 0n, openingCr: 0n, periodDr: 0n, periodCr: 0n, closingDr: 0n, closingCr: 0n };
    const result = rows.map((row) => {
        const op = cents(row.opening_net), dr = cents(row.period_dr), cr = cents(row.period_cr);
        const close = op + dr - cr;
        const amounts = { openingDr: positive(op), openingCr: positive(-op), periodDr: dr, periodCr: cr, closingDr: positive(close), closingCr: positive(-close) };
        for (const key of Object.keys(totals)) totals[key] += amounts[key];
        return { key: row.key, code: row.code, name: row.name, type: row.type,
            ...Object.fromEntries(Object.entries(amounts).map(([key, value]) => [key, money(value)])) };
    });
    const diff = totals.closingDr - totals.closingCr;
    return { rows: result, from, to, totals: Object.fromEntries(Object.entries(totals).map(([key,value]) => [key,money(value)])),
        closingDiff: money(diff), balanced: diff === 0n && totals.openingDr === totals.openingCr && totals.periodDr === totals.periodCr };
}

function movementType(kind) {
    if (kind === 'CASH_BANK_OPENING') return 'Opening';
    if (kind === 'CASH_TRANSFER') return 'Transfer';
    if (kind === 'BUSINESS_EXPENSE' || kind === 'EXPENSE_REVERSAL') return 'Business';
    if (kind.startsWith('TRIP_') || kind.startsWith('SAAFI_BIKRI')) return 'Trips';
    if (kind.startsWith('BARDANA_') || kind.startsWith('POS_') || kind.startsWith('STOCK_') || kind === 'SUPPLIER_RETURN') return 'Inventory';
    if (kind.startsWith('VOUCHER_')) return 'Settlement';
    if (kind === 'MANUAL' || kind === 'MANUAL_JOURNAL') return 'Journal';
    return 'Other';
}

export async function getLiquidityCashBook(db, { from, to, accountKey = null, stream = '' }) {
    const { rows } = await db.query(`
        SELECT l.id, e.effective_date::text AS date, e.posting_seq, l.line_number,
          d.display_code, d.external_reference, c.name AS account, e.event_kind,
          COALESCE(NULLIF(p.name, ''), NULLIF(vp.name, ''), alloc_names.names, counterpart.names) AS party,
          COALESCE(NULLIF(l.narration, ''), NULLIF(j.narration, ''), e.event_kind) AS description,
          l.debit::text AS debit, l.credit::text AS credit
        FROM public.cash_bank_accounts c
        JOIN public.journal_lines l ON l.chart_account_id = c.chart_account_id
        JOIN public.journal_entries j ON j.id = l.journal_entry_id AND j.sealed = TRUE
        JOIN public.posting_events e ON e.id = j.posting_event_id
        JOIN public.business_documents d ON d.id = e.document_id
        LEFT JOIN public.parties p ON p.id = l.party_id
        LEFT JOIN public.vouchers v ON v.document_id = d.id
        LEFT JOIN public.parties vp ON vp.id = v.party_id
        LEFT JOIN LATERAL (
          SELECT string_agg(n.name, ', ' ORDER BY n.name) AS names
          FROM (
            SELECT DISTINCT op.id, op.name
            FROM public.voucher_allocations va
            JOIN public.obligations o ON o.id = va.obligation_id
            JOIN public.parties op ON op.id = o.party_id
            WHERE va.voucher_id = v.document_id
          ) n
        ) alloc_names ON true
        LEFT JOIN LATERAL (
          SELECT string_agg(n.name, ', ' ORDER BY n.name) AS names
          FROM (
            SELECT DISTINCT cp.id, cp.name
            FROM public.journal_lines cl
            JOIN public.parties cp ON cp.id = cl.party_id
            WHERE cl.journal_entry_id = j.id AND cl.id <> l.id
          ) n
        ) counterpart ON true
        WHERE e.effective_date <= $2::date AND ($1::uuid IS NULL OR c.id = $1::uuid)
        ORDER BY e.effective_date, e.posting_seq, l.line_number, l.id`, [accountKey, to]);
    let opening = 0n, running = 0n, totalIn = 0n, totalOut = 0n;
    const result = [];
    for (const row of rows) {
        const dr = cents(row.debit), cr = cents(row.credit);
        running += dr - cr;
        if (row.date < from) { opening = running; continue; }
        const type = movementType(row.event_kind);
        if (stream && stream !== type) continue;
        totalIn += dr; totalOut += cr;
        result.push({ id: row.id, date: row.date, ref: row.external_reference || row.display_code,
            displayRef: row.display_code, account: row.account, stream: type, party: row.party || '',
            desc: row.description, debit: money(dr), credit: money(cr), running: money(running) });
    }
    return { rows: result, opening: money(opening), totalIn: money(totalIn), totalOut: money(totalOut), closing: money(running), stream };
}
