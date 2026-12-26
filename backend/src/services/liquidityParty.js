// Resolve display names without changing posted journal entries.
export const liquidityPartyName = `COALESCE(NULLIF(p.name, ''), NULLIF(vp.name, ''),
    alloc_names.names, counterpart.names)`;
export const liquidityPartyJoins = `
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
    ) alloc_names ON TRUE
    LEFT JOIN LATERAL (
        SELECT string_agg(n.name, ', ' ORDER BY n.name) AS names
        FROM (
            SELECT DISTINCT cp.id, cp.name
            FROM public.journal_lines cl
            JOIN public.parties cp ON cp.id = cl.party_id
            WHERE cl.journal_entry_id = j.id AND cl.id <> l.id
        ) n
    ) counterpart ON TRUE
`;
