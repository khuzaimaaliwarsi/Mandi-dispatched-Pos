import { Router } from 'express';
import { z } from 'zod';
import { validContactPhone } from '../utils/contactPhone.js';
import { pool } from '../db/pool.js';
import { withTransaction } from '../db/transaction.js';
import { validateBody } from '../middleware/validate.js';
import { loginLimiter } from '../middleware/rateLimit.js';
import { verifyUserCredentials } from '../services/authService.js';
import { reviseTripPostedLines } from '../services/tripRevisionService.js';
import { withIdempotency } from '../services/idempotencyService.js';
import { listTripStoreAvailableLots } from '../services/commodityStoreService.js';
import { createStoreDispatch } from '../services/storeDispatchService.js';
import { resolveTripLoad } from '../services/tripLoad.js';
import { D } from '../utils/money.js';
import { ValidationError, NotFoundError } from '../utils/errors.js';
import { getTripPaymentHistory } from '../services/tripPaymentHistory.js';
import {
    appendSaafiBikri,
    arriveTrip,
    closeTrip,
    createTrip,
    dispatchTrip,
    getTrip,
    listTrips,
    updateTrip,
    validateRdAllocations,
    voidSaafiBikri
} from '../services/tripService.js';

const driverPhoneSchema = z.string().regex(/^[0-9]{0,11}$/, 'Driver phone must contain at most 11 digits');

const tripLoadSchema = z.object({ unitId: z.string().uuid(), quantity: z.union([z.string(), z.number()]), bagCount: z.number().int().positive().max(1000000000).optional() }).strict();

// At Store dispatch uses the existing Start Trip modal, but creates a NEW truck
// Trip and immutable stock-out. No original purchase, supplier bill or AP repost.
const rdAllocationsSchema = z.array(z.object({
    rdPartyId: z.string().uuid(), quantityKg: z.union([z.string(), z.number()]),
    bagCount: z.number().int().positive().max(1000000000).optional()
}).strict()).max(100);

const startStoredTripSchema = z.object({
    receiptId: z.string().uuid(),
    dispatchedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    dispatchTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
    tripLoad: tripLoadSchema.optional(),
    actualLoadedBags: z.number().int().positive().max(1000000000),
    rdAllocations: rdAllocationsSchema.optional(),
    expenses: z.lazy(() => createTripSchema.shape.expenses.unwrap().max(200)).optional(),
    bardanaItems: z.lazy(() => createTripSchema.shape.bardanaItems.unwrap().max(200)).optional(),
    truckRegistration: z.string().trim().min(1).max(40),
    destinationCity: z.string().trim().min(1).max(80),
    driverName: z.string().trim().max(80).optional(),
    driverPhone: z.string().regex(/^(?:[0-9]{11})?$/, '11 digits or blank').optional(),
    rdPartyId: z.string().uuid().nullable().optional(),
    notes: z.string().max(300).optional(),
    idempotencyKey: z.string().trim().min(8).max(120),
}).strict();

