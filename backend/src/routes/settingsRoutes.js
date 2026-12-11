import { Router } from 'express';
import { getWorkspaceStatus } from '../services/workspaceStatus.js';
import { z } from 'zod';
import { validContactPhone } from '../utils/contactPhone.js';
import { pool } from '../db/pool.js';
import { withTransaction } from '../db/transaction.js';
import { validateBody } from '../middleware/validate.js';
import {
    createAccountingPeriod,
    createExpenseCategory,
    createUnit,
    getCompanyProfile,
    listAccountingPeriods,
    listExpenseCategories,
    listUnits,
    lockAccountingPeriod,
    updateCompanyProfile,
    updateUnit
} from '../services/settingsService.js';

const profileSchema = z.object({
    name: z.string().trim().min(1).max(120),
    address: z.string().max(300).optional(),
    phone: z.string().refine(validContactPhone, 'Phone must contain at most 11 digits').optional(),
    email: z.string().max(120).optional(),
    logoAttachmentId: z.string().uuid().nullable().optional(),
    // Existing settings UI sends a data URL; empty string explicitly removes the logo.
    logo: z.string().max(699100).optional(),
    cutoverDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional()
});

const createUnitSchema = z.object({
    name: z.string().trim().min(1).max(60),
    kgPerUnit: z.coerce.number().positive()
});

const updateUnitSchema = z.object({
    name: z.string().trim().min(1).max(60).optional(),
    kgPerUnit: z.coerce.number().positive().optional(),
    active: z.boolean().optional()
});

const categorySchema = z.object({ name: z.string().trim().min(1).max(80) });
const periodSchema = z.object({
    fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
});

export function createSettingsRouter({ dbPool = pool } = {}) {
    const router = Router();

    router.get('/workspace-status', async (_req, res, next) => {
        try { return res.json(await getWorkspaceStatus(dbPool)); }
        catch (err) { return next(err); }
    });

    router.get('/profile', async (_req, res, next) => {
        try {
            return res.json({ profile: await getCompanyProfile(dbPool) });
        } catch (err) {
            return next(err);
        }
    });

    router.patch('/profile', validateBody(profileSchema), async (req, res, next) => {
        try {
            const profile = await withTransaction(
                (client) => updateCompanyProfile(client, { ...req.validatedBody, actorUserId: req.user.id, requestId: req.requestId }),
                { dbPool }
            );
            return res.json({ profile });
        } catch (err) {
            return next(err);
        }
    });

    router.get('/units', async (req, res, next) => {
        try {
            const units = await listUnits(dbPool, {
                commodityOnly: req.query.commodityOnly === 'true',
                activeOnly: req.query.activeOnly === 'true'
            });
            return res.json({ units });
        } catch (err) {
            return next(err);
        }
    });

    router.post('/units', validateBody(createUnitSchema), async (req, res, next) => {
        try {
            const unit = await withTransaction(
                (client) => createUnit(client, { ...req.validatedBody, actorUserId: req.user.id, requestId: req.requestId }),
                { dbPool }
            );
            return res.status(201).json({ unit });
        } catch (err) {
            return next(err);
        }
    });

    router.patch('/units/:id', validateBody(updateUnitSchema), async (req, res, next) => {
        try {
            const unit = await withTransaction(
                (client) => updateUnit(client, { id: req.params.id, ...req.validatedBody, actorUserId: req.user.id, requestId: req.requestId }),
                { dbPool }
            );
            return res.json({ unit });
        } catch (err) {
            return next(err);
        }
    });

    router.get('/expense-categories', async (req, res, next) => {
        try {
            const categories = await listExpenseCategories(dbPool, { activeOnly: req.query.activeOnly === 'true' });
            return res.json({ categories });
        } catch (err) {
            return next(err);
        }
    });

    router.post('/expense-categories', validateBody(categorySchema), async (req, res, next) => {
        try {
            const category = await withTransaction(
                (client) => createExpenseCategory(client, { ...req.validatedBody, actorUserId: req.user.id, requestId: req.requestId }),
                { dbPool }
            );
            return res.status(201).json({ category });
        } catch (err) {
            return next(err);
        }
    });

    router.get('/accounting-periods', async (_req, res, next) => {
        try {
            return res.json({ periods: await listAccountingPeriods(dbPool) });
        } catch (err) {
            return next(err);
        }
    });

    router.post('/accounting-periods', validateBody(periodSchema), async (req, res, next) => {
        try {
            const period = await withTransaction(
                (client) => createAccountingPeriod(client, { ...req.validatedBody, actorUserId: req.user.id, requestId: req.requestId }),
                { dbPool }
            );
            return res.status(201).json({ period });
        } catch (err) {
            return next(err);
        }
    });

    router.post('/accounting-periods/:id/lock', async (req, res, next) => {
        try {
            const period = await withTransaction(
                (client) => lockAccountingPeriod(client, { id: req.params.id, actorUserId: req.user.id, requestId: req.requestId }),
                { dbPool }
            );
            return res.json({ period });
        } catch (err) {
            return next(err);
        }
    });

    return router;
}
