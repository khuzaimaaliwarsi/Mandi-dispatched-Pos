import crypto from 'node:crypto';
import argon2 from 'argon2';
import { pool } from '../db/pool.js';
import { withTransaction } from '../db/transaction.js';
import { AuthError, ValidationError } from '../utils/errors.js';
import { hashSessionToken } from '../middleware/auth.js';

const ARGON2_OPTIONS = {
    type: argon2.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 1
};

export async function hashPassword(plainPassword) {
    if (typeof plainPassword !== 'string' || plainPassword.length < 6) {
        throw new ValidationError('Password must be at least 6 characters long');
    }
    return argon2.hash(plainPassword, ARGON2_OPTIONS);
}

export async function verifyPassword(hash, plainPassword) {
    if (!hash || typeof plainPassword !== 'string') return false;
    return argon2.verify(hash, plainPassword);
}

export function generateRawSessionToken() {
    return crypto.randomBytes(32).toString('base64url');
}

export async function verifyUserCredentials({ username, password }, { dbPool = pool } = {}) {
    const normalized = String(username || '').trim().toLowerCase();
    if (!normalized || !password) {
        throw new AuthError('Invalid username or password');
    }

    const userRes = await dbPool.query(
        `SELECT id, username, display_name, password_hash, active
         FROM public.users
         WHERE lower(btrim(username)) = $1
         LIMIT 1`,
        [normalized]
    );

    if (userRes.rows.length === 0 || !userRes.rows[0].active) {
        throw new AuthError('Invalid username or password');
    }

    const user = userRes.rows[0];
    const ok = await verifyPassword(user.password_hash, password);
    if (!ok) {
        throw new AuthError('Invalid username or password');
    }

    return {
        id: user.id,
        username: user.username,
        displayName: user.display_name
    };
}

export async function loginAdmin(
    { username, password, ttlHours = 24 },
    { dbPool = pool, txRunner = withTransaction } = {}
) {
    const normalized = String(username || '').trim().toLowerCase();
    if (!normalized || !password) {
        throw new AuthError('Invalid username or password');
    }

    const userRes = await dbPool.query(
        `SELECT id, username, display_name, password_hash, active
         FROM public.users
         WHERE lower(btrim(username)) = $1
         LIMIT 1`,
        [normalized]
    );

    if (userRes.rows.length === 0 || !userRes.rows[0].active) {
        throw new AuthError('Invalid username or password');
    }

    const user = userRes.rows[0];
    const ok = await verifyPassword(user.password_hash, password);
    if (!ok) {
        throw new AuthError('Invalid username or password');
    }

    const rawToken = generateRawSessionToken();
    const tokenHash = hashSessionToken(rawToken);
    let expiresAt;

    await txRunner(async (client) => {
        // Invalidate sessions created during a previous clock error.
        await client.query(
            `UPDATE public.auth_sessions
             SET revoked_at = GREATEST(now(), created_at)
             WHERE user_id = $1 AND revoked_at IS NULL AND created_at > now()`,
            [user.id]
        );
        const session = await client.query(
            `INSERT INTO public.auth_sessions (user_id, token_hash, expires_at)
             VALUES ($1, $2, now() + ($3::double precision * interval '1 hour'))
             RETURNING expires_at`,
            [user.id, tokenHash, ttlHours]
        );
        expiresAt = session.rows[0].expires_at;
        await client.query('UPDATE public.users SET last_login_at = now() WHERE id = $1', [user.id]);
    }, { dbPool });

    return {
        rawToken,
        expiresAt,
        user: {
            id: user.id,
            username: user.username,
            displayName: user.display_name
        }
    };
}

export async function logoutSession(sessionId, dbPool = pool) {
    if (!sessionId) return;
    await dbPool.query(
        'UPDATE public.auth_sessions SET revoked_at = GREATEST(now(), created_at) WHERE id = $1 AND revoked_at IS NULL',
        [sessionId]
    );
}

// Revoke only the session identified by the caller's opaque cookie.
// GREATEST keeps the existing chronology constraint valid after a clock rollback.
// For anomalous future-created rows, revoked_at is a logical timestamp, not wall time.
export async function logoutSessionByToken(rawToken, dbPool = pool) {
    if (typeof rawToken !== 'string' || !rawToken) return;
    await dbPool.query(
        `UPDATE public.auth_sessions
         SET revoked_at = GREATEST(now(), created_at)
         WHERE token_hash = $1 AND revoked_at IS NULL`,
        [hashSessionToken(rawToken)]
    );
}

export async function changeAdminPassword(
    { userId, currentPassword, newPassword, ttlHours = 24 },
    { dbPool = pool, txRunner = withTransaction } = {}
) {
    if (currentPassword === newPassword) {
        throw new ValidationError('New password must differ from current password');
    }

    const userRes = await dbPool.query(
        'SELECT id, username, display_name, password_hash, active FROM public.users WHERE id = $1 LIMIT 1',
        [userId]
    );
    if (userRes.rows.length === 0 || !userRes.rows[0].active) {
        throw new AuthError('User account is inactive or missing');
    }

    const user = userRes.rows[0];
    const ok = await verifyPassword(user.password_hash, currentPassword);
    if (!ok) {
        throw new AuthError('Current password is incorrect');
    }

    const newHash = await hashPassword(newPassword);
    const rawToken = generateRawSessionToken();
    const tokenHash = hashSessionToken(rawToken);
    let expiresAt;

    await txRunner(async (client) => {
        await client.query(
            `UPDATE public.users
             SET password_hash = $1, password_changed_at = now()
             WHERE id = $2`,
            [newHash, userId]
        );
        await client.query(
            `UPDATE public.auth_sessions
             SET revoked_at = GREATEST(now(), created_at)
             WHERE user_id = $1 AND revoked_at IS NULL`,
            [userId]
        );
        const session = await client.query(
            `INSERT INTO public.auth_sessions (user_id, token_hash, expires_at)
             VALUES ($1, $2, now() + ($3::double precision * interval '1 hour'))
             RETURNING expires_at`,
            [userId, tokenHash, ttlHours]
        );
        expiresAt = session.rows[0].expires_at;
    }, { dbPool });

    return { rawToken, expiresAt };
}
