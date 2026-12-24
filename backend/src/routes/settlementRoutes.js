import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { withTransaction } from '../db/transaction.js';
import { validateBody } from '../middleware/validate.js';
import { postAdvanceSettlement, applyPartyAdvances } from '../services/partyAdvanceService.js';
import { withIdempotency } from '../services/idempotencyService.js';
import {
    listOpenObligations,
    postSettlement,
    previewSettlement,
    reverseSettlement
} from '../services/settlementService.js';

const previewSchema = z.object({
    partyId: z.string().uuid().nullable().optional(),
    direction: z.enum(['PAYMENT', 'RECEIPT']),
    scope: z.object({ type: z.enum(['ALL', 'TRIP', 'SINGLE']), tripId: z.string().uuid().optional(), obligationId: z.string().uuid().optional(), sourceDocumentId: z.string().uuid().optional() }).optional(),
    mode: z.enum(['SINGLE', 'OLDEST_FIRST', 'MANUAL']).default('OLDEST_FIRST'),
    amount: z.union([z.string(), z.number()]),
    allocations: z.array(z.object({ obligationId: z.string().uuid(), amount: z.union([z.string(), z.number()]) })).optional()
});

const postSchema = previewSchema.extend({
    effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    cashBankAccountId: z.string().uuid(),
    reference: z.string().max(80).optional(),
    narration: z.string().max(240).optional(),
    allowAdvance: z.boolean().optional(),
    idempotencyKey: z.string().trim().min(1).max(120).optional()
});

const reverseSchema = z.object({
    effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    reason: z.string().trim().min(1).max(240)
});

export function createSettlementRouter({ dbPool = pool } = {}) {
    const router = Router();

    router.get('/obligations', async (req, res, next) => {
        try {
            const obligations = await listOpenObligations(dbPool, {
                partyId: req.query.partyId || null,
                direction: req.query.direction || null,
                scopeType: req.query.scopeType || 'ALL',
                tripId: req.query.tripId || null,
                obligationId: req.query.obligationId || null,
                sourceDocumentId: req.query.sourceDocumentId || null,
                effectiveDate: req.query.effectiveDate || null
            });
            return res.json({ obligations });
        } catch (err) {
            return next(err);
        }
    });

    router.post('/preview', validateBody(previewSchema), async (req, res, next) => {
        try {
            return res.json(await previewSettlement(dbPool, req.validatedBody));
        } catch (err) {
            return next(err);
        }
    });

    router.post('/', validateBody(postSchema), async (req, res, next) => {
        try {
            const { idempotencyKey, ...payload } = req.validatedBody;
            const voucher = await withTransaction(async (client) => {
                if (idempotencyKey) {
                    const resIdem = await withIdempotency(
                        client,
                        { userId: req.user.id, command: 'POST_SETTLEMENT', requestKey: idempotencyKey, payload },
                        () => (payload.allowAdvance ? postAdvanceSettlement : postSettlement)(client, { ...payload, actorUserId: req.user.id, requestId: req.requestId })
                    );
                    return resIdem.response;
                }
                return (payload.allowAdvance ? postAdvanceSettlement : postSettlement)(client, { ...payload, actorUserId: req.user.id, requestId: req.requestId });
            }, { dbPool });
            return res.status(201).json({ voucher });
        } catch (err) {
            return next(err);
        }
    });

    router.post('/apply-advances', validateBody(z.object({
        partyId: z.string().uuid(),
        effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        idempotencyKey: z.string().trim().min(1).max(120)
    })), async (req, res, next) => {
        try {
            const { idempotencyKey, ...payload } = req.validatedBody;
            const result = await withTransaction(client => withIdempotency(client,
                { userId: req.user.id, command: 'APPLY_PARTY_ADVANCES', requestKey: idempotencyKey, payload },
                () => applyPartyAdvances(client, { ...payload, actorUserId: req.user.id, requestId: req.requestId })
            ), { dbPool });
            return res.status(201).json(result.response);
        } catch (err) { return next(err); }
    });

    router.post('/:id/reverse', validateBody(reverseSchema), async (req, res, next) => {
        try {
            const reversal = await withTransaction(
                (client) => reverseSettlement(client, { voucherId: req.params.id, ...req.validatedBody, actorUserId: req.user.id, requestId: req.requestId }),
                { dbPool }
            );
            return res.status(201).json({ reversal });
        } catch (err) {
            return next(err);
        }
    });

    return router;
}
