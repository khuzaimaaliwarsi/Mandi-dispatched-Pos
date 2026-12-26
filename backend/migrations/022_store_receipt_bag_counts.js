export function up(pgm) {
    pgm.sql(`
        -- Actual counts are independent of the supplier's weight or estimated units.
        -- Existing receipts remain uncounted until a user confirms their physical count.
        CREATE TABLE public.commodity_store_bag_counts (
            receipt_id UUID PRIMARY KEY REFERENCES public.commodity_store_receipts(id) ON DELETE RESTRICT,
            received_bags INTEGER NOT NULL CHECK (received_bags > 0 AND received_bags <= 1000000000),
            counted_by UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
            counted_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE FUNCTION public.guard_store_bag_count() RETURNS trigger AS $$
        DECLARE sent BIGINT;
        BEGIN
            PERFORM pg_advisory_xact_lock(hashtext('store-dispatch'), hashtext(NEW.receipt_id::text));
            IF EXISTS (
                SELECT 1 FROM public.commodity_store_dispatch_lines l
                WHERE l.receipt_id = NEW.receipt_id AND
                  (SELECT count(*) FROM public.commodity_store_dispatch_lines x WHERE x.dispatch_id = l.dispatch_id) <> 1
            ) THEN RAISE EXCEPTION 'Historical multi-lot dispatch needs bag reconciliation'; END IF;
            SELECT COALESCE(SUM(d.actual_loaded_bags),0) INTO sent
            FROM public.commodity_store_dispatch_lines l
            JOIN public.commodity_store_dispatches d ON d.document_id=l.dispatch_id
            WHERE l.receipt_id=NEW.receipt_id;
            IF NEW.received_bags < sent THEN RAISE EXCEPTION 'Received bags cannot be below previously dispatched bags'; END IF;
            RETURN NEW;
        END $$ LANGUAGE plpgsql;
        CREATE TRIGGER store_bag_count_guard BEFORE INSERT ON public.commodity_store_bag_counts
        FOR EACH ROW EXECUTE FUNCTION public.guard_store_bag_count();
        CREATE TRIGGER store_bag_count_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
        ON public.commodity_store_bag_counts FOR EACH STATEMENT EXECUTE FUNCTION public.guard_append_only_history();
        CREATE FUNCTION public.guard_store_dispatch_bags() RETURNS trigger AS $$
        DECLARE received INTEGER; sent BIGINT; requested INTEGER; received_kg NUMERIC; sent_kg NUMERIC;
        BEGIN
            PERFORM pg_advisory_xact_lock(hashtext('store-dispatch'), hashtext(NEW.receipt_id::text));
            IF EXISTS (SELECT 1 FROM public.commodity_store_dispatch_lines WHERE dispatch_id=NEW.dispatch_id)
            THEN RAISE EXCEPTION 'A truck dispatch must use one receipt lot'; END IF;
            SELECT received_bags INTO received FROM public.commodity_store_bag_counts WHERE receipt_id=NEW.receipt_id;
            IF NOT FOUND THEN RAISE EXCEPTION 'Confirm actual received bags before dispatch'; END IF;
            SELECT actual_loaded_bags INTO requested FROM public.commodity_store_dispatches WHERE document_id=NEW.dispatch_id;
            SELECT COALESCE(SUM(d.actual_loaded_bags),0), COALESCE(SUM(l.dispatched_weight_kg),0)
              INTO sent, sent_kg
            FROM public.commodity_store_dispatch_lines l
            JOIN public.commodity_store_dispatches d ON d.document_id=l.dispatch_id
            WHERE l.receipt_id=NEW.receipt_id;
            SELECT received_weight_kg INTO received_kg FROM public.commodity_store_receipts WHERE id=NEW.receipt_id;
            IF sent + requested > received THEN RAISE EXCEPTION 'Insufficient store bags: only % remaining', received-sent; END IF;
            IF (sent + requested = received) <> (sent_kg + NEW.dispatched_weight_kg = received_kg)
            THEN RAISE EXCEPTION 'Final dispatch must exhaust both bags and KG; reconcile actual quantities'; END IF;
            RETURN NEW;
        END $$ LANGUAGE plpgsql;
        CREATE TRIGGER store_dispatch_bags_guard BEFORE INSERT ON public.commodity_store_dispatch_lines
        FOR EACH ROW EXECUTE FUNCTION public.guard_store_dispatch_bags();
        DO $$ DECLARE app_role TEXT; BEGIN
          FOREACH app_role IN ARRAY ARRAY['mandi_dispatch_app','mandi_dispatch_test_app'] LOOP
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=app_role) THEN
              EXECUTE format('GRANT SELECT, INSERT ON public.commodity_store_bag_counts TO %I', app_role);
            END IF;
          END LOOP;
        END $$;
    `);
}
export function down() { throw new Error('Destructive rollback is disabled.'); }
