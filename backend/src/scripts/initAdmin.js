import 'dotenv/config';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { pool } from '../db/pool.js';
import { hashPassword } from '../services/authService.js';

async function main() {
    const existing = await pool.query('SELECT COUNT(*)::int AS cnt FROM public.users');
    if (existing.rows[0].cnt > 0) {
        console.error('Administrator already initialized. Refusing to create another user.');
        process.exitCode = 1;
        return;
    }

    const rl = readline.createInterface({ input, output });
    try {
        const username = (await rl.question('Admin username: ')).trim();
        const displayName = (await rl.question('Admin display name: ')).trim();
        const password = await rl.question('Admin password (min 12 chars): ');

        if (!username || !displayName) {
            throw new Error('Username and display name are required.');
        }

        const passwordHash = await hashPassword(password);
        const inserted = await pool.query(
            `INSERT INTO public.users (username, display_name, password_hash)
             VALUES ($1, $2, $3)
             RETURNING id, username, display_name`,
            [username, displayName, passwordHash]
        );
        console.log('Administrator initialized:', inserted.rows[0]);
    } finally {
        rl.close();
    }
}

main()
    .catch((err) => {
        console.error('initAdmin failed:', err.message);
        process.exitCode = 1;
    })
    .finally(() => pool.end());
