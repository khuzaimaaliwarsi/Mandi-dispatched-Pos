import { ForbiddenError } from '../utils/errors.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function createCsrfMiddleware(allowedOrigins = []) {
    const allowedSet = new Set(allowedOrigins);

    return (req, _res, next) => {
        if (SAFE_METHODS.has(req.method)) {
            return next();
        }

        const origin = req.get('origin');
        if (origin && allowedSet.size > 0 && !allowedSet.has(origin)) {
            return next(new ForbiddenError('Origin not allowed for state-changing request'));
        }

        const xrw = req.get('x-requested-with');
        if (xrw !== 'XMLHttpRequest') {
            return next(new ForbiddenError('Missing required X-Requested-With header'));
        }

        return next();
    };
}
