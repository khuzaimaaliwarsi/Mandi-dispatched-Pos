import { Router } from 'express';
import { z } from 'zod';
import { validContactPhone } from '../utils/contactPhone.js';
import { pool } from '../db/pool.js';
import { withTransaction } from '../db/transaction.js';
import { loadLedgerRows, summarizeParty, buildStatement, paymentHistory, assertJournalReconciliation, cents } from '../services/partyLedgerReadModel.js';
import { todayKarachi, isValidIsoDate } from '../utils/dates.js';
import { ValidationError, NotFoundError } from '../utils/errors.js';
import { validateBody } from '../middleware/validate.js';
import {
    addPartyOpeningBalance,
    createParty,
    createPartyBank,
    listParties,
    listPartyBanks,
    updateParty
} from '../services/partyService.js';

const ROLES = [
    'Supplier',
    'Broker',
    'Labour',
    'Selector',
    'Transporter',
    'Direct Vendor',
    'Other',
    'Receiver',
    'Bardana Vendor',
    'Bardana Customer'
];

const createPartySchema = z.object({
    name: z.string().trim().min(1).max(120),
    business: z.string().max(120).optional(),
    phone: z.string().refine(validContactPhone, 'Phone must contain at most 11 digits').optional(),
    address: z.string().max(240).optional(),
    ledgerRole: z.enum(ROLES)
});

const updatePartySchema = z.object({
    name: z.string().trim().min(1).max(120).optional(),
    business: z.string().max(120).optional(),
    phone: z.string().refine(validContactPhone, 'Phone must contain at most 11 digits').optional(),
    address: z.string().max(240).optional(),
    active: z.boolean().optional()
});

const bankSchema = z.object({
    bankName: z.string().trim().min(1).max(100),
    branchName: z.string().max(100).optional(),
    accountTitle: z.string().max(120).optional(),
    accountNumber: z.string().max(60).optional(),
    iban: z.string().max(60).optional()
});

const openingSchema = z.object({
    effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    side: z.enum(['DEBIT', 'CREDIT']),
    amount: z.union([z.string(), z.number()]),
    reference: z.string().max(80).optional()
});

function reportDate(value, fallback) {
    if (value === undefined || value === '') return fallback;
    if (!isValidIsoDate(value)) throw new ValidationError('Invalid report date (expected YYYY-MM-DD)');
    return value;
}

export function createPartyRouter({ dbPool = pool } = {}) {
    const router = Router();

    router.get('/', async (req, res, next) => {
        try {
            const parties = await listParties(dbPool, {
                role: req.query.role || '',
                active: req.query.active || '',
                search: req.query.search || ''
            });
            return res.json({ parties });
        } catch (err) {
            return next(err);
        }
    });

    router.get('/balances', async (req, res, next) => {
        try {
            const to = reportDate(req.query.asOfDate, todayKarachi());
            const side = req.query.balanceSide || '';
            if (!['', 'payable', 'receivable', 'balanced'].includes(side)) throw new ValidationError('Invalid balance filter');
            const parties = await withTransaction(async client => {
                const list = await listParties(client, { role: req.query.role || '', search: req.query.search || '', active: req.query.active || '' });
                const ids = list.map(p => p.id);
                const rows = await loadLedgerRows(client, ids);
                await assertJournalReconciliation(client, ids, rows, to);
                return list.map(p => ({ ...p, ...summarizeParty(rows.filter(r => r.party_id === p.id), to) })).filter(p => !side || (side === 'payable' ? cents(p.payable)>0n : side === 'receivable' ? cents(p.receivable)>0n : cents(p.net)===0n));
            }, { dbPool, isolationLevel: 'REPEATABLE READ' });
            return res.json({ parties });
        } catch (err) { return next(err); }
    });

    router.post('/', validateBody(createPartySchema), async (req, res, next) => {
        try {
            const party = await withTransaction(
                (client) => createParty(client, { ...req.validatedBody, actorUserId: req.user.id, requestId: req.requestId }),
                { dbPool }
            );
            return res.status(201).json({ party });
        } catch (err) {
            return next(err);
        }
    });

    router.patch('/:id', validateBody(updatePartySchema), async (req, res, next) => {
        try {
            const party = await withTransaction(
                (client) => updateParty(client, { id: req.params.id, ...req.validatedBody, actorUserId: req.user.id, requestId: req.requestId }),
                { dbPool }
            );
            return res.json({ party });
        } catch (err) {
            return next(err);
        }
    });

    router.get('/:id/banks', async (req, res, next) => {
        try {
            return res.json({ banks: await listPartyBanks(dbPool, req.params.id) });
        } catch (err) {
            return next(err);
        }
    });

    router.post('/:id/banks', validateBody(bankSchema), async (req, res, next) => {
        try {
            const bank = await withTransaction(
                (client) => createPartyBank(client, { partyId: req.params.id, ...req.validatedBody, actorUserId: req.user.id, requestId: req.requestId }),
                { dbPool }
            );
            return res.status(201).json({ bank });
        } catch (err) {
            return next(err);
        }
    });

    router.post('/:id/openings', validateBody(openingSchema), async (req, res, next) => {
        try {
            const opening = await withTransaction(
                (client) => addPartyOpeningBalance(client, { partyId: req.params.id, ...req.validatedBody, actorUserId: req.user.id, requestId: req.requestId }),
                { dbPool }
            );
            return res.status(201).json({ opening });
        } catch (err) {
            return next(err);
        }
    });

    router.get('/:id/statement', async (req, res, next) => {
        try {
            const currentDate = todayKarachi();
            const to = reportDate(req.query.to || req.query.asOfDate, currentDate);
            const from = reportDate(req.query.from, '');
            if (from && from > to) throw new ValidationError('From date must not exceed to date');
            const statement = await withTransaction(async client => {
                const {rows: parties} = await client.query('SELECT * FROM public.parties WHERE id=$1', [req.params.id]);
                if (!parties.length) throw new NotFoundError('Party not found');
                const rows = await loadLedgerRows(client, [req.params.id]);
                await assertJournalReconciliation(client, [req.params.id], rows, to);
                if (to !== currentDate) await assertJournalReconciliation(client, [req.params.id], rows, currentDate);
                return buildStatement(parties[0], rows, {from,to,currentDate});
            }, { dbPool, isolationLevel: 'REPEATABLE READ' });
            return res.json({ statement });
        } catch (err) { return next(err); }
    });

    router.get('/:id/payments', async (req, res, next) => {
        try {
            const to = reportDate(req.query.to || req.query.asOfDate, todayKarachi());
            const rows = await loadLedgerRows(dbPool, [req.params.id]);
            return res.json({ vouchers: paymentHistory(rows,to) });
        } catch (err) { return next(err); }
    });

    return router;
}
