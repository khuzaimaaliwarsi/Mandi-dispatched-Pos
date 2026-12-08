import { z } from 'zod';

const envSchema = z.object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    CORS_ORIGIN: z.string().default('http://localhost:5173'),
    SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(24),
    TRUST_PROXY: z.coerce.boolean().default(false),
    COOKIE_SECURE: z
        .string()
        .optional()
        .transform((val) => {
            if (val === 'true') return true;
            if (val === 'false') return false;
            return undefined;
        })
});

export function loadEnv(source = process.env) {
    const parsed = envSchema.safeParse(source);
    if (!parsed.success) {
        const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
        throw new Error(`Invalid environment configuration: ${issues}`);
    }
    const data = parsed.data;
    return {
        ...data,
        COOKIE_SECURE: data.COOKIE_SECURE ?? data.NODE_ENV === 'production',
        CORS_ORIGINS: data.CORS_ORIGIN.split(',')
            .map((s) => s.trim())
            .filter(Boolean)
    };
}
