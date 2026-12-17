import { Router } from 'express';
import { z } from 'zod';
import { validContactPhone } from '../utils/contactPhone.js';
import { pool } from '../db/pool.js';
import { withTransaction } from '../db/transaction.js';
import { validateBody } from '../middleware/validate.js';
import { withIdempotency } from '../services/idempotencyService.js';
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
    voidSaafiBikri
} from '../services/tripService.js';

const driverPhoneSchema = z.string().regex(/^[0-9]{0,11}$/, 'Driver phone must contain at most 11 digits');

const tripLoadSchema = z.object({ unitId: z.string().uuid(), quantity: z.union([z.string(), z.number()]) }).strict();

export const createTripSchema = z.object({
    registeredDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    truckRegistration: z.string().trim().min(1).max(40),
    originCity: z.string().trim().min(1).max(80),
    destinationCity: z.string().trim().min(1).max(80),
    driver: z.string().max(80).optional(),
    driverPhone: driverPhoneSchema.optional(),
    notes: z.string().max(300).optional(),
    rdPartyId: z.string().uuid().nullable().optional(),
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
