import { pool } from './pool.js';

const RETRYABLE_PG_CODES = new Set(['40001', '40P01']);

export async function withTransaction(
    fn,
    { isolationLevel = 'READ COMMITTED', maxRetries = 2, dbPool = pool } = {}
) {
    let attempt = 0;
    while (true) {
        const client = await dbPool.connect();
        try {
            await client.query(`BEGIN ISOLATION LEVEL ${isolationLevel}`);
            const result = await fn(client);
            await client.query('COMMIT');
            return result;
        } catch (err) {
            try {
                await client.query('ROLLBACK');
            } catch {
                // Ignore rollback failure after broken connection
            }
            if (RETRYABLE_PG_CODES.has(err?.code) && attempt < maxRetries) {
                attempt += 1;
                continue;
            }
            throw err;
        } finally {
            client.release();
        }
    }
}
