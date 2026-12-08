export function up(pgm) {
    pgm.sql(`
        CREATE TABLE public.business_expenses (
            document_id UUID PRIMARY KEY
                REFERENCES public.business_documents(id)
                ON DELETE RESTRICT,
            category_id UUID NOT NULL
                REFERENCES public.expense_categories(id)
                ON DELETE RESTRICT,
            category_name_snapshot TEXT NOT NULL
                CHECK (btrim(category_name_snapshot) <> ''),
            payee TEXT NOT NULL DEFAULT '',
            amount NUMERIC(18,2) NOT NULL
                CHECK (
                    amount > 0
                    AND amount < 10000000000000000
                ),
            cash_bank_account_id UUID NOT NULL
                REFERENCES public.cash_bank_accounts(id)
                ON DELETE RESTRICT,
            description TEXT NOT NULL DEFAULT '',
            reference TEXT NOT NULL DEFAULT ''
        );

        CREATE INDEX business_expenses_category_idx
            ON public.business_expenses(category_id);

        CREATE INDEX business_expenses_account_idx
            ON public.business_expenses(cash_bank_account_id);

        CREATE TABLE public.expense_reversals (
            document_id UUID PRIMARY KEY
                REFERENCES public.business_documents(id)
                ON DELETE RESTRICT,
            original_expense_id UUID NOT NULL UNIQUE
                REFERENCES public.business_expenses(document_id)
                ON DELETE RESTRICT,
            reason TEXT NOT NULL
                CHECK (btrim(reason) <> ''),

            CHECK (document_id <> original_expense_id)
        );

        CREATE TABLE public.journal_entries (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            posting_event_id UUID NOT NULL
                REFERENCES public.posting_events(id)
                ON DELETE RESTRICT,
            entry_kind TEXT NOT NULL
                CHECK (btrim(entry_kind) <> ''),
            narration TEXT NOT NULL DEFAULT '',
            reversal_of_entry_id UUID UNIQUE
                REFERENCES public.journal_entries(id)
                ON DELETE RESTRICT,
            sealed BOOLEAN NOT NULL DEFAULT FALSE,

            UNIQUE (posting_event_id, entry_kind),

            CHECK (
                reversal_of_entry_id IS NULL
                OR reversal_of_entry_id <> id
            )
        );

        CREATE TABLE public.journal_lines (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            journal_entry_id UUID NOT NULL
                REFERENCES public.journal_entries(id)
                ON DELETE RESTRICT,
            line_number INTEGER NOT NULL
                CHECK (line_number > 0),
            chart_account_id UUID NOT NULL
                REFERENCES public.chart_accounts(id)
                ON DELETE RESTRICT,
            debit NUMERIC(18,2) NOT NULL DEFAULT 0
                CHECK (
                    debit >= 0
                    AND debit < 10000000000000000
                ),
            credit NUMERIC(18,2) NOT NULL DEFAULT 0
                CHECK (
                    credit >= 0
                    AND credit < 10000000000000000
                ),
            party_id UUID
                REFERENCES public.parties(id)
                ON DELETE RESTRICT,
            obligation_id UUID
                REFERENCES public.obligations(id)
                ON DELETE RESTRICT,
            trip_id UUID
                REFERENCES public.trips(document_id)
                ON DELETE RESTRICT,
            lot_id UUID
                REFERENCES public.stock_lots(id)
                ON DELETE RESTRICT,
            narration TEXT NOT NULL DEFAULT '',

            UNIQUE (journal_entry_id, line_number),

            CHECK (
                (debit > 0 AND credit = 0)
                OR
                (credit > 0 AND debit = 0)
            )
        );

        CREATE INDEX journal_lines_account_idx
            ON public.journal_lines(chart_account_id);

        CREATE INDEX journal_lines_party_idx
            ON public.journal_lines(party_id);

        CREATE INDEX journal_lines_obligation_idx
            ON public.journal_lines(obligation_id);

        CREATE INDEX journal_lines_trip_idx
            ON public.journal_lines(trip_id);

        CREATE INDEX journal_lines_lot_idx
            ON public.journal_lines(lot_id);

        CREATE TABLE public.manual_journal_vouchers (
            document_id UUID PRIMARY KEY
                REFERENCES public.business_documents(id)
                ON DELETE RESTRICT,
            journal_entry_id UUID NOT NULL UNIQUE
                REFERENCES public.journal_entries(id)
                ON DELETE RESTRICT,
            description TEXT NOT NULL
                CHECK (btrim(description) <> ''),
            reference TEXT NOT NULL DEFAULT ''
        );

        CREATE FUNCTION public.guard_journal_header()
        RETURNS TRIGGER
        LANGUAGE plpgsql
        AS $guard$
        BEGIN
            IF TG_OP = 'INSERT' THEN
                IF NEW.sealed THEN
                    RAISE EXCEPTION
                        'New journal must start unsealed'
                        USING ERRCODE = '23514';
                END IF;

                RETURN NEW;
            END IF;

            IF TG_OP = 'DELETE' THEN
                RAISE EXCEPTION
                    'Journal deletion is prohibited'
                    USING ERRCODE = '23514';
            END IF;

            IF OLD.sealed
               OR NOT NEW.sealed
               OR (
                   to_jsonb(NEW) - 'sealed'
                   IS DISTINCT FROM
                   to_jsonb(OLD) - 'sealed'
               ) THEN
                RAISE EXCEPTION
                    'Journal header modification prohibited'
                    USING ERRCODE = '23514';
            END IF;

            RETURN NEW;
        END;
        $guard$;

        CREATE TRIGGER journal_header_guard
        BEFORE INSERT OR UPDATE OR DELETE
        ON public.journal_entries
        FOR EACH ROW
        EXECUTE FUNCTION public.guard_journal_header();

        CREATE FUNCTION public.guard_journal_line()
        RETURNS TRIGGER
        LANGUAGE plpgsql
        AS $guard$
        DECLARE
            v_sealed BOOLEAN;
        BEGIN
            IF TG_OP <> 'INSERT' THEN
                RAISE EXCEPTION
                    'Journal lines cannot be edited or deleted'
                    USING ERRCODE = '23514';
            END IF;

            SELECT sealed INTO v_sealed
            FROM public.journal_entries
            WHERE id = NEW.journal_entry_id
            FOR UPDATE;

            IF NOT FOUND THEN
                RAISE EXCEPTION
                    'Journal header missing'
                    USING ERRCODE = '23503';
            END IF;

            IF v_sealed THEN
                RAISE EXCEPTION
                    'Cannot add lines to a sealed journal'
                    USING ERRCODE = '23514';
            END IF;

            RETURN NEW;
        END;
        $guard$;

        CREATE TRIGGER journal_line_guard
        BEFORE INSERT OR UPDATE OR DELETE
        ON public.journal_lines
        FOR EACH ROW
        EXECUTE FUNCTION public.guard_journal_line();

        CREATE FUNCTION public.guard_manual_journal()
        RETURNS TRIGGER
        LANGUAGE plpgsql
        AS $guard$
        DECLARE
            v_sealed BOOLEAN;
            v_kind TEXT;
            v_document UUID;
        BEGIN
            IF TG_OP <> 'INSERT' THEN
                RAISE EXCEPTION
                    'Posted manual voucher is immutable'
                    USING ERRCODE = '23514';
            END IF;

            SELECT j.sealed, j.entry_kind, e.document_id
            INTO v_sealed, v_kind, v_document
            FROM public.journal_entries j
            JOIN public.posting_events e
              ON e.id = j.posting_event_id
            WHERE j.id = NEW.journal_entry_id
            FOR UPDATE OF j;

            IF NOT FOUND THEN
                RAISE EXCEPTION
                    'Manual journal header missing'
                    USING ERRCODE = '23503';
            END IF;

            IF v_sealed
               OR v_kind <> 'MANUAL'
               OR v_document <> NEW.document_id THEN
                RAISE EXCEPTION
                    'Invalid manual journal linkage'
                    USING ERRCODE = '23514';
            END IF;

            RETURN NEW;
        END;
        $guard$;

        CREATE TRIGGER manual_journal_guard
        BEFORE INSERT OR UPDATE OR DELETE
        ON public.manual_journal_vouchers
        FOR EACH ROW
        EXECUTE FUNCTION public.guard_manual_journal();

        CREATE FUNCTION public.validate_journal_balance()
        RETURNS TRIGGER
        LANGUAGE plpgsql
        AS $validate$
        DECLARE
            v_sealed BOOLEAN;
            v_kind TEXT;
            v_count BIGINT;
            v_debit NUMERIC;
            v_credit NUMERIC;
        BEGIN
            SELECT sealed, entry_kind
            INTO STRICT v_sealed, v_kind
            FROM public.journal_entries
            WHERE id = NEW.id;

            SELECT
                COUNT(*),
                COALESCE(SUM(debit), 0),
                COALESCE(SUM(credit), 0)
            INTO v_count, v_debit, v_credit
            FROM public.journal_lines
            WHERE journal_entry_id = NEW.id;

            IF NOT v_sealed
               OR v_count < 2
               OR v_debit <= 0
               OR v_debit <> v_credit THEN
                RAISE EXCEPTION
                    'Invalid journal: sealed %, lines %, debit %, credit %',
                    v_sealed, v_count, v_debit, v_credit
                    USING ERRCODE = '23514';
            END IF;

            IF v_kind = 'MANUAL' THEN

                IF NOT EXISTS (
                    SELECT 1
                    FROM public.manual_journal_vouchers
                    WHERE journal_entry_id = NEW.id
                ) THEN
                    RAISE EXCEPTION
                        'Manual voucher record required'
                        USING ERRCODE = '23514';
                END IF;

                IF EXISTS (
                    SELECT 1
                    FROM public.journal_lines l
                    JOIN public.chart_accounts a
                      ON a.id = l.chart_account_id
                    WHERE l.journal_entry_id = NEW.id
                      AND (
                          NOT a.manual_post_allowed
                          OR NOT a.active
                      )
                ) THEN
                    RAISE EXCEPTION
                        'Manual posting to restricted account'
                        USING ERRCODE = '23514';
                END IF;

            END IF;

            RETURN NULL;
        END;
        $validate$;

        CREATE CONSTRAINT TRIGGER journal_balance_enforcement
        AFTER INSERT OR UPDATE
        ON public.journal_entries
        DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW
        EXECUTE FUNCTION public.validate_journal_balance();
    `);
}

export function down() {
    throw new Error('Destructive rollback is disabled.');
}