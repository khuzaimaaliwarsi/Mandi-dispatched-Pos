import test from 'node:test';
import assert from 'node:assert/strict';
import { createStoreDispatch, validateStoreDispatch } from '../src/services/storeDispatchService.js';
import { linkStoreDispatchToTrip } from '../src/services/storeDispatchTripService.js';

const storeId = 'a8e64000-0000-4000-8000-000000000001';
const receiptId = 'a8e64000-0000-4000-8000-000000000002';
const sourceTripId = 'a8e64000-0000-4000-8000-000000000011';
const actorUserId = 'a8e64000-0000-4000-8000-000000000003';
const dispatchId = 'a8e64000-0000-4000-8000-000000000012';
const sample = {
    storeId, receiptId, dispatchedDate: '2024-03-20',
    dispatchedWeightKg: '100.000000', actualLoadedBags: 4,
    truckRegistration: 'TEST-TRUCK-01', destinationCity: 'Karachi',
    driverPhone: '03001234567', actorUserId, requestId: 'test-rq'
};

test('validates KG separately from physical bags', () => {
    assert.deepEqual(validateStoreDispatch(sample), {
        weight: '100.000000', bags: 4, date: '2024-03-20',
        truck: 'TEST-TRUCK-01', destination: 'Karachi'
    });
    for (const weight of ['0', '-4', '100.0000001', 'NaN', '']) {
        assert.throws(() => validateStoreDispatch({ ...sample, dispatchedWeightKg: weight }), /weight/i);
    }
    for (const bags of [0, -2, 1.5, 'NaN']) {
        assert.throws(() => validateStoreDispatch({ ...sample, actualLoadedBags: bags }), /bags/i);
    }
});

function fakeClient({ available = '250', status = 'At Store', linkedTripId = null } = {}) {
    const statements = [];
    let documentCount = 0;
    let eventCount = 0;
    const client = { async query(sql, params = []) {
        statements.push({ sql, params });
        if (sql.includes('FROM public.commodity_store_receipts r') && sql.includes('WHERE r.id = $1 AND r.store_id = $2')) return { rows: [{
            id: receiptId, store_id: storeId, source_trip_id: sourceTripId,
            received_bags: 10, sent_bags: '0', received_weight_kg: '250', received_date: '2024-03-19', purchase_amount: '10000.00'
        }] };
        if (sql.includes('SELECT status FROM public.trips') && sql.includes('FOR SHARE')) return { rows: [{ status }] };
        if (sql.includes('AS dispatched_kg')) return { rows: [{ dispatched_kg: '0', allocated_cost: '0' }] };
        if (sql.includes('AS requested')) return { rows: [{ requested: '100', available, allocated_cost: '4000.00' }] };
        if (sql.includes('SELECT last_number') && sql.includes('document_sequences')) return { rows: [{ last_number: 1 }] };
        if (sql.includes('INSERT INTO public.business_documents')) {
            documentCount++;
            return { rows: [{ id: documentCount === 1 ? dispatchId : 'a8e64000-0000-4000-8000-000000000022' }] };
        }
        if (sql.includes('INSERT INTO public.posting_events')) {
            eventCount++;
            return { rows: [{ id: `a8e64000-0000-4000-8000-${String(eventCount).padStart(12, '0')}` }] };
        }
        if (sql.includes('FROM public.accounting_periods')) return { rows: [] };
        if (sql.includes('FROM public.commodity_store_dispatches d') && sql.includes('WHERE d.document_id = $1')) return { rows: [{
            document_id: params[0], store_id: storeId, dispatched_date: '2024-03-20',
            truck_registration: sample.truckRegistration, destination_city: 'Karachi',
            driver_name: '', driver_phone: sample.driverPhone, notes: '',
            actual_loaded_bags: 4, receipt_id: receiptId, dispatched_weight_kg: '100',
            material_cost_allocated: '4000.00', source_trip_id: sourceTripId,
            received_weight_kg: '250', purchase_origin: 'Multan', rd_party_id: null,
            store_location: 'Karachi', directory_location: 'Karachi'
        }] };
        if (sql.includes('FROM public.store_dispatch_trip_links l') && sql.includes('WHERE l.dispatch_id = $1')) {
            return { rows: linkedTripId ? [{ trip_id: linkedTripId, trip_code: 'TRP-00003' }] : [] };
        }
        if (sql.includes('AS source_total')) return { rows: [{ source_total: '11000.00' }] };
        if (sql.includes('AS purchase_total')) return { rows: [{ purchase_total: '10000.00' }] };
        if (sql.includes('AS linked_kg')) return { rows: [{ material: '0', overhead: '0', linked_kg: '0' }] };
        if (sql.includes('AS received') && sql.includes('AS sent')) return { rows: [{ received: '250', sent: '100' }] };
        if (sql.includes('SELECT status FROM public.trips')) return { rows: [{ status }] };
        if (sql.includes("FROM public.parties WHERE id=$1 AND ledger_role='Receiver'")) return { rows: [{ id: params[0] }] };
        if (sql.includes('FROM public.chart_accounts')) return { rows: [{ id: 'a8e64000-0000-4000-8000-000000000030', system_key: 'WIP' }] };
        if (sql.includes('INSERT INTO public.journal_entries')) return { rows: [{ id: 'a8e64000-0000-4000-8000-000000000040' }] };
        if (sql.includes('INSERT INTO public.audit_events')) return { rows: [{ id: 'a8e64000-0000-4000-8000-000000000050' }] };
        return { rows: [] };
    }};
    return { client, statements };
}

