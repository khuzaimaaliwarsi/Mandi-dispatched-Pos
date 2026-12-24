export function up(pgm) {
    pgm.sql(`
        INSERT INTO public.document_sequences (prefix, last_number)
        VALUES ('ADV', 0), ('APL', 0) ON CONFLICT (prefix) DO NOTHING;
    `);
}
export function down() {
    throw new Error('Destructive rollback is disabled.');
}
