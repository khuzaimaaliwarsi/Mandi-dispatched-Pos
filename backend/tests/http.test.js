import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { hashPassword } from '../src/services/authService.js';

function startTestServer(dbPool) {
    const env = loadEnv({
        DATABASE_URL: 'postgresql://mock:mock@localhost:5432/mock',
        NODE_ENV: 'test',
        CORS_ORIGIN: 'http://localhost:5173'
    });
    const app = createApp({ env, dbPool });
    return new Promise((resolve) => {
        const server = http.createServer(app);
        server.listen(0, '127.0.0.1', () => {
            const addr = server.address();
            resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
        });
    });
}

test('health, ready, CSRF, and auth routes enforce security and session flow', async () => {
    const adminHash = await hashPassword('AdminSecurePass#2026');
    let activeSessionHash = null;

    const fakePool = {
        query: async (sql, params) => {
            if (sql.includes('current_database()')) {
                return { rows: [{ database: 'mandi_dispatch_erp_test', role: 'mandi_dispatch_test_app', timezone: 'Asia/Karachi' }] };
            }
            if (sql.includes('FROM public.users') && sql.includes('lower(btrim(username))')) {
                if (params[0] === 'admin') {
                    return {
                        rows: [{ id: 'u-1', username: 'admin', display_name: 'Admin', password_hash: adminHash, active: true }]
                    };
                }
                return { rows: [] };
            }
            if (sql.includes('FROM public.auth_sessions s')) {
                if (activeSessionHash && params[0] === activeSessionHash) {
                    return { rows: [{ session_id: 's-1', user_id: 'u-1', username: 'admin', display_name: 'Admin' }] };
                }
                return { rows: [] };
            }
            if (sql.includes('UPDATE public.auth_sessions') && sql.includes('revoked_at')) {
                activeSessionHash = null;
            }
            return { rows: [] };
        },
        connect: async () => ({
            query: async (sql, params) => {
                if (sql.includes('INSERT INTO public.auth_sessions')) {
                    activeSessionHash = params[1];
                    return { rows: [{ expires_at: new Date(Date.now() + 3600000).toISOString() }] };
                }
                return { rows: [] };
            },
            release: () => {}
        })
    };

    const { server, baseUrl } = await startTestServer(fakePool);
    try {
        const health = await fetch(`${baseUrl}/api/v1/health`);
        assert.equal(health.status, 200);
        assert.equal((await health.json()).status, 'ok');

        const ready = await fetch(`${baseUrl}/api/v1/ready`);
        assert.equal(ready.status, 200);
        assert.equal((await ready.json()).database.timezone, 'Asia/Karachi');

        const unauth = await fetch(`${baseUrl}/api/v1/auth/me`);
        assert.equal(unauth.status, 401);

        const noCsrf = await fetch(`${baseUrl}/api/v1/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: 'admin', password: 'AdminSecurePass#2026' })
        });
        assert.equal(noCsrf.status, 403);

        const login = await fetch(`${baseUrl}/api/v1/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
            body: JSON.stringify({ username: 'admin', password: 'AdminSecurePass#2026' })
        });
        assert.equal(login.status, 200);
        const cookie = login.headers.get('set-cookie').split(';')[0];
        assert.ok(cookie.startsWith('mandi_sid='));

        const me = await fetch(`${baseUrl}/api/v1/auth/me`, { headers: { Cookie: cookie } });
        assert.equal(me.status, 200);
        assert.equal((await me.json()).user.username, 'admin');

        const logout = await fetch(`${baseUrl}/api/v1/auth/logout`, {
            method: 'POST',
            headers: { Cookie: cookie, 'X-Requested-With': 'XMLHttpRequest' }
        });
        assert.equal(logout.status, 200);

        const meAfterLogout = await fetch(`${baseUrl}/api/v1/auth/me`, { headers: { Cookie: cookie } });
        assert.equal(meAfterLogout.status, 401);
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});
