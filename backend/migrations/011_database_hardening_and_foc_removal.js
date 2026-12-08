export function up(pgm) {
    pgm.sql(`
        -- 1. Remove FOC (Free of Charge) stock receiving from check constraints
        ALTER TABLE public.stock_movements
            DROP CONSTRAINT IF EXISTS stock_movements_movement_kind_check,
            ADD CONSTRAINT stock_movements_movement_kind_check CHECK (
                movement_kind IN (
                    'OPENING','PURCHASE','SALE',
                    'TRIP_ISSUE','TRIP_USE','TRIP_RETURN',
                    'SUPPLIER_RETURN','EXCHANGE_IN',
                    'STOCK_GAIN','STOCK_LOSS',
                    'SALE_RESTORE'
                )
            );

        ALTER TABLE public.stock_adjustments
            DROP CONSTRAINT IF EXISTS stock_adjustments_adjustment_kind_check,
            ADD CONSTRAINT stock_adjustments_adjustment_kind_check CHECK (
                adjustment_kind IN (
                    'Damage', 'Breakage', 'Expiry',
                    'Loss', 'Tally Loss', 'Tally Gain'
                )
            );

        -- 2. Auto-touch updated_at on mutable master tables
        CREATE FUNCTION public.touch_updated_at()
        RETURNS TRIGGER
        LANGUAGE plpgsql
        SET search_path = pg_catalog, public
        AS $fn$
        BEGIN
            NEW.updated_at := now();
            RETURN NEW;
        END;
        $fn$;

        CREATE TRIGGER users_touch_updated_at BEFORE UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
        CREATE TRIGGER company_profile_touch_updated_at BEFORE UPDATE ON public.company_profile FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
        CREATE TRIGGER units_touch_updated_at BEFORE UPDATE ON public.units FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
        CREATE TRIGGER expense_categories_touch_updated_at BEFORE UPDATE ON public.expense_categories FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
        CREATE TRIGGER parties_touch_updated_at BEFORE UPDATE ON public.parties FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
        CREATE TRIGGER party_bank_accounts_touch_updated_at BEFORE UPDATE ON public.party_bank_accounts FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
        CREATE TRIGGER chart_accounts_touch_updated_at BEFORE UPDATE ON public.chart_accounts FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
        CREATE TRIGGER cash_bank_accounts_touch_updated_at BEFORE UPDATE ON public.cash_bank_accounts FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
        CREATE TRIGGER bardana_items_touch_updated_at BEFORE UPDATE ON public.bardana_items FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

        -- 3. Protected system accounts & units guard
        CREATE FUNCTION public.guard_system_chart_account()
        RETURNS TRIGGER
        LANGUAGE plpgsql
        SET search_path = pg_catalog, public
        AS $fn$
        BEGIN
            IF TG_OP = 'DELETE' AND OLD.system THEN
                RAISE EXCEPTION 'System chart account cannot be deleted' USING ERRCODE = '23514';
            END IF;
            IF TG_OP = 'UPDATE' AND OLD.system THEN
                IF NEW.system IS DISTINCT FROM OLD.system
                   OR NEW.system_key IS DISTINCT FROM OLD.system_key
                   OR NEW.manual_post_allowed IS DISTINCT FROM OLD.manual_post_allowed
                   OR NEW.account_type IS DISTINCT FROM OLD.account_type
                   OR NEW.account_group IS DISTINCT FROM OLD.account_group
                   OR NEW.active IS DISTINCT FROM TRUE THEN
                    RAISE EXCEPTION 'Protected system chart account attributes cannot be modified' USING ERRCODE = '23514';
                END IF;
            END IF;
            RETURN COALESCE(NEW, OLD);
        END;
        $fn$;

        CREATE TRIGGER chart_accounts_system_guard
        BEFORE UPDATE OR DELETE ON public.chart_accounts
        FOR EACH ROW EXECUTE FUNCTION public.guard_system_chart_account();

        CREATE FUNCTION public.guard_system_unit()
        RETURNS TRIGGER
        LANGUAGE plpgsql
        SET search_path = pg_catalog, public
        AS $fn$
        BEGIN
            IF TG_OP = 'DELETE' AND OLD.system THEN
                RAISE EXCEPTION 'System unit cannot be deleted' USING ERRCODE = '23514';
            END IF;
            IF TG_OP = 'UPDATE' AND OLD.system THEN
                IF NEW.system IS DISTINCT FROM OLD.system
                   OR NEW.unit_kind IS DISTINCT FROM OLD.unit_kind
                   OR NEW.kg_per_unit IS DISTINCT FROM OLD.kg_per_unit
                   OR NEW.active IS DISTINCT FROM TRUE THEN
                    RAISE EXCEPTION 'Protected system unit attributes cannot be modified' USING ERRCODE = '23514';
                END IF;
            END IF;
            RETURN COALESCE(NEW, OLD);
        END;
        $fn$;

        CREATE TRIGGER units_system_guard
        BEFORE UPDATE OR DELETE ON public.units
        FOR EACH ROW EXECUTE FUNCTION public.guard_system_unit();

        -- 4. Cash/Bank account must link to Asset / Cash & Bank chart account
        CREATE FUNCTION public.guard_cash_bank_classification()
        RETURNS TRIGGER
        LANGUAGE plpgsql
        SET search_path = pg_catalog, public
        AS $fn$
        DECLARE
            v_type TEXT;
            v_group TEXT;
        BEGIN
            SELECT account_type, account_group INTO v_type, v_group
            FROM public.chart_accounts WHERE id = NEW.chart_account_id;
            IF v_type IS DISTINCT FROM 'Asset' OR v_group IS DISTINCT FROM 'Cash & Bank' THEN
                RAISE EXCEPTION 'Cash/Bank account must link to an Asset / Cash & Bank chart account' USING ERRCODE = '23514';
            END IF;
            RETURN NEW;
        END;
        $fn$;

        CREATE TRIGGER cash_bank_classification_guard
        BEFORE INSERT OR UPDATE OF chart_account_id ON public.cash_bank_accounts
        FOR EACH ROW EXECUTE FUNCTION public.guard_cash_bank_classification();

        -- 5. Accounting period lock enforcement on posting_events
        CREATE FUNCTION public.guard_locked_accounting_period()
        RETURNS TRIGGER
        LANGUAGE plpgsql
        SET search_path = pg_catalog, public
        AS $fn$
        BEGIN
            IF EXISTS (
                SELECT 1 FROM public.accounting_periods p
                WHERE p.status = 'LOCKED'
                  AND NEW.effective_date BETWEEN p.from_date AND p.to_date
            ) THEN
                RAISE EXCEPTION 'Posting date % falls inside a locked accounting period', NEW.effective_date USING ERRCODE = '23514';
            END IF;
            RETURN NEW;
        END;
        $fn$;

        CREATE TRIGGER posting_events_period_lock_guard
        BEFORE INSERT ON public.posting_events
        FOR EACH ROW EXECUTE FUNCTION public.guard_locked_accounting_period();

        -- 6. Party role consistency guards
        CREATE FUNCTION public.guard_party_role_match()
        RETURNS TRIGGER
        LANGUAGE plpgsql
        SET search_path = pg_catalog, public
        AS $fn$
        DECLARE
            v_role TEXT;
            v_expected TEXT;
            v_party_id UUID;
        BEGIN
            IF TG_TABLE_NAME = 'trip_brokerage' THEN
                v_party_id := NEW.broker_party_id;
                v_expected := 'Broker';
            ELSIF TG_TABLE_NAME = 'rd_sale_updates' THEN
                v_party_id := NEW.rd_party_id;
                v_expected := 'Receiver';
            ELSIF TG_TABLE_NAME = 'bardana_purchases' THEN
                v_party_id := NEW.supplier_party_id;
                v_expected := 'Bardana Vendor';
            ELSIF TG_TABLE_NAME = 'sales_invoices' THEN
                v_party_id := NEW.customer_party_id;
                v_expected := 'Bardana Customer';
            ELSIF TG_TABLE_NAME = 'trip_expenses' THEN
                v_party_id := NEW.party_id;
                v_expected := NEW.ledger_role;
            END IF;

            IF v_party_id IS NOT NULL THEN
                SELECT ledger_role INTO v_role FROM public.parties WHERE id = v_party_id;
                IF v_role IS DISTINCT FROM v_expected THEN
                    RAISE EXCEPTION 'Party role mismatch on %: expected %, got %', TG_TABLE_NAME, v_expected, v_role USING ERRCODE = '23514';
                END IF;
            END IF;
            RETURN NEW;
        END;
        $fn$;

        CREATE TRIGGER trip_brokerage_role_guard BEFORE INSERT OR UPDATE ON public.trip_brokerage FOR EACH ROW EXECUTE FUNCTION public.guard_party_role_match();
        CREATE TRIGGER rd_sale_updates_role_guard BEFORE INSERT OR UPDATE ON public.rd_sale_updates FOR EACH ROW EXECUTE FUNCTION public.guard_party_role_match();
        CREATE TRIGGER bardana_purchases_role_guard BEFORE INSERT OR UPDATE ON public.bardana_purchases FOR EACH ROW EXECUTE FUNCTION public.guard_party_role_match();
        CREATE TRIGGER sales_invoices_role_guard BEFORE INSERT OR UPDATE ON public.sales_invoices FOR EACH ROW EXECUTE FUNCTION public.guard_party_role_match();
        CREATE TRIGGER trip_expenses_role_guard BEFORE INSERT OR UPDATE ON public.trip_expenses FOR EACH ROW EXECUTE FUNCTION public.guard_party_role_match();

        -- 7. Closed-trip, RD lock & brokerage weight parity
        CREATE FUNCTION public.guard_trip_not_closed()
        RETURNS TRIGGER
        LANGUAGE plpgsql
        SET search_path = pg_catalog, public
        AS $fn$
        DECLARE
            v_status TEXT;
            v_trip_id UUID;
        BEGIN
            IF TG_TABLE_NAME = 'trip_brokerage' THEN
                SELECT trip_id INTO v_trip_id FROM public.trip_purchase_lines WHERE document_id = NEW.purchase_line_id;
            ELSE
                v_trip_id := NEW.trip_id;
            END IF;

            SELECT status INTO v_status FROM public.trips WHERE document_id = v_trip_id;
            IF v_status = 'Closed' THEN
                RAISE EXCEPTION 'Cannot add % to a Closed trip', TG_TABLE_NAME USING ERRCODE = '23514';
            END IF;
            RETURN NEW;
        END;
        $fn$;

        CREATE TRIGGER trip_purchase_lines_closed_guard BEFORE INSERT ON public.trip_purchase_lines FOR EACH ROW EXECUTE FUNCTION public.guard_trip_not_closed();
        CREATE TRIGGER trip_brokerage_closed_guard BEFORE INSERT ON public.trip_brokerage FOR EACH ROW EXECUTE FUNCTION public.guard_trip_not_closed();
        CREATE TRIGGER trip_expenses_closed_guard BEFORE INSERT ON public.trip_expenses FOR EACH ROW EXECUTE FUNCTION public.guard_trip_not_closed();
        CREATE TRIGGER trip_stock_issues_closed_guard BEFORE INSERT ON public.trip_stock_issues FOR EACH ROW EXECUTE FUNCTION public.guard_trip_not_closed();
        CREATE TRIGGER rd_sale_updates_closed_guard BEFORE INSERT ON public.rd_sale_updates FOR EACH ROW EXECUTE FUNCTION public.guard_trip_not_closed();

        CREATE FUNCTION public.guard_trip_rd_immutable_after_sales()
        RETURNS TRIGGER
        LANGUAGE plpgsql
        SET search_path = pg_catalog, public
        AS $fn$
        BEGIN
            IF NEW.rd_party_id IS DISTINCT FROM OLD.rd_party_id AND EXISTS (
                SELECT 1 FROM public.rd_sale_updates WHERE trip_id = OLD.document_id
            ) THEN
                RAISE EXCEPTION 'Trip RD party cannot be changed after Saafi Bikri sales exist' USING ERRCODE = '23514';
            END IF;
            RETURN NEW;
        END;
        $fn$;

        CREATE TRIGGER trips_rd_immutable_guard
        BEFORE UPDATE OF rd_party_id ON public.trips
        FOR EACH ROW EXECUTE FUNCTION public.guard_trip_rd_immutable_after_sales();

        CREATE FUNCTION public.guard_brokerage_weight_parity()
        RETURNS TRIGGER
        LANGUAGE plpgsql
        SET search_path = pg_catalog, public
        AS $fn$
        DECLARE
            v_weight NUMERIC(18,6);
        BEGIN
            SELECT weight_kg INTO v_weight FROM public.trip_purchase_lines WHERE document_id = NEW.purchase_line_id;
            IF NEW.weight_kg IS DISTINCT FROM v_weight THEN
                RAISE EXCEPTION 'Brokerage weight_kg (%) must equal purchase line weight_kg (%)', NEW.weight_kg, v_weight USING ERRCODE = '23514';
            END IF;
            RETURN NEW;
        END;
        $fn$;

        CREATE TRIGGER trip_brokerage_weight_guard
        BEFORE INSERT OR UPDATE ON public.trip_brokerage
        FOR EACH ROW EXECUTE FUNCTION public.guard_brokerage_weight_parity();

        -- 8. Deferred cross-table reconciliation triggers
        CREATE FUNCTION public.validate_voucher_allocations_sum()
        RETURNS TRIGGER
        LANGUAGE plpgsql
        SET search_path = pg_catalog, public
        AS $fn$
        DECLARE
            v_amt NUMERIC(18,2);
            v_alloc NUMERIC(18,2);
        BEGIN
            SELECT amount INTO v_amt FROM public.vouchers WHERE document_id = NEW.document_id;
            SELECT COALESCE(SUM(amount), 0) INTO v_alloc FROM public.voucher_allocations WHERE voucher_id = NEW.document_id;
            IF v_amt IS DISTINCT FROM v_alloc THEN
                RAISE EXCEPTION 'Voucher amount (%) must equal sum of allocations (%)', v_amt, v_alloc USING ERRCODE = '23514';
            END IF;
            RETURN NULL;
        END;
        $fn$;

        CREATE CONSTRAINT TRIGGER vouchers_allocation_sum_enforcement
        AFTER INSERT OR UPDATE ON public.vouchers
        DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION public.validate_voucher_allocations_sum();

        CREATE FUNCTION public.validate_sales_invoice_totals()
        RETURNS TRIGGER
        LANGUAGE plpgsql
        SET search_path = pg_catalog, public
        AS $fn$
        DECLARE
            v_net NUMERIC(18,2);
            v_disc NUMERIC(18,2);
            v_cogs NUMERIC(18,2);
        BEGIN
            SELECT COALESCE(SUM(line_net), 0), COALESCE(SUM(invoice_discount_share), 0), COALESCE(SUM(cogs), 0)
            INTO v_net, v_disc, v_cogs
            FROM public.sales_lines WHERE invoice_id = NEW.document_id;
            IF NEW.line_net_total IS DISTINCT FROM v_net
               OR NEW.invoice_discount IS DISTINCT FROM v_disc
               OR NEW.cogs_total IS DISTINCT FROM v_cogs THEN
                RAISE EXCEPTION 'Sales invoice header totals do not match sales lines' USING ERRCODE = '23514';
            END IF;
            RETURN NULL;
        END;
        $fn$;

        CREATE CONSTRAINT TRIGGER sales_invoice_totals_enforcement
        AFTER INSERT OR UPDATE ON public.sales_invoices
        DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION public.validate_sales_invoice_totals();

        CREATE FUNCTION public.validate_obligation_bounds()
        RETURNS TRIGGER
        LANGUAGE plpgsql
        SET search_path = pg_catalog, public
        AS $fn$
        DECLARE
            v_ob RECORD;
            v_settled NUMERIC(18,2);
            v_credits NUMERIC(18,2);
            v_due NUMERIC(18,2);
        BEGIN
            SELECT id, party_id, original_amount INTO v_ob FROM public.obligations WHERE id = COALESCE(NEW.obligation_id, NEW.id);
            IF NOT FOUND THEN RETURN NULL; END IF;

            SELECT COALESCE(SUM(CASE WHEN allocation_kind = 'SETTLEMENT' THEN amount WHEN allocation_kind = 'REVERSAL' THEN -amount ELSE 0 END), 0)
            INTO v_settled FROM public.voucher_allocations WHERE obligation_id = v_ob.id;

            SELECT COALESCE(SUM(CASE WHEN reversal_of_credit_id IS NULL THEN amount ELSE -amount END), 0)
            INTO v_credits FROM public.obligation_credits WHERE obligation_id = v_ob.id;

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

        CREATE CONSTRAINT TRIGGER obligations_bounds_enforcement
        AFTER INSERT OR UPDATE ON public.obligations
        DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION public.validate_obligation_bounds();

        CREATE CONSTRAINT TRIGGER voucher_allocations_bounds_enforcement
        AFTER INSERT OR UPDATE ON public.voucher_allocations
        DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION public.validate_obligation_bounds();

        CREATE CONSTRAINT TRIGGER obligation_credits_bounds_enforcement
        AFTER INSERT OR UPDATE ON public.obligation_credits
        DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION public.validate_obligation_bounds();

        CREATE FUNCTION public.validate_stock_lot_bounds()
        RETURNS TRIGGER
        LANGUAGE plpgsql
        SET search_path = pg_catalog, public
        AS $fn$
        DECLARE
            v_orig BIGINT;
            v_used BIGINT;
        BEGIN
            SELECT original_qty INTO v_orig FROM public.stock_lots WHERE id = NEW.lot_id;
            SELECT COALESCE(SUM(
                CASE WHEN m.movement_kind IN ('SALE','TRIP_ISSUE','SUPPLIER_RETURN','STOCK_LOSS') THEN a.quantity
                     WHEN m.movement_kind IN ('SALE_RESTORE','TRIP_RETURN') THEN -a.quantity
                     ELSE 0 END
            ), 0) INTO v_used
            FROM public.stock_allocations a
            JOIN public.stock_movements m ON m.id = a.movement_id
            WHERE a.lot_id = NEW.lot_id;

            IF v_used < 0 OR v_used > v_orig THEN
                RAISE EXCEPTION 'Stock lot % over-allocated or negative (used=%, orig=%)', NEW.lot_id, v_used, v_orig USING ERRCODE = '23514';
            END IF;
            RETURN NULL;
        END;
        $fn$;

        CREATE CONSTRAINT TRIGGER stock_allocations_lot_bounds_enforcement
        AFTER INSERT OR UPDATE ON public.stock_allocations
        DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION public.validate_stock_lot_bounds();
    `);
}

export function down() {
    throw new Error('Destructive rollback is disabled.');
}
