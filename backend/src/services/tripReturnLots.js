// Preserve the original issue lot and its issued value when reconciling stock.
// Use integer cents so splitting a lot into multiple reconciliations cannot
// introduce rounding drift. Quantities remain whole pieces.
function cents(value) {
    const match = String(value).match(/^(\d+)(?:\.(\d{1,2}))?$/);
    if (!match) throw new Error(`Invalid issued cost: ${value}`);
    return BigInt(match[1]) * 100n + BigInt((match[2] || '').padEnd(2, '0'));
}
function money(value) { return `${value / 100n}.${String(value % 100n).padStart(2, '0')}`; }
function whole(value) {
    const n = Number(value);
    if (!Number.isSafeInteger(n) || n < 0) throw new Error('Invalid stock quantity');
    return n;
}
function cumulative(cost, part, total) {
    return (2n * cost * BigInt(part) + BigInt(total)) / (2n * BigInt(total));
}
export function planIssuePortion(allocations, offset, quantity) {
    let skip = whole(offset), need = whole(quantity), total = 0n;
    const parts = [];
    for (const a of allocations) {
        const q = whole(a.quantity);
        if (!q) throw new Error('Empty source allocation');
        if (skip >= q) { skip -= q; continue; }
        if (!need) break;
        const take = Math.min(q - skip, need);
        const cost = cents(a.allocated_cost);
        const amount = cumulative(cost, skip + take, q) - cumulative(cost, skip, q);
        parts.push({ lotId: a.lot_id, originId: a.id, quantity: take, unitCost: a.unit_cost_snapshot, allocatedCost: money(amount) });
        total += amount;
        need -= take;
        skip = 0;
    }
    if (skip || need) throw new Error('Reconciliation exceeds original issue allocations');
    return { parts, cost: money(total) };
}
export async function getIssueAllocations(client, issue) {
    const result = await client.query(`SELECT a.id,a.lot_id,a.quantity,a.allocated_cost,a.unit_cost_snapshot,
        l.expiry_date::text AS expiry
        FROM public.stock_allocations a JOIN public.stock_lots l ON l.id=a.lot_id
        JOIN public.posting_events e ON e.id=l.received_event_id
        WHERE a.movement_id=$1
        ORDER BY CASE WHEN l.rotation_policy_snapshot='FEFO' THEN l.expiry_date END ASC NULLS LAST,
        e.effective_date,e.posting_seq,l.id,a.id`, [issue.issue_movement_id]);
    if (result.rows.reduce((n, a) => n + whole(a.quantity), 0) !== whole(issue.issued_qty)) {
        throw new Error(`Original issue allocations incomplete: ${issue.document_id}`);
    }
    return result.rows;
}
export async function getIssueReconciliations(client, issueId) {
    const result = await client.query(`SELECT r.*,e.posting_seq,e.effective_date::text AS effective_date
        FROM public.trip_stock_reconciliations r JOIN public.posting_events e ON e.document_id=r.document_id
        WHERE r.issue_id=$1 ORDER BY e.posting_seq`, [issueId]);
    return result.rows;
}
export async function insertReturnParts(client, movementId, itemId, parts) {
    for (const p of parts) await client.query(`INSERT INTO public.stock_allocations
        (movement_id,lot_id,item_id,quantity,allocated_cost,unit_cost_snapshot,originating_allocation_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7)`, [movementId,p.lotId,itemId,p.quantity,p.allocatedCost,p.unitCost,p.originId]);
}
// Historical returns without lot links can only be automatically reconstructed
// when issued lots have identical unit cost and expiry. Otherwise the physical
// returned batch cannot be inferred safely from the aggregate old records.
export async function inspectIssueHistory(client, issue, allocations) {
    let offset = 0;
    const missing = [];
    const homogeneous = new Set(allocations.map(a => `${a.unit_cost_snapshot}|${a.expiry ?? ''}`)).size === 1;
    for (const r of await getIssueReconciliations(client, issue.document_id)) {
        const used = whole(r.used_qty), returned = whole(r.returned_qty);
        const usePlan = planIssuePortion(allocations, offset, used);
        const returnPlan = planIssuePortion(allocations, offset + used, returned);
        if (cents(usePlan.cost) !== cents(r.used_cost) || cents(returnPlan.cost) !== cents(r.returned_cost)) {
            throw new Error(`Historical cost mismatch; manual lot review required: ${r.document_id}`);
        }
        if (returned) {
            const result = await client.query(`SELECT lot_id,originating_allocation_id,quantity,allocated_cost
                FROM public.stock_allocations WHERE movement_id=$1 ORDER BY id`, [r.return_movement_id]);
            if (!result.rows.length) {
                if (!homogeneous) throw new Error(`Historical returned batch ambiguous; manual lot review required: ${r.document_id}`);
                missing.push({ reconciliationId:r.document_id, movementId:r.return_movement_id, effectiveDate:r.effective_date, parts:returnPlan.parts, quantity:returned, cost:returnPlan.cost });
            } else {
                const key = p => `${p.lotId}|${p.originId}|${p.quantity}|${cents(p.allocatedCost)}`;
                const expected = returnPlan.parts.map(key).sort();
                const actual = result.rows.map(a => key({lotId:a.lot_id,originId:a.originating_allocation_id,quantity:a.quantity,allocatedCost:a.allocated_cost})).sort();
                if (JSON.stringify(expected)!==JSON.stringify(actual)) throw new Error(`Existing return allocations mismatch: ${r.document_id}`);
            }
        }
        offset += used + returned;
    }
    return { offset, missing };
}
