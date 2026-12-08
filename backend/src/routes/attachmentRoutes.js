import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { withTransaction } from '../db/transaction.js';
import { validateBody } from '../middleware/validate.js';
import { recordAuditEvent } from '../services/documentService.js';
import { NotFoundError, ValidationError } from '../utils/errors.js';
import { getAttachment, uploadAttachment } from '../services/attachmentService.js';

const uploadSchema = z.object({
    fileName: z.string().trim().min(1).max(200),
    mimeType: z.enum(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']),
    base64Data: z.string().min(1)
});

export function createAttachmentRouter({ dbPool = pool } = {}) {
    const router = Router();

    router.post('/', validateBody(uploadSchema), async (req, res, next) => {
        try {
            const attachment = await withTransaction(
                (client) => uploadAttachment(client, { ...req.validatedBody, uploadedBy: req.user.id }),
                { dbPool }
            );
            return res.status(201).json({ attachment });
        } catch (err) {
            return next(err);
        }
    });

    router.get('/:id', async (req, res, next) => {
        try {
            const { content, ...attachment } = await getAttachment(dbPool, req.params.id);
            return res.json({ attachment });
        } catch (err) { return next(err); }
    });

    router.get('/:id/download', async (req, res, next) => {
        try {
            const att = await getAttachment(dbPool, req.params.id);
            res.setHeader('Content-Type', att.mime_type);
            res.setHeader('X-Content-Type-Options', 'nosniff');
            res.setHeader('Content-Disposition', `inline; filename="${att.file_name.replace(/["\r\n]/g, '')}"`);
            return res.status(200).send(att.content);
        } catch (err) {
            return next(err);
        }
    });

    // Serialize bill replacement/removal against trip closure using the trip header lock.
    async function editableTrip(client, id) {
        if (!z.string().uuid().safeParse(id).success) throw new ValidationError('Invalid trip ID');
        const result = await client.query('SELECT status FROM public.trips WHERE document_id = $1 FOR UPDATE', [id]);
        if (!result.rows.length) throw new NotFoundError('Trip not found');
        if (result.rows[0].status === 'Closed') throw new ValidationError('Closed trip bills cannot be changed');
    }

    router.post('/trip/:id', validateBody(uploadSchema), async (req, res, next) => {
        try {
            const attachment = await withTransaction(async (client) => {
                const tripId = req.params.id;
                await editableTrip(client, tripId);
                const att = await uploadAttachment(client, { ...req.validatedBody, uploadedBy: req.user.id });
                await client.query('UPDATE public.trip_bill_attachments SET active = FALSE, superseded_at = now() WHERE trip_id = $1 AND active = TRUE', [tripId]);
                await client.query('INSERT INTO public.trip_bill_attachments (trip_id, attachment_id, linked_by) VALUES ($1, $2, $3)', [tripId, att.id, req.user.id]);
                await recordAuditEvent(client, { actorUserId: req.user.id, action: 'LINK_TRIP_BILL', targetDocumentId: tripId, targetEntity: 'trip_bill_attachments', targetId: att.id, requestId: req.requestId });
                return att;
            }, { dbPool });
            return res.status(201).json({ attachment });
        } catch (err) { return next(err); }
    });

    router.delete('/trip/:id', async (req, res, next) => {
        try {
            await withTransaction(async (client) => {
                const tripId = req.params.id;
                await editableTrip(client, tripId);
                const result = await client.query('UPDATE public.trip_bill_attachments SET active = FALSE, superseded_at = now() WHERE trip_id = $1 AND active = TRUE RETURNING attachment_id', [tripId]);
                if (!result.rows.length) throw new NotFoundError('Active trip bill not found');
                await recordAuditEvent(client, { actorUserId: req.user.id, action: 'UNLINK_TRIP_BILL', targetDocumentId: tripId, targetEntity: 'trip_bill_attachments', targetId: result.rows[0].attachment_id, requestId: req.requestId });
            }, { dbPool });
            return res.json({ ok: true });
        } catch (err) { return next(err); }
    });

    router.delete('/:id', (_req, res) => res.status(405).json({ error: { code: 'METHOD_NOT_ALLOWED', message: 'Use trip bill unlinking; physical attachment deletion is disabled.' } }));

    return router;
}
