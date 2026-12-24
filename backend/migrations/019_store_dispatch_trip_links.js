export function up(pgm) {
    pgm.sql(`
        -- One registered vehicle Trip per immutable store-dispatch document.
        -- No supplier purchase lines, obligations or voucher entries are duplicated.
        CREATE TABLE public.store_dispatch_trip_links (
            dispatch_id UUID PRIMARY KEY REFERENCES public.commodity_store_dispatches(document_id) ON DELETE RESTRICT,
            trip_id UUID NOT NULL UNIQUE REFERENCES public.trips(document_id) ON DELETE RESTRICT,
            source_trip_id UUID NOT NULL REFERENCES public.trips(document_id) ON DELETE RESTRICT,
            receipt_id UUID NOT NULL REFERENCES public.commodity_store_receipts(id) ON DELETE RESTRICT,
            allocated_material_cost NUMERIC(18,2) NOT NULL CHECK (allocated_material_cost >= 0),
            allocated_overhead_cost NUMERIC(18,2) NOT NULL CHECK (allocated_overhead_cost >= 0),
            created_by UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            CHECK (trip_id <> source_trip_id)
        );
        CREATE INDEX store_dispatch_trip_links_source_idx
            ON public.store_dispatch_trip_links(source_trip_id);

        CREATE TRIGGER store_dispatch_trip_links_append_only_guard
            BEFORE UPDATE OR DELETE OR TRUNCATE ON public.store_dispatch_trip_links
            FOR EACH STATEMENT EXECUTE FUNCTION public.guard_append_only_history();

        DO $$ DECLARE app_role TEXT; BEGIN
            FOREACH app_role IN ARRAY ARRAY['mandi_dispatch_app','mandi_dispatch_test_app'] LOOP
                IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = app_role) THEN
                    EXECUTE format('GRANT SELECT, INSERT ON public.store_dispatch_trip_links TO %I', app_role);
                END IF;
            END LOOP;
        END $$;
    `);
}

export function down() {
    throw new Error('Destructive rollback is disabled.');
}
