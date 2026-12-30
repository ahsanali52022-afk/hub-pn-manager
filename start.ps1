# Hub PN Manager - local launcher
# Starts the Laravel API (8020) and the Nuxt portal (3045).
#
#   .\start.ps1
#
# First-time setup:
#   cd backend; composer install; copy .env.example .env; php artisan key:generate;
#   php artisan migrate --seed
#   cd ..\frontend; npm install

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$backend = Join-Path $root 'backend'
$frontend = Join-Path $root 'frontend'

Write-Host ''
Write-Host '  Hub PN Manager - Leopards MUX Zone All Sheet' -ForegroundColor Yellow
Write-Host '  --------------------------------------------' -ForegroundColor DarkYellow
Write-Host ''

Push-Location $backend
if (-not (Test-Path '.env')) { Copy-Item '.env.example' '.env' }
if (-not (Test-Path 'database\database.sqlite')) { New-Item -ItemType File -Path 'database\database.sqlite' | Out-Null }
php artisan migrate --seed --force --no-interaction | Out-Null
Pop-Location

$backendCommand = "Set-Location '$backend'; php -S 127.0.0.1:8020 -t public"
$frontendCommand = "Set-Location '$frontend'; npm run dev"

Start-Process powershell -ArgumentList '-NoExit', '-Command', $backendCommand
Start-Process powershell -ArgumentList '-NoExit', '-Command', $frontendCommand

Write-Host '  API:      http://127.0.0.1:8020' -ForegroundColor Cyan
Write-Host '  Portal:   http://localhost:3045' -ForegroundColor Green
Write-Host '  Settings: http://localhost:3045/settings' -ForegroundColor Green
Write-Host ''
Write-Host '  Sign in:  admin@leopards.local / Admin@12345' -ForegroundColor Gray
Write-Host '  (change the password and add the Leopards portal username/password in Settings)'
Write-Host ''
Write-Host '  Keep both PowerShell windows open while using the app.' -ForegroundColor DarkGray
Write-Host ''
