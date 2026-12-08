import { logError } from '../utils/logger.js';

export class AppError extends Error {
    constructor(statusCode, code, message, fieldErrors = undefined) {
        super(message);
        this.name = this.constructor.name;
        this.statusCode = statusCode;
        this.code = code;
        this.fieldErrors = fieldErrors;
    }
}

export class ValidationError extends AppError {
    constructor(message = 'Validation failed', fieldErrors = undefined) {
        super(400, 'VALIDATION_ERROR', message, fieldErrors);
    }
}

export class AuthError extends AppError {
    constructor(message = 'Authentication required') {
        super(401, 'UNAUTHORIZED', message);
    }
}

export class ForbiddenError extends AppError {
    constructor(message = 'Forbidden') {
        super(403, 'FORBIDDEN', message);
    }
}

export class NotFoundError extends AppError {
    constructor(message = 'Resource not found') {
        super(404, 'NOT_FOUND', message);
    }
}

export class ConflictError extends AppError {
    constructor(code = 'CONFLICT', message = 'Conflict with current resource state') {
        super(409, code, message);
    }
}

export class PeriodLockedError extends AppError {
    constructor(message = 'Posting date falls inside a locked accounting period') {
        super(422, 'PERIOD_LOCKED', message);
    }
}

export function notFoundHandler(req, res) {
    res.status(404).json({
        error: {
            code: 'NOT_FOUND',
            message: `Route ${req.method} ${req.originalUrl} not found`,
            requestId: req.requestId || null
        }
    });
}

export function errorHandler(err, req, res, _next) {
    if (err instanceof AppError) {
        return res.status(err.statusCode).json({
            error: {
                code: err.code,
                message: err.message,
                ...(err.fieldErrors ? { fieldErrors: err.fieldErrors } : {}),
                requestId: req.requestId || null
            }
        });
    }

    if (err?.type === 'entity.too.large') {
        return res.status(413).json({
            error: {
                code: 'PAYLOAD_TOO_LARGE',
                message: 'Request payload exceeds allowed size limit',
                requestId: req.requestId || null
            }
        });
    }

    if (err?.type === 'entity.parse.failed') {
        return res.status(400).json({
            error: {
                code: 'INVALID_JSON',
                message: 'Malformed JSON request body',
                requestId: req.requestId || null
            }
        });
    }

    logError('unhandled_request_error', {
        requestId: req.requestId || null,
        method: req.method,
        path: req.originalUrl,
        errorName: err?.name || 'Error',
        pgCode: err?.code || undefined
    });

    return res.status(500).json({
        error: {
            code: 'INTERNAL_SERVER_ERROR',
            message: 'An unexpected error occurred',
            requestId: req.requestId || null
        }
    });
}
