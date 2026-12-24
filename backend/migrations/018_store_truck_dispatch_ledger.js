export function up(pgm) {
    pgm.sql(`
        -- Operational store dispatches. Original supplier bills, payments, WIP and
        -- original TRP documents are never posted a second time.
        INSERT INTO public.document_sequences(prefix, last_number)
        VALUES ('SDP', 0) ON CONFLICT(prefix) DO NOTHING;

        CREATE TABLE public.commodity_store_dispatches (
            document_id UUID PRIMARY KEY REFERENCES public.business_documents(id) ON DELETE RESTRICT,
            store_id UUID NOT NULL REFERENCES public.commodity_stores(id) ON DELETE RESTRICT,
            dispatched_date DATE NOT NULL,
            truck_registration TEXT NOT NULL CHECK (btrim(truck_registration) <> ''),
            destination_city TEXT NOT NULL CHECK (btrim(destination_city) <> ''),
            driver_name TEXT NOT NULL DEFAULT '',
            driver_phone TEXT NOT NULL DEFAULT '',
            actual_loaded_bags INTEGER NOT NULL CHECK (actual_loaded_bags > 0),
            notes TEXT NOT NULL DEFAULT '',
            created_by UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX commodity_store_dispatches_store_date_idx
            ON public.commodity_store_dispatches(store_id, dispatched_date DESC, created_at DESC);

        CREATE TABLE public.commodity_store_dispatch_lines (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            dispatch_id UUID NOT NULL REFERENCES public.commodity_store_dispatches(document_id) ON DELETE RESTRICT,
            receipt_id UUID NOT NULL REFERENCES public.commodity_store_receipts(id) ON DELETE RESTRICT,
            dispatched_weight_kg NUMERIC(18,6) NOT NULL CHECK (dispatched_weight_kg > 0),
            material_cost_allocated NUMERIC(18,2) NOT NULL CHECK (material_cost_allocated >= 0),
            UNIQUE(dispatch_id, receipt_id)
        );
        CREATE INDEX commodity_store_dispatch_lines_receipt_idx
            ON public.commodity_store_dispatch_lines(receipt_id);

        -- Final database boundary. Even a faulty API cannot over-dispatch a lot.
        -- Advisory transaction lock serializes competing truck submissions.
        -- No UPDATE privilege on immutable receipts is necessary.
        CREATE FUNCTION public.guard_store_dispatch_quantity() RETURNS trigger AS $$
        DECLARE v_store UUID; v_received NUMERIC(18,6); v_sent NUMERIC(18,6);
        BEGIN
            PERFORM pg_advisory_xact_lock(hashtext('store-dispatch'), hashtext(NEW.receipt_id::text));
            SELECT r.store_id, r.received_weight_kg INTO v_store, v_received
            FROM public.commodity_store_receipts r
            WHERE r.id = NEW.receipt_id;
            IF NOT FOUND THEN RAISE EXCEPTION 'Store receipt not found'; END IF;
            IF v_store IS DISTINCT FROM (
                SELECT d.store_id FROM public.commodity_store_dispatches d WHERE d.document_id = NEW.dispatch_id
            ) THEN RAISE EXCEPTION 'Dispatch and receipt store mismatch'; END IF;
            IF NOT EXISTS (
                SELECT 1 FROM public.commodity_store_receipts r
                JOIN public.trips t ON t.document_id = r.source_trip_id
                WHERE r.id = NEW.receipt_id AND t.status = 'At Store'
            ) THEN RAISE EXCEPTION 'Receipt source trip is not held at store'; END IF;
            SELECT COALESCE(SUM(dispatched_weight_kg), 0) INTO v_sent
            FROM public.commodity_store_dispatch_lines WHERE receipt_id = NEW.receipt_id;
            IF v_sent + NEW.dispatched_weight_kg > v_received THEN
                RAISE EXCEPTION 'Insufficient store stock: only % KG remaining', v_received-v_sent;
            END IF;
            RETURN NEW;
        END $$ LANGUAGE plpgsql;
        CREATE TRIGGER store_dispatch_quantity_guard BEFORE INSERT
            ON public.commodity_store_dispatch_lines FOR EACH ROW
            EXECUTE FUNCTION public.guard_store_dispatch_quantity();

        CREATE TRIGGER commodity_store_dispatches_append_only_guard
            BEFORE UPDATE OR DELETE OR TRUNCATE ON public.commodity_store_dispatches
            FOR EACH STATEMENT EXECUTE FUNCTION public.guard_append_only_history();
        CREATE TRIGGER commodity_store_dispatch_lines_append_only_guard
            BEFORE UPDATE OR DELETE OR TRUNCATE ON public.commodity_store_dispatch_lines
            FOR EACH STATEMENT EXECUTE FUNCTION public.guard_append_only_history();

        DO $$ DECLARE app_role TEXT; BEGIN
            FOREACH app_role IN ARRAY ARRAY['mandi_dispatch_app','mandi_dispatch_test_app'] LOOP
                IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = app_role) THEN
                    EXECUTE format('GRANT SELECT, INSERT ON public.commodity_store_dispatches, public.commodity_store_dispatch_lines TO %I', app_role);
                END IF;
            END LOOP;
        END $$;
    `);
}

export function down() {
    throw new Error('Destructive rollback is disabled.');
}
