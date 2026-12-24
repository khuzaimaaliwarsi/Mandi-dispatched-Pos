export function up(pgm) {
    pgm.sql(`ALTER TABLE public.trips ADD COLUMN rd_allocations jsonb NOT NULL DEFAULT '[]'::jsonb
        CHECK (jsonb_typeof(rd_allocations) = 'array');`);
}
export function down() {
    throw new Error('Destructive rollback is disabled.');
}
