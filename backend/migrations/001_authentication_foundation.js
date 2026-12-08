export function up(pgm) {
    pgm.sql(`
        CREATE TABLE public.users (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            username TEXT NOT NULL CHECK (btrim(username) <> ''),
            display_name TEXT NOT NULL CHECK (btrim(display_name) <> ''),
            password_hash TEXT NOT NULL CHECK (password_hash <> ''),
            active BOOLEAN NOT NULL DEFAULT TRUE,
            password_changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            last_login_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );

        CREATE UNIQUE INDEX users_username_unique
            ON public.users (lower(btrim(username)));

        CREATE UNIQUE INDEX users_single_super_admin
            ON public.users ((1));

        CREATE TABLE public.auth_sessions (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            user_id UUID NOT NULL REFERENCES public.users(id)
                ON DELETE RESTRICT,
            token_hash TEXT NOT NULL UNIQUE
                CHECK (token_hash <> ''),
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            expires_at TIMESTAMPTZ NOT NULL,
            revoked_at TIMESTAMPTZ,
            last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            CHECK (expires_at > created_at),
            CHECK (revoked_at IS NULL OR revoked_at >= created_at)
        );

        CREATE INDEX auth_sessions_user_idx
            ON public.auth_sessions(user_id);

        CREATE INDEX auth_sessions_expiry_idx
            ON public.auth_sessions(expires_at);

        CREATE TABLE public.attachments (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            file_name TEXT NOT NULL CHECK (btrim(file_name) <> ''),
            mime_type TEXT NOT NULL CHECK (
                mime_type IN (
                    'application/pdf',
                    'image/jpeg',
                    'image/png',
                    'image/webp'
                )
            ),
            byte_size BIGINT NOT NULL CHECK (byte_size > 0),
            sha256 TEXT NOT NULL CHECK (
                sha256 ~ '^[0-9a-f]{64}$'
            ),
            content BYTEA NOT NULL,
            uploaded_by UUID NOT NULL REFERENCES public.users(id)
                ON DELETE RESTRICT,
            uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            CHECK (byte_size = octet_length(content))
        );

        CREATE INDEX attachments_uploaded_by_idx
            ON public.attachments(uploaded_by);
    `);
}

export function down() {
    throw new Error('Destructive rollback is disabled.');
}