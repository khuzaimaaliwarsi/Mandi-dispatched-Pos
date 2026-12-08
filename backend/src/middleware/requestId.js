import crypto from 'node:crypto';

export function requestIdMiddleware(req, res, next) {
    const incoming = req.get('x-request-id');
    const requestId =
        incoming && /^[a-zA-Z0-9._-]{8,64}$/.test(incoming) ? incoming : crypto.randomUUID();
    req.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
    next();
}
