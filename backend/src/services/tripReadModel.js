import { D, add, sub, toFixed2 } from '../utils/money.js';

const sum = (rows, fn) => rows.reduce((a, row) => add(a, fn(row)), D(0));
const date = (v) => v instanceof Date ? v.toISOString().slice(0, 10) : v?.slice(0, 10);

export async function enrichTripRead(db, id, trip) {
    const [payments, credits, creditDetails, rd, holding, stock, voids, saleDates, storeBags, revisions, revisionAudits] = await Promise.all([
        db.query(`SELECT o.source_document_id, o.id AS obligation_id, va.allocation_kind, va.amount,
            v.cash_bank_account_id, cb.name AS method, d.display_code, e.effective_date
            FROM public.obligations o JOIN public.voucher_allocations va ON va.obligation_id=o.id
            JOIN public.vouchers v ON v.document_id=va.voucher_id
            JOIN public.business_documents d ON d.id=v.document_id
            JOIN public.posting_events e ON e.document_id=v.document_id
            JOIN public.cash_bank_accounts cb ON cb.id=v.cash_bank_account_id WHERE o.trip_id=$1`, [id]),
        db.query(`SELECT o.source_document_id, o.direction, o.obligation_kind, COALESCE(SUM(CASE WHEN c.reversal_of_credit_id IS NULL THEN c.amount ELSE -c.amount END),0) AS amount
            FROM public.obligations o LEFT JOIN public.obligation_credits c ON c.obligation_id=o.id WHERE o.trip_id=$1 GROUP BY o.source_document_id,o.direction,o.obligation_kind`, [id]),
        db.query(`SELECT c.id, c.obligation_id, o.source_document_id, obd.display_code AS source_display_code,
            o.party_id, p.name AS party_name, o.obligation_kind, o.direction, c.amount, c.reason,
            d.display_code, e.effective_date
            FROM public.obligation_credits c
            JOIN public.obligations o ON o.id = c.obligation_id
            JOIN public.posting_events e ON e.id = c.credit_event_id
            JOIN public.business_documents d ON d.id = e.document_id
            JOIN public.business_documents obd ON obd.id = o.source_document_id
            LEFT JOIN public.parties p ON p.id = o.party_id
            WHERE o.trip_id = $1 AND c.reversal_of_credit_id IS NULL
            ORDER BY e.effective_date ASC, c.id ASC`, [id]),
        db.query('SELECT id,name,business FROM public.parties WHERE id=$1', [trip.rd_party_id]),
        db.query('SELECT * FROM public.trip_store_holdings WHERE trip_id=$1', [id]),
        db.query(`SELECT i.document_id,i.item_id,i.issued_qty,b.name,COALESCE(SUM(r.used_qty),0) AS used,COALESCE(SUM(r.returned_qty),0) AS back,COALESCE(SUM(r.used_cost),0) AS used_cost
            FROM public.trip_stock_issues i JOIN public.bardana_items b ON b.id=i.item_id LEFT JOIN public.trip_stock_reconciliations r ON r.issue_id=i.document_id
            WHERE i.trip_id=$1 GROUP BY i.document_id,b.name`,[id]),
        db.query(
            `SELECT sv.*, d.display_code, e.effective_date
             FROM public.sale_voids sv
             JOIN public.business_documents d ON d.id = sv.document_id
             JOIN public.posting_events e ON e.document_id = sv.document_id
             WHERE sv.trip_id=$1`,
            [id]
        ),
        db.query(`SELECT s.document_id,e.effective_date FROM public.rd_sale_updates s JOIN public.posting_events e ON e.document_id=s.document_id WHERE s.trip_id=$1`,[id]),
        db.query(`SELECT COUNT(r.id)::int AS receipt_count,
                         COUNT(b.received_bags)::int AS counted_count,
                         SUM(b.received_bags)::int AS total_bags,
                         COALESCE(SUM(disp.dispatched_bags), 0)::int AS dispatched_bags
            FROM public.commodity_store_receipts r
            LEFT JOIN public.commodity_store_bag_counts b ON b.receipt_id = r.id
            LEFT JOIN (
                SELECT dl.receipt_id, SUM(d.actual_loaded_bags)::int AS dispatched_bags
                FROM public.commodity_store_dispatch_lines dl
                JOIN public.commodity_store_dispatches d ON d.document_id = dl.dispatch_id
                GROUP BY dl.receipt_id
            ) disp ON disp.receipt_id = r.id
            WHERE r.source_trip_id = $1`, [id]),
        db.query(`SELECT o.id, o.source_document_id, o.party_id, p.name AS party_name, o.obligation_kind, o.direction, o.original_amount, d.display_code, d.external_reference, e.event_kind
            FROM public.obligations o
            JOIN public.posting_events e ON e.id = o.origin_event_id
            JOIN public.business_documents d ON d.id = o.source_document_id
            LEFT JOIN public.parties p ON p.id = o.party_id
            WHERE o.trip_id = $1 AND e.event_kind IN ('TRIP_COST_REVISION', 'TRIP_EDIT_OVERPAYMENT_CREDIT')`, [id]),
        db.query(`SELECT safe_change_summary
            FROM public.audit_events
            WHERE action = 'REVISE_TRIP_POSTED_LINES' AND target_document_id = $1
            ORDER BY recorded_at ASC`, [id]),
    ]);
    const latestLineState = new Map();
    const changeByDocCode = new Map();
    for (const row of revisionAudits.rows) {
        const changes = row.safe_change_summary?.changes;
        if (!Array.isArray(changes)) continue;
        for (const ch of changes) {
            if (!ch?.id) continue;
            const prev = latestLineState.get(ch.id) || {};
            const baseLine = trip.goods.find(g => g.document_id === ch.id);
            const oldEntryRate = prev.newEntryRate ?? baseLine?.entry_rate ?? null;
            latestLineState.set(ch.id, { ...prev, ...ch });
            if (ch.docCode) changeByDocCode.set(ch.docCode, { ...ch, oldEntryRate });
        }
    }
    const paid = (doc) => payments.rows.filter(p => p.source_document_id===doc && ['SETTLEMENT','REVERSAL'].includes(p.allocation_kind)).map(p => ({...p, amount: toFixed2(p.allocation_kind==='REVERSAL' ? D(p.amount).negated() : p.amount), date: date(p.effective_date)}));
    const goods = trip.goods.map(g => {
        const b=trip.brokerage.find(x=>x.purchase_line_id===g.document_id);
        const gs = latestLineState.get(g.document_id);
        const bs = b ? latestLineState.get(b.document_id) : null;
        const effectiveEntryQty = gs?.newEntryQty ?? g.entry_qty;
        const effectiveInputWeight = gs?.newInputWeightKg !== undefined ? gs.newInputWeightKg : (g.input_weight_kg ?? null);
        const effectiveWeightKg = gs?.newWeightKg ?? g.weight_kg;
        const effectiveEntryRate = gs?.newEntryRate ?? g.entry_rate;
        const effectiveUnitId = gs?.newUnitId ?? g.unit_id;
        const effectiveUnitLabel = gs?.newUnitLabel ?? g.unit_label_snapshot;
        const effectiveKgPerUnit = gs?.newKgPerUnit ?? g.kg_per_unit;
        const effectiveBrkMethod = bs?.newMethod ?? (b?.manual_amount != null ? 'MANUAL' : 'PER_KG');
        const effectiveBrkRate = bs?.newRatePerKg ?? (b?.rate_per_kg || '0');
        const effectiveBrkManual = bs?.newManualAmount !== undefined ? bs.newManualAmount : (b?.manual_amount ?? null);
        const effectiveBrkAmount = bs?.newAmount ?? (b?.amount ?? '0.00');
        return {...g,origWeightKg:g.weight_kg,origEntryQty:g.entry_qty,origEntryUnit:g.unit_label_snapshot,origPurchaseAmount:g.purchase_amount,origBrokerageAmount:b?.amount ?? '0.00',unit_id:effectiveUnitId,unit_label_snapshot:effectiveUnitLabel,kg_per_unit:effectiveKgPerUnit,weight_kg:effectiveWeightKg,id:g.document_id,supplierId:g.supplier_party_id,supplier:g.supplier_name_snapshot,anonymous:!g.supplier_party_id,entryUnit:effectiveUnitLabel,kgPerUnit:effectiveKgPerUnit,entryQty:effectiveEntryQty,inputWeightKg:effectiveInputWeight,entryRate:effectiveEntryRate,billRef:g.supplier_bill_ref,lotNumber:g.lot_number || '',brokerId:b?.broker_party_id,broker:b?.broker_name_snapshot,brokerObId:b?.document_id,brokerageRatePerKg:effectiveBrkRate,brokerageMethod:effectiveBrkMethod,brokerageManualAmount:effectiveBrkManual,brokerageAmount:effectiveBrkAmount,payments:paid(g.document_id),bpay:b?paid(b.document_id):[]};
    });
    const expenses=trip.expenses.map(x=>{
        const es = latestLineState.get(x.document_id);
        return {...x,origAmount:x.amount,amount:es?.newAmount ?? x.amount,id:x.document_id,role:x.ledger_role,type:x.expense_type,partyId:x.party_id,party:x.party_name_snapshot,anonymous:!x.party_id,payments:paid(x.document_id)};
    });
    const sales=trip.sales.map(x=>({...x,id:x.document_id,net:x.net_amount,soldKg:x.sold_kg,saleDate:date(saleDates.rows.find(s=>s.document_id===x.document_id)?.effective_date),payments:paid(x.document_id)}));
    const issues=stock.rows.map(x=>({id:x.document_id,tripId:id,itemId:x.item_id,itemName:x.name,sent:Number(x.issued_qty),used:Number(x.used),back:Number(x.back),events:[{usedCost:x.used_cost}]}));
    const revInc = (kind) => sum(revisions.rows.filter(r => r.event_kind === 'TRIP_COST_REVISION' && r.obligation_kind === kind && r.direction === 'AP'), r => r.original_amount);
    const revDec = (kind) => sum(credits.rows.filter(r => r.direction === 'AP' && r.obligation_kind === kind), r => r.amount);
    const baseGoodsCost = sum(trip.goods, g => g.purchase_amount);
    const baseBrokerageCost = sum(trip.brokerage, b => b.amount);
    const baseOtherExpenses = sum(expenses, e => e.amount);
    const baseExternalCost = add(add(baseGoodsCost, baseBrokerageCost), baseOtherExpenses);
    const totalRevInc = add(add(revInc('SUPPLIER_PURCHASE'), revInc('BROKERAGE')), revInc('TRIP_EXPENSE'));
    const overpayFor = (needle) => sum(revisions.rows.filter(r => r.event_kind === 'TRIP_EDIT_OVERPAYMENT_CREDIT' && String(r.external_reference || '').toLowerCase().includes(needle)), r => r.original_amount);
    const goodsCost = sub(sub(add(baseGoodsCost, revInc('SUPPLIER_PURCHASE')), revDec('SUPPLIER_PURCHASE')), overpayFor('purchase'));
    const brokerageCost = sub(sub(add(baseBrokerageCost, revInc('BROKERAGE')), revDec('BROKERAGE')), overpayFor('brokerage'));
    const otherExpenses = sub(sub(add(baseOtherExpenses, revInc('TRIP_EXPENSE')), revDec('TRIP_EXPENSE')), overpayFor('expense'));
    const externalCost = add(add(goodsCost, brokerageCost), otherExpenses);
    const internalBardanaCost = sum(stock.rows, x => x.used_cost);
    const tripCost = add(externalCost, internalBardanaCost);
    const externalPaid=add(add(sum(goods,g=>sum(g.payments,p=>p.amount)),sum(goods,g=>sum(g.bpay,p=>p.amount))),sum(expenses,e=>sum(e.payments,p=>p.amount)));
    const grossSaafiBikri=sum(sales,s=>s.net), grossRDReceived=sum(sales,s=>sum(s.payments,p=>p.amount));
    const voidRow=voids.rows[0];
    const netSaafiBikri=voidRow?sub(grossSaafiBikri,voidRow.original_net):grossSaafiBikri;
    const netRDReceived=voidRow?sub(grossRDReceived,voidRow.actual_refund):grossRDReceived;
    const apCredits=sum(credits.rows.filter(x=>x.direction==='AP'),x=>x.amount);
    const arCredits=sum(credits.rows.filter(x=>x.direction==='AR'),x=>x.amount);
    const totalOverpay = sum(revisions.rows.filter(r => r.event_kind === 'TRIP_EDIT_OVERPAYMENT_CREDIT'), r => r.original_amount);
    const tripPayable=sub(sub(sub(add(baseExternalCost, totalRevInc), externalPaid), apCredits), totalOverpay);
    const tripReceivable=voidRow?D(0):sub(sub(grossSaafiBikri,grossRDReceived),arCredits);
    const values={goodsCost,brokerageCost,otherExpenses,externalCost,internalBardanaCost,tripCost,externalPaid,tripPayable,grossSaafiBikri,netSaafiBikri,netRDReceived,tripReceivable,tripResult:sub(netSaafiBikri,tripCost)};
    const tripVoid = voidRow ? {
        ...voidRow,
        id: voidRow.document_id,
        displayRef: voidRow.display_code,
        displayCode: voidRow.display_code,
        effectiveDate: date(voidRow.effective_date),
        date: date(voidRow.effective_date),
        originalNet: toFixed2(voidRow.original_net),
        actualRefund: toFixed2(voidRow.actual_refund),
        cancelledDue: toFixed2(voidRow.cancelled_due)
    } : null;
    const totals={...Object.fromEntries(Object.entries(values).map(([k,v])=>[k,toFixed2(v)])),hasSales:sales.length>0,resultLabel:voidRow?'Sale voided':trip.status==='Closed'?'Final':sales.length?'Provisional':'Sale pending',tripVoid};
    const dispatch=trip.events.find(x=>x.event_type==='DISPATCH'), arrival=trip.events.find(x=>x.event_type==='ARRIVE'), store=holding.rows[0];
    const allocationIds = (trip.rd_allocations || []).map(a => a.rdPartyId);
    const allocationParties = allocationIds.length ? await db.query('SELECT id,name,business FROM public.parties WHERE id=ANY($1::uuid[])', [allocationIds]) : { rows: [] };
    const rdAllocations = (trip.rd_allocations || []).map(a => ({ ...a, ...allocationParties.rows.find(p => p.id === a.rdPartyId) }));
    const costRevisions = revisions.rows.map(r => {
        const ch = changeByDocCode.get(r.display_code);
        const srcLine = ch?.id ? trip.goods.find(g => g.document_id === ch.id) : null;
        return {
            id: r.id,
            sourceDocumentId: r.source_document_id,
            partyId: r.party_id,
            partyName: r.party_name || '',
            obligationKind: r.obligation_kind,
            direction: r.direction,
            amount: toFixed2(r.original_amount),
            displayCode: r.display_code,
            reason: r.external_reference || '',
            eventKind: r.event_kind,
            newWeightKg: ch?.newWeightKg ?? null,
            newEntryQty: ch?.newEntryQty ?? null,
            oldEntryRate: ch?.oldEntryRate ?? null,
            newEntryRate: ch?.newEntryRate ?? null,
            unitLabel: ch?.newUnitLabel || srcLine?.unit_label_snapshot || null,
            payments: paid(r.source_document_id),
        };
    });
    const costCredits = creditDetails.rows.map(r => {
        const ch = changeByDocCode.get(r.display_code);
        const srcLine = ch?.id ? trip.goods.find(g => g.document_id === ch.id) : null;
        return {
            id: r.id,
            obligationId: r.obligation_id,
            sourceDocumentId: r.source_document_id,
            sourceDisplayCode: r.source_display_code,
            partyId: r.party_id,
            partyName: r.party_name || '',
            obligationKind: r.obligation_kind,
            direction: r.direction,
            amount: toFixed2(r.amount),
            displayCode: r.display_code,
            reason: r.reason || '',
            newWeightKg: ch?.newWeightKg ?? null,
            newEntryQty: ch?.newEntryQty ?? null,
            unitLabel: ch?.newUnitLabel || srcLine?.unit_label_snapshot || null,
            oldEntryRate: ch?.oldEntryRate ?? null,
            newEntryRate: ch?.newEntryRate ?? null,
            effectiveDate: date(r.effective_date),
        };
    });
    const sb = storeBags.rows[0];
    const storeReceivedBags = sb && sb.receipt_count > 0 && sb.counted_count === sb.receipt_count ? sb.total_bags : null;
    const storeRemainingBags = storeReceivedBags != null ? Math.max(0, storeReceivedBags - (sb.dispatched_bags || 0)) : null;
    let registeredLoad = trip.registered_load;
    if (registeredLoad && goods.length === 1 && goods[0].entryQty && latestLineState.has(goods[0].id)) {
        const revQty = Number(goods[0].entryQty);
        if (Number.isFinite(revQty) && revQty > 0) {
            registeredLoad = {
                ...registeredLoad,
                quantity: Number(revQty.toFixed(2)).toString(),
                unitId: goods[0].unit_id || registeredLoad.unitId,
                unitName: goods[0].entryUnit || registeredLoad.unitName,
                kgPerUnit: goods[0].kgPerUnit ? String(goods[0].kgPerUnit) : registeredLoad.kgPerUnit,
            };
        }
    }
    return {...trip,registered_load:registeredLoad,rdAllocations,id,driverPhone:trip.driver_phone||'',code:trip.display_code,date:date(trip.registered_date),truck:trip.truck_registration,from:trip.origin_city,to:trip.destination_city,rd:rd.rows[0]||null,storeName:store?.store_name,storeOwner:store?.owner_name,storeLocation:store?.location,storePhone:store?.phone,storeReceivedBags,storeRemainingBags,dispatchDate:date(dispatch?.actual_date),dispatchAt:dispatch?.actual_at instanceof Date?dispatch.actual_at.toISOString():dispatch?.actual_at,arrivalDate:date(arrival?.actual_date),goods,expenses,sales,issues,costRevisions,costCredits,totals};
}
