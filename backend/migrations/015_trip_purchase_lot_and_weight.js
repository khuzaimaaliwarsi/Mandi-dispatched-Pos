export function up(pgm) {
    pgm.sql("ALTER TABLE public.trip_purchase_lines ADD COLUMN IF NOT EXISTS lot_number TEXT, ADD COLUMN IF NOT EXISTS input_weight_kg NUMERIC(18,6);");
}

export function down() {
    throw new Error("Destructive rollback is disabled.");
}