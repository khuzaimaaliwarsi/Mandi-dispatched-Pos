-- Additive migration: existing trips are left unchanged; no financial records are touched.
BEGIN;
ALTER TABLE public.trips
    ADD COLUMN IF NOT EXISTS registered_load jsonb,
    ADD COLUMN IF NOT EXISTS dispatch_load jsonb;
COMMIT;
