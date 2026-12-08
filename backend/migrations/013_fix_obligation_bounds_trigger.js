export function up(pgm) {
    pgm.sql(`
        CREATE OR REPLACE FUNCTION public.validate_obligation_bounds()
        RETURNS TRIGGER
        LANGUAGE plpgsql
        SET search_path = pg_catalog, public
        AS $fn$
        DECLARE
            v_obligation_id UUID;
            v_ob RECORD;
            v_settled NUMERIC(18,2);
            v_credits NUMERIC(18,2);
            v_due NUMERIC(18,2);
        BEGIN
            IF TG_TABLE_NAME = 'obligations' THEN
                v_obligation_id := NEW.id;
            ELSE
                v_obligation_id := NEW.obligation_id;
            END IF;

            SELECT id, party_id, original_amount
            INTO v_ob
            FROM public.obligations
            WHERE id = v_obligation_id;

            IF NOT FOUND THEN
                RETURN NULL;
            END IF;

            SELECT COALESCE(SUM(
                CASE WHEN allocation_kind = 'SETTLEMENT' THEN amount
                     WHEN allocation_kind = 'REVERSAL' THEN -amount
                     ELSE 0 END
            ), 0)
            INTO v_settled
            FROM public.voucher_allocations
            WHERE obligation_id = v_ob.id;

            SELECT COALESCE(SUM(
                CASE WHEN reversal_of_credit_id IS NULL THEN amount ELSE -amount END
            ), 0)
            INTO v_credits
            FROM public.obligation_credits
            WHERE obligation_id = v_ob.id;

            v_due := v_ob.original_amount - v_settled - v_credits;
            IF v_due < 0 OR v_due > v_ob.original_amount THEN
                RAISE EXCEPTION 'Obligation % balance out of bounds: due=%', v_ob.id, v_due USING ERRCODE = '23514';
            END IF;
            IF v_ob.party_id IS NULL AND v_due <> 0 THEN
                RAISE EXCEPTION 'Anonymous obligation % must settle to 0.00 before commit (due=%)', v_ob.id, v_due USING ERRCODE = '23514';
            END IF;
            RETURN NULL;
        END;
        $fn$;
    `);
}

export function down() {
    throw new Error('Destructive rollback is disabled.');
}
