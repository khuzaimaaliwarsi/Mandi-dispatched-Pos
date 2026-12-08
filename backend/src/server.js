import 'dotenv/config';
import { loadEnv } from './config/env.js';
import { pool } from './db/pool.js';
import { createApp } from './app.js';
import { logError, logInfo } from './utils/logger.js';

const env = loadEnv();
const app = createApp({ env, dbPool: pool });

const server = app.listen(env.PORT, () => {
    logInfo('server_started', { port: env.PORT, nodeEnv: env.NODE_ENV });
});

function shutdown(signal) {
    logInfo('server_shutting_down', { signal });
    server.close(async () => {
        try {
            await pool.end();
            logInfo('database_pool_closed');
            process.exit(0);
        } catch (err) {
            logError('shutdown_error', { message: err.message });
            process.exit(1);
        }
    });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
