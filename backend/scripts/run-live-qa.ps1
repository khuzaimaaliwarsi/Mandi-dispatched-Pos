<#
.SYNOPSIS
  Isolated live QA runner: verifies mandi_dispatch_erp_test identity, runs backend tests,
  starts backend on dedicated QA port 4100, polls /api/v1/ready, and runs Playwright E2E.
#>
param(
    [switch]$SmokeOnly
)

$ErrorActionPreference = 'Stop'

$psqlPath = 'C:\Program Files\PostgreSQL\18\pgAdmin 4\runtime\psql.exe'
if (-not (Test-Path $psqlPath)) {
    $cmd = Get-Command psql -ErrorAction SilentlyContinue
    if ($cmd) { $psqlPath = $cmd.Source } else { throw "psql.exe not found." }
}

$securePwd = Read-Host -Prompt "Enter PostgreSQL password for 'mandi_dispatch_test_app'" -AsSecureString
$bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePwd)
try {
    $plainPwd = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
} finally {
    [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
}

$encodedPwd = [System.Uri]::EscapeDataString($plainPwd)
$testDbUrl = "postgresql://mandi_dispatch_test_app:${encodedPwd}@127.0.0.1:5432/mandi_dispatch_erp_test"

$prevNodeEnv = $env:NODE_ENV
$prevTestDb = $env:TEST_DATABASE_URL
$prevDb = $env:DATABASE_URL
$prevPort = $env:PORT
$prevCors = $env:CORS_ORIGIN

$prevViteTarget = $env:VITE_API_TARGET
$prevPwBase = $env:PLAYWRIGHT_BASE_URL
$prevQaUser = $env:QA_ADMIN_USER
$prevQaPass = $env:QA_ADMIN_PASS

$env:NODE_ENV = 'test'
$env:TEST_DATABASE_URL = $testDbUrl
$env:DATABASE_URL = $testDbUrl
$env:PORT = '4100'
$env:CORS_ORIGIN = 'http://127.0.0.1:5174,http://localhost:5174'
$env:VITE_API_TARGET = 'http://127.0.0.1:4100'
$env:PLAYWRIGHT_BASE_URL = 'http://127.0.0.1:5174'

$backendProc = $null
try {
    Write-Host "1. Verifying isolated test database & role identity..." -ForegroundColor Cyan
    $idOut = & $psqlPath $testDbUrl -t -A -v ON_ERROR_STOP=1 -c "SELECT current_database() || '|' || current_user;"
    if ($LASTEXITCODE -ne 0 -or $idOut.Trim() -ne 'mandi_dispatch_erp_test|mandi_dispatch_test_app') {
        throw "Identity check failed: got '$idOut'"
    }

    Write-Host "2. Provisioning test-only E2E admin in mandi_dispatch_erp_test..." -ForegroundColor Cyan
    $qaPass = [System.Guid]::NewGuid().ToString('N') + 'Aa#1'
    $env:QA_ADMIN_USER = 'qa_e2e_admin'
    $env:QA_ADMIN_PASS = $qaPass
    Push-Location (Join-Path $PSScriptRoot '..')
    try {
        @'
import pg from 'pg';
import argon2 from 'argon2';
const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
try {
  const db = await pool.query('SELECT current_database() AS db, current_user AS role');
  if (db.rows[0].db !== 'mandi_dispatch_erp_test') throw new Error('Refusing non-test DB');
  const hash = await argon2.hash(process.env.QA_ADMIN_PASS, { type: argon2.argon2id, memoryCost: 65536, timeCost: 3, parallelism: 1 });
  const existing = await pool.query('SELECT id FROM public.users LIMIT 1');
  if (existing.rows.length === 0) {
    await pool.query('INSERT INTO public.users (username, display_name, password_hash) VALUES ($1, $2, $3)', [process.env.QA_ADMIN_USER, 'QA E2E Admin', hash]);
  } else {
    await pool.query('UPDATE public.users SET username = $1, password_hash = $2, active = TRUE WHERE id = $3', [process.env.QA_ADMIN_USER, hash, existing.rows[0].id]);
  }
} finally {
  await pool.end();
}
'@ | & node --input-type=module -
        if ($LASTEXITCODE -ne 0) { throw "Failed to provision QA admin." }

        Write-Host "3. Running backend unit + live PostgreSQL integration tests..." -ForegroundColor Cyan
        $testLines = & npm test 2>&1
        $testExit = $LASTEXITCODE
        $testLines | ForEach-Object { Write-Host $_ }
        if ($testExit -ne 0) { throw "Backend tests failed. See test output above." }
        if (($testLines | Out-String) -notmatch "RECOVERY_READ_MODELS_VERIFIED") { throw "Read-model PostgreSQL regression was not executed." }
        if (($testLines | Out-String) -match 'skipped [1-9]') { throw "Mandatory live integration test was skipped." }
    } finally {
        Pop-Location
    }

    Write-Host "3. Starting QA backend on dedicated port 4100..." -ForegroundColor Cyan
    $backendDir = Resolve-Path (Join-Path $PSScriptRoot '..')
    $backendProc = Start-Process -FilePath "node" -ArgumentList "src/server.js" -WorkingDirectory $backendDir -PassThru -NoNewWindow

    $ready = $false
    for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Milliseconds 500
        try {
            $resp = Invoke-RestMethod -Uri "http://127.0.0.1:4100/api/v1/ready" -TimeoutSec 2
            if ($resp.status -eq 'ready' -and $resp.database.database -eq 'mandi_dispatch_erp_test') {
                $ready = $true
                break
            }
        } catch {
            # retry until ready
        }
    }
    if (-not $ready) { throw "QA backend failed readiness check on port 4100." }

    Write-Host "4. Running Playwright browser E2E suite..." -ForegroundColor Cyan
    Push-Location (Join-Path $PSScriptRoot '..\..\frontend')
    try {
        Remove-Item '.\test-results\.auth-state.json' -ErrorAction SilentlyContinue
        if ($SmokeOnly) {
            & npx playwright test e2e/smoke.spec.js
        } else {
            & npm run test:e2e
        }
        if ($LASTEXITCODE -ne 0) { throw "Playwright E2E tests failed." }
    } finally {
        Pop-Location
    }

    Write-Host "SUCCESS: Live PostgreSQL and Playwright E2E suite passed." -ForegroundColor Green
} finally {
    if ($backendProc -and -not $backendProc.HasExited) {
        Stop-Process -Id $backendProc.Id -Force -ErrorAction SilentlyContinue
    }
    $env:NODE_ENV = $prevNodeEnv
    Remove-Item (Join-Path $PSScriptRoot '..\..\frontend\test-results\.auth-state.json') -ErrorAction SilentlyContinue
    $env:TEST_DATABASE_URL = $prevTestDb
    $env:DATABASE_URL = $prevDb
    $env:PORT = $prevPort
    $env:CORS_ORIGIN = $prevCors
    $env:VITE_API_TARGET = $prevViteTarget
    $env:PLAYWRIGHT_BASE_URL = $prevPwBase
    $env:QA_ADMIN_USER = $prevQaUser
    $env:QA_ADMIN_PASS = $prevQaPass
    $qaPass = $null
    $plainPwd = $null
    $testDbUrl = $null
}
