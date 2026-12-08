import crypto from 'node:crypto';
import { pool } from '../db/pool.js';
import { AuthError } from '../utils/errors.js';

export const SESSION_COOKIE_NAME = 'mandi_sid';

export function hashSessionToken(rawToken) {
    return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

export function createAuthenticateMiddleware(dbPool = pool) {
    return async (req, _res, next) => {
        try {
            const rawToken = req.cookies?.[SESSION_COOKIE_NAME];
            if (!rawToken || typeof rawToken !== 'string') {
                return next(new AuthError('Authentication required'));
            }

            const tokenHash = hashSessionToken(rawToken);
            const result = await dbPool.query(
                `SELECT
                    s.id AS session_id,
                    u.id AS user_id,
                    u.username,
                    u.display_name
                 FROM public.auth_sessions s
                 JOIN public.users u ON u.id = s.user_id
                 WHERE s.token_hash = $1
                   AND s.revoked_at IS NULL
                   AND s.created_at <= now()
                   AND s.expires_at > now()
                   AND u.active = TRUE
                 LIMIT 1`,
                [tokenHash]
            );

            if (result.rows.length === 0) {
                // Permanently invalidate a future-created session if presented.
                await dbPool.query(
                    `UPDATE public.auth_sessions
                     SET revoked_at = GREATEST(now(), created_at)
                     WHERE token_hash = $1 AND revoked_at IS NULL AND created_at > now()`,
                    [tokenHash]
                );
                return next(new AuthError('Session expired or invalid'));
            }

            const row = result.rows[0];
            req.sessionId = row.session_id;
            req.user = {
                id: row.user_id,
                username: row.username,
                displayName: row.display_name
            };

            await dbPool.query(
                'UPDATE public.auth_sessions SET last_seen_at = now() WHERE id = $1',
                [row.session_id]
            );

            return next();
        } catch (err) {
            return next(err);
        }
    };
}
