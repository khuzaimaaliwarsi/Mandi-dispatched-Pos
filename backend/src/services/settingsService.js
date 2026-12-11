import { randomUUID } from 'node:crypto';
import { ConflictError, NotFoundError, ValidationError } from '../utils/errors.js';
import { recordAuditEvent } from './documentService.js';
import { getAttachment, uploadAttachment, validateAttachmentSignature } from './attachmentService.js';

const LOGO_MAX_BYTES = 512 * 1024;
const LOGO_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);

export async function getCompanyProfile(dbPool) {
    const res = await dbPool.query(
        `SELECT p.singleton_id, p.name, p.address, p.phone, p.email, p.logo_attachment_id,
                p.timezone, p.currency, p.cutover_date, p.updated_at,
                CASE WHEN a.mime_type IN ('image/png', 'image/jpeg', 'image/webp')
                          AND a.byte_size <= ${LOGO_MAX_BYTES}
                     THEN 'data:' || a.mime_type || ';base64,' || replace(encode(a.content, 'base64'), chr(10), '')
                     ELSE '' END AS logo
         FROM public.company_profile p
         LEFT JOIN public.attachments a ON a.id = p.logo_attachment_id
         WHERE p.singleton_id = 1`,
        []
    );
    return res.rows[0] || null;
}

// Public login branding intentionally excludes all contact, accounting and attachment metadata.
export async function getPublicBranding(dbPool) {
    const { rows } = await dbPool.query(
        `SELECT CASE WHEN a.mime_type IN ('image/png', 'image/jpeg', 'image/webp')
                          AND a.byte_size <= ${LOGO_MAX_BYTES}
                     THEN 'data:' || a.mime_type || ';base64,' || replace(encode(a.content, 'base64'), chr(10), '')
                     ELSE '' END AS logo
         FROM public.company_profile p
         LEFT JOIN public.attachments a ON a.id = p.logo_attachment_id
         WHERE p.singleton_id = 1`, []
    );
    return { logo: rows[0]?.logo || '' };
}

export async function updateCompanyProfile(client, { name, address = '', phone = '', email = '', logo, logoAttachmentId, cutoverDate, actorUserId, requestId }) {
    if (logo !== undefined) {
        if (logoAttachmentId !== undefined) throw new ValidationError('Provide either logo or logoAttachmentId, not both');
        if (logo === '') {
            logoAttachmentId = null;
        } else {
            const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(logo);
            if (!match || match[2].length % 4 !== 0 || Buffer.from(match[2], 'base64').toString('base64') !== match[2]) {
                throw new ValidationError('Logo must be a valid PNG, JPG, or WebP image');
            }
            const attachment = await uploadAttachment(client, {
                fileName: `company-logo.${match[1].split('/')[1]}`,
                mimeType: match[1], base64Data: match[2], uploadedBy: actorUserId,
                maxBytes: LOGO_MAX_BYTES
            });
            logoAttachmentId = attachment.id;
        }
    } else if (logoAttachmentId != null) {
        const attachment = await getAttachment(client, logoAttachmentId);
        if (!LOGO_MIMES.has(attachment.mime_type) || attachment.byte_size > LOGO_MAX_BYTES) {
            throw new ValidationError('Logo must be a PNG, JPG, or WebP image up to 512 KiB');
        }
        validateAttachmentSignature(attachment.mime_type, attachment.content);
    }
    await client.query(
        `UPDATE public.company_profile
         SET name = $1, address = $2, phone = $3, email = $4,
             logo_attachment_id = CASE WHEN $7::boolean THEN $5::uuid ELSE logo_attachment_id END,
             cutover_date = CASE WHEN $8::boolean THEN $6::date ELSE cutover_date END
         WHERE singleton_id = 1`,
        [name, address, phone, email, logoAttachmentId ?? null, cutoverDate ?? null,
            logoAttachmentId !== undefined, cutoverDate !== undefined]
    );
    await recordAuditEvent(client, {
        actorUserId,
        action: 'UPDATE_COMPANY_PROFILE',
        targetEntity: 'company_profile',
        requestId,
        safeChangeSummary: { name }
    });
    return getCompanyProfile(client);
}

export async function listUnits(dbPool, { commodityOnly = false, activeOnly = false } = {}) {
    const clauses = [];
    if (commodityOnly) clauses.push("unit_kind IN ('KG', 'BAG')");
    if (activeOnly) clauses.push('active = TRUE');
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const res = await dbPool.query(
        `SELECT id, code, name, unit_kind, kg_per_unit, system, active
         FROM public.units ${where}
         ORDER BY system DESC, kg_per_unit ASC NULLS LAST, name ASC`
    );
    return res.rows;
}

