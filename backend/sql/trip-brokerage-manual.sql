-- PostgreSQL 17+. Execute inside a reviewed transaction, after a backup.
-- NULL = historical per-KG calculation. Manual commission is an exact PKR amount.
ALTER TABLE public.trip_brokerage
    ADD COLUMN manual_amount numeric(18,2),
    DROP CONSTRAINT trip_brokerage_rate_per_kg_check,
    ADD CONSTRAINT trip_brokerage_rate_per_kg_check CHECK (
        (manual_amount IS NULL AND rate_per_kg > 0 AND rate_per_kg < 1000000000000)
        OR (manual_amount IS NOT NULL AND rate_per_kg = 0 AND manual_amount > 0 AND manual_amount < 10000000000000000)
    );

ALTER TABLE public.trip_brokerage
    ALTER COLUMN amount SET EXPRESSION AS (
        CASE WHEN manual_amount IS NULL THEN round(weight_kg * rate_per_kg, 2)
             ELSE manual_amount END
    );
