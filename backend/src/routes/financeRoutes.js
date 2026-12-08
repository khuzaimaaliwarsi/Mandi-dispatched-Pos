import { Router } from 'express';
import { getPeriodTrialBalance, getLiquidityCashBook } from '../services/financeReadReports.js';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { withTransaction } from '../db/transaction.js';
import { validateBody } from '../middleware/validate.js';
import { withIdempotency } from '../services/idempotencyService.js';
import {
    createCashBankAccount,
    createCashTransfer,
    createChartAccount,
    createManualJournal,
    listManualJournals,
    getTrialBalance,
    listCashBankAccounts,
    getCashBankStatement,
    listChartAccounts
} from '../services/financeService.js';

const chartAccountSchema = z.object({
    code: z.string().trim().min(1).max(20),
    name: z.string().trim().min(1).max(120),
    accountType: z.enum(['Asset', 'Liability', 'Income', 'Equity', 'Expense']),
    accountGroup: z.string().trim().min(1).max(60),
    parentId: z.string().uuid().nullable().optional()
});

const cashBankSchema = z.object({
    kind: z.enum(['CASH', 'BANK']),
    name: z.string().trim().min(1).max(80),
    bankOrLocation: z.string().max(120).optional(),
    accountNumber: z.string().max(60).optional(),
    openingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    openingBalance: z.union([z.string(), z.number()]).optional()
});

const transferSchema = z.object({
    fromAccountId: z.string().uuid(),
    toAccountId: z.string().uuid(),
    amount: z.union([z.string(), z.number()]),
    effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    reference: z.string().max(80).optional(),
    narration: z.string().max(240).optional(),
    idempotencyKey: z.string().trim().min(1).max(120).optional()
});

export const journalSchema = z.object({
    effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    description: z.string().trim().min(1).max(240),
    reference: z.string().trim().max(80).optional(),
    lines: z.array(
        z.object({
            chartAccountId: z.string().uuid(),
            debit: z.union([z.string(), z.number()]).optional(),
            credit: z.union([z.string(), z.number()]).optional(),
            description: z.string().max(240).optional()
        })
    ).min(2),
    idempotencyKey: z.string().trim().min(1).max(120).optional()
});

export function createFinanceRouter({ dbPool = pool } = {}) {
    const router = Router();

    router.get('/chart-accounts', async (_req, res, next) => {
        try {
            return res.json({ accounts: await listChartAccounts(dbPool) });
        } catch (err) {
            return next(err);
        }
    });

    router.post('/chart-accounts', validateBody(chartAccountSchema), async (req, res, next) => {
        try {
            const account = await withTransaction(
                (client) => createChartAccount(client, { ...req.validatedBody, actorUserId: req.user.id, requestId: req.requestId }),
                { dbPool }
            );
            return res.status(201).json({ account });
        } catch (err) {
            return next(err);
        }
    });

    router.get('/cash-bank', async (req, res, next) => {
        try {
            const asOfDate = req.query.asOfDate || '9999-12-31';
            if (typeof asOfDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(asOfDate)) {
                return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid asOfDate; expected YYYY-MM-DD' } });
            }
            const accounts = await listCashBankAccounts(dbPool, { asOfDate });
            return res.json({ accounts });
        } catch (err) {
            return next(err);
        }
    });

    router.post('/cash-bank', validateBody(cashBankSchema), async (req, res, next) => {
        try {
            const account = await withTransaction(
                (client) => createCashBankAccount(client, { ...req.validatedBody, actorUserId: req.user.id, requestId: req.requestId }),
                { dbPool }
            );
            return res.status(201).json({ account });
        } catch (err) {
            return next(err);
        }
    });

    router.get('/cash-bank/:id/statement', async (req, res, next) => {
        try {
            const id = z.string().uuid().safeParse(req.params.id);
            const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
            const range = z.object({ from: date, to: date }).safeParse({
                from: req.query.from || '1900-01-01', to: req.query.to || '9999-12-31'
            });
            if (!id.success || !range.success || range.data.from > range.data.to) {
                return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid account or date range' } });
            }
            return res.json(await getCashBankStatement(dbPool, { accountId: id.data, ...range.data }));
        } catch (err) { return next(err); }
    });

    router.post('/transfers', validateBody(transferSchema), async (req, res, next) => {
        try {
            const { idempotencyKey, ...payload } = req.validatedBody;
            const out = await withTransaction(async (client) => {
                if (idempotencyKey) {
                    const resIdem = await withIdempotency(
                        client,
                        { userId: req.user.id, command: 'CASH_TRANSFER', requestKey: idempotencyKey, payload },
                        () => createCashTransfer(client, { ...payload, actorUserId: req.user.id, requestId: req.requestId })
                    );
                    return resIdem.response;
                }
                return createCashTransfer(client, { ...payload, actorUserId: req.user.id, requestId: req.requestId });
            }, { dbPool });
            return res.status(201).json({ transfer: out });
        } catch (err) {
            return next(err);
        }
    });

    router.get('/journals', async (_req, res, next) => {
        try {
            return res.json({ journals: await listManualJournals(dbPool) });
        } catch (err) { return next(err); }
    });

    router.post('/journals', validateBody(journalSchema), async (req, res, next) => {
        try {
            const { idempotencyKey, ...payload } = req.validatedBody;
            const out = await withTransaction(async (client) => {
                if (idempotencyKey) {
                    const resIdem = await withIdempotency(
                        client,
                        { userId: req.user.id, command: 'MANUAL_JOURNAL', requestKey: idempotencyKey, payload },
                        () => createManualJournal(client, { ...payload, actorUserId: req.user.id, requestId: req.requestId })
                    );
                    return resIdem.response;
                }
                return createManualJournal(client, { ...payload, actorUserId: req.user.id, requestId: req.requestId });
            }, { dbPool });
            return res.status(201).json({ journal: out });
        } catch (err) {
            return next(err);
        }
    });

    const reportRange = z.object({ from: z.iso.date(), to: z.iso.date() });
    function readRange(query) {
        return reportRange.safeParse({ from: query.from || '0001-01-01', to: query.to || '9999-12-31' });
    }
    router.get('/trial-balance-period', async (req, res, next) => {
        try {
            const range = readRange(req.query);
            if (!range.success || range.data.from > range.data.to) return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid date range' } });
            return res.json(await getPeriodTrialBalance(dbPool, range.data));
        } catch (err) { return next(err); }
    });
    router.get('/cash-book', async (req, res, next) => {
        try {
            const range = readRange(req.query);
            const filters = z.object({ accountKey: z.string().uuid().nullable(), stream: z.enum(['', 'Opening', 'Transfer', 'Business', 'Trips', 'Inventory', 'Settlement', 'Journal', 'Other']) }).safeParse({ accountKey: req.query.accountKey || null, stream: req.query.stream || '' });
            if (!range.success || range.data.from > range.data.to || !filters.success) return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid Cash Book filters' } });
            return res.json(await getLiquidityCashBook(dbPool, { ...range.data, ...filters.data }));
        } catch (err) { return next(err); }
    });

    router.get('/trial-balance', async (req, res, next) => {
        try {
            const asOfDate = req.query.asOfDate || '9999-12-31';
            if (typeof asOfDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(asOfDate)) {
                return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid asOfDate; expected YYYY-MM-DD' } });
            }
            return res.json(await getTrialBalance(dbPool, { asOfDate }));
        } catch (err) {
            return next(err);
        }
    });

    return router;
}
