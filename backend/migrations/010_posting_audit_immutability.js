export function up(pgm) {
    pgm.sql(`
        CREATE FUNCTION public.guard_append_only_history()
        RETURNS TRIGGER
        LANGUAGE plpgsql
        SET search_path = pg_catalog, public
        AS $guard$
        BEGIN
            IF TG_OP = 'UPDATE' THEN
                RAISE EXCEPTION
                    '%.% is append-only; UPDATE is prohibited',
                    TG_TABLE_SCHEMA,
                    TG_TABLE_NAME
                    USING ERRCODE = '23514';
            END IF;

            IF TG_OP = 'DELETE' THEN
                RAISE EXCEPTION
                    '%.% is append-only; DELETE is prohibited',
                    TG_TABLE_SCHEMA,
                    TG_TABLE_NAME
                    USING ERRCODE = '23514';
            END IF;

            IF TG_OP = 'TRUNCATE' THEN
                RAISE EXCEPTION
                    '%.% is append-only; TRUNCATE is prohibited',
                    TG_TABLE_SCHEMA,
                    TG_TABLE_NAME
                    USING ERRCODE = '23514';
            END IF;

            RETURN NULL;
        END;
        $guard$;

        CREATE TRIGGER posting_events_append_only_guard
        BEFORE UPDATE OR DELETE OR TRUNCATE
        ON public.posting_events
        FOR EACH STATEMENT
        EXECUTE FUNCTION public.guard_append_only_history();

        CREATE TRIGGER audit_events_append_only_guard
        BEFORE UPDATE OR DELETE OR TRUNCATE
        ON public.audit_events
        FOR EACH STATEMENT
        EXECUTE FUNCTION public.guard_append_only_history();
    `);
}

export function down() {
    throw new Error('Destructive rollback is disabled.');
}
