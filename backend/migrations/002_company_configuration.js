export function up(pgm) {
    pgm.sql(`
        CREATE TABLE public.company_profile (
            singleton_id SMALLINT PRIMARY KEY DEFAULT 1
                CHECK (singleton_id = 1),
            name TEXT NOT NULL CHECK (btrim(name) <> ''),
            address TEXT NOT NULL DEFAULT '',
            phone TEXT NOT NULL DEFAULT '',
            email TEXT NOT NULL DEFAULT '',
            logo_attachment_id UUID
                REFERENCES public.attachments(id)
                ON DELETE RESTRICT,
            timezone TEXT NOT NULL DEFAULT 'Asia/Karachi'
                CHECK (timezone = 'Asia/Karachi'),
            currency TEXT NOT NULL DEFAULT 'PKR'
                CHECK (currency = 'PKR'),
            cutover_date DATE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );

        CREATE INDEX company_logo_idx
            ON public.company_profile(logo_attachment_id);

        CREATE TABLE public.units (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            code TEXT NOT NULL UNIQUE
                CHECK (btrim(code) <> ''),
            name TEXT NOT NULL
                CHECK (btrim(name) <> ''),
            unit_kind TEXT NOT NULL
                CHECK (unit_kind IN ('KG', 'BAG', 'PIECE')),
            kg_per_unit NUMERIC(18,6),
            system BOOLEAN NOT NULL DEFAULT FALSE,
            active BOOLEAN NOT NULL DEFAULT TRUE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

            CHECK (
                (unit_kind = 'KG'
                    AND kg_per_unit IS NOT NULL
                    AND kg_per_unit = 1
                    AND system = TRUE)
                OR
                (unit_kind = 'BAG'
                    AND kg_per_unit IS NOT NULL
                    AND kg_per_unit > 0
                    AND kg_per_unit < 1000000000000)
                OR
                (unit_kind = 'PIECE'
                    AND kg_per_unit IS NULL
                    AND system = TRUE)
            ),

            CHECK (NOT system OR active)
        );

        CREATE UNIQUE INDEX units_name_unique
            ON public.units(lower(btrim(name)));

        CREATE UNIQUE INDEX units_single_kg
            ON public.units(unit_kind)
            WHERE unit_kind = 'KG';

        CREATE UNIQUE INDEX units_single_piece
            ON public.units(unit_kind)
            WHERE unit_kind = 'PIECE';

        CREATE TABLE public.expense_categories (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            name TEXT NOT NULL
                CHECK (btrim(name) <> ''),
            active BOOLEAN NOT NULL DEFAULT TRUE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );

        CREATE UNIQUE INDEX expense_categories_name_unique
            ON public.expense_categories(lower(btrim(name)));

        INSERT INTO public.company_profile
            (singleton_id, name)
        VALUES
            (1, 'Mandi Dispatch');

        INSERT INTO public.units
            (code, name, unit_kind, kg_per_unit, system)
        VALUES
            ('UNIT-KG', 'KG', 'KG', 1, TRUE),
            ('UNIT-BAG-50', '50 KG Bag', 'BAG', 50, FALSE),
            ('UNIT-BAG-60', '60 KG Bag', 'BAG', 60, FALSE),
            ('UNIT-BAG-100', '100 KG Bag', 'BAG', 100, FALSE),
            ('UNIT-PIECE', 'Piece', 'PIECE', NULL, TRUE);

        INSERT INTO public.expense_categories (name)
        VALUES
            ('Office Rent'),
            ('Staff Salaries'),
            ('Utilities & Internet'),
            ('Misc Office');
    `);
}

export function down() {
    throw new Error('Destructive rollback is disabled.');
}