test('one store dispatch creates one Registered Trip and one WIP transfer, never a supplier bill', async () => {
    const { client, statements } = fakeClient();
    const result = await createStoreDispatch(client, sample);
    assert.equal(result.displayCode, 'SDP-00002');
    assert.equal(result.tripCode, 'TRP-00002');
    assert.equal(result.remainingWeightKg, '150');
    assert.equal(statements.filter(q => q.sql.includes('INSERT INTO public.commodity_store_dispatch_lines')).length, 1);
    assert.equal(statements.filter(q => q.sql.includes('INSERT INTO public.trips')).length, 1);
    assert.equal(statements.filter(q => q.sql.includes('INSERT INTO public.store_dispatch_trip_links')).length, 1);
    assert.equal(statements.filter(q => q.sql.includes('INSERT INTO public.journal_lines')).length, 2);
    assert.equal(statements.filter(q => /INSERT INTO public.(trip_purchase_lines|obligations|vouchers)/i.test(q.sql)).length, 0);
});

test('refuses overdispatch before posting stock or a Trip', async () => {
    const { client, statements } = fakeClient({ available: '75' });
    await assert.rejects(() => createStoreDispatch(client, sample), /Only 75 KG available/);
    assert.equal(statements.some(q => q.sql.includes('INSERT INTO public.business_documents')), false);
});

test('refuses a source Trip no longer at store', async () => {
    const { client, statements } = fakeClient({ status: 'Dispatched' });
    await assert.rejects(() => createStoreDispatch(client, sample), /no longer held/i);
    assert.equal(statements.some(q => q.sql.includes('INSERT INTO public.business_documents')), false);
});

test('linking an already linked SDP is idempotent and posts no second Trip or stock', async () => {
    const tripId = 'a8e64000-0000-4000-8000-000000000099';
    const { client, statements } = fakeClient({ linkedTripId: tripId });
    const linked = await linkStoreDispatchToTrip(client, {
        storeId, dispatchId, actorUserId, requestId: 'test-rq'
    });
    assert.equal(linked.tripId, tripId);
    assert.equal(linked.alreadyLinked, true);
    assert.equal(statements.filter(q => /INSERT INTO public.(trips|commodity_store_dispatch_lines|journal_entries)/i.test(q.sql)).length, 0);
});

test('Start Trip from store records selected RD, load and actual departure time without an extra purchase', async () => {
    const chosenRd = 'a8e64000-0000-4000-8000-000000000081';
    const { client, statements } = fakeClient();
    await createStoreDispatch(client, {
        ...sample, dispatchTime: '10:45', rdPartyId: chosenRd,
        tripLoad: { unitId: 'a8e64000-0000-4000-8000-000000000082',
            unitName: '25 KG Bag', kgPerUnit: '25', quantity: '4' }
    });
    const trip = statements.find(q => q.sql.includes('INSERT INTO public.trips'));
    assert.ok(trip, 'one separate vehicle Trip must be posted');
    assert.equal(trip.params[8], chosenRd);
    assert.equal(JSON.parse(trip.params[9]).quantity, '4');
    const departure = statements.find(q => q.sql.includes("'DISPATCH','Open','Dispatched'"));
    assert.ok(departure);
    assert.equal(departure.params[3], '2024-03-20T10:45:00+05:00');
    assert.equal(statements.filter(q => /INSERT INTO public.(trip_purchase_lines|obligations|vouchers)/i.test(q.sql)).length, 0);
});
