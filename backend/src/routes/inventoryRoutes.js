import { Router } from 'express';
import { readRoute, readMovements, readPurchases, readPurchaseInvoice, readSales, readInvoice, readIssues, readLots, readInventoryItems, today } from '../services/readModels.js';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { withTransaction } from '../db/transaction.js';
import { validateBody } from '../middleware/validate.js';
import { withIdempotency } from '../services/idempotencyService.js';
import { ConflictError, ValidationError } from '../utils/errors.js';
import { recordAuditEvent } from '../services/documentService.js';
import {
    addOpeningStock,
    issueToTrip,
    postPosSale,
    postStockAdjustment,
    purchaseBardana,
    reconcileTripIssue,
    supplierReturn,
    voidPosSale
} from '../services/inventoryService.js';

const openingDecimal = (scale, limit) => z.union([z.string(), z.number()])
    .transform(v => String(v).trim())
    .refine(v => new RegExp(`^\\d+(?:\\.\\d{1,${scale}})?$`).test(v) && Number(v) < limit, 'Invalid non-negative amount');
const openingDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => {
    const d = new Date(`${v}T00:00:00Z`);
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v;
}, 'Invalid calendar date');
const openingSchema = z.object({
    itemId: z.string().uuid().nullable().optional(),
    newItem: z.object({
        name: z.string().trim().min(1),
        capacityKg: openingDecimal(6, 1e12),
        rotationPolicy: z.enum(['FIFO', 'FEFO']),
        retailPrice: openingDecimal(2, 1e16),
        wholesalePrice: openingDecimal(2, 1e16)
    }).optional(),
    effectiveDate: openingDate,
    quantity: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    unitCost: openingDecimal(6, 1e12),
    batch: z.string().trim().default(''),
    expiryDate: openingDate.nullable().optional(),
    idempotencyKey: z.string().trim().min(1).max(120).optional()
}).refine(v => Boolean(v.itemId) !== Boolean(v.newItem), 'Select an existing item or provide a new item');

const purchaseSchema = z.object({
    supplierPartyId: z.string().uuid(),
    itemId: z.string().uuid().nullable().optional(),
    newItem: z.object({
        name: z.string().trim().min(1),
        capacityKg: openingDecimal(6, 1e12),
        rotationPolicy: z.enum(['FIFO', 'FEFO']),
        retailPrice: openingDecimal(2, 1e16),
        wholesalePrice: openingDecimal(2, 1e16)
    }).optional(),
    effectiveDate: openingDate,
    quantity: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    unitCost: openingDecimal(6, 1e12).refine(v => Number(v) > 0, 'Purchase cost must be positive'),
    retailPrice: openingDecimal(2, 1e16).optional(),
    wholesalePrice: openingDecimal(2, 1e16).optional(),
    batch: z.string().trim().optional(),
    expiryDate: openingDate.nullable().optional(),
    supplierBillRef: z.string().optional(),
    payMode: z.enum(['unpaid', 'partial', 'full']).default('unpaid'),
    paidAmount: openingDecimal(2, 1e16).optional(),
    cashBankAccountId: z.string().uuid().nullable().optional(),
    idempotencyKey: z.string().trim().min(1).max(120).optional()
}).refine(v => Boolean(v.itemId) !== Boolean(v.newItem), 'Select an existing item or provide a new item')
  .refine(v => v.payMode === 'unpaid' || Boolean(v.cashBankAccountId), { path: ['cashBankAccountId'], message: 'Select a Cash / Bank account' })
  .refine(v => v.payMode !== 'partial' || Number(v.paidAmount) > 0, { path: ['paidAmount'], message: 'Partial payment must be positive' });

const saleSchema = z.object({
    customerPartyId: z.string().uuid().nullable().optional(),
    walkIn: z.boolean().default(false),
    priceMode: z.enum(['Retail', 'Wholesale']).default('Retail'),
    effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    lines: z.array(
        z.object({
            itemId: z.string().uuid(),
            qty: z.coerce.number().int().positive(),
            rate: z.union([z.string(), z.number()]),
            discount: z.union([z.string(), z.number()]).optional()
        })
    ).min(1),
    invoiceDiscount: z.union([z.string(), z.number()]).optional(),
    amountReceived: z.union([z.string(), z.number()]).optional(),
    cashBankAccountId: z.string().uuid().nullable().optional(),
    reference: z.string().optional(),
    narration: z.string().optional(),
    idempotencyKey: z.string().trim().min(1).max(120).optional()
});

