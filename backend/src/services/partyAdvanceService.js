import { D, add, sub, minD, toFixed2 } from '../utils/money.js';
import { ValidationError, ConflictError } from '../utils/errors.js';
import { listOpenObligations, postSettlement } from './settlementService.js';
import { nextDocumentCode } from './sequenceService.js';
import { createBusinessDocument, createPostingEvent, recordAuditEvent } from './documentService.js';
import { postJournalEntry, resolveSystemAccounts } from './accountingService.js';
import { getCashBankBalance } from './financeService.js';

const paidKind = 'PARTY_ADVANCE_PAID';
const receivedKind = 'PARTY_ADVANCE_RECEIVED';

async function lockParty(client, partyId) {
    if (!partyId) throw new ValidationError('Select a named party for an advance.');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('party-advance:' || $1))", [partyId]);
    const party = await client.query('SELECT id FROM public.parties WHERE id=$1 AND active=TRUE', [partyId]);
    if (!party.rows.length) throw new ValidationError('Active party not found.');
}

// The allocated portion uses the normal voucher. Any excess is posted separately
// as a party advance with its own document and an offset to the liquidity account.
async function postAdvance(client, p, amount) {
    const paid = p.direction === 'PAYMENT';
    const cb = await client.query(
        'SELECT id, chart_account_id, active, name FROM public.cash_bank_accounts WHERE id=$1 FOR UPDATE',
        [p.cashBankAccountId]
    );
    if (!cb.rows[0]?.active) throw new ValidationError('Active cash/bank account required.');
    const account = cb.rows[0];
    if (paid && D(await getCashBankBalance(client, account.chart_account_id, p.effectiveDate)).lt(amount)) {
        throw new ValidationError('Insufficient cash/bank balance for advance.');
    }
    const code = await nextDocumentCode(client, 'ADV');
    const doc = await createBusinessDocument(client, {
        kind: paid ? paidKind : receivedKind, displayCode: code,
        externalReference: p.reference || '', createdBy: p.actorUserId
    });
    const evt = await createPostingEvent(client, {
        documentId: doc.id, eventKind: 'PARTY_ADVANCE', effectiveDate: p.effectiveDate,
        actorUserId: p.actorUserId, eventKey: 'party-advance:' + doc.id
    });
    const ob = await client.query(`INSERT INTO public.obligations
        (source_document_id,origin_event_id,party_id,direction,obligation_kind,original_amount)
        VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [doc.id, evt.id, p.partyId, paid ? 'AR' : 'AP', paid ? paidKind : receivedKind, toFixed2(amount)]);
    const control = (await resolveSystemAccounts(client, [paid ? 'AR' : 'AP'])).get(paid ? 'AR' : 'AP');
    const partyLine = { chartAccountId: control.id, partyId: p.partyId, obligationId: ob.rows[0].id,
        debit: paid ? toFixed2(amount) : '0.00', credit: paid ? '0.00' : toFixed2(amount), description: 'Party advance ' + code };
    const cashLine = { chartAccountId: account.chart_account_id,
        debit: paid ? '0.00' : toFixed2(amount), credit: paid ? toFixed2(amount) : '0.00', description: 'Party advance ' + code };
    await postJournalEntry(client, { postingEventId: evt.id, entryKind: 'PARTY_ADVANCE', lines: [partyLine, cashLine] });
    await recordAuditEvent(client, { actorUserId: p.actorUserId, action: 'POST_PARTY_ADVANCE',
        targetDocumentId: doc.id, targetEntity: 'obligations', targetId: ob.rows[0].id,
        requestId: p.requestId, safeChangeSummary: { code, partyId: p.partyId, amount: toFixed2(amount) } });
    return { documentId: doc.id, displayCode: code, amount: toFixed2(amount) };
}

export async function postAdvanceSettlement(client, p) {
    if (p.mode !== 'OLDEST_FIRST' || !['PAYMENT','RECEIPT'].includes(p.direction) || p.scope?.type !== 'ALL') {
        throw new ValidationError('Advances require a named party and oldest-first allocation.');
    }
    await lockParty(client, p.partyId);
    const amount = D(p.amount);
    if (!amount.isFinite() || amount.lte(0) || amount.decimalPlaces() > 2) throw new ValidationError('Invalid amount.');
    const obs = await listOpenObligations(client, { partyId: p.partyId,
        direction: p.direction === 'PAYMENT' ? 'AP' : 'AR', effectiveDate: p.effectiveDate });
    const due = obs.reduce((n, o) => add(n, o.due_amount), D(0));
    const allocated = minD(amount, due);
    const excess = sub(amount, allocated);
    let voucher = null;
    if (allocated.gt(0)) voucher = await postSettlement(client, { ...p, amount: toFixed2(allocated) });
    const advance = excess.gt(0) ? await postAdvance(client, p, excess) : null;
    return { ...voucher, advance, amount: toFixed2(amount) };
}

// Explicit adjustment moves balances between the two control accounts without
// moving cash. Credits on both obligations preserve the existing due guards.
export async function applyPartyAdvances(client, p) {
    await lockParty(client, p.partyId);
    const all = await listOpenObligations(client, { partyId: p.partyId, effectiveDate: p.effectiveDate, includeAdvances: true });
    const advances = all.filter(o => [paidKind, receivedKind].includes(o.obligation_kind));
    const bills = all.filter(o => ![paidKind, receivedKind].includes(o.obligation_kind));
    const ids = [...new Set([...advances, ...bills].map(o => o.id))].sort();
    for (const id of ids) await client.query("SELECT pg_advisory_xact_lock(hashtext('obligation:' || $1))", [id]);
    const fresh = await listOpenObligations(client, { partyId: p.partyId, effectiveDate: p.effectiveDate, includeAdvances: true });
    const remaining = new Map(fresh.map(o => [o.id, D(o.due_amount)]));
    const sys = await resolveSystemAccounts(client, ['AR','AP']);
    const applications = [];
    for (const adv of advances) for (const bill of bills) {
        if (adv.direction === bill.direction || !remaining.has(adv.id) || !remaining.has(bill.id)) continue;
        const amount = minD(remaining.get(adv.id), remaining.get(bill.id));
        if (amount.lte(0)) continue;
        // Do not backdate an adjustment before later activity on either obligation.
        const later = await client.query(`SELECT 1 FROM public.voucher_allocations a
            JOIN public.posting_events e ON e.document_id=a.voucher_id
            WHERE a.obligation_id=ANY($1::uuid[]) AND e.effective_date>$2::date
            UNION ALL SELECT 1 FROM public.obligation_credits c JOIN public.posting_events e ON e.id=c.credit_event_id
            WHERE c.obligation_id=ANY($1::uuid[]) AND e.effective_date>$2::date LIMIT 1`, [[adv.id,bill.id],p.effectiveDate]);
        if (later.rows.length) throw new ConflictError('LATER_ACTIVITY', 'Use an adjustment date after the latest activity.');
        const code = await nextDocumentCode(client, 'APL');
        const doc = await createBusinessDocument(client, { kind: 'PARTY_ADVANCE_APPLICATION', displayCode: code, createdBy: p.actorUserId });
        const evt = await createPostingEvent(client, { documentId: doc.id, eventKind: 'PARTY_ADVANCE_APPLICATION',
            effectiveDate: p.effectiveDate, actorUserId: p.actorUserId, eventKey: 'advance-apply:' + doc.id });
        for (const ob of [adv,bill]) {
            await client.query(`INSERT INTO public.obligation_credits (obligation_id,credit_event_id,amount,reason)
                VALUES ($1,$2,$3,$4)`, [ob.id,evt.id,toFixed2(amount),'Advance adjustment ' + code]);
            remaining.set(ob.id, sub(remaining.get(ob.id), amount));
        }
        const ar = adv.direction === 'AR' ? adv : bill;
        const ap = adv.direction === 'AP' ? adv : bill;
        await postJournalEntry(client, { postingEventId: evt.id, entryKind: 'PARTY_ADVANCE_APPLICATION', lines: [
            { chartAccountId: sys.get('AP').id, partyId: p.partyId, obligationId: ap.id, debit: toFixed2(amount), credit: '0.00', description: code },
            { chartAccountId: sys.get('AR').id, partyId: p.partyId, obligationId: ar.id, debit: '0.00', credit: toFixed2(amount), description: code }
        ] });
        await recordAuditEvent(client, { actorUserId: p.actorUserId, action: 'APPLY_PARTY_ADVANCE',
            targetDocumentId: doc.id, targetEntity: 'obligation_credits', requestId: p.requestId,
            safeChangeSummary: { advanceId: adv.id, billId: bill.id, amount: toFixed2(amount) } });
        applications.push({ displayCode: code, amount: toFixed2(amount) });
    }
    return { applications };
}
