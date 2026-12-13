param(
  [string]$Domain = '',
  [switch]$PrepareOnly
)

$ErrorActionPreference = 'Stop'

$root = $PSScriptRoot
if (-not $root) {
  $root = Split-Path -Parent $MyInvocation.MyCommand.Path
}
$projectRoot = Split-Path -Parent $root
Set-Location $projectRoot

$envOutputFile = '.env.production.ready'

$prepareArgs = @('scripts/prepare-production-env.mjs', '--output', $envOutputFile)
if (-not [string]::IsNullOrWhiteSpace($Domain)) {
  $prepareArgs += @('--domain', $Domain.Trim())
}

Write-Host 'Preparing production environment file...'
node @prepareArgs
if ($LASTEXITCODE -ne 0) {
  throw 'Failed to prepare production environment file.'
}

Write-Host 'Loading generated env vars into current shell for security check...'
Get-Content $envOutputFile | ForEach-Object {
  if ($_ -match '^\s*#' -or [string]::IsNullOrWhiteSpace($_)) {
    return
  }
  if ($_ -match '^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$') {
    $name = $Matches[1]
    $value = $Matches[2]
    Set-Item -Path ("Env:" + $name) -Value $value
  }
}

Write-Host 'Running production env security check...'
powershell -ExecutionPolicy Bypass -File server/scripts/check-env-security.ps1
if ($LASTEXITCODE -ne 0) {
  throw 'Production env security check failed.'
}

if ($PrepareOnly) {
  Write-Host 'PrepareOnly mode enabled. Skipping build and docker deployment.'
  Write-Host "Env file generated: $envOutputFile"
  exit 0
}

Write-Host 'Building Nakama runtime bundle...'
node scripts/verify-runtime-config.mjs server/production.yml
if ($LASTEXITCODE -ne 0) {
  throw 'Production runtime config does not retain empty matches long enough.'
}
$env:BUILD_REVISION = (node server/scripts/runtime-release-id.cjs).Trim()
if ($LASTEXITCODE -ne 0 -or $env:BUILD_REVISION -notmatch '^[0-9a-f]{16}$') {
  throw 'Failed to calculate runtime release ID.'
}
npm run server:build
if ($LASTEXITCODE -ne 0) {
  throw 'Failed to build server runtime bundle.'
}

function Get-PreparedEnvValue([string]$filePath, [string]$name) {
  if (-not (Test-Path $filePath)) { return '' }
  $line = Get-Content $filePath | Where-Object { $_ -match "^\s*$name=" } | Select-Object -First 1
  if (-not $line) { return '' }
  return ($line -replace "^\s*$name=", '').Trim()
}

$tunnelEnabled = (Get-PreparedEnvValue -filePath $envOutputFile -name 'CLOUDFLARE_TUNNEL_ENABLED').ToLowerInvariant() -eq 'true'
$tunnelToken = Get-PreparedEnvValue -filePath $envOutputFile -name 'CLOUDFLARE_TUNNEL_TOKEN'
if ($tunnelEnabled -and [string]::IsNullOrWhiteSpace($tunnelToken)) {
  throw 'CLOUDFLARE_TUNNEL_ENABLED=true but CLOUDFLARE_TUNNEL_TOKEN is empty.'
}

Write-Host 'Starting production docker stack...'
$composeArgs = @('--env-file', $envOutputFile, '-f', 'docker/docker-compose.prod.yml')
if ($tunnelEnabled) {
  Write-Host 'Cloudflare named tunnel profile enabled.'
  $composeArgs += @('--profile', 'tunnel')
}
$env:RUNTIME_BUNDLE_PATH = "../server/releases/$($env:BUILD_REVISION)/build"
$env:RUNTIME_CONFIG_PATH = "../server/releases/$($env:BUILD_REVISION)/production.yml"
$env:VITE_APP_VERSION = $env:BUILD_REVISION
$env:VITE_USE_PROXY = Get-PreparedEnvValue -filePath $envOutputFile -name 'VITE_USE_PROXY'
$env:CLIENT_WEB_PORT = Get-PreparedEnvValue -filePath $envOutputFile -name 'CLIENT_WEB_PORT'
$env:ADMIN_WEB_PORT = Get-PreparedEnvValue -filePath $envOutputFile -name 'ADMIN_WEB_PORT'
if ([string]::IsNullOrWhiteSpace($env:NAKAMA_API_PORT)) { $env:NAKAMA_API_PORT = '7350' }