export const createTripSchema = z.object({
    registeredDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    truckRegistration: z.string().trim().min(1).max(40),
    originCity: z.string().trim().min(1).max(80),
    destinationCity: z.string().trim().min(1).max(80),
    driver: z.string().max(80).optional(),
    driverPhone: driverPhoneSchema.optional(),
    notes: z.string().max(300).optional(),
    rdPartyId: z.string().uuid().nullable().optional(),
    rdAllocations: rdAllocationsSchema.optional(),
    tripLoad: tripLoadSchema.optional(),
    position: z.enum(['At Store', 'Dispatched']).default('Dispatched'),
    dispatchDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    dispatchTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional(),
    storeHolding: z.object({
        storeName: z.string().trim().min(1),
        ownerName: z.string().optional(),
        location: z.string().optional(),
        phone: z.string().refine(validContactPhone, 'Phone must contain at most 11 digits').optional()
    }).nullable().optional(),
    goods: z.array(
        z.object({
            supplierId: z.string().uuid().nullable().optional(),
            supplierName: z.string().optional(),
            commodity: z.string().trim().min(1),
            variety: z.string().optional(),
            lotNumber: z.string().trim().max(80).optional(),
            supplierBillRef: z.string().optional(),
            unitId: z.string().uuid(),
            entryQty: z.union([z.string(), z.number()]).optional(),
            inputWeightKg: z.union([z.string(), z.number()]).optional(),
            entryRate: z.union([z.string(), z.number()]),
            paidAmount: z.union([z.string(), z.number()]).optional(),
            cashBankAccountId: z.string().uuid().nullable().optional(),
            brokerId: z.string().uuid().nullable().optional(),
            brokerName: z.string().optional(),
            brokerageRatePerKg: z.union([z.string(), z.number()]).optional(),
            brokerageManualAmount: z.union([z.string(), z.number()]).nullable().optional(),
            brokerPaidAmount: z.union([z.string(), z.number()]).optional(),
            brokerCashBankAccountId: z.string().uuid().nullable().optional()
        })
    ).min(1),
    expenses: z.array(
        z.object({
            expenseType: z.string().trim().min(1),
            ledgerRole: z.enum(['Labour', 'Selector', 'Transporter', 'Direct Vendor', 'Other']),
            partyId: z.string().uuid().nullable().optional(),
            partyName: z.string().optional(),
            details: z.string().optional(),
            amount: z.union([z.string(), z.number()]),
            paidAmount: z.union([z.string(), z.number()]).optional(),
            cashBankAccountId: z.string().uuid().nullable().optional()
        })
    ).optional(),
    bardanaItems: z.array(z.object({
        itemId: z.string().uuid(), quantity: z.number().int().positive(),
        usedQty: z.number().int().nonnegative(), returnQty: z.number().int().nonnegative()
    })).optional(),
    idempotencyKey: z.string().trim().min(1).max(120).optional()
});

export const updateTripSchema = z.object({
    truckRegistration: z.string().trim().min(1).max(40).optional(),
    originCity: z.string().trim().min(1).max(80).optional(),
    destinationCity: z.string().trim().min(1).max(80).optional(),
    driver: z.string().max(80).optional(),
    driverPhone: driverPhoneSchema.optional(),
    notes: z.string().max(300).optional(),
    rdPartyId: z.string().uuid().nullable().optional(),
    rdAllocations: rdAllocationsSchema.optional(),
    tripLoad: tripLoadSchema.optional(),
    additions: z.object({
        effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        goods: z.array(createTripSchema.shape.goods.element.strict()).max(200).default([]),
        expenses: z.array(createTripSchema.shape.expenses.unwrap().element.strict()).max(200).default([]),
        bardanaItems: z.array(createTripSchema.shape.bardanaItems.unwrap().element.strict()).max(200).default([]),
    }).strict().optional(),
    idempotencyKey: z.string().trim().min(1).max(120).optional(),
    version: z.union([z.string().regex(/^[1-9]\d*$/), z.number().int().positive()])
}).strict().refine((v) => !v.additions || Boolean(v.idempotencyKey), { path: ['idempotencyKey'], message: 'Required for posting new trip costs' });

const saafiSchema = z.object({
    effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    netAmount: z.union([z.string(), z.number()]),
    soldKg: z.union([z.string(), z.number()]).nullable().optional(),
    rdPartyId: z.string().uuid().optional(),
    confirmArrival: z.boolean().optional(),
    idempotencyKey: z.string().trim().min(1).max(120).optional()
});

const closeSchema = z.object({
    effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
});

