const SENSITIVE_KEYS = /password|token|cookie|secret|authorization|database_url|iban|account_number/i;

export function redactObject(value) {
    if (value === null || value === undefined) return value;
    if (Array.isArray(value)) return value.map(redactObject);
    if (typeof value !== 'object') return value;

    const clean = {};
    for (const [k, v] of Object.entries(value)) {
        if (SENSITIVE_KEYS.test(k)) {
            clean[k] = '[REDACTED]';
        } else if (typeof v === 'object' && v !== null) {
            clean[k] = redactObject(v);
        } else {
            clean[k] = v;
        }
    }
    return clean;
}

export function logInfo(event, meta = {}) {
    console.log(
        JSON.stringify({
            level: 'info',
            ts: new Date().toISOString(),
            event,
            ...redactObject(meta)
        })
    );
}

export function logError(event, meta = {}) {
    console.error(
        JSON.stringify({
            level: 'error',
            ts: new Date().toISOString(),
            event,
            ...redactObject(meta)
        })
    );
}