$runningNakama = docker compose @composeArgs ps -q nakama
if ($LASTEXITCODE -ne 0) { throw 'Failed to inspect existing Nakama service.' }
if (-not [string]::IsNullOrWhiteSpace($runningNakama)) {
  node scripts/verify-runtime-release.mjs idle
  if ($LASTEXITCODE -ne 0) { throw 'Active matches or unknown runtime state prevented deployment.' }
}

$releaseDir = Join-Path 'server/releases' $env:BUILD_REVISION
$releaseBuildDir = Join-Path $releaseDir 'build'
$releaseConfig = Join-Path $releaseDir 'production.yml'
if (Test-Path $releaseDir) {
  $builtHash = (Get-FileHash 'server/build/index.js' -Algorithm SHA256).Hash
  $releaseHash = (Get-FileHash (Join-Path $releaseBuildDir 'index.js') -Algorithm SHA256).Hash
  if ($builtHash -ne $releaseHash) { throw 'Existing release ID has different bundle contents.' }
  $configHash = (Get-FileHash 'server/production.yml' -Algorithm SHA256).Hash
  $releaseConfigHash = (Get-FileHash $releaseConfig -Algorithm SHA256).Hash
  if ($configHash -ne $releaseConfigHash) { throw 'Existing release ID has different runtime config.' }
} else {
  New-Item -ItemType Directory -Force -Path 'server/releases' | Out-Null
  $stagingDir = Join-Path 'server/releases' ('.staging.' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $stagingDir | Out-Null
  $stagingBuildDir = Join-Path $stagingDir 'build'
  New-Item -ItemType Directory -Path $stagingBuildDir | Out-Null
  Copy-Item -Path 'server/build/*' -Destination $stagingBuildDir -Recurse
  Copy-Item -Path 'server/production.yml' -Destination (Join-Path $stagingDir 'production.yml')
  Move-Item -Path $stagingDir -Destination $releaseDir
}

Write-Host 'Starting database and applying release migrations...'
docker compose @composeArgs up -d postgres redis
if ($LASTEXITCODE -ne 0) { throw 'Database startup failed.' }
docker compose @composeArgs run --rm nakama-db-migrate
if ($LASTEXITCODE -ne 0) { throw 'Nakama migration failed.' }
docker compose @composeArgs build app-migrations
if ($LASTEXITCODE -ne 0) { throw 'App migration image build failed.' }
docker compose @composeArgs run --rm --no-deps app-migrations
if ($LASTEXITCODE -ne 0) { throw 'App migration failed.' }

Write-Host "Replacing Nakama with release $($env:BUILD_REVISION)..."
docker compose @composeArgs up -d --no-deps --force-recreate nakama
if ($LASTEXITCODE -ne 0) { throw 'Nakama replacement failed.' }
$mountedConfig = docker compose @composeArgs exec -T nakama cat /nakama/data/production.yml
if ($LASTEXITCODE -ne 0) { throw 'Mounted runtime config could not be read.' }
$mountedConfig | node scripts/verify-runtime-config.mjs -
if ($LASTEXITCODE -ne 0) { throw 'Mounted runtime config failed validation.' }
node scripts/verify-runtime-release.mjs release $env:BUILD_REVISION
if ($LASTEXITCODE -ne 0) { throw 'Runtime release verification failed.' }

docker compose @composeArgs up -d --build --no-deps client admin tournament-cron notification-cron ai-generation-cron progression-cron fair-play-cron prometheus
if ($LASTEXITCODE -ne 0) { throw 'Web app or worker startup failed.' }
Write-Host 'Starting and verifying season maintenance worker...'
docker compose @composeArgs up -d --no-deps --wait --wait-timeout 60 season-cron
if ($LASTEXITCODE -ne 0) { throw 'Season worker health check failed.' }
if ($tunnelEnabled) {
  docker compose @composeArgs up -d --no-deps cloudflared
  if ($LASTEXITCODE -ne 0) { throw 'Cloudflare tunnel startup failed.' }
}
node scripts/verify-runtime-release.mjs release $env:BUILD_REVISION
if ($LASTEXITCODE -ne 0) { throw 'Final runtime release verification failed.' }
node scripts/verify-runtime-release.mjs web
if ($LASTEXITCODE -ne 0) { throw 'Client or admin web health check failed.' }

Write-Host 'Production deployment finished successfully.'
Write-Host "Env file used: $envOutputFile"
