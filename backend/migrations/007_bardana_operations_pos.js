export function up(pgm) {
    pgm.sql(`
        CREATE TABLE public.trip_stock_issues (
            document_id UUID PRIMARY KEY
                REFERENCES public.business_documents(id)
                ON DELETE RESTRICT,
            trip_id UUID NOT NULL
                REFERENCES public.trips(document_id)
                ON DELETE RESTRICT,
            item_id UUID NOT NULL
                REFERENCES public.bardana_items(id)
                ON DELETE RESTRICT,
            issued_qty BIGINT NOT NULL
                CHECK (issued_qty > 0),
            issue_movement_id UUID NOT NULL UNIQUE,

            FOREIGN KEY (issue_movement_id, item_id)
                REFERENCES public.stock_movements(id, item_id)
                ON DELETE RESTRICT
        );

        CREATE INDEX trip_stock_issues_trip_idx
            ON public.trip_stock_issues(trip_id);

        CREATE INDEX trip_stock_issues_item_idx
            ON public.trip_stock_issues(item_id);

        CREATE TABLE public.trip_stock_reconciliations (
            document_id UUID PRIMARY KEY
                REFERENCES public.business_documents(id)
                ON DELETE RESTRICT,
            issue_id UUID NOT NULL
                REFERENCES public.trip_stock_issues(document_id)
                ON DELETE RESTRICT,
            used_qty BIGINT NOT NULL DEFAULT 0
                CHECK (used_qty >= 0),
            returned_qty BIGINT NOT NULL DEFAULT 0
                CHECK (returned_qty >= 0),
            used_cost NUMERIC(18,2) NOT NULL DEFAULT 0
                CHECK (used_cost >= 0
                    AND used_cost < 10000000000000000),
            returned_cost NUMERIC(18,2) NOT NULL DEFAULT 0
                CHECK (returned_cost >= 0
                    AND returned_cost < 10000000000000000),
            use_movement_id UUID UNIQUE
                REFERENCES public.stock_movements(id)
                ON DELETE RESTRICT,
            return_movement_id UUID UNIQUE
                REFERENCES public.stock_movements(id)
                ON DELETE RESTRICT,

            CHECK (used_qty > 0 OR returned_qty > 0),

            CHECK (
                (used_qty = 0
                    AND used_cost = 0
                    AND use_movement_id IS NULL)
                OR
                (used_qty > 0
                    AND use_movement_id IS NOT NULL)
            ),

            CHECK (
                (returned_qty = 0
                    AND returned_cost = 0
                    AND return_movement_id IS NULL)
                OR
                (returned_qty > 0
                    AND return_movement_id IS NOT NULL)
            ),

            CHECK (
                use_movement_id IS NULL
                OR return_movement_id IS NULL
                OR use_movement_id <> return_movement_id
            )
        );

        CREATE INDEX trip_stock_reconciliations_issue_idx
            ON public.trip_stock_reconciliations(issue_id);

        CREATE TABLE public.stock_adjustments (
            document_id UUID PRIMARY KEY
                REFERENCES public.business_documents(id)
                ON DELETE RESTRICT,
            item_id UUID NOT NULL
                REFERENCES public.bardana_items(id)
                ON DELETE RESTRICT,
            adjustment_kind TEXT NOT NULL
                CHECK (adjustment_kind IN (
                    'Damage', 'Breakage', 'Expiry',
                    'Loss', 'Tally Loss', 'Tally Gain', 'FOC'
                )),
            expected_qty BIGINT
                CHECK (expected_qty >= 0),
            counted_qty BIGINT
                CHECK (counted_qty >= 0),
            delta_qty BIGINT NOT NULL
                CHECK (delta_qty <> 0),
            valuation_rate NUMERIC(18,6) NOT NULL
                CHECK (valuation_rate >= 0
                    AND valuation_rate < 1000000000000),
            amount NUMERIC(18,2) NOT NULL
                CHECK (amount >= 0
                    AND amount < 10000000000000000),
            reason TEXT NOT NULL
                CHECK (btrim(reason) <> ''),
            movement_id UUID NOT NULL UNIQUE,

            FOREIGN KEY (movement_id, item_id)
                REFERENCES public.stock_movements(id, item_id)
                ON DELETE RESTRICT,

            CHECK (
                (
                    adjustment_kind IN (
                        'Tally Loss', 'Tally Gain'
                    )
                    AND expected_qty IS NOT NULL
                    AND counted_qty IS NOT NULL
                    AND delta_qty = counted_qty - expected_qty
                )
                OR
                (
                    adjustment_kind NOT IN (
                        'Tally Loss', 'Tally Gain'
                    )
                    AND expected_qty IS NULL
                    AND counted_qty IS NULL
                )
            ),

            CHECK (
                (
                    adjustment_kind IN (
                        'Damage','Breakage','Expiry',
                        'Loss','Tally Loss'
                    )
                    AND delta_qty < 0
                )
                OR
                (
                    adjustment_kind IN ('Tally Gain','FOC')
                    AND delta_qty > 0
                )
            )
        );

        CREATE INDEX stock_adjustments_item_idx
            ON public.stock_adjustments(item_id);

        CREATE TABLE public.sales_invoices (
            document_id UUID PRIMARY KEY
                REFERENCES public.business_documents(id)
                ON DELETE RESTRICT,
            customer_party_id UUID
                REFERENCES public.parties(id)
                ON DELETE RESTRICT,
            customer_name_snapshot TEXT NOT NULL
                CHECK (btrim(customer_name_snapshot) <> ''),
            walk_in BOOLEAN NOT NULL DEFAULT FALSE,
            price_mode TEXT NOT NULL
                CHECK (price_mode IN ('Retail','Wholesale')),
            line_net_total NUMERIC(18,2) NOT NULL
                CHECK (line_net_total >= 0
                    AND line_net_total < 10000000000000000),
            invoice_discount NUMERIC(18,2) NOT NULL DEFAULT 0
                CHECK (invoice_discount >= 0
                    AND invoice_discount <= line_net_total),

            invoice_net NUMERIC(18,2)
                GENERATED ALWAYS AS (
                    line_net_total - invoice_discount
                ) STORED,

            cogs_total NUMERIC(18,2) NOT NULL
                CHECK (cogs_total >= 0
                    AND cogs_total < 10000000000000000),
            reference TEXT NOT NULL DEFAULT '',
            narration TEXT NOT NULL DEFAULT '',

            CHECK (
                (walk_in AND customer_party_id IS NULL)
                OR
                (NOT walk_in AND customer_party_id IS NOT NULL)
            )
        );

        CREATE INDEX sales_invoices_customer_idx
            ON public.sales_invoices(customer_party_id);

        CREATE TABLE public.sales_lines (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            invoice_id UUID NOT NULL
                REFERENCES public.sales_invoices(document_id)
                ON DELETE RESTRICT,
            line_number INTEGER NOT NULL
                CHECK (line_number > 0),
            item_id UUID NOT NULL
                REFERENCES public.bardana_items(id)
                ON DELETE RESTRICT,
            item_name_snapshot TEXT NOT NULL
                CHECK (btrim(item_name_snapshot) <> ''),
            quantity BIGINT NOT NULL
                CHECK (quantity > 0),
            rate NUMERIC(18,2) NOT NULL
                CHECK (rate >= 0
                    AND rate < 10000000000000000),
            line_discount NUMERIC(18,2) NOT NULL DEFAULT 0
                CHECK (line_discount >= 0
                    AND line_discount <= quantity * rate),

            line_net NUMERIC(18,2)
                GENERATED ALWAYS AS (
                    round(quantity * rate, 2) - line_discount
                ) STORED,

            invoice_discount_share NUMERIC(18,2)
                NOT NULL DEFAULT 0
                CHECK (invoice_discount_share >= 0),

            cogs NUMERIC(18,2) NOT NULL
                CHECK (cogs >= 0
                    AND cogs < 10000000000000000),

            movement_id UUID NOT NULL UNIQUE,

            UNIQUE (invoice_id, line_number),

            FOREIGN KEY (movement_id, item_id)
                REFERENCES public.stock_movements(id, item_id)
                ON DELETE RESTRICT,

            CHECK (invoice_discount_share <= line_net)
        );

        CREATE INDEX sales_lines_item_idx
            ON public.sales_lines(item_id);

        CREATE TABLE public.supplier_returns (
            document_id UUID PRIMARY KEY
                REFERENCES public.business_documents(id)
                ON DELETE RESTRICT,
            purchase_id UUID NOT NULL
                REFERENCES public.bardana_purchases(document_id)
                ON DELETE RESTRICT,
            original_lot_id UUID NOT NULL
                REFERENCES public.stock_lots(id)
                ON DELETE RESTRICT,
            mode TEXT NOT NULL
                CHECK (mode IN ('CREDIT_REFUND','EXCHANGE')),
            quantity BIGINT NOT NULL
                CHECK (quantity > 0),
            original_rate NUMERIC(18,6) NOT NULL
                CHECK (original_rate > 0
                    AND original_rate < 1000000000000),

            amount NUMERIC(18,2)
                GENERATED ALWAYS AS (
                    round(quantity * original_rate, 2)
                ) STORED,

            payable_credit NUMERIC(18,2) NOT NULL DEFAULT 0
                CHECK (payable_credit >= 0
                    AND payable_credit < 10000000000000000),
            refund_receivable NUMERIC(18,2) NOT NULL DEFAULT 0
                CHECK (refund_receivable >= 0
                    AND refund_receivable < 10000000000000000),
            reason TEXT NOT NULL
                CHECK (btrim(reason) <> ''),
            out_movement_id UUID NOT NULL UNIQUE
                REFERENCES public.stock_movements(id)
                ON DELETE RESTRICT,
            replacement_movement_id UUID UNIQUE
                REFERENCES public.stock_movements(id)
                ON DELETE RESTRICT,

            CHECK (amount > 0),

            CHECK (
                (
                    mode = 'CREDIT_REFUND'
                    AND payable_credit + refund_receivable = amount
                    AND replacement_movement_id IS NULL
                )
                OR
                (
                    mode = 'EXCHANGE'
                    AND payable_credit = 0
                    AND refund_receivable = 0
                    AND replacement_movement_id IS NOT NULL
                    AND replacement_movement_id <> out_movement_id
                )
            )
        );

        CREATE INDEX supplier_returns_purchase_idx
            ON public.supplier_returns(purchase_id);

        CREATE INDEX supplier_returns_lot_idx
            ON public.supplier_returns(original_lot_id);

        CREATE TABLE public.sale_voids (
            document_id UUID PRIMARY KEY
                REFERENCES public.business_documents(id)
                ON DELETE RESTRICT,
            invoice_id UUID UNIQUE
                REFERENCES public.sales_invoices(document_id)
                ON DELETE RESTRICT,
            trip_id UUID UNIQUE
                REFERENCES public.trips(document_id)
                ON DELETE RESTRICT,
            original_net NUMERIC(18,2) NOT NULL
                CHECK (original_net >= 0
                    AND original_net < 10000000000000000),
            actual_refund NUMERIC(18,2) NOT NULL DEFAULT 0
                CHECK (actual_refund >= 0
                    AND actual_refund < 10000000000000000),
            cancelled_due NUMERIC(18,2) NOT NULL DEFAULT 0
                CHECK (cancelled_due >= 0
                    AND cancelled_due < 10000000000000000),
            restored_cogs NUMERIC(18,2) NOT NULL DEFAULT 0
                CHECK (restored_cogs >= 0
                    AND restored_cogs < 10000000000000000),
            physical_return_confirmed BOOLEAN NOT NULL
                DEFAULT FALSE,
            reason TEXT NOT NULL
                CHECK (btrim(reason) <> ''),
            refund_voucher_id UUID UNIQUE,

            CHECK (
                actual_refund + cancelled_due = original_net
            ),

            CHECK (
                (
                    invoice_id IS NOT NULL
                    AND trip_id IS NULL
                    AND physical_return_confirmed = TRUE
                )
                OR
                (
                    invoice_id IS NULL
                    AND trip_id IS NOT NULL
                    AND restored_cogs = 0
                    AND physical_return_confirmed = FALSE
                )
            ),

            CHECK (
                (actual_refund = 0
                    AND refund_voucher_id IS NULL)
                OR
                (actual_refund > 0
                    AND refund_voucher_id IS NOT NULL)
            )
        );
    `);
}

export function down() {
    throw new Error('Destructive rollback is disabled.');
}