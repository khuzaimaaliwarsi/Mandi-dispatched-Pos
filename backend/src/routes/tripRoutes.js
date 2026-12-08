import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { withTransaction } from '../db/transaction.js';
import { validateBody } from '../middleware/validate.js';
import { withIdempotency } from '../services/idempotencyService.js';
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

export const createTripSchema = z.object({
    registeredDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    truckRegistration: z.string().trim().min(1).max(40),
    originCity: z.string().trim().min(1).max(80),
    destinationCity: z.string().trim().min(1).max(80),
    driver: z.string().max(80).optional(),
    notes: z.string().max(300).optional(),
    rdPartyId: z.string().uuid().nullable().optional(),
    position: z.enum(['At Store', 'Dispatched']).default('Dispatched'),
    dispatchDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    dispatchTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional(),
    storeHolding: z.object({
        storeName: z.string().trim().min(1),
        ownerName: z.string().optional(),
        location: z.string().optional(),
        phone: z.string().optional()
    }).nullable().optional(),
    goods: z.array(
        z.object({
            supplierId: z.string().uuid().nullable().optional(),
            supplierName: z.string().optional(),
            commodity: z.string().trim().min(1),
            variety: z.string().optional(),
            supplierBillRef: z.string().optional(),
            unitId: z.string().uuid(),
            entryQty: z.union([z.string(), z.number()]),
            entryRate: z.union([z.string(), z.number()]),
            paidAmount: z.union([z.string(), z.number()]).optional(),
            cashBankAccountId: z.string().uuid().nullable().optional(),
            brokerId: z.string().uuid().nullable().optional(),
            brokerName: z.string().optional(),
            brokerageRatePerKg: z.union([z.string(), z.number()]).optional(),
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

    router.get('/', async (req, res, next) => {
        try {
            const trips = await listTrips(dbPool, { status: req.query.status || '', search: req.query.search || '' });
            return res.json({ trips });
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

    router.patch('/:id', async (req, res, next) => {
        try {
            const trip = await withTransaction(
                (client) => updateTrip(client, { tripId: req.params.id, ...req.body, actorUserId: req.user.id, requestId: req.requestId }),
                { dbPool }
            );
            return res.json({ trip });
        } catch (err) {
            return next(err);
        }
    });

    router.post('/:id/dispatch', validateBody(closeSchema), async (req, res, next) => {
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
