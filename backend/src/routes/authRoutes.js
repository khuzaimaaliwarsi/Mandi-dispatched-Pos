import { Router } from 'express';
import { z } from 'zod';
import { validateBody } from '../middleware/validate.js';
import { loginLimiter } from '../middleware/rateLimit.js';
import { SESSION_COOKIE_NAME } from '../middleware/auth.js';
import { changeAdminPassword, loginAdmin, logoutSessionByToken, verifyPassword, verifyUserCredentials } from '../services/authService.js';
import { ValidationError, ConflictError, AuthError } from '../utils/errors.js';
import { pool } from '../db/pool.js';
import { getPublicBranding } from '../services/settingsService.js';

const loginSchema = z.object({
    username: z.string().trim().min(1, 'Username is required').max(120),
    password: z.string().min(1, 'Password is required').max(256),
    rememberMe: z.boolean().optional()
});

const changePasswordSchema = z.object({
    currentPassword: z.string().min(1, 'Current password is required').max(256),
    newPassword: z.string().min(8, 'New password must be at least 8 characters').max(256)
});

const profileSchema = z.object({
    displayName: z.string().trim().min(1, 'Display name is required').max(120),
    username: z.string().trim().min(1, 'Username is required').max(120).optional(),
    currentPassword: z.string().max(256).optional()
});

export function createAuthRouter({ env, authenticate, dbPool = pool }) {
    const router = Router();

    const cookieOptions = {
        httpOnly: true,
        secure: env.COOKIE_SECURE,
        sameSite: 'lax',
        path: '/',
        maxAge: env.SESSION_TTL_HOURS * 60 * 60 * 1000
    };

    // Only public display branding is available before authentication.
    router.get('/branding', async (_req, res, next) => {
        res.set('Cache-Control', 'no-store');
        try {
            return res.json({ branding: await getPublicBranding(dbPool) });
        } catch (err) {
            return next(err);
        }
    });

    router.post('/login', loginLimiter, validateBody(loginSchema), async (req, res, next) => {
        try {
            const result = await loginAdmin(
                {
                    username: req.validatedBody.username,
                    password: req.validatedBody.password,
                    ttlHours: env.SESSION_TTL_HOURS
                },
                { dbPool }
            );
            // Preserve existing clients' behavior; unchecked means a browser-session cookie.
            const { maxAge, ...sessionCookieOptions } = cookieOptions;
            res.cookie(SESSION_COOKIE_NAME, result.rawToken,
                req.validatedBody.rememberMe === false ? sessionCookieOptions : { ...sessionCookieOptions, maxAge });
            return res.status(200).json({ user: result.user });
        } catch (err) {
            return next(err);
        }
    });

    router.post('/logout', async (req, res, next) => {
        try {
            await logoutSessionByToken(req.cookies?.[SESSION_COOKIE_NAME], dbPool);
            res.clearCookie(SESSION_COOKIE_NAME, {
                httpOnly: true,
                secure: env.COOKIE_SECURE,
                sameSite: 'lax',
                path: '/'
            });
            return res.status(200).json({ ok: true });
        } catch (err) {
            return next(err);
        }
    });

    router.post('/verify-credentials', authenticate, loginLimiter, validateBody(loginSchema), async (req, res, next) => {
        try {
            const user = await verifyUserCredentials(
                { username: req.validatedBody.username, password: req.validatedBody.password },
                { dbPool }
            );
            return res.status(200).json({ ok: true, user });
        } catch (err) {
            return next(err);
        }
    });

    router.get('/me', authenticate, (req, res) => {
        return res.status(200).json({ user: req.user });
    });

    router.patch('/profile', authenticate, loginLimiter, validateBody(profileSchema), async (req, res, next) => {
        try {
            const { displayName, username, currentPassword } = req.validatedBody;
            const accountResult = await dbPool.query(
                'SELECT username, password_hash FROM public.users WHERE id = $1 AND active = TRUE',
                [req.user.id]
            );
            const account = accountResult.rows[0];
            if (!account) throw new AuthError('User account is inactive or missing');
            const nextUsername = username ?? account.username;
            const usernameChanged = nextUsername !== account.username;
            if (usernameChanged && (!currentPassword || !(await verifyPassword(account.password_hash, currentPassword)))) {
                throw new ValidationError('Current password is incorrect or missing');
            }
            const { rows } = await dbPool.query(
                `UPDATE public.users
                 SET display_name = $1, username = $2, updated_at = now()
                 WHERE id = $3 AND active = TRUE AND username = $4 AND password_hash = $5
                 RETURNING id, username, display_name AS "displayName"`,
                [displayName, nextUsername, req.user.id, account.username, account.password_hash]
            );
            if (!rows[0]) throw new ConflictError('PROFILE_CHANGED', 'Account changed. Refresh and try again.');
            return res.status(200).json({ user: rows[0] });
        } catch (err) {
            return next(err);
        }
    });

    router.post(
        '/change-password',
        authenticate,
        validateBody(changePasswordSchema),
        async (req, res, next) => {
            try {
                await changeAdminPassword(
                    {
                        userId: req.user.id,
                        currentPassword: req.validatedBody.currentPassword,
                        newPassword: req.validatedBody.newPassword,
                        ttlHours: env.SESSION_TTL_HOURS
                    },
                    { dbPool }
                );
                res.clearCookie(SESSION_COOKIE_NAME, {
                    httpOnly: true,
                    secure: env.COOKIE_SECURE,
                    sameSite: 'lax',
                    path: '/'
                });
                return res.status(200).json({ ok: true, requireLogin: true });
            } catch (err) {
                return next(err);
            }
        }
    );

    return router;
}
