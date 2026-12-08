import test from 'node:test';
import assert from 'node:assert/strict';
import { add, div, mul, round2, sub, sumBy, toFixed2, toFixed6 } from '../src/utils/money.js';
import { isInsideRange, isValidIsoDate, toKarachiDate } from '../src/utils/dates.js';
import { loadEnv } from '../src/config/env.js';
import { redactObject } from '../src/utils/logger.js';
import { withTransaction } from '../src/db/transaction.js';
import { formatSequenceCode, nextDocumentCode } from '../src/services/sequenceService.js';
import { withIdempotency } from '../src/services/idempotencyService.js';
import { hashPassword, verifyPassword } from '../src/services/authService.js';

test('money.js enforces Decimal ROUND_HALF_UP precision without float drift', () => {
    assert.equal(toFixed2(add('0.1', '0.2')), '0.30');
    assert.equal(toFixed2(sub('1000.00', '333.335')), '666.67');
    assert.equal(toFixed2(round2('10.005')), '10.01');
    assert.equal(toFixed6(mul('12.345', '2')), '24.690000');
    assert.equal(toFixed2(sumBy([{ a: '10.10' }, { a: '20.20' }], (x) => x.a)), '30.30');
    assert.throws(() => div('10', '0'), /Division by zero/);
});

test('dates.js handles Asia/Karachi midnight boundaries accurately', () => {
    assert.equal(toKarachiDate('2026-12-05T18:59:59.000Z'), '2026-12-05');
    assert.equal(toKarachiDate('2026-12-05T19:00:00.000Z'), '2026-12-06');
    assert.equal(isValidIsoDate('2026-12-05'), true);
    assert.equal(isValidIsoDate('2026-02-30'), false);
    assert.equal(isInsideRange('2026-12-05', '2026-12-01', '2026-12-31'), true);
    assert.equal(isInsideRange('2026-11-30', '2026-12-01', '2026-12-31'), false);
});

test('env.js validates required DATABASE_URL and logger redacts secrets', () => {
    assert.throws(() => loadEnv({}), /DATABASE_URL/);
    const env = loadEnv({ DATABASE_URL: 'postgresql://user:pass@localhost:5432/db', NODE_ENV: 'test' });
    assert.equal(env.PORT, 4000);
    assert.equal(env.COOKIE_SECURE, false);

    const safe = redactObject({
        password: 'secret',
        token: 'abc',
        nested: { iban: 'PK123', ok: 'visible' }
    });
    assert.equal(safe.password, '[REDACTED]');
    assert.equal(safe.token, '[REDACTED]');
    assert.equal(safe.nested.iban, '[REDACTED]');
    assert.equal(safe.nested.ok, 'visible');
});

test('withTransaction rolls back on error and retries serialization failures', async () => {
    const calls = [];
    let attempt = 0;
    const fakePool = {
        connect: async () => ({
            query: async (sql) => {
                calls.push(sql);
                if (sql.startsWith('BEGIN')) return;
                if (sql === 'COMMIT' && attempt === 0) {
                    attempt += 1;
                    const err = new Error('serialization');
                    err.code = '40001';
                    throw err;
                }
            },
            release: () => {}
        })
    };

    const res = await withTransaction(async () => 'ok', { dbPool: fakePool });
    assert.equal(res, 'ok');
    assert.ok(calls.includes('ROLLBACK'));
});

test('sequenceService formats codes and increments atomically', async () => {
    assert.equal(formatSequenceCode('VCH', 7), 'VCH-00007');
    const queries = [];
    const fakeClient = {
        query: async (sql, params) => {
            queries.push({ sql, params });
            if (sql.includes('FOR UPDATE')) return { rows: [{ last_number: 41 }] };
            return { rows: [] };
        }
    };
    const code = await nextDocumentCode(fakeClient, 'vch');
    assert.equal(code, 'VCH-00042');
    assert.equal(queries[1].params[0], 42);
});

test('idempotencyService replays identical payload and rejects mismatched payload', async () => {
    let stored = null;
    const fakeClient = {
        query: async (sql, params) => {
            if (sql.includes('FROM public.idempotency_keys')) {
                return { rows: stored ? [stored] : [] };
            }
            if (sql.includes('INSERT INTO public.idempotency_keys')) {
                stored = { request_hash: params[3], response_snapshot: JSON.parse(params[5]) };
            }
            return { rows: [] };
        }
    };

    const first = await withIdempotency(
        fakeClient,
        { userId: 'u1', command: 'POST_VCH', requestKey: 'k1', payload: { amount: '100.00' } },
        async () => ({ documentId: 'd1', amount: '100.00' })
    );
    assert.equal(first.replayed, false);

    const replay = await withIdempotency(
        fakeClient,
        { userId: 'u1', command: 'POST_VCH', requestKey: 'k1', payload: { amount: '100.00' } },
        async () => {
            throw new Error('Should not re-execute');
        }
    );
    assert.equal(replay.replayed, true);
    assert.equal(replay.response.documentId, 'd1');

    await assert.rejects(
        () =>
            withIdempotency(
                fakeClient,
                { userId: 'u1', command: 'POST_VCH', requestKey: 'k1', payload: { amount: '200.00' } },
                async () => ({})
            ),
        /Idempotency key reused with a different request payload/
    );
});

test('authService hashes and verifies passwords with Argon2id', async () => {
    const hash = await hashPassword('StrongAdminPass!2026');
    assert.ok(hash.startsWith('$argon2id$'));
    assert.equal(await verifyPassword(hash, 'StrongAdminPass!2026'), true);
    assert.equal(await verifyPassword(hash, 'WrongPassword!2026'), false);
});
