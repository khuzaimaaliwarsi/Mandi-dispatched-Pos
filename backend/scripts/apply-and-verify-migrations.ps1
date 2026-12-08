<#
.SYNOPSIS
  Secure operator script to apply PostgreSQL migrations (010-013), configure Asia/Karachi timezone,
  and run test-only behavioral verification against mandi_dispatch_erp_test.
#>
param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('mandi_dispatch_erp_test', 'mandi_dispatch_erp')]
    [string]$TargetDatabase,

    [string]$PgHost = 'localhost',
    [int]$PgPort = 5432,
    [string]$AdminUser = 'postgres'
)

$ErrorActionPreference = 'Stop'

$psqlPath = 'C:\Program Files\PostgreSQL\18\pgAdmin 4\runtime\psql.exe'
if (-not (Test-Path $psqlPath)) {
    $cmd = Get-Command psql -ErrorAction SilentlyContinue
    if ($cmd) { $psqlPath = $cmd.Source } else { throw "psql.exe not found at '$psqlPath' or in PATH." }
}

$securePwd = Read-Host -Prompt "Enter PostgreSQL password for '$AdminUser'" -AsSecureString
$bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePwd)
try {
    $plainPwd = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
} finally {
    [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
}

$encodedPwd = [System.Uri]::EscapeDataString($plainPwd)
$connStr = "postgresql://${AdminUser}:${encodedPwd}@${PgHost}:${PgPort}/${TargetDatabase}"
$env:DATABASE_URL = $connStr

try {
    Write-Host "1. Verifying target database identity..." -ForegroundColor Cyan
    $dbCheck = & $psqlPath $connStr -t -A -v ON_ERROR_STOP=1 -c "SELECT current_database();"
    if ($LASTEXITCODE -ne 0 -or $dbCheck.Trim() -ne $TargetDatabase) {
        throw "Connected database '$dbCheck' does not match TargetDatabase '$TargetDatabase'."
    }
    Write-Host "   Connected to $TargetDatabase" -ForegroundColor Green

    Write-Host "2. Configuring project-scoped Asia/Karachi timezone..." -ForegroundColor Cyan
    & $psqlPath $connStr -v ON_ERROR_STOP=1 -c "ALTER DATABASE $TargetDatabase SET TimeZone TO 'Asia/Karachi';"
    if ($TargetDatabase -eq 'mandi_dispatch_erp_test') {
        & $psqlPath $connStr -v ON_ERROR_STOP=1 -c "ALTER ROLE mandi_dispatch_test_app SET TimeZone TO 'Asia/Karachi';"
    } else {
        & $psqlPath $connStr -v ON_ERROR_STOP=1 -c "ALTER ROLE mandi_dispatch_app SET TimeZone TO 'Asia/Karachi';"
    }

    Write-Host "3. Applying pending migrations via node-pg-migrate..." -ForegroundColor Cyan
    Push-Location (Join-Path $PSScriptRoot '..')
    try {
        & npx node-pg-migrate up -m migrations --migrations-table pgmigrations
        if ($LASTEXITCODE -ne 0) { throw "node-pg-migrate failed with exit code $LASTEXITCODE" }
    } finally {
        Pop-Location
    }

    if ($TargetDatabase -eq 'mandi_dispatch_erp_test') {
        Write-Host "4. Running isolated test-only behavioral verification (ROLLBACK)..." -ForegroundColor Cyan
        $verifySql = @"
BEGIN;
DO `$`$
DECLARE
  v_user UUID; v_doc1 UUID; v_doc2 UUID; v_evt1 UUID; v_aud1 UUID; v_prefix_cnt INT;
  v_party UUID; v_coa_cash UUID; v_cb UUID; v_ob UUID; v_vch_doc UUID;
BEGIN
  IF current_database() <> 'mandi_dispatch_erp_test' THEN
    RAISE EXCEPTION 'Refusing behavioral verification on non-test database: %', current_database();
  END IF;

  INSERT INTO public.users (username, display_name, password_hash)
  VALUES ('verify_b16b_admin', 'Verify Admin', 'argon2id_dummy') RETURNING id INTO v_user;
  INSERT INTO public.business_documents (kind, display_code, created_by)
  VALUES ('VERIFY', 'VRF-00001', v_user) RETURNING id INTO v_doc1;
  INSERT INTO public.posting_events (document_id, event_kind, effective_date, actor_user_id, event_key)
  VALUES (v_doc1, 'VERIFY_EVT', '2026-12-05', v_user, 'verify:b16b:1') RETURNING id INTO v_evt1;
  INSERT INTO public.audit_events (actor_user_id, action, target_document_id, target_entity, target_id)
  VALUES (v_user, 'VERIFY_AUDIT', v_doc1, 'business_documents', v_doc1) RETURNING id INTO v_aud1;

  -- Append-only guards on posting_events & audit_events
  BEGIN UPDATE public.posting_events SET event_kind = 'X' WHERE id = v_evt1; RAISE EXCEPTION 'Expected posting_events UPDATE failure'; EXCEPTION WHEN SQLSTATE '23514' THEN NULL; END;
  BEGIN DELETE FROM public.posting_events WHERE id = v_evt1; RAISE EXCEPTION 'Expected posting_events DELETE failure'; EXCEPTION WHEN SQLSTATE '23514' THEN NULL; END;
  -- posting_events TRUNCATE is blocked by referencing FKs (0A000) before trigger fires
  BEGIN TRUNCATE public.posting_events; RAISE EXCEPTION 'Expected posting_events TRUNCATE failure'; EXCEPTION WHEN SQLSTATE '0A000' THEN NULL; WHEN SQLSTATE '23514' THEN NULL; END;

  BEGIN UPDATE public.audit_events SET action = 'X' WHERE id = v_aud1; RAISE EXCEPTION 'Expected audit_events UPDATE failure'; EXCEPTION WHEN SQLSTATE '23514' THEN NULL; END;
  BEGIN DELETE FROM public.audit_events WHERE id = v_aud1; RAISE EXCEPTION 'Expected audit_events DELETE failure'; EXCEPTION WHEN SQLSTATE '23514' THEN NULL; END;
  BEGIN TRUNCATE public.audit_events; RAISE EXCEPTION 'Expected audit_events TRUNCATE trigger failure'; EXCEPTION WHEN SQLSTATE '23514' THEN NULL; END;

  -- Seeded document_sequences check
  SELECT COUNT(*) INTO v_prefix_cnt FROM public.document_sequences;
  IF v_prefix_cnt < 20 THEN RAISE EXCEPTION 'Expected >= 20 seeded document_sequences, got %', v_prefix_cnt; END IF;

  -- Valid obligation + voucher_allocations deferred check (013 fix)
  INSERT INTO public.parties (name, ledger_role) VALUES ('Verify Customer', 'Bardana Customer') RETURNING id INTO v_party;
  INSERT INTO public.chart_accounts (code, name, account_type, account_group, system, manual_post_allowed)
  VALUES ('1-998', 'Verify Cash', 'Asset', 'Cash & Bank', FALSE, TRUE) RETURNING id INTO v_coa_cash;
  INSERT INTO public.cash_bank_accounts (chart_account_id, kind, name, opening_date)
  VALUES (v_coa_cash, 'CASH', 'Verify Till', '2026-12-01') RETURNING id INTO v_cb;

  INSERT INTO public.business_documents (kind, display_code, created_by)
  VALUES ('BINV', 'BINV-99001', v_user) RETURNING id INTO v_doc2;
  INSERT INTO public.obligations (source_document_id, origin_event_id, party_id, direction, obligation_kind, original_amount)
  VALUES (v_doc2, v_evt1, v_party, 'AR', 'POS_SALE', 500.00) RETURNING id INTO v_ob;

  INSERT INTO public.business_documents (kind, display_code, created_by)
  VALUES ('RCT', 'RCT-99001', v_user) RETURNING id INTO v_vch_doc;
  INSERT INTO public.vouchers (document_id, kind, cash_direction, party_id, cash_bank_account_id, amount, allocation_mode)
  VALUES (v_vch_doc, 'RECEIPT', 'IN', v_party, v_cb, 200.00, 'SINGLE');
  INSERT INTO public.voucher_allocations (voucher_id, obligation_id, allocation_number, allocation_kind, amount, due_before, due_after)
  VALUES (v_vch_doc, v_ob, 1, 'SETTLEMENT', 200.00, 500.00, 300.00);

  RAISE NOTICE 'B16B_MIGRATION_VERIFICATION_PASSED';
END `$`$;
ROLLBACK;
"@
        $verifySql | & $psqlPath $connStr -v ON_ERROR_STOP=1
        if ($LASTEXITCODE -ne 0) { throw "Verification SQL failed with exit code $LASTEXITCODE" }
    } else {
        Write-Host "4. Skipping behavioral verification on main database ($TargetDatabase)." -ForegroundColor Yellow
    }

    Write-Host "SUCCESS: Migrations completed on $TargetDatabase." -ForegroundColor Green
} finally {
    Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
    $plainPwd = $null
    $connStr = $null
}
