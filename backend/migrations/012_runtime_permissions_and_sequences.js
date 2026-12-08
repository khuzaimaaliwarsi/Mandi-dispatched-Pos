export function up(pgm) {
    pgm.sql(`
        -- 1. Seed authoritative frontend document reference prefixes (last_number = 0)
        INSERT INTO public.document_sequences (prefix, last_number)
        VALUES
            ('VCH', 0),
            ('RCT', 0),
            ('BINV', 0),
            ('BPUR', 0),
            ('JV', 0),
            ('EXP', 0),
            ('EREV', 0),
            ('RET', 0),
            ('TRF', 0),
            ('VOID', 0),
            ('ADJ', 0),
            ('TLY', 0),
            ('REST', 0),
            ('ISS', 0),
            ('SOUT', 0),
            ('OST', 0),
            ('OP', 0),
            ('PAY', 0),
            ('REV', 0),
            ('TRP', 0)
        ON CONFLICT (prefix) DO NOTHING;

        -- 2. Least-privilege runtime grants for application roles
        DO $$
        DECLARE
            v_role TEXT;
        BEGIN
            FOREACH v_role IN ARRAY ARRAY['mandi_dispatch_app', 'mandi_dispatch_test_app']
            LOOP
                IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_role) THEN
                    EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', v_role);
                    EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', v_role);

                    -- Mutable master, configuration, session & trip header tables (SELECT, INSERT, UPDATE; NO DELETE/TRUNCATE)
                    EXECUTE format(
                        'GRANT SELECT, INSERT, UPDATE ON
                            public.users,
                            public.auth_sessions,
                            public.company_profile,
                            public.units,
                            public.expense_categories,
                            public.document_sequences,
                            public.accounting_periods,
                            public.parties,
                            public.party_bank_accounts,
                            public.chart_accounts,
                            public.cash_bank_accounts,
                            public.trips,
                            public.trip_bill_attachments,
                            public.bardana_items
                        TO %I',
                        v_role
                    );

                    -- Append-only business & financial history tables (SELECT, INSERT ONLY; NO UPDATE/DELETE/TRUNCATE)
                    EXECUTE format(
                        'GRANT SELECT, INSERT ON
                            public.attachments,
                            public.business_documents,
                            public.posting_events,
                            public.idempotency_keys,
                            public.audit_events,
                            public.opening_balances,
                            public.trip_events,
                            public.trip_store_holdings,
                            public.trip_purchase_lines,
                            public.trip_brokerage,
                            public.trip_expenses,
                            public.rd_sale_updates,
                            public.stock_locations,
                            public.stock_openings,
                            public.bardana_purchases,
                            public.stock_lots,
                            public.stock_movements,
                            public.stock_allocations,
                            public.trip_stock_issues,
                            public.trip_stock_reconciliations,
                            public.stock_adjustments,
                            public.sales_invoices,
                            public.sales_lines,
                            public.supplier_returns,
                            public.sale_voids,
                            public.obligations,
                            public.obligation_credits,
                            public.vouchers,
                            public.voucher_allocations,
                            public.cash_transfers,
                            public.business_expenses,
                            public.expense_reversals,
                            public.journal_lines,
                            public.manual_journal_vouchers
                        TO %I',
                        v_role
                    );

                    -- Journal headers: SELECT, INSERT, and UPDATE(sealed) only
                    EXECUTE format(
                        'GRANT SELECT, INSERT, UPDATE (sealed) ON public.journal_entries TO %I',
                        v_role
                    );

                    -- Identity sequence for posting_events
                    EXECUTE format(
                        'GRANT USAGE, SELECT ON SEQUENCE public.posting_events_posting_seq_seq TO %I',
                        v_role
                    );
                END IF;
            END LOOP;
        END $$;
    `);
}

export function down() {
    throw new Error('Destructive rollback is disabled.');
}
