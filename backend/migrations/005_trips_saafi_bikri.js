export function up(pgm) {
    pgm.sql(`
        CREATE TABLE public.trips (
            document_id UUID PRIMARY KEY
                REFERENCES public.business_documents(id)
                ON DELETE RESTRICT,
            registered_date DATE NOT NULL,
            truck_registration TEXT NOT NULL
                CHECK (btrim(truck_registration) <> ''),
            origin_city TEXT NOT NULL
                CHECK (btrim(origin_city) <> ''),
            destination_city TEXT NOT NULL
                CHECK (btrim(destination_city) <> ''),
            driver TEXT NOT NULL DEFAULT '',
            notes TEXT NOT NULL DEFAULT '',
            rd_party_id UUID
                REFERENCES public.parties(id)
                ON DELETE RESTRICT,
            status TEXT NOT NULL DEFAULT 'Open'
                CHECK (status IN (
                    'Open', 'At Store', 'Dispatched',
                    'Arrived', 'Closed'
                )),
            version BIGINT NOT NULL DEFAULT 1
                CHECK (version > 0)
        );

        CREATE INDEX trips_status_date_idx
            ON public.trips(status, registered_date);

        CREATE INDEX trips_truck_idx
            ON public.trips(truck_registration);

        CREATE INDEX trips_rd_idx
            ON public.trips(rd_party_id);

        CREATE TABLE public.trip_events (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            trip_id UUID NOT NULL
                REFERENCES public.trips(document_id)
                ON DELETE RESTRICT,
            posting_event_id UUID NOT NULL UNIQUE
                REFERENCES public.posting_events(id)
                ON DELETE RESTRICT,
            event_type TEXT NOT NULL CHECK (
                event_type IN (
                    'REGISTER', 'HOLD', 'DISPATCH',
                    'ARRIVE', 'CLOSE'
                )
            ),
            from_status TEXT,
            to_status TEXT NOT NULL,
            actual_date DATE NOT NULL,
            actual_at TIMESTAMPTZ,

            UNIQUE (trip_id, id),

            CHECK (
                (
                    event_type = 'REGISTER'
                    AND from_status IS NULL
                    AND to_status IN ('Open', 'At Store')
                )
                OR
                (
                    event_type = 'HOLD'
                    AND from_status IS NOT NULL
                    AND from_status IN ('Open', 'At Store')
                    AND to_status = 'At Store'
                )
                OR
                (
                    event_type = 'DISPATCH'
                    AND from_status IS NOT NULL
                    AND from_status IN ('Open', 'At Store')
                    AND to_status = 'Dispatched'
                    AND actual_at IS NOT NULL
                )
                OR
                (
                    event_type = 'ARRIVE'
                    AND from_status IS NOT NULL
                    AND from_status = 'Dispatched'
                    AND to_status = 'Arrived'
                )
                OR
                (
                    event_type = 'CLOSE'
                    AND from_status IS NOT NULL
                    AND from_status = 'Arrived'
                    AND to_status = 'Closed'
                )
            )
        );

        CREATE INDEX trip_events_history_idx
            ON public.trip_events(trip_id, actual_date);

        CREATE UNIQUE INDEX trip_single_registration
            ON public.trip_events(trip_id)
            WHERE event_type = 'REGISTER';

        CREATE UNIQUE INDEX trip_single_dispatch
            ON public.trip_events(trip_id)
            WHERE event_type = 'DISPATCH';

        CREATE UNIQUE INDEX trip_single_arrival
            ON public.trip_events(trip_id)
            WHERE event_type = 'ARRIVE';

        CREATE UNIQUE INDEX trip_single_closure
            ON public.trip_events(trip_id)
            WHERE event_type = 'CLOSE';

        CREATE TABLE public.trip_store_holdings (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            trip_id UUID NOT NULL
                REFERENCES public.trips(document_id)
                ON DELETE RESTRICT,
            event_id UUID NOT NULL UNIQUE,
            store_name TEXT NOT NULL
                CHECK (btrim(store_name) <> ''),
            owner_name TEXT NOT NULL DEFAULT '',
            location TEXT NOT NULL DEFAULT '',
            phone TEXT NOT NULL DEFAULT '',
            notes TEXT NOT NULL DEFAULT '',

            FOREIGN KEY (trip_id, event_id)
                REFERENCES public.trip_events(trip_id, id)
                ON DELETE RESTRICT
        );

        CREATE INDEX trip_store_holdings_trip_idx
            ON public.trip_store_holdings(trip_id);

        CREATE TABLE public.trip_purchase_lines (
            document_id UUID PRIMARY KEY
                REFERENCES public.business_documents(id)
                ON DELETE RESTRICT,
            trip_id UUID NOT NULL
                REFERENCES public.trips(document_id)
                ON DELETE RESTRICT,
            line_number INTEGER NOT NULL
                CHECK (line_number > 0),
            supplier_party_id UUID
                REFERENCES public.parties(id)
                ON DELETE RESTRICT,
            supplier_name_snapshot TEXT NOT NULL
                DEFAULT 'Cash Supplier',
            commodity TEXT NOT NULL DEFAULT 'Commodity'
                CHECK (btrim(commodity) <> ''),
            variety TEXT NOT NULL DEFAULT '',
            supplier_bill_ref TEXT NOT NULL DEFAULT '',
            unit_id UUID NOT NULL
                REFERENCES public.units(id)
                ON DELETE RESTRICT,
            unit_label_snapshot TEXT NOT NULL
                CHECK (btrim(unit_label_snapshot) <> ''),
            entry_qty NUMERIC(18,6) NOT NULL
                CHECK (entry_qty > 0
                    AND entry_qty < 1000000000000),
            kg_per_unit NUMERIC(18,6) NOT NULL
                CHECK (kg_per_unit > 0
                    AND kg_per_unit < 1000000000000),
            entry_rate NUMERIC(18,6) NOT NULL
                CHECK (entry_rate >= 0
                    AND entry_rate < 1000000000000),

            weight_kg NUMERIC(18,6)
                GENERATED ALWAYS AS (
                    round(entry_qty * kg_per_unit, 6)
                ) STORED,

            purchase_amount NUMERIC(18,2)
                GENERATED ALWAYS AS (
                    round(entry_qty * entry_rate, 2)
                ) STORED,

            CHECK (weight_kg > 0),
            UNIQUE (trip_id, line_number)
        );

        CREATE INDEX trip_purchase_supplier_idx
            ON public.trip_purchase_lines(supplier_party_id);

        CREATE TABLE public.trip_brokerage (
            document_id UUID PRIMARY KEY
                REFERENCES public.business_documents(id)
                ON DELETE RESTRICT,
            purchase_line_id UUID NOT NULL UNIQUE
                REFERENCES public.trip_purchase_lines(document_id)
                ON DELETE RESTRICT,
            broker_party_id UUID NOT NULL
                REFERENCES public.parties(id)
                ON DELETE RESTRICT,
            broker_name_snapshot TEXT NOT NULL
                CHECK (btrim(broker_name_snapshot) <> ''),
            rate_per_kg NUMERIC(18,6) NOT NULL
                CHECK (rate_per_kg > 0
                    AND rate_per_kg < 1000000000000),
            weight_kg NUMERIC(18,6) NOT NULL
                CHECK (weight_kg > 0
                    AND weight_kg < 1000000000000),

            amount NUMERIC(18,2)
                GENERATED ALWAYS AS (
                    round(weight_kg * rate_per_kg, 2)
                ) STORED,

            CHECK (amount > 0)
        );

        CREATE INDEX trip_brokerage_broker_idx
            ON public.trip_brokerage(broker_party_id);

        CREATE TABLE public.trip_expenses (
            document_id UUID PRIMARY KEY
                REFERENCES public.business_documents(id)
                ON DELETE RESTRICT,
            trip_id UUID NOT NULL
                REFERENCES public.trips(document_id)
                ON DELETE RESTRICT,
            expense_type TEXT NOT NULL
                CHECK (btrim(expense_type) <> ''),
            ledger_role TEXT NOT NULL
                CHECK (ledger_role IN (
                    'Labour', 'Selector', 'Transporter',
                    'Direct Vendor', 'Other'
                )),
            party_id UUID
                REFERENCES public.parties(id)
                ON DELETE RESTRICT,
            party_name_snapshot TEXT NOT NULL
                DEFAULT 'Cash Expense',
            details TEXT NOT NULL DEFAULT '',
            amount NUMERIC(18,2) NOT NULL
                CHECK (amount > 0
                    AND amount < 10000000000000000)
        );

        CREATE INDEX trip_expenses_trip_idx
            ON public.trip_expenses(trip_id);

        CREATE INDEX trip_expenses_party_idx
            ON public.trip_expenses(party_id);

        CREATE TABLE public.rd_sale_updates (
            document_id UUID PRIMARY KEY
                REFERENCES public.business_documents(id)
                ON DELETE RESTRICT,
            trip_id UUID NOT NULL
                REFERENCES public.trips(document_id)
                ON DELETE RESTRICT,
            rd_party_id UUID NOT NULL
                REFERENCES public.parties(id)
                ON DELETE RESTRICT,
            rd_name_snapshot TEXT NOT NULL
                CHECK (btrim(rd_name_snapshot) <> ''),
            sale_number INTEGER NOT NULL
                CHECK (sale_number > 0),
            sold_kg NUMERIC(18,6)
                CHECK (sold_kg > 0
                    AND sold_kg < 1000000000000),
            net_amount NUMERIC(18,2) NOT NULL
                CHECK (net_amount > 0
                    AND net_amount < 10000000000000000),

            UNIQUE (trip_id, sale_number)
        );

        CREATE INDEX rd_sale_updates_rd_idx
            ON public.rd_sale_updates(rd_party_id);

        CREATE TABLE public.trip_bill_attachments (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            trip_id UUID NOT NULL
                REFERENCES public.trips(document_id)
                ON DELETE RESTRICT,
            attachment_id UUID NOT NULL UNIQUE
                REFERENCES public.attachments(id)
                ON DELETE RESTRICT,
            active BOOLEAN NOT NULL DEFAULT TRUE,
            linked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            superseded_at TIMESTAMPTZ,
            linked_by UUID NOT NULL
                REFERENCES public.users(id)
                ON DELETE RESTRICT,

            CHECK (
                (active AND superseded_at IS NULL)
                OR
                (
                    NOT active
                    AND superseded_at IS NOT NULL
                    AND superseded_at >= linked_at
                )
            )
        );

        CREATE UNIQUE INDEX trip_single_active_bill
            ON public.trip_bill_attachments(trip_id)
            WHERE active = TRUE;

        CREATE INDEX trip_bill_history_idx
            ON public.trip_bill_attachments(trip_id);
    `);
}

export function down() {
    throw new Error('Destructive rollback is disabled.');
}