// Unit codes are immutable identities, not a representation of an editable weight.
async function writeUnit(client, sql, params) {
    try {
        return await client.query(sql, params);
    } catch (err) {
        if (err?.code === '23505') {
            if (err.constraint === 'units_name_unique') {
                throw new ConflictError('DUPLICATE_UNIT_NAME', 'A unit with this name already exists (possibly inactive). Use a different name or restore the existing unit through an authorized workflow.');
            }
            throw new ConflictError('DUPLICATE_UNIT', 'Unit conflicts with an existing record. Refresh the list and retry.');
        }
        throw err;
    }
}

export async function createUnit(client, { name, kgPerUnit, actorUserId, requestId }) {
    const code = `UNIT-BAG-${randomUUID()}`;
    const res = await writeUnit(client,
        `INSERT INTO public.units (code, name, unit_kind, kg_per_unit, system, active)
         VALUES ($1, $2, 'BAG', $3, FALSE, TRUE)
         RETURNING id, code, name, unit_kind, kg_per_unit, system, active`,
        [code, name, kgPerUnit]
    );
    await recordAuditEvent(client, {
        actorUserId,
        action: 'CREATE_UNIT',
        targetEntity: 'units',
        targetId: res.rows[0].id,
        requestId,
        safeChangeSummary: { name, kgPerUnit }
    });
    return res.rows[0];
}

export async function updateUnit(client, { id, name, kgPerUnit, active, actorUserId, requestId }) {
    const existing = await client.query('SELECT id, system FROM public.units WHERE id = $1 FOR UPDATE', [id]);
    if (existing.rows.length === 0) throw new NotFoundError('Unit not found');
    if (existing.rows[0].system) {
        throw new ValidationError('System units cannot be modified or deactivated');
    }
    const res = await writeUnit(client,
        `UPDATE public.units
         SET name = COALESCE($2, name),
             kg_per_unit = COALESCE($3, kg_per_unit),
             active = COALESCE($4, active)
         WHERE id = $1
         RETURNING id, code, name, unit_kind, kg_per_unit, system, active`,
        [id, name ?? null, kgPerUnit ?? null, active ?? null]
    );
    await recordAuditEvent(client, {
        actorUserId,
        action: 'UPDATE_UNIT',
        targetEntity: 'units',
        targetId: id,
        requestId,
        safeChangeSummary: { name, kgPerUnit, active }
    });
    return res.rows[0];
}

export async function listExpenseCategories(dbPool, { activeOnly = false } = {}) {
    const where = activeOnly ? 'WHERE active = TRUE' : '';
    const res = await dbPool.query(
        `SELECT id, name, active FROM public.expense_categories ${where} ORDER BY name ASC`
    );
    return res.rows;
}

export async function createExpenseCategory(client, { name, actorUserId, requestId }) {
    const dup = await client.query(
        'SELECT id FROM public.expense_categories WHERE lower(btrim(name)) = lower(btrim($1)) LIMIT 1',
        [name]
    );
    if (dup.rows.length > 0) {
        throw new ConflictError('DUPLICATE_CATEGORY', 'Expense category already exists');
    }
    const res = await client.query(
        'INSERT INTO public.expense_categories (name) VALUES ($1) RETURNING id, name, active',
        [name]
    );
    await recordAuditEvent(client, {
        actorUserId,
        action: 'CREATE_EXPENSE_CATEGORY',
        targetEntity: 'expense_categories',
        targetId: res.rows[0].id,
        requestId,
        safeChangeSummary: { name }
    });
    return res.rows[0];
}

export async function listAccountingPeriods(dbPool) {
    const res = await dbPool.query(
        'SELECT id, from_date, to_date, status, locked_by, locked_at FROM public.accounting_periods ORDER BY from_date DESC'
    );
    return res.rows;
}

export async function createAccountingPeriod(client, { fromDate, toDate, actorUserId, requestId }) {
    if (fromDate > toDate) throw new ValidationError('fromDate must be <= toDate');
    const res = await client.query(
        `INSERT INTO public.accounting_periods (from_date, to_date, status)
         VALUES ($1, $2, 'OPEN')
         RETURNING id, from_date, to_date, status`,
        [fromDate, toDate]
    );
    await recordAuditEvent(client, {
        actorUserId,
        action: 'CREATE_ACCOUNTING_PERIOD',
        targetEntity: 'accounting_periods',
        targetId: res.rows[0].id,
        requestId,
        safeChangeSummary: { fromDate, toDate }
    });
    return res.rows[0];
}

export async function lockAccountingPeriod(client, { id, actorUserId, requestId }) {
    const res = await client.query(
        `UPDATE public.accounting_periods
         SET status = 'LOCKED', locked_by = $2, locked_at = now()
         WHERE id = $1 AND status = 'OPEN'
         RETURNING id, from_date, to_date, status, locked_by, locked_at`,
        [id, actorUserId]
    );
    if (res.rows.length === 0) throw new NotFoundError('Open accounting period not found');
    await recordAuditEvent(client, {
        actorUserId,
        action: 'LOCK_ACCOUNTING_PERIOD',
        targetEntity: 'accounting_periods',
        targetId: id,
        requestId
    });
    return res.rows[0];
}
