export function up(pgm) {
    pgm.sql(`
        -- Each original purchase line is received exactly once at its registered store.
        -- These are commodity receipts, NOT a second purchase, payable or journal.
        CREATE TABLE public.commodity_store_receipts (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            store_id UUID NOT NULL REFERENCES public.commodity_stores(id) ON DELETE RESTRICT,
            purchase_line_id UUID NOT NULL UNIQUE REFERENCES public.trip_purchase_lines(document_id) ON DELETE RESTRICT,
            source_trip_id UUID NOT NULL REFERENCES public.trips(document_id) ON DELETE RESTRICT,
            received_weight_kg NUMERIC(18,6) NOT NULL CHECK (received_weight_kg > 0),
            received_date DATE NOT NULL,
            created_by UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX commodity_store_receipts_store_date_idx
            ON public.commodity_store_receipts(store_id, received_date DESC, id);
        CREATE INDEX commodity_store_receipts_source_trip_idx
            ON public.commodity_store_receipts(source_trip_id);

        -- Backfill ONLY currently held source trips. Former At Store trips that were
        -- already fully dispatched must not accidentally reappear as available stock.
        -- No changes to purchases, payables, payments or accounting entries.
        INSERT INTO public.commodity_store_receipts
            (store_id, purchase_line_id, source_trip_id, received_weight_kg, received_date, created_by)
        SELECT DISTINCT ON (l.document_id)
            h.store_id, l.document_id, l.trip_id, l.weight_kg, e.effective_date, e.actor_user_id
        FROM public.trip_store_holdings h
        JOIN public.trips t ON t.document_id = h.trip_id AND t.status = 'At Store'
        JOIN public.trip_purchase_lines l ON l.trip_id = t.document_id
        JOIN public.posting_events e ON e.document_id = l.document_id AND e.event_kind = 'TRIP_PURCHASE_LINE'
        ORDER BY l.document_id, h.id;

        -- Receipts are immutable; a later batch will add separately attributed
        -- DISPATCH movements rather than changing original purchase weights.
        CREATE TRIGGER commodity_store_receipts_append_only_guard
            BEFORE UPDATE OR DELETE OR TRUNCATE
            ON public.commodity_store_receipts
            FOR EACH STATEMENT
            EXECUTE FUNCTION public.guard_append_only_history();

        DO $$ DECLARE app_role TEXT; BEGIN
            FOREACH app_role IN ARRAY ARRAY['mandi_dispatch_app','mandi_dispatch_test_app'] LOOP
                IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = app_role) THEN
                    EXECUTE format('GRANT SELECT, INSERT ON public.commodity_store_receipts TO %I', app_role);
                END IF;
            END LOOP;
        END $$;
    `);
}

export function down() {
    throw new Error('Destructive rollback is disabled.');
}
