-- PostgreSQL 17+. Run inside an explicit transaction after backup and validation.
-- NULL preserves the legacy unit-count input semantics for all existing purchases.
ALTER TABLE public.trip_purchase_lines
    ADD COLUMN input_weight_kg numeric(18,6),
    ADD CONSTRAINT trip_purchase_lines_input_weight_check
        CHECK (input_weight_kg IS NULL OR (input_weight_kg > 0 AND input_weight_kg < 1000000000000)),
    ADD CONSTRAINT trip_purchase_lines_input_qty_parity_check
        CHECK (input_weight_kg IS NULL OR entry_qty = (
            div(input_weight_kg * 1000000, kg_per_unit)
            + CASE WHEN mod(input_weight_kg * 1000000, kg_per_unit) * 2 >= kg_per_unit THEN 1 ELSE 0 END
        ) * 0.000001);

ALTER TABLE public.trip_purchase_lines
    ALTER COLUMN weight_kg SET EXPRESSION AS (
        CASE WHEN input_weight_kg IS NULL THEN round(entry_qty * kg_per_unit, 6)
             ELSE input_weight_kg END
    ),
    ALTER COLUMN purchase_amount SET EXPRESSION AS (
        CASE WHEN input_weight_kg IS NULL THEN round(entry_qty * entry_rate, 2)
             ELSE (div(input_weight_kg * entry_rate * 100, kg_per_unit)
                + CASE WHEN mod(input_weight_kg * entry_rate * 100, kg_per_unit) * 2 >= kg_per_unit THEN 1 ELSE 0 END) * 0.01
        END
    );
