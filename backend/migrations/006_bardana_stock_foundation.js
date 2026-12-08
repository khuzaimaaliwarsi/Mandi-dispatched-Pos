export function up(pgm) {
    pgm.sql(`
        CREATE TABLE public.bardana_items (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            name TEXT NOT NULL CHECK (btrim(name) <> ''),
            capacity_kg NUMERIC(18,6) NOT NULL DEFAULT 0
                CHECK (capacity_kg >= 0
                    AND capacity_kg < 1000000000000),
            unit_id UUID NOT NULL
                REFERENCES public.units(id)
                ON DELETE RESTRICT,
            rotation_policy TEXT NOT NULL DEFAULT 'FIFO'
                CHECK (rotation_policy IN ('FIFO','FEFO')),
            current_purchase_cost NUMERIC(18,6)
                NOT NULL DEFAULT 0
                CHECK (current_purchase_cost >= 0
                    AND current_purchase_cost < 1000000000000),
            retail_price NUMERIC(18,2) NOT NULL DEFAULT 0
                CHECK (retail_price >= 0
                    AND retail_price < 10000000000000000),
            wholesale_price NUMERIC(18,2) NOT NULL DEFAULT 0
                CHECK (wholesale_price >= 0
                    AND wholesale_price < 10000000000000000),
            active BOOLEAN NOT NULL DEFAULT TRUE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );

        CREATE UNIQUE INDEX bardana_item_identity_unique
            ON public.bardana_items(
                lower(btrim(name)), capacity_kg
            );

        CREATE TABLE public.stock_locations (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            kind TEXT NOT NULL CHECK (
                kind IN ('WAREHOUSE','TRIP_SITE')
            ),
            trip_id UUID UNIQUE
                REFERENCES public.trips(document_id)
                ON DELETE RESTRICT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

            CHECK (
                (kind = 'WAREHOUSE' AND trip_id IS NULL)
                OR
                (kind = 'TRIP_SITE' AND trip_id IS NOT NULL)
            )
        );

        CREATE UNIQUE INDEX stock_single_warehouse
            ON public.stock_locations(kind)
            WHERE kind = 'WAREHOUSE';

        CREATE TABLE public.stock_openings (
            document_id UUID PRIMARY KEY
                REFERENCES public.business_documents(id)
                ON DELETE RESTRICT,
            item_id UUID NOT NULL
                REFERENCES public.bardana_items(id)
                ON DELETE RESTRICT,
            quantity BIGINT NOT NULL CHECK (quantity > 0),
            unit_cost NUMERIC(18,6) NOT NULL
                CHECK (unit_cost >= 0
                    AND unit_cost < 1000000000000),
            value NUMERIC(18,2)
                GENERATED ALWAYS AS (
                    round(quantity * unit_cost, 2)
                ) STORED,
            batch TEXT NOT NULL DEFAULT '',
            expiry_date DATE
        );

        CREATE INDEX stock_openings_item_idx
            ON public.stock_openings(item_id);

        CREATE TABLE public.bardana_purchases (
            document_id UUID PRIMARY KEY
                REFERENCES public.business_documents(id)
                ON DELETE RESTRICT,
            supplier_party_id UUID NOT NULL
                REFERENCES public.parties(id)
                ON DELETE RESTRICT,
            item_id UUID NOT NULL
                REFERENCES public.bardana_items(id)
                ON DELETE RESTRICT,
            item_name_snapshot TEXT NOT NULL
                CHECK (btrim(item_name_snapshot) <> ''),
            quantity BIGINT NOT NULL CHECK (quantity > 0),
            unit_cost NUMERIC(18,6) NOT NULL
                CHECK (unit_cost > 0
                    AND unit_cost < 1000000000000),
            purchase_amount NUMERIC(18,2)
                GENERATED ALWAYS AS (
                    round(quantity * unit_cost, 2)
                ) STORED,
            retail_snapshot NUMERIC(18,2) NOT NULL
                CHECK (retail_snapshot >= 0
                    AND retail_snapshot < 10000000000000000),
            wholesale_snapshot NUMERIC(18,2) NOT NULL
                CHECK (wholesale_snapshot >= 0
                    AND wholesale_snapshot < 10000000000000000),
            batch TEXT NOT NULL DEFAULT '',
            expiry_date DATE,
            supplier_bill_ref TEXT NOT NULL DEFAULT '',
            CHECK (purchase_amount > 0)
        );

        CREATE INDEX bardana_purchase_item_idx
            ON public.bardana_purchases(item_id);

        CREATE INDEX bardana_purchase_supplier_idx
            ON public.bardana_purchases(supplier_party_id);

        CREATE TABLE public.stock_lots (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            item_id UUID NOT NULL
                REFERENCES public.bardana_items(id)
                ON DELETE RESTRICT,
            incoming_document_id UUID NOT NULL
                REFERENCES public.business_documents(id)
                ON DELETE RESTRICT,
            received_event_id UUID NOT NULL
                REFERENCES public.posting_events(id)
                ON DELETE RESTRICT,
            origin_lot_id UUID,
            rotation_policy_snapshot TEXT NOT NULL
                CHECK (
                    rotation_policy_snapshot IN ('FIFO','FEFO')
                ),
            batch TEXT NOT NULL DEFAULT '',
            expiry_date DATE,
            original_qty BIGINT NOT NULL
                CHECK (original_qty > 0),
            original_unit_cost NUMERIC(18,6) NOT NULL
                CHECK (original_unit_cost >= 0
                    AND original_unit_cost < 1000000000000),
            original_value NUMERIC(18,2) NOT NULL
                CHECK (original_value >= 0
                    AND original_value < 10000000000000000),

            UNIQUE (id, item_id),

            FOREIGN KEY (origin_lot_id, item_id)
                REFERENCES public.stock_lots(id, item_id)
                ON DELETE RESTRICT,

            CHECK (
                origin_lot_id IS NULL
                OR origin_lot_id <> id
            ),

            CHECK (
                rotation_policy_snapshot <> 'FEFO'
                OR (
                    btrim(batch) <> ''
                    AND expiry_date IS NOT NULL
                )
            )
        );

        CREATE INDEX stock_lots_item_expiry_idx
            ON public.stock_lots(item_id, expiry_date);

        CREATE INDEX stock_lots_received_idx
            ON public.stock_lots(received_event_id);

        CREATE INDEX stock_lots_source_idx
            ON public.stock_lots(incoming_document_id);

        CREATE TABLE public.stock_movements (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            event_id UUID NOT NULL
                REFERENCES public.posting_events(id)
                ON DELETE RESTRICT,
            movement_number INTEGER NOT NULL DEFAULT 1
                CHECK (movement_number > 0),
            item_id UUID NOT NULL
                REFERENCES public.bardana_items(id)
                ON DELETE RESTRICT,
            movement_kind TEXT NOT NULL CHECK (
                movement_kind IN (
                    'OPENING','PURCHASE','SALE',
                    'TRIP_ISSUE','TRIP_USE','TRIP_RETURN',
                    'SUPPLIER_RETURN','EXCHANGE_IN',
                    'STOCK_GAIN','STOCK_LOSS',
                    'SALE_RESTORE','FOC'
                )
            ),
            from_location_id UUID
                REFERENCES public.stock_locations(id)
                ON DELETE RESTRICT,
            to_location_id UUID
                REFERENCES public.stock_locations(id)
                ON DELETE RESTRICT,
            quantity BIGINT NOT NULL CHECK (quantity > 0),
            total_cost NUMERIC(18,2) NOT NULL
                CHECK (total_cost >= 0
                    AND total_cost < 10000000000000000),
            reason TEXT NOT NULL DEFAULT '',

            UNIQUE (id, item_id),
            UNIQUE (event_id, movement_number),

            CHECK (
                (
                    movement_kind IN (
                        'OPENING','PURCHASE','EXCHANGE_IN',
                        'STOCK_GAIN','SALE_RESTORE','FOC'
                    )
                    AND from_location_id IS NULL
                    AND to_location_id IS NOT NULL
                )
                OR
                (
                    movement_kind IN (
                        'SALE','TRIP_USE',
                        'SUPPLIER_RETURN','STOCK_LOSS'
                    )
                    AND from_location_id IS NOT NULL
                    AND to_location_id IS NULL
                )
                OR
                (
                    movement_kind IN (
                        'TRIP_ISSUE','TRIP_RETURN'
                    )
                    AND from_location_id IS NOT NULL
                    AND to_location_id IS NOT NULL
                    AND from_location_id <> to_location_id
                )
            )
        );

        CREATE INDEX stock_movements_item_idx
            ON public.stock_movements(item_id);

        CREATE INDEX stock_movements_from_idx
            ON public.stock_movements(from_location_id);

        CREATE INDEX stock_movements_to_idx
            ON public.stock_movements(to_location_id);

        CREATE TABLE public.stock_allocations (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            movement_id UUID NOT NULL,
            lot_id UUID NOT NULL,
            item_id UUID NOT NULL,
            quantity BIGINT NOT NULL CHECK (quantity > 0),
            allocated_cost NUMERIC(18,2) NOT NULL
                CHECK (allocated_cost >= 0
                    AND allocated_cost < 10000000000000000),
            unit_cost_snapshot NUMERIC(18,6) NOT NULL
                CHECK (unit_cost_snapshot >= 0
                    AND unit_cost_snapshot < 1000000000000),
            originating_allocation_id UUID,

            UNIQUE (id, lot_id, item_id),

            FOREIGN KEY (movement_id, item_id)
                REFERENCES public.stock_movements(id, item_id)
                ON DELETE RESTRICT,

            FOREIGN KEY (lot_id, item_id)
                REFERENCES public.stock_lots(id, item_id)
                ON DELETE RESTRICT,

            FOREIGN KEY (
                originating_allocation_id, lot_id, item_id
            )
                REFERENCES public.stock_allocations(
                    id, lot_id, item_id
                )
                ON DELETE RESTRICT,

            CHECK (
                originating_allocation_id IS NULL
                OR originating_allocation_id <> id
            )
        );

        CREATE INDEX stock_allocations_movement_idx
            ON public.stock_allocations(movement_id);

        CREATE INDEX stock_allocations_lot_idx
            ON public.stock_allocations(lot_id);

        CREATE INDEX stock_allocations_origin_idx
            ON public.stock_allocations(
                originating_allocation_id
            );

        INSERT INTO public.stock_locations (kind)
        VALUES ('WAREHOUSE');
    `);
}

export function down() {
    throw new Error('Destructive rollback is disabled.');
}