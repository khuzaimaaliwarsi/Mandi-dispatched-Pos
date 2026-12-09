export function up(pgm) {
    pgm.sql(`ALTER TABLE public.trips ADD COLUMN driver_phone TEXT NOT NULL DEFAULT ''
        CHECK (driver_phone ~ '^[0-9]{0,11}$');`);
}
export function down() { throw new Error('Destructive rollback is disabled.'); }
