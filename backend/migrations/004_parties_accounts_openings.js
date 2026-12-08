export function up(pgm) {
    pgm.sql(`
        CREATE TABLE public.parties (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            name TEXT NOT NULL CHECK (btrim(name) <> ''),
            business TEXT NOT NULL DEFAULT '',
            phone TEXT NOT NULL DEFAULT '',
            address TEXT NOT NULL DEFAULT '',
            ledger_role TEXT NOT NULL CHECK (
                ledger_role IN (
                    'Supplier',
                    'Broker',
                    'Labour',
                    'Selector',
                    'Transporter',
                    'Direct Vendor',
                    'Other',
                    'Receiver',
                    'Bardana Vendor',
                    'Bardana Customer'
                )
            ),
            active BOOLEAN NOT NULL DEFAULT TRUE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );

        CREATE UNIQUE INDEX parties_identity_unique
            ON public.parties (
                ledger_role,
                lower(btrim(name)),
                btrim(phone)
            );

        CREATE INDEX parties_role_active_idx
            ON public.parties(ledger_role, active);

        CREATE TABLE public.party_bank_accounts (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            party_id UUID NOT NULL
                REFERENCES public.parties(id)
                ON DELETE RESTRICT,
            bank_name TEXT NOT NULL
                CHECK (btrim(bank_name) <> ''),
            branch_name TEXT NOT NULL DEFAULT '',
            account_title TEXT NOT NULL DEFAULT '',
            account_number TEXT NOT NULL DEFAULT '',
            iban TEXT NOT NULL DEFAULT '',
            active BOOLEAN NOT NULL DEFAULT TRUE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );

        CREATE INDEX party_bank_accounts_party_idx
            ON public.party_bank_accounts(party_id);

        CREATE TABLE public.chart_accounts (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            code TEXT NOT NULL UNIQUE
                CHECK (btrim(code) <> ''),
            system_key TEXT UNIQUE,
            name TEXT NOT NULL CHECK (btrim(name) <> ''),
            account_type TEXT NOT NULL,
            account_group TEXT NOT NULL,
            parent_id UUID
                REFERENCES public.chart_accounts(id)
                ON DELETE RESTRICT,
            system BOOLEAN NOT NULL DEFAULT FALSE,
            manual_post_allowed BOOLEAN NOT NULL DEFAULT TRUE,
            active BOOLEAN NOT NULL DEFAULT TRUE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

            CHECK (parent_id IS NULL OR parent_id <> id),
            CHECK (NOT system OR active),
            CHECK (system_key IS NULL OR system),

            CHECK (
                (account_type = 'Asset' AND account_group IN (
                    'Current Assets',
                    'Fixed Assets',
                    'Other Assets',
                    'Cash & Bank'
                ))
                OR
                (account_type = 'Liability' AND account_group IN (
                    'Current Liabilities',
                    'Long-Term Liabilities'
                ))
                OR
                (account_type = 'Income' AND account_group IN (
                    'Operating Revenue',
                    'Non-Operating Income'
                ))
                OR
                (account_type = 'Equity'
                    AND account_group = 'Equity')
                OR
                (account_type = 'Expense' AND account_group IN (
                    'Direct Costs',
                    'Operating Expenses',
                    'Finance & Other Expenses'
                ))
            ),

            CHECK (
                system_key IS NULL
                OR system_key NOT IN (
                    'WIP','STOCK','SITE','AR','AP',
                    'DEFER','TRREV','INVREV','TRCOGS','INVCOGS'
                )
                OR manual_post_allowed = FALSE
            )
        );

        CREATE UNIQUE INDEX chart_accounts_name_unique
            ON public.chart_accounts(lower(btrim(name)));

        CREATE INDEX chart_accounts_parent_idx
            ON public.chart_accounts(parent_id);

        CREATE INDEX chart_accounts_classification_idx
            ON public.chart_accounts(account_type, account_group);

        CREATE TABLE public.cash_bank_accounts (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            chart_account_id UUID NOT NULL UNIQUE
                REFERENCES public.chart_accounts(id)
                ON DELETE RESTRICT,
            kind TEXT NOT NULL
                CHECK (kind IN ('CASH','BANK')),
            name TEXT NOT NULL CHECK (btrim(name) <> ''),
            bank_or_location TEXT NOT NULL DEFAULT '',
            account_number TEXT NOT NULL DEFAULT '',
            opening_date DATE NOT NULL,
            active BOOLEAN NOT NULL DEFAULT TRUE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );

        CREATE UNIQUE INDEX cash_bank_identity_unique
            ON public.cash_bank_accounts(
                kind, lower(btrim(name))
            );

        CREATE TABLE public.opening_balances (
            document_id UUID PRIMARY KEY
                REFERENCES public.business_documents(id)
                ON DELETE RESTRICT,
            opening_kind TEXT NOT NULL CHECK (
                opening_kind IN (
                    'PARTY_AR','PARTY_AP',
                    'CASH_BANK','OTHER_GL'
                )
            ),
            party_id UUID
                REFERENCES public.parties(id)
                ON DELETE RESTRICT,
            cash_bank_account_id UUID
                REFERENCES public.cash_bank_accounts(id)
                ON DELETE RESTRICT,
            chart_account_id UUID
                REFERENCES public.chart_accounts(id)
                ON DELETE RESTRICT,
            amount NUMERIC(18,2) NOT NULL CHECK (
                amount >= 0
                AND amount < 10000000000000000
            ),
            side TEXT NOT NULL
                CHECK (side IN ('DEBIT','CREDIT')),
            reference TEXT NOT NULL DEFAULT '',

            CHECK (
                (
                    opening_kind = 'PARTY_AR'
                    AND party_id IS NOT NULL
                    AND cash_bank_account_id IS NULL
                    AND chart_account_id IS NULL
                    AND side = 'DEBIT'
                    AND amount > 0
                )
                OR
                (
                    opening_kind = 'PARTY_AP'
                    AND party_id IS NOT NULL
                    AND cash_bank_account_id IS NULL
                    AND chart_account_id IS NULL
                    AND side = 'CREDIT'
                    AND amount > 0
                )
                OR
                (
                    opening_kind = 'CASH_BANK'
                    AND party_id IS NULL
                    AND cash_bank_account_id IS NOT NULL
                    AND chart_account_id IS NULL
                    AND side = 'DEBIT'
                )
                OR
                (
                    opening_kind = 'OTHER_GL'
                    AND party_id IS NULL
                    AND cash_bank_account_id IS NULL
                    AND chart_account_id IS NOT NULL
                    AND amount > 0
                )
            )
        );

        CREATE UNIQUE INDEX opening_party_side_unique
            ON public.opening_balances(party_id, opening_kind)
            WHERE party_id IS NOT NULL;

        CREATE UNIQUE INDEX opening_cash_bank_unique
            ON public.opening_balances(cash_bank_account_id)
            WHERE cash_bank_account_id IS NOT NULL;

        CREATE INDEX opening_chart_account_idx
            ON public.opening_balances(chart_account_id);

        INSERT INTO public.chart_accounts (
            code, system_key, name,
            account_type, account_group,
            system, manual_post_allowed
        )
        VALUES
        ('1-001','WIP','Trip work in progress',
         'Asset','Current Assets',TRUE,FALSE),

        ('1-002','STOCK','Inventory — warehouse',
         'Asset','Current Assets',TRUE,FALSE),

        ('1-003','SITE','Inventory — issued to site',
         'Asset','Current Assets',TRUE,FALSE),

        ('1-004','AR','Party receivables',
         'Asset','Current Assets',TRUE,FALSE),

        ('2-001','AP','Party payables',
         'Liability','Current Liabilities',TRUE,FALSE),

        ('2-002','DEFER','Saafi Bikri pending trip closing',
         'Liability','Current Liabilities',TRUE,FALSE),

        ('3-001','TRREV','Saafi Bikri revenue',
         'Income','Operating Revenue',TRUE,FALSE),

        ('3-002','INVREV','Inventory sales revenue',
         'Income','Operating Revenue',TRUE,FALSE),

        ('4-001','EQ','Opening equity / capital',
         'Equity','Equity',TRUE,TRUE),

        ('4-002','OWNCAP','Owner contributed capital',
         'Equity','Equity',TRUE,TRUE),

        ('4-003','DRAW','Owner drawings',
         'Equity','Equity',TRUE,TRUE),

        ('5-001','TRCOGS','Trip cost of sales',
         'Expense','Direct Costs',TRUE,FALSE),

        ('5-002','INVCOGS','Inventory cost of goods sold',
         'Expense','Direct Costs',TRUE,FALSE),

        ('5-003','OPEX','Business operating expenses',
         'Expense','Operating Expenses',TRUE,TRUE),

        ('5-004','ADJ','Stock reconciliation loss / gain',
         'Expense','Operating Expenses',TRUE,TRUE);
    `);
}

export function down() {
    throw new Error('Destructive rollback is disabled.');
}