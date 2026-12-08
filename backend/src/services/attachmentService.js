import crypto from 'node:crypto';
import { NotFoundError, ValidationError } from '../utils/errors.js';

const ALLOWED_MIMES = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);

export function validateAttachmentSignature(mimeType, buffer) {
    if (!ALLOWED_MIMES.has(mimeType)) {
        throw new ValidationError('Unsupported file type; allowed: PDF, JPEG, PNG, WebP');
    }
    if (!buffer || buffer.length === 0) {
        throw new ValidationError('Attachment file is empty');
    }
    if (mimeType === 'application/pdf' && buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
        throw new ValidationError('Invalid PDF file signature');
    }
    if (mimeType === 'image/png' && !buffer.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) {
        throw new ValidationError('Invalid PNG file signature');
    }
    if (mimeType === 'image/jpeg' && !buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) {
        throw new ValidationError('Invalid JPEG file signature');
    }
    if (mimeType === 'image/webp' && buffer.subarray(0, 4).toString('ascii') !== 'RIFF') {
        throw new ValidationError('Invalid WebP file signature');
    }
}

export async function uploadAttachment(client, { fileName, mimeType, base64Data, uploadedBy, maxBytes = 1048576 }) {
    const cleanBase64 = String(base64Data || '').replace(/^data:[^;]+;base64,/i, '');
    const buffer = Buffer.from(cleanBase64, 'base64');
    if (buffer.length > maxBytes) {
        throw new ValidationError(`Attachment exceeds maximum allowed size (${maxBytes} bytes)`);
    }
    validateAttachmentSignature(mimeType, buffer);

    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    const res = await client.query(
        `INSERT INTO public.attachments (file_name, mime_type, byte_size, sha256, content, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, file_name, mime_type, byte_size, sha256, uploaded_at`,
        [fileName, mimeType, buffer.length, sha256, buffer, uploadedBy]
    );
    return res.rows[0];
}

export async function getAttachment(dbPool, id) {
    const res = await dbPool.query(
        'SELECT id, file_name, mime_type, byte_size, sha256, content, uploaded_at FROM public.attachments WHERE id = $1',
        [id]
    );
    if (res.rows.length === 0) throw new NotFoundError('Attachment not found');
    return res.rows[0];
}
