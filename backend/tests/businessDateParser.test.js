import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';

const timestampParser = pg.types.getTypeParser(1114, 'text');
const timestamptzParser = pg.types.getTypeParser(1184, 'text');
const { pool } = await import('../src/db/pool.js');

test('business DATE survives timezone changes and JSON serialization', () => {
    const previous = process.env.TZ;
    try {
        for (const timezone of ['Asia/Karachi', 'UTC', 'America/Anchorage']) {
            process.env.TZ = timezone;
            const parse = pg.types.getTypeParser(1082, 'text');
            for (const date of ['2026-12-07', '2027-01-01', '2028-02-29']) {
                assert.equal(parse(date), date);
                assert.equal(JSON.parse(JSON.stringify({ date: parse(date) })).date, date);
            }
        }
        assert.equal(pg.types.getTypeParser(1114, 'text'), timestampParser);
        assert.equal(pg.types.getTypeParser(1184, 'text'), timestamptzParser);
    } finally {
        if (previous === undefined) delete process.env.TZ;
        else process.env.TZ = previous;
    }
});

test.after(async () => { if (pool) await pool.end(); });