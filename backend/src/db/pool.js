import pg from 'pg';

const { Pool } = pg;

// PostgreSQL DATE is a calendar value, not an instant. Preserve YYYY-MM-DD
// across server/browser timezones. Leave timestamp and timestamptz parsers intact.
pg.types.setTypeParser(1082, 'text', (value) => value);

export const pool = process.env.DATABASE_URL
    ? new Pool({
          connectionString: process.env.DATABASE_URL,
          options: '-c TimeZone=Asia/Karachi',
          max: process.env.VERCEL ? 2 : 10,
          idleTimeoutMillis: process.env.VERCEL ? 10000 : 30000,
          connectionTimeoutMillis: 5000,
          ssl:
              process.env.VERCEL || (process.env.DATABASE_URL || '').includes('neon.tech')
                  ? { rejectUnauthorized: true }
                  : undefined
      })
    : null;

if (pool) {
    pool.on('error', () => {
        console.error('Unexpected PostgreSQL pool error');
    });
}

export async function checkDatabaseConnection() {
    if (!pool) {
        throw new Error('DATABASE_URL is required');
    }
    const result = await pool.query(
        "SELECT current_database(), current_user, current_setting('TimeZone') AS timezone"
    );

    return result.rows[0];
}
