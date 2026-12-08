import crypto from 'node:crypto';
import { ConflictError, ValidationError } from '../utils/errors.js';

export function hashRequestPayload(payload) {
    const canonical = JSON.stringify(payload ?? {});
    return crypto.createHash('sha256').update(canonical).digest('hex');
}

export async function withIdempotency(client, { userId, command, requestKey, payload }, fn) {
    const cleanCommand = String(command || '').trim();
    const cleanKey = String(requestKey || '').trim();
    if (!cleanCommand || !cleanKey) {
        throw new ValidationError('Idempotency command and requestKey are required');
    }

    const requestHash = hashRequestPayload(payload);

    await client.query("SELECT pg_advisory_xact_lock(hashtext('idempotency:' || $1), hashtext($2))", [userId, JSON.stringify([cleanCommand, cleanKey])]);

    const existing = await client.query(
        `SELECT request_hash, response_snapshot
         FROM public.idempotency_keys
         WHERE user_id = $1 AND command = $2 AND request_key = $3`,
        [userId, cleanCommand, cleanKey]
    );

    if (existing.rows.length > 0) {
        const row = existing.rows[0];
        if (row.request_hash !== requestHash) {
            throw new ConflictError(
                'IDEMPOTENCY_MISMATCH',
                'Idempotency key reused with a different request payload'
            );
        }
        return { replayed: true, response: row.response_snapshot };
    }

    const result = await fn();
    const resultDocumentId = result?.documentId || null;

    await client.query(
        `INSERT INTO public.idempotency_keys
            (user_id, command, request_key, request_hash, result_document_id, response_snapshot)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [userId, cleanCommand, cleanKey, requestHash, resultDocumentId, JSON.stringify(result)]
    );

    return { replayed: false, response: result };
}
