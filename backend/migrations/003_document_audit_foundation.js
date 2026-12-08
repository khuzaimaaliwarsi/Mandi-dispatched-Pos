export function up(pgm) {
    pgm.sql(`
        CREATE TABLE public.business_documents (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            kind TEXT NOT NULL CHECK (btrim(kind) <> ''),
            display_code TEXT NOT NULL UNIQUE
                CHECK (btrim(display_code) <> ''),
            external_reference TEXT NOT NULL DEFAULT '',
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            created_by UUID NOT NULL
                REFERENCES public.users(id) ON DELETE RESTRICT
        );

        CREATE INDEX business_documents_kind_idx
            ON public.business_documents(kind);

        CREATE TABLE public.posting_events (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            document_id UUID NOT NULL
                REFERENCES public.business_documents(id)
                ON DELETE RESTRICT,
            event_kind TEXT NOT NULL
                CHECK (btrim(event_kind) <> ''),
            effective_date DATE NOT NULL,
            recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            posting_seq BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
            actor_user_id UUID NOT NULL
                REFERENCES public.users(id) ON DELETE RESTRICT,
            reversal_of_event_id UUID
                REFERENCES public.posting_events(id)
                ON DELETE RESTRICT,
            event_key TEXT NOT NULL UNIQUE
                CHECK (btrim(event_key) <> ''),
            CHECK (
                reversal_of_event_id IS NULL
                OR reversal_of_event_id <> id
            )
        );

        CREATE INDEX posting_events_document_idx
            ON public.posting_events(document_id);

        CREATE INDEX posting_events_date_idx
            ON public.posting_events(
                effective_date, posting_seq
            );

        CREATE INDEX posting_events_actor_idx
            ON public.posting_events(actor_user_id);

        CREATE TABLE public.document_sequences (
            prefix TEXT PRIMARY KEY
                CHECK (prefix ~ '^[A-Z][A-Z0-9]*$'),
            last_number BIGINT NOT NULL DEFAULT 0
                CHECK (last_number >= 0),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );

        CREATE TABLE public.idempotency_keys (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            user_id UUID NOT NULL
                REFERENCES public.users(id) ON DELETE RESTRICT,
            command TEXT NOT NULL
                CHECK (btrim(command) <> ''),
            request_key TEXT NOT NULL
                CHECK (btrim(request_key) <> ''),
            request_hash TEXT NOT NULL
                CHECK (request_hash ~ '^[0-9a-f]{64}$'),
            result_document_id UUID
                REFERENCES public.business_documents(id)
                ON DELETE RESTRICT,
            response_snapshot JSONB,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

            UNIQUE (user_id, command, request_key)
        );

        CREATE TABLE public.accounting_periods (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            from_date DATE NOT NULL,
            to_date DATE NOT NULL,
            status TEXT NOT NULL DEFAULT 'OPEN'
                CHECK (status IN ('OPEN', 'LOCKED')),
            locked_by UUID
                REFERENCES public.users(id) ON DELETE RESTRICT,
            locked_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

            CHECK (from_date <= to_date),

            CHECK (
                (status = 'OPEN'
                    AND locked_by IS NULL
                    AND locked_at IS NULL)
                OR
                (status = 'LOCKED'
                    AND locked_by IS NOT NULL
                    AND locked_at IS NOT NULL)
            ),

            EXCLUDE USING gist (
                daterange(from_date, to_date, '[]') WITH &&
            )
        );

        CREATE TABLE public.audit_events (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            actor_user_id UUID NOT NULL
                REFERENCES public.users(id) ON DELETE RESTRICT,
            action TEXT NOT NULL
                CHECK (btrim(action) <> ''),
            target_document_id UUID
                REFERENCES public.business_documents(id)
                ON DELETE RESTRICT,
            target_entity TEXT NOT NULL
                CHECK (btrim(target_entity) <> ''),
            target_id UUID,
            recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            request_id TEXT,
            safe_change_summary JSONB NOT NULL
                DEFAULT '{}'::jsonb
        );

        CREATE INDEX audit_events_actor_idx
            ON public.audit_events(actor_user_id);

        CREATE INDEX audit_events_date_idx
            ON public.audit_events(recorded_at);

        CREATE INDEX audit_events_target_idx
            ON public.audit_events(target_entity, target_id);

        CREATE INDEX audit_events_document_idx
            ON public.audit_events(target_document_id);
    `);
}

export function down() {
    throw new Error('Destructive rollback is disabled.');
}