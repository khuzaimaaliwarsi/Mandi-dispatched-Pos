import { Router } from 'express';
import { pool } from '../db/pool.js';

export function createHealthRouter(dbPool = pool) {
    const router = Router();

    router.get('/health', (_req, res) => {
        res.status(200).json({ status: 'ok', service: 'mandi-dispatch-erp-backend' });
    });

    router.get('/ready', async (_req, res) => {
        try {
            const result = await dbPool.query(
                "SELECT current_database() AS database, current_user AS role, current_setting('TimeZone') AS timezone"
            );
            return res.status(200).json({
                status: 'ready',
                database: result.rows[0]
            });
        } catch {
            return res.status(503).json({
                status: 'not_ready',
                error: {
                    code: 'DB_UNAVAILABLE',
                    message: 'Database readiness check failed'
                }
            });
        }
    });

    return router;
}
