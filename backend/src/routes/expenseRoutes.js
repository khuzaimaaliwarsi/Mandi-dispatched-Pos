import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { withTransaction } from '../db/transaction.js';
import { validateBody } from '../middleware/validate.js';
import { withIdempotency } from '../services/idempotencyService.js';
import { listExpenses, recordExpense, reverseExpense } from '../services/expenseService.js';

const recordSchema = z.object({
    categoryId: z.string().uuid(),
    payee: z.string().trim().max(120).optional().default(''),
    amount: z.union([z.string(), z.number()]),
    cashBankAccountId: z.string().uuid(),
    effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    reference: z.string().max(80).optional(),
    narration: z.string().max(240).optional(),
    idempotencyKey: z.string().trim().min(1).max(120).optional()
});

const reverseSchema = z.object({
    effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    reason: z.string().trim().min(1).max(240)
});

export function createExpenseRouter({ dbPool = pool } = {}) {
    const router = Router();

    router.get('/', async (req, res, next) => {
        try {
            const expenses = await listExpenses(dbPool, {
                from: req.query.from || '',
                to: req.query.to || '',
                categoryId: req.query.categoryId || '',
                cashBankAccountId: req.query.cashBankAccountId || '',
                search: req.query.search || ''
            });
            return res.json({ expenses });
        } catch (err) {
            return next(err);
        }
    });

    router.post('/', validateBody(recordSchema), async (req, res, next) => {
        try {
            const { idempotencyKey, ...payload } = req.validatedBody;
            const expense = await withTransaction(async (client) => {
                if (idempotencyKey) {
                    const resIdem = await withIdempotency(
                        client,
                        { userId: req.user.id, command: 'RECORD_EXPENSE', requestKey: idempotencyKey, payload },
                        () => recordExpense(client, { ...payload, actorUserId: req.user.id, requestId: req.requestId })
                    );
                    return resIdem.response;
                }
                return recordExpense(client, { ...payload, actorUserId: req.user.id, requestId: req.requestId });
            }, { dbPool });
            return res.status(201).json({ expense });
        } catch (err) {
            return next(err);
        }
    });

    router.post('/:id/reverse', validateBody(reverseSchema), async (req, res, next) => {
        try {
            const reversal = await withTransaction(
                (client) => reverseExpense(client, { expenseId: req.params.id, ...req.validatedBody, actorUserId: req.user.id, requestId: req.requestId }),
                { dbPool }
            );
            return res.status(201).json({ reversal });
        } catch (err) {
            return next(err);
        }
    });

    return router;
}
