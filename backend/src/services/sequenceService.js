import { ValidationError } from '../utils/errors.js';

export function formatSequenceCode(prefix, num) {
    return `${prefix}-${String(num).padStart(5, '0')}`;
}

export async function nextDocumentCode(client, prefix) {
    const cleanPrefix = String(prefix || '').trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9]*$/.test(cleanPrefix)) {
        throw new ValidationError(`Invalid document sequence prefix: ${prefix}`);
    }

    const res = await client.query(
        `SELECT last_number
         FROM public.document_sequences
         WHERE prefix = $1
         FOR UPDATE`,
        [cleanPrefix]
    );

    if (res.rows.length === 0) {
        throw new ValidationError(`Unregistered document sequence prefix: ${cleanPrefix}`);
    }

    const nextNum = Number(res.rows[0].last_number) + 1;
    await client.query(
        `UPDATE public.document_sequences
         SET last_number = $1, updated_at = now()
         WHERE prefix = $2`,
        [nextNum, cleanPrefix]
    );

    return formatSequenceCode(cleanPrefix, nextNum);
}
