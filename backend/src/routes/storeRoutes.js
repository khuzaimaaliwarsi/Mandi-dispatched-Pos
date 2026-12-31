import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { withTransaction } from '../db/transaction.js';
import { validateBody } from '../middleware/validate.js';
import { withIdempotency } from '../services/idempotencyService.js';
import { confirmStoreBags } from '../services/storeBagCountService.js';
import { createStoreDispatch, listStoreDispatches, listStoreStockLedger } from '../services/storeDispatchService.js';
import { linkStoreDispatchToTrip } from '../services/storeDispatchTripService.js';
import { createStoreWithParty, listCommodityStores, listStoreHeldTrips, listStoreReceivedLots } from '../services/commodityStoreService.js';

const createStoreSchema = z.object({
    name: z.string().trim().min(1, 'Store name is required').max(120),
    location: z.string().trim().max(160).optional(),
    ownerName: z.string().trim().max(120).optional(),
    phone: z.string().trim().regex(/^(?:[0-9]{0,11})$/, 'Phone must contain at most 11 digits').optional(),
    openingBalance: z.union([z.string(), z.number()]).optional(),
    openingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
}).strict();

const dispatchSchema = z.object({
    receiptId: z.string().uuid(),
    dispatchedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    dispatchedWeightKg: z.union([z.string(), z.number()]),
    actualLoadedBags: z.number().int().positive(),
    truckRegistration: z.string().trim().min(1).max(40),
    destinationCity: z.string().trim().min(1).max(80),
    driverName: z.string().trim().max(80).optional(),
    driverPhone: z.string().regex(/^(?:[0-9]{11})?$/, 'Driver phone must be exactly 11 digits or blank').optional(),
    notes: z.string().max(300).optional(),
    idempotencyKey: z.string().trim().min(8).max(120),
}).strict();

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createStoreRouter({ dbPool = pool } = {}) {
    const router = Router();
    router.get('/', async (_req, res, next) => {
        try { return res.json({ stores: await listCommodityStores(dbPool) }); }
        catch (err) { return next(err); }
    });
    router.post('/', validateBody(createStoreSchema), async (req, res, next) => {
        try {
            const store = await withTransaction(
                (client) => createStoreWithParty(client, {
                    ...req.validatedBody,
                    actorUserId: req.user.id,
                    requestId: req.requestId,
                }),
                { dbPool }
            );
            return res.status(201).json({ store });
        } catch (err) {
            return next(err);
        }
    });
    router.get('/:id/ledger', async (req, res, next) => {
        if (!uuidPattern.test(req.params.id)) return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid store ID' } });
        try { return res.json({ movements: await listStoreStockLedger(dbPool, req.params.id) }); }
        catch (err) { return next(err); }
    });
    router.get('/:id/dispatches', async (req, res, next) => {
        if (!uuidPattern.test(req.params.id)) return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid store ID' } });
        try { return res.json({ dispatches: await listStoreDispatches(dbPool, req.params.id) }); }
        catch (err) { return next(err); }
    });
    router.post('/:id/receipts/:receiptId/confirm-bags',
        validateBody(z.object({ bags: z.number().int().positive().max(1000000000), idempotencyKey: z.string().min(8).max(120) }).strict()),
        async (req, res, next) => {
        if (!uuidPattern.test(req.params.id) || !uuidPattern.test(req.params.receiptId)) {
            return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid store or receipt ID' } });
        }
        try {
            const { bags, idempotencyKey } = req.validatedBody;
            const result = await withTransaction(async client => {
                const idem = await withIdempotency(client, {
                    userId: req.user.id, command: 'CONFIRM_STORE_BAGS', requestKey: idempotencyKey,
                    payload: { storeId: req.params.id, receiptId: req.params.receiptId, bags }
                }, () => confirmStoreBags(client, {
                    storeId: req.params.id, receiptId: req.params.receiptId, bags, actorUserId: req.user.id
                }));
                return idem.response;
            }, { dbPool });
            return res.status(201).json({ count: result });
        } catch (err) { return next(err); }
    });
    router.post('/:id/dispatches', validateBody(dispatchSchema), async (req, res, next) => {
        if (!uuidPattern.test(req.params.id)) return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid store ID' } });
        try {
            const { idempotencyKey, ...payload } = req.validatedBody;
            const result = await withTransaction(async (client) => {
                const idem = await withIdempotency(client, {
                    userId: req.user.id, command: 'CREATE_STORE_TRUCK_DISPATCH',
                    requestKey: idempotencyKey, payload: { storeId: req.params.id, ...payload }
                }, () => createStoreDispatch(client, {
                    storeId: req.params.id, ...payload, actorUserId: req.user.id, requestId: req.requestId
                }));
                return idem.response;
            }, { dbPool });
            return res.status(201).json({ dispatch: result });
        } catch (err) { return next(err); }
    });
    // One-time recovery for SDP dispatches recorded before the Trip linking feature.
    // Reuses the immutable stock movement and does NOT deduct stock again.
    router.post('/:id/dispatches/:dispatchId/link-trip', async (req, res, next) => {
        if (!uuidPattern.test(req.params.id) || !uuidPattern.test(req.params.dispatchId)) {
            return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid store or dispatch ID' } });
        }
        try {
            const linked = await withTransaction((client) => linkStoreDispatchToTrip(client, {
                storeId: req.params.id, dispatchId: req.params.dispatchId,
                actorUserId: req.user.id, requestId: req.requestId
            }), { dbPool });
            return res.json({ trip: linked });
        } catch (err) { return next(err); }
    });
    router.get('/:id/receipts', async (req, res, next) => {
        if (!uuidPattern.test(req.params.id)) return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid store ID' } });
        try { return res.json({ receipts: await listStoreReceivedLots(dbPool, req.params.id) }); }
        catch (err) { return next(err); }
    });
    router.get('/:id/held-trips', async (req, res, next) => {
        if (!uuidPattern.test(req.params.id)) return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid store ID' } });
        try { return res.json({ trips: await listStoreHeldTrips(dbPool, req.params.id) }); }
        catch (err) { return next(err); }
    });
    return router;
}