export function createTripRouter({ dbPool = pool } = {}) {
    const router = Router();
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    router.param('id', (req, res, next, id) => {
        if (!uuidRe.test(String(id || ''))) {
            return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid trip ID format' } });
        }
        return next();
    });

    router.get('/', async (req, res, next) => {
        try {
            const trips = await listTrips(dbPool, { status: req.query.status || '', search: req.query.search || '' });
            return res.json({ trips });
        } catch (err) {
            return next(err);
        }
    });

    // Stock availability for an original holding Trip. This endpoint never posts anything.
    router.get('/:id/store-stock', async (req, res, next) => {
        try {
            return res.json({ lots: await listTripStoreAvailableLots(dbPool, req.params.id) });
        } catch (err) { return next(err); }
    });

    router.post('/:id/start-from-store', validateBody(startStoredTripSchema), async (req, res, next) => {
        try {
            const { idempotencyKey, ...payload } = req.validatedBody;
            const dispatch = await withTransaction(async (client) => {
                const result = await withIdempotency(client, {
                    userId: req.user.id, command: 'START_TRIP_FROM_STORE',
                    requestKey: idempotencyKey, payload: { sourceTripId: req.params.id, ...payload }
                }, async () => {
                    const r = await client.query(`
                        SELECT r.store_id, r.source_trip_id
                        FROM public.commodity_store_receipts r
                        WHERE r.id = $1 AND r.source_trip_id = $2
                    `, [payload.receiptId, req.params.id]);
                    if (!r.rows.length) throw new NotFoundError('Store lot not found for this Trip');
                    let loadInput = payload.tripLoad;
                    if (!loadInput) {
                        // Serialize the proportional calculation with other dispatches.
                        await client.query("SELECT pg_advisory_xact_lock(hashtext('store-dispatch'), hashtext($1::text))", [payload.receiptId]);
                        const balance = await client.query(`
                            SELECT b.received_bags - COALESCE((SELECT SUM(d.actual_loaded_bags)
                                FROM public.commodity_store_dispatch_lines l
                                JOIN public.commodity_store_dispatches d ON d.document_id=l.dispatch_id
                                WHERE l.receipt_id=r.id),0) AS bags,
                              r.received_weight_kg - COALESCE((SELECT SUM(l.dispatched_weight_kg)
                                FROM public.commodity_store_dispatch_lines l WHERE l.receipt_id=r.id),0) AS kg
                            FROM public.commodity_store_receipts r
                            JOIN public.commodity_store_bag_counts b ON b.receipt_id=r.id WHERE r.id=$1
                        `, [payload.receiptId]);
                        if (!balance.rows.length) throw new ValidationError('Confirm received bags first');
                        const remaining = balance.rows[0];
                        if (D(payload.actualLoadedBags).gt(remaining.bags)) throw new ValidationError('Loaded bags exceed available bags');
                        const weight = D(payload.actualLoadedBags).eq(remaining.bags) ? D(remaining.kg)
                            : D(remaining.kg).mul(payload.actualLoadedBags).div(remaining.bags).toDecimalPlaces(6);
                        const kgUnit = await client.query("SELECT id FROM public.units WHERE active=TRUE AND unit_kind='KG' AND kg_per_unit=1 ORDER BY (name='KG') DESC, id LIMIT 1");
                        if (!kgUnit.rows.length) throw new ValidationError('An active KG unit is required');
                        loadInput = { unitId: kgUnit.rows[0].id, quantity: weight.toFixed() };
                    }
                    const load = await resolveTripLoad(client, loadInput);
                    const kg = D(load.quantity).mul(load.kgPerUnit);
                    if (kg.lte(0) || kg.decimalPlaces() > 6 || kg.gte('1000000000000')) {
                        throw new ValidationError('Quantity x unit must result in valid KG, maximum 6 decimal places');
                    }
                    const allocations = await validateRdAllocations(client, payload.rdAllocations || [], load);
                    if (allocations.length && allocations.reduce((n, a) => n + (a.bagCount || 0), 0) !== payload.actualLoadedBags) {
                        throw new ValidationError('RD allocated bags must equal actual loaded bags');
                    }
                    const dispatch = await createStoreDispatch(client, {
                        storeId: r.rows[0].store_id, receiptId: payload.receiptId,
                        dispatchedDate: payload.dispatchedDate, dispatchedWeightKg: kg.toFixed(),
                        actualLoadedBags: payload.actualLoadedBags,
                        truckRegistration: payload.truckRegistration,
                        destinationCity: payload.destinationCity,
                        driverName: payload.driverName || '', driverPhone: payload.driverPhone || '',
                        notes: payload.notes || '',
                        tripLoad: load, dispatchTime: payload.dispatchTime,
                        rdPartyId: allocations.length ? allocations[0].rdPartyId : payload.rdPartyId,
                        actorUserId: req.user.id, requestId: req.requestId,
                    });
                    if (allocations.length) {
                        await client.query('UPDATE public.trips SET rd_allocations=$2::jsonb WHERE document_id=$1',
                            [dispatch.tripId, JSON.stringify(allocations)]);
                    }
                    // Post only the new truck's costs, in the same transaction as
                    // stock dispatch and trip creation. Never repost source costs.
                    if (payload.expenses?.length || payload.bardanaItems?.length) {
                        await updateTrip(client, {
                            tripId: dispatch.tripId,
                            additions: {
                                effectiveDate: payload.dispatchedDate,
                                expenses: payload.expenses || [],
                                bardanaItems: payload.bardanaItems || [],
                            },
                            actorUserId: req.user.id,
                            requestId: req.requestId,
                        });
                    }
                    return dispatch;
                });
                return result.response;
            }, { dbPool });
            return res.status(201).json({ dispatch });
        } catch (err) { return next(err); }
    });

    router.get('/:id/payments', async (req, res, next) => {
        try {
            const vouchers = await withTransaction(
                client => getTripPaymentHistory(client, req.params.id),
                { dbPool, isolationLevel: 'REPEATABLE READ' }
            );
            return res.json({ vouchers });
        } catch (err) {
            return next(err);
        }
    });

    router.get('/:id', async (req, res, next) => {
        try {
            return res.json({ trip: await getTrip(dbPool, req.params.id) });
        } catch (err) {
            return next(err);
        }
    });

    router.post('/', validateBody(createTripSchema), async (req, res, next) => {
        try {
            const { idempotencyKey, ...payload } = req.validatedBody;
            const trip = await withTransaction(async (client) => {
                if (idempotencyKey) {
                    const resIdem = await withIdempotency(
                        client,
                        { userId: req.user.id, command: 'CREATE_TRIP', requestKey: idempotencyKey, payload },
                        () => createTrip(client, { ...payload, actorUserId: req.user.id, requestId: req.requestId })
                    );
                    return resIdem.response;
                }
                return createTrip(client, { ...payload, actorUserId: req.user.id, requestId: req.requestId });
            }, { dbPool });
            return res.status(201).json({ trip });
        } catch (err) {
            return next(err);
        }
    });

    router.post('/:id/saafi-bikri', validateBody(saafiSchema), async (req, res, next) => {
        try {
            const { idempotencyKey, ...payload } = req.validatedBody;
            const sale = await withTransaction(async (client) => {
                if (idempotencyKey) {
                    const resIdem = await withIdempotency(
                        client,
                        { userId: req.user.id, command: 'APPEND_SAAFI_BIKRI', requestKey: idempotencyKey, payload: { tripId: req.params.id, ...payload } },
                        () => appendSaafiBikri(client, { tripId: req.params.id, ...payload, actorUserId: req.user.id, requestId: req.requestId })
                    );
                    return resIdem.response;
                }
                return appendSaafiBikri(client, { tripId: req.params.id, ...payload, actorUserId: req.user.id, requestId: req.requestId });
            }, { dbPool });
            return res.status(201).json({ sale });
        } catch (err) {
            return next(err);
        }
    });

    router.post('/:id/close', validateBody(closeSchema), async (req, res, next) => {
        try {
            const closed = await withTransaction(
                (client) => closeTrip(client, { tripId: req.params.id, ...req.validatedBody, actorUserId: req.user.id, requestId: req.requestId }),
                { dbPool }
            );
            return res.json({ trip: closed });
        } catch (err) {
            return next(err);
        }
    });

    const reviseTripSchema = z.object({
        credentials: z.object({
            username: z.string().trim().min(1, 'Username or email is required').max(120),
            password: z.string().min(1, 'Password is required').max(256)
        }).strict(),
        effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        goodsEdits: z.array(z.object({
            id: z.string().uuid(),
            commodity: z.string().trim().min(1).max(120).optional(),
            variety: z.string().max(120).optional(),
            lotNumber: z.string().max(80).nullable().optional(),
            supplierBillRef: z.string().max(80).optional(),
            unitId: z.string().uuid().optional(),
            entryQty: z.union([z.string(), z.number()]).optional(),
            inputWeightKg: z.union([z.string(), z.number()]).nullable().optional(),
            entryRate: z.union([z.string(), z.number()]).optional()
        }).strict()).max(200).default([]),
        brokerageEdits: z.array(z.object({
            id: z.string().uuid(),
            brokerageMethod: z.enum(['PER_KG', 'MANUAL']).optional(),
            brokerageRatePerKg: z.union([z.string(), z.number()]).optional(),
            brokerageManualAmount: z.union([z.string(), z.number()]).nullable().optional()
        }).strict()).max(200).default([]),
        expenseEdits: z.array(z.object({
            id: z.string().uuid(),
            expenseType: z.string().trim().min(1).max(80).optional(),
            details: z.string().max(300).optional(),
            amount: z.union([z.string(), z.number()])
        }).strict()).max(200).default([])
    }).strict();

    router.post('/:id/revisions', loginLimiter, validateBody(reviseTripSchema), async (req, res, next) => {
        try {
            const { credentials, effectiveDate, goodsEdits, brokerageEdits, expenseEdits } = req.validatedBody;
            const verifiedUser = await verifyUserCredentials(credentials, { dbPool });
            const result = await withTransaction(
                (client) => reviseTripPostedLines(client, {
                    tripId: req.params.id,
                    goodsEdits,
                    brokerageEdits,
                    expenseEdits,
                    effectiveDate,
                    actorUserId: verifiedUser.id,
                    requestId: req.requestId
                }),
                { dbPool }
            );
            return res.json({ revision: result, verifiedUser });
        } catch (err) {
            return next(err);
        }
    });

    router.patch('/:id', validateBody(updateTripSchema), async (req, res, next) => {
        try {
            const { idempotencyKey, ...payload } = req.validatedBody;
            const trip = await withTransaction(async (client) => {
                const work = () => updateTrip(client, { ...payload, tripId: req.params.id, actorUserId: req.user.id, requestId: req.requestId });
                if (!idempotencyKey) return work();
                const result = await withIdempotency(client, { userId: req.user.id, command: 'UPDATE_TRIP', requestKey: idempotencyKey, payload: { tripId: req.params.id, ...payload } }, work);
                return result.response;
            }, { dbPool });
            return res.json({ trip });
        } catch (err) {
            return next(err);
        }
    });

    router.post('/:id/dispatch', validateBody(closeSchema.extend({ dispatchTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional(), tripLoad: tripLoadSchema.optional(), rdPartyId: z.string().uuid().nullable().optional() })), async (req, res, next) => {
        try {
            const trip = await withTransaction(
                (client) => dispatchTrip(client, { tripId: req.params.id, ...req.validatedBody, actorUserId: req.user.id, requestId: req.requestId }),
                { dbPool }
            );
            return res.json({ trip });
        } catch (err) {
            return next(err);
        }
    });

    router.post('/:id/arrive', validateBody(closeSchema), async (req, res, next) => {
        try {
            const trip = await withTransaction(
                (client) => arriveTrip(client, { tripId: req.params.id, ...req.validatedBody, actorUserId: req.user.id, requestId: req.requestId }),
                { dbPool }
            );
            return res.json({ trip });
        } catch (err) {
            return next(err);
        }
    });

    router.post('/:id/saafi-void', async (req, res, next) => {
        try {
            const voided = await withTransaction(
                (client) => voidSaafiBikri(client, { tripId: req.params.id, ...req.body, actorUserId: req.user.id, requestId: req.requestId }),
                { dbPool }
            );
            return res.status(201).json({ void: voided });
        } catch (err) {
            return next(err);
        }
    });

    return router;
}
