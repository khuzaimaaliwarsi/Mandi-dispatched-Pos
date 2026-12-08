import rateLimit from 'express-rate-limit';

export const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: process.env.NODE_ENV === 'test' ? 2000 : 180,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: {
        error: {
            code: 'RATE_LIMITED',
            message: 'Too many requests; please try again shortly.'
        }
    }
});

export const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    message: {
        error: {
            code: 'LOGIN_RATE_LIMITED',
            message: 'Too many login attempts; please try again later.'
        }
    }
});