const issueSchema = z.object({
    tripId: z.string().uuid(),
    itemId: z.string().uuid(),
    effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    quantity: z.coerce.number().int().positive(),
    idempotencyKey: z.string().trim().min(1).max(120).optional()
});

const updateItemSchema = z.object({
    name: z.string().trim().min(1, 'Item name is required').max(120),
    capacityKg: openingDecimal(6, 1e12).refine(v => Number(v) > 0, 'Capacity must be positive'),
    rotationPolicy: z.enum(['FIFO', 'FEFO']),
    retailPrice: openingDecimal(2, 1e16),
    wholesalePrice: openingDecimal(2, 1e16)
});

export function createInventoryRouter({ dbPool = pool } = {}) {
    const router = Router();

    router.get('/items', async (req, res, next) => {
        try {
            const asOfDate = req.query.asOfDate || today();
            if (typeof asOfDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(asOfDate)) {
                return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid asOfDate; expected YYYY-MM-DD' } });
            }
            return res.json({ items: await readInventoryItems(dbPool, { asOfDate }) });
        } catch (err) {
            return next(err);
        }
    });

    router.patch('/items/:id', validateBody(updateItemSchema), async (req, res, next) => {
        try {
            const itemId = req.params.id;
            if (!z.string().uuid().safeParse(itemId).success) {
                throw new ValidationError('Invalid item ID');
            }
            const { name, capacityKg, rotationPolicy, retailPrice, wholesalePrice } = req.validatedBody;
            const item = await withTransaction(async (client) => {
                const existingRes = await client.query(
                    `SELECT id, name, capacity_kg, rotation_policy, retail_price, wholesale_price, active
                     FROM public.bardana_items WHERE id = $1 FOR UPDATE`,
                    [itemId]
                );
                if (!existingRes.rows.length) {
                    throw new ValidationError('Bardana item not found');
                }
                const prev = existingRes.rows[0];
                const dup = await client.query(
                    `SELECT id FROM public.bardana_items WHERE lower(name) = lower($1) AND capacity_kg = $2 AND id <> $3 LIMIT 1`,
                    [name, capacityKg, itemId]
                );
                if (dup.rows.length) {
                    throw new ConflictError('ITEM_EXISTS', 'Another Bardana item with this name and capacity already exists.');
                }
                const updatedRes = await client.query(
                    `UPDATE public.bardana_items
                     SET name = $1,
                         capacity_kg = $2,
                         rotation_policy = $3,
                         retail_price = $4,
                         wholesale_price = $5
                     WHERE id = $6
                     RETURNING id, name, capacity_kg, rotation_policy, current_purchase_cost, retail_price, wholesale_price, active`,
                    [name, capacityKg, rotationPolicy, retailPrice, wholesalePrice, itemId]
                );
                await recordAuditEvent(client, {
                    actorUserId: req.user.id,
                    action: 'BARDANA_ITEM_UPDATE',
                    targetEntity: 'bardana_items',
                    targetId: itemId,
                    requestId: req.requestId,
                    safeChangeSummary: {
                        before: {
                            name: prev.name,
                            capacityKg: prev.capacity_kg,
                            rotationPolicy: prev.rotation_policy,
                            retailPrice: prev.retail_price,
                            wholesalePrice: prev.wholesale_price
                        },
                        after: { name, capacityKg, rotationPolicy, retailPrice, wholesalePrice }
                    }
                });
                return updatedRes.rows[0];
            }, { dbPool });
            return res.json({ item });
        } catch (err) {
            return next(err);
        }
    });

    router.post('/purchases', validateBody(purchaseSchema), async (req, res, next) => {
        try {
            const { idempotencyKey, ...payload } = req.validatedBody;
            const purchase = await withTransaction(async (client) => {
                const post = async () => {
                    let { itemId, newItem, ...stock } = payload;
                    if (stock.effectiveDate > today()) throw new ValidationError('Purchase date cannot be in the future');
                    if (newItem) {
                        if (newItem.rotationPolicy === 'FEFO' && (!stock.batch || !stock.expiryDate)) throw new ValidationError('FEFO requires batch and expiry date');
                        const inserted = await client.query(`INSERT INTO public.bardana_items
                            (name, capacity_kg, unit_id, rotation_policy, current_purchase_cost, retail_price, wholesale_price)
                            SELECT $1, $2, id, $3, $4, $5, $6 FROM public.units WHERE code = 'UNIT-PIECE' AND active = TRUE
                            ON CONFLICT DO NOTHING RETURNING id, rotation_policy`,
                            [newItem.name, newItem.capacityKg, newItem.rotationPolicy, stock.unitCost, newItem.retailPrice, newItem.wholesalePrice]);
                        if (!inserted.rows.length) throw new ConflictError('ITEM_EXISTS_OR_UNIT_MISSING', 'Item already exists or Piece unit is unavailable. Select the existing item if present.');
                        itemId = inserted.rows[0].id;
                        stock.retailPrice = newItem.retailPrice;
                        stock.wholesalePrice = newItem.wholesalePrice;
                        await recordAuditEvent(client, { actorUserId: req.user.id, action: 'BARDANA_ITEM_CREATE', targetEntity: 'bardana_items', targetId: itemId, requestId: req.requestId, safeChangeSummary: { name: newItem.name } });
                    } else {
                        const existing = await client.query('SELECT rotation_policy FROM public.bardana_items WHERE id = $1 AND active = TRUE FOR UPDATE', [itemId]);
                        if (!existing.rows.length) throw new ValidationError('Select an active Bardana item');
                        if (existing.rows[0].rotation_policy === 'FEFO' && (!stock.batch || !stock.expiryDate)) throw new ValidationError('FEFO requires batch and expiry date');
                    }
                    return purchaseBardana(client, { ...stock, itemId, actorUserId: req.user.id, requestId: req.requestId });
                };
                if (idempotencyKey) {
                    const resIdem = await withIdempotency(client, { userId: req.user.id, command: 'BARDANA_PURCHASE', requestKey: idempotencyKey, payload }, post);
                    return resIdem.response;
                }
                return post();
            }, { dbPool });
            return res.status(201).json({ purchase });
        } catch (err) {
            return next(err);
        }
    });

    router.post('/sales', validateBody(saleSchema), async (req, res, next) => {
        try {
            const { idempotencyKey, ...payload } = req.validatedBody;
            const sale = await withTransaction(async (client) => {
                if (idempotencyKey) {
                    const resIdem = await withIdempotency(
                        client,
                        { userId: req.user.id, command: 'POS_SALE', requestKey: idempotencyKey, payload },
                        () => postPosSale(client, { ...payload, actorUserId: req.user.id, requestId: req.requestId })
                    );
                    return resIdem.response;
                }
                return postPosSale(client, { ...payload, actorUserId: req.user.id, requestId: req.requestId });
            }, { dbPool });
            return res.status(201).json({ sale });
        } catch (err) {
            return next(err);
        }
    });

    router.post('/issues', validateBody(issueSchema), async (req, res, next) => {
        try {
            const { idempotencyKey, ...payload } = req.validatedBody;
            const issue = await withTransaction(async (client) => {
                if (idempotencyKey) {
                    const resIdem = await withIdempotency(
                        client,
                        { userId: req.user.id, command: 'TRIP_STOCK_ISSUE', requestKey: idempotencyKey, payload },
                        () => issueToTrip(client, { ...payload, actorUserId: req.user.id, requestId: req.requestId })
                    );
                    return resIdem.response;
                }
                return issueToTrip(client, { ...payload, actorUserId: req.user.id, requestId: req.requestId });
            }, { dbPool });
            return res.status(201).json({ issue });
        } catch (err) {
            return next(err);
        }
    });

    router.post('/openings', validateBody(openingSchema), async (req, res, next) => {
        try {
            const { idempotencyKey, ...payload } = req.validatedBody;
            const opening = await withTransaction(async (client) => {
                const post = async () => {
                    let { itemId, newItem, ...stock } = payload;
                    if (stock.effectiveDate > today()) throw new ValidationError('Opening date cannot be in the future');
                    const profile = await client.query('SELECT cutover_date::text AS cutover_date FROM public.company_profile');
                    const cutover = profile.rows[0]?.cutover_date;
                    if (cutover && stock.effectiveDate > cutover) throw new ValidationError('Opening date must not be after the configured cutover date');
                    let policy;
                    if (newItem) {
                        const inserted = await client.query(`INSERT INTO public.bardana_items
                            (name, capacity_kg, unit_id, rotation_policy, current_purchase_cost, retail_price, wholesale_price)
                            SELECT $1, $2, id, $3, $4, $5, $6 FROM public.units WHERE code = 'UNIT-PIECE' AND active = TRUE
                            ON CONFLICT DO NOTHING RETURNING id, rotation_policy`,
                            [newItem.name, newItem.capacityKg, newItem.rotationPolicy, stock.unitCost, newItem.retailPrice, newItem.wholesalePrice]);
                        if (!inserted.rows.length) throw new ConflictError('ITEM_EXISTS_OR_UNIT_MISSING', 'Item already exists or Piece unit is unavailable. Select the existing item if present.');
                        itemId = inserted.rows[0].id;
                        policy = inserted.rows[0].rotation_policy;
                        await recordAuditEvent(client, { actorUserId: req.user.id, action: 'BARDANA_ITEM_CREATE', targetEntity: 'bardana_items', targetId: itemId, requestId: req.requestId, safeChangeSummary: { name: newItem.name } });
                    } else {
                        const existing = await client.query('SELECT rotation_policy FROM public.bardana_items WHERE id = $1 AND active = TRUE FOR UPDATE', [itemId]);
                        if (!existing.rows.length) throw new ValidationError('Select an active Bardana item');
                        policy = existing.rows[0].rotation_policy;
                    }
                    if (policy === 'FEFO' && (!stock.batch || !stock.expiryDate)) throw new ValidationError('FEFO requires batch and expiry date');
                    const prior = await client.query(`SELECT 1 FROM public.stock_movements m JOIN public.posting_events e ON e.id = m.event_id
                        WHERE m.item_id = $1 AND m.movement_kind <> 'OPENING' LIMIT 1`, [itemId]);
                    if (prior.rows.length) throw new ValidationError('Opening stock is only allowed before operational stock movements for this item. Use the appropriate stock transaction instead.');
                    return addOpeningStock(client, { ...stock, itemId, actorUserId: req.user.id, requestId: req.requestId });
                };
                if (idempotencyKey) return (await withIdempotency(client, { userId: req.user.id, command: 'STOCK_OPENING', requestKey: idempotencyKey, payload }, post)).response;
                return post();
            }, { dbPool });
            return res.status(201).json({ opening });
        } catch (err) {
            return next(err);
        }
    });

    router.post('/issues/:id/reconcile', async (req, res, next) => {
        try {
            const reconciliation = await withTransaction(
                (client) => reconcileTripIssue(client, { issueId: req.params.id, ...req.body, actorUserId: req.user.id, requestId: req.requestId }),
                { dbPool }
            );
            return res.status(201).json({ reconciliation });
        } catch (err) {
            return next(err);
        }
    });

    router.post('/adjustments', async (req, res, next) => {
        try {
            const adjustment = await withTransaction(
                (client) => postStockAdjustment(client, { ...req.body, actorUserId: req.user.id, requestId: req.requestId }),
                { dbPool }
            );
            return res.status(201).json({ adjustment });
        } catch (err) {
            return next(err);
        }
    });

    router.post('/supplier-returns', async (req, res, next) => {
        try {
            const ret = await withTransaction(
                (client) => supplierReturn(client, { ...req.body, actorUserId: req.user.id, requestId: req.requestId }),
                { dbPool }
            );
            return res.status(201).json({ return: ret });
        } catch (err) {
            return next(err);
        }
    });

    const voidSaleSchema = z.object({ effectiveDate: openingDate, reason: z.string().trim().min(1), cashBankAccountId: z.string().uuid().nullable().optional(), confirmPhysicalReturn: z.literal(true) });
    router.post('/sales/:id/void', validateBody(voidSaleSchema), async (req, res, next) => {
        try {
            const voided = await withTransaction(
                (client) => voidPosSale(client, { ...req.validatedBody, invoiceId: req.params.id, actorUserId: req.user.id, requestId: req.requestId }),
                { dbPool }
            );
            return res.status(201).json({ void: voided });
        } catch (err) {
            return next(err);
        }
    });

    // Read models use the same immutable posting events and stock allocations as the write engine.
    router.get('/movements', readRoute('movements', (req) => readMovements(dbPool, req.query)));
    router.get('/items/:id/movements', readRoute('movements', (req) => readMovements(dbPool, { ...req.query, itemId: req.params.id })));
    router.get('/purchases', readRoute('purchases', () => readPurchases(dbPool)));
    router.get('/purchases/:id', readRoute('purchase', (req) => readPurchaseInvoice(dbPool, req.params.id)));
    router.get('/sales', readRoute('sales', (req) => readSales(dbPool, req.query)));
    router.get('/sales/:id', readRoute('invoice', (req) => readInvoice(dbPool, req.params.id)));
    router.get('/issues', readRoute('issues', (req) => readIssues(dbPool, req.query)));
    router.get('/lots', readRoute('lots', (req) => readLots(dbPool, req.query)));
    router.get('/supplier-return-lots', readRoute('lots', (req) => readLots(dbPool, req.query, true)));
    return router;
}
