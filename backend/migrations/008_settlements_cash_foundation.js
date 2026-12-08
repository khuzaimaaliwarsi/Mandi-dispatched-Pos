export function up(pgm) {
    pgm.sql(`
        CREATE TABLE public.obligations (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            source_document_id UUID NOT NULL
                REFERENCES public.business_documents(id)
                ON DELETE RESTRICT,
            origin_event_id UUID NOT NULL
                REFERENCES public.posting_events(id)
                ON DELETE RESTRICT,
            party_id UUID
                REFERENCES public.parties(id)
                ON DELETE RESTRICT,
            trip_id UUID
                REFERENCES public.trips(document_id)
                ON DELETE RESTRICT,
            direction TEXT NOT NULL
                CHECK (direction IN ('AR','AP')),
            obligation_kind TEXT NOT NULL
                CHECK (btrim(obligation_kind) <> ''),
            original_amount NUMERIC(18,2) NOT NULL
                CHECK (
                    original_amount > 0
                    AND original_amount < 10000000000000000
                ),

            UNIQUE (source_document_id, obligation_kind)
        );

        CREATE INDEX obligations_party_direction_idx
            ON public.obligations(party_id, direction);

        CREATE INDEX obligations_trip_idx
            ON public.obligations(trip_id);

        CREATE INDEX obligations_event_idx
            ON public.obligations(origin_event_id);

        CREATE TABLE public.obligation_credits (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            obligation_id UUID NOT NULL
                REFERENCES public.obligations(id)
                ON DELETE RESTRICT,
            credit_event_id UUID NOT NULL
                REFERENCES public.posting_events(id)
                ON DELETE RESTRICT,
            amount NUMERIC(18,2) NOT NULL
                CHECK (
                    amount > 0
                    AND amount < 10000000000000000
                ),
            reversal_of_credit_id UUID UNIQUE,
            reason TEXT NOT NULL DEFAULT '',

            UNIQUE (id, obligation_id),
            UNIQUE (obligation_id, credit_event_id),

            FOREIGN KEY (
                reversal_of_credit_id, obligation_id
            )
                REFERENCES public.obligation_credits(
                    id, obligation_id
                )
                ON DELETE RESTRICT,

            CHECK (
                reversal_of_credit_id IS NULL
                OR reversal_of_credit_id <> id
            )
        );

        CREATE INDEX obligation_credits_event_idx
            ON public.obligation_credits(credit_event_id);

        CREATE TABLE public.vouchers (
            document_id UUID PRIMARY KEY
                REFERENCES public.business_documents(id)
                ON DELETE RESTRICT,
            kind TEXT NOT NULL CHECK (
                kind IN (
                    'PAYMENT','RECEIPT',
                    'REFUND','REVERSAL'
                )
            ),
            cash_direction TEXT NOT NULL
                CHECK (cash_direction IN ('IN','OUT')),
            party_id UUID
                REFERENCES public.parties(id)
                ON DELETE RESTRICT,
            cash_bank_account_id UUID NOT NULL
                REFERENCES public.cash_bank_accounts(id)
                ON DELETE RESTRICT,
            amount NUMERIC(18,2) NOT NULL
                CHECK (
                    amount > 0
                    AND amount < 10000000000000000
                ),
            allocation_mode TEXT
                CHECK (
                    allocation_mode IN (
                        'SINGLE','OLDEST_FIRST','MANUAL'
                    )
                ),
            scope_trip_id UUID
                REFERENCES public.trips(document_id)
                ON DELETE RESTRICT,
            reference TEXT NOT NULL DEFAULT '',
            narration TEXT NOT NULL DEFAULT '',
            reversal_of_voucher_id UUID UNIQUE
                REFERENCES public.vouchers(document_id)
                ON DELETE RESTRICT,

            CHECK (
                reversal_of_voucher_id IS NULL
                OR reversal_of_voucher_id <> document_id
            ),

            CHECK (
                (
                    kind = 'PAYMENT'
                    AND cash_direction = 'OUT'
                    AND allocation_mode IS NOT NULL
                    AND reversal_of_voucher_id IS NULL
                )
                OR
                (
                    kind = 'RECEIPT'
                    AND cash_direction = 'IN'
                    AND allocation_mode IS NOT NULL
                    AND reversal_of_voucher_id IS NULL
                )
                OR
                (
                    kind = 'REFUND'
                    AND cash_direction = 'OUT'
                    AND allocation_mode IS NULL
                    AND reversal_of_voucher_id IS NULL
                )
                OR
                (
                    kind = 'REVERSAL'
                    AND reversal_of_voucher_id IS NOT NULL
                    AND allocation_mode IS NULL
                    AND btrim(narration) <> ''
                )
            )
        );

        CREATE INDEX vouchers_party_idx
            ON public.vouchers(party_id);

        CREATE INDEX vouchers_cash_bank_idx
            ON public.vouchers(cash_bank_account_id);

        CREATE INDEX vouchers_scope_trip_idx
            ON public.vouchers(scope_trip_id);

        CREATE TABLE public.voucher_allocations (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            voucher_id UUID NOT NULL
                REFERENCES public.vouchers(document_id)
                ON DELETE RESTRICT,
            obligation_id UUID NOT NULL
                REFERENCES public.obligations(id)
                ON DELETE RESTRICT,
            allocation_number INTEGER NOT NULL
                CHECK (allocation_number > 0),
            allocation_kind TEXT NOT NULL
                DEFAULT 'SETTLEMENT'
                CHECK (
                    allocation_kind IN (
                        'SETTLEMENT',
                        'REVERSAL',
                        'SALE_REFUND'
                    )
                ),
            amount NUMERIC(18,2) NOT NULL
                CHECK (
                    amount > 0
                    AND amount < 10000000000000000
                ),
            due_before NUMERIC(18,2) NOT NULL
                CHECK (
                    due_before >= 0
                    AND due_before < 10000000000000000
                ),
            due_after NUMERIC(18,2) NOT NULL
                CHECK (
                    due_after >= 0
                    AND due_after < 10000000000000000
                ),
            reversal_of_allocation_id UUID UNIQUE,
            refunded_receipt_allocation_id UUID,

            UNIQUE (id, obligation_id),
            UNIQUE (voucher_id, allocation_number),

            FOREIGN KEY (
                reversal_of_allocation_id, obligation_id
            )
                REFERENCES public.voucher_allocations(
                    id, obligation_id
                )
                ON DELETE RESTRICT,

            FOREIGN KEY (
                refunded_receipt_allocation_id,
                obligation_id
            )
                REFERENCES public.voucher_allocations(
                    id, obligation_id
                )
                ON DELETE RESTRICT,

            CHECK (
                reversal_of_allocation_id IS NULL
                OR reversal_of_allocation_id <> id
            ),

            CHECK (
                refunded_receipt_allocation_id IS NULL
                OR refunded_receipt_allocation_id <> id
            ),

            CHECK (
                (
                    allocation_kind = 'SETTLEMENT'
                    AND reversal_of_allocation_id IS NULL
                    AND refunded_receipt_allocation_id IS NULL
                    AND amount <= due_before
                    AND due_after = due_before - amount
                )
                OR
                (
                    allocation_kind = 'REVERSAL'
                    AND reversal_of_allocation_id IS NOT NULL
                    AND refunded_receipt_allocation_id IS NULL
                    AND due_after = due_before + amount
                )
                OR
                (
                    allocation_kind = 'SALE_REFUND'
                    AND reversal_of_allocation_id IS NULL
                    AND refunded_receipt_allocation_id IS NOT NULL
                    AND due_after = due_before
                )
            )
        );

        CREATE UNIQUE INDEX voucher_bill_settlement_unique
            ON public.voucher_allocations(
                voucher_id, obligation_id
            )
            WHERE allocation_kind = 'SETTLEMENT';

        CREATE UNIQUE INDEX voucher_refund_source_unique
            ON public.voucher_allocations(
                voucher_id,
                refunded_receipt_allocation_id
            )
            WHERE allocation_kind = 'SALE_REFUND';

        CREATE INDEX voucher_allocations_obligation_idx
            ON public.voucher_allocations(obligation_id);

        CREATE INDEX voucher_allocations_refund_origin_idx
            ON public.voucher_allocations(
                refunded_receipt_allocation_id
            );

        CREATE TABLE public.cash_transfers (
            document_id UUID PRIMARY KEY
                REFERENCES public.business_documents(id)
                ON DELETE RESTRICT,
            from_account_id UUID NOT NULL
                REFERENCES public.cash_bank_accounts(id)
                ON DELETE RESTRICT,
            to_account_id UUID NOT NULL
                REFERENCES public.cash_bank_accounts(id)
                ON DELETE RESTRICT,
            amount NUMERIC(18,2) NOT NULL
                CHECK (
                    amount > 0
                    AND amount < 10000000000000000
                ),
            reference TEXT NOT NULL DEFAULT '',
            narration TEXT NOT NULL DEFAULT '',

            CHECK (from_account_id <> to_account_id)
        );

        CREATE INDEX cash_transfers_from_idx
            ON public.cash_transfers(from_account_id);

        CREATE INDEX cash_transfers_to_idx
            ON public.cash_transfers(to_account_id);

        ALTER TABLE public.sale_voids
            ADD CONSTRAINT sale_voids_refund_voucher_fkey
            FOREIGN KEY (refund_voucher_id)
            REFERENCES public.vouchers(document_id)
            ON DELETE RESTRICT;
    `);
}

export function down() {
    throw new Error('Destructive rollback is disabled.');
}