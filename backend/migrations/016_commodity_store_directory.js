export function up(pgm) {
    pgm.sql(`
        -- Directory only: the stock ledger and partial vehicle dispatch belong to the next batch.
        -- Keep the historical free-text holding fields as immutable snapshots.
        CREATE TABLE public.commodity_stores (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            name TEXT NOT NULL CHECK (btrim(name) <> ''),
            location TEXT NOT NULL DEFAULT '',
            created_by UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE UNIQUE INDEX commodity_stores_name_location_key
            ON public.commodity_stores (lower(btrim(name)), lower(btrim(location)));

        ALTER TABLE public.trip_store_holdings
            ADD COLUMN store_id UUID REFERENCES public.commodity_stores(id) ON DELETE RESTRICT;

        -- Backfill each existing named store without reposting purchase costs or supplier liabilities.
        -- Location participates in identity so same-name sites are never silently merged.
        INSERT INTO public.commodity_stores (name, location, created_by)
        SELECT DISTINCT ON (lower(btrim(h.store_name)), lower(btrim(h.location)))
            btrim(h.store_name), btrim(h.location), d.created_by
        FROM public.trip_store_holdings h
        JOIN public.business_documents d ON d.id = h.trip_id
        ORDER BY lower(btrim(h.store_name)), lower(btrim(h.location)), d.created_at, h.id;

        UPDATE public.trip_store_holdings h
        SET store_id = s.id
        FROM public.commodity_stores s
        WHERE lower(btrim(h.store_name)) = lower(btrim(s.name))
          AND lower(btrim(h.location)) = lower(btrim(s.location));

        -- Enforce a canonical link for all existing and future At Store holdings.
        ALTER TABLE public.trip_store_holdings ALTER COLUMN store_id SET NOT NULL;
        CREATE INDEX trip_store_holdings_store_idx ON public.trip_store_holdings(store_id);

        -- Runtime app is restricted to SELECT/INSERT; the existing holding INSERT privilege
        -- remains in place, and there is no DELETE or UPDATE permission for the store master.
        DO $$ DECLARE app_role TEXT; BEGIN
            FOREACH app_role IN ARRAY ARRAY['mandi_dispatch_app','mandi_dispatch_test_app'] LOOP
                IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = app_role) THEN
                    EXECUTE format('GRANT SELECT, INSERT ON public.commodity_stores TO %I', app_role);
                END IF;
            END LOOP;
        END $$;
    `);
}

export function down() {
    throw new Error('Destructive rollback is disabled.');
}
