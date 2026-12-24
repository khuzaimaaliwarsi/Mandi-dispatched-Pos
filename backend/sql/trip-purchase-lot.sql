-- Apply in a transaction after backup, before deploying the matching application.
-- Nullable column preserves historical purchases.
ALTER TABLE public.trip_purchase_lines
    ADD COLUMN IF NOT EXISTS lot_number varchar(80);
