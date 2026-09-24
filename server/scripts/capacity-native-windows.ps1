param(
  [switch] $Run,
  [ValidateRange(30, 86400)] [int] $MaxRuntimeSeconds = 1800,
  [ValidateRange(10, 500)] [int] $GoGcPercent = 100,
  [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$')] [string] $OutputPrefix
)

$ErrorActionPreference = 'Stop'
$repository = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$artifactDirectory = (Resolve-Path (Join-Path $repository 'logs\capacity\native-runtime')).Path
$executable = (Resolve-Path (Join-Path $artifactDirectory 'nakama.exe')).Path
$config = (Resolve-Path (Join-Path $repository 'server\local.yml')).Path
$modules = (Resolve-Path (Join-Path $repository 'server\build')).Path
$preflight = (Resolve-Path (Join-Path $PSScriptRoot 'capacity-native-preflight.cjs')).Path
$dataDirectory = Join-Path $artifactDirectory 'data'

if (-not $OutputPrefix) {
  $OutputPrefix = 'native-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + $PID
}
$samplePath = Join-Path $artifactDirectory "$OutputPrefix.ram.ndjson"
$reportPath = Join-Path $artifactDirectory "$OutputPrefix.report.json"
$stdoutPath = Join-Path $artifactDirectory "$OutputPrefix.stdout.log"
$stderrPath = Join-Path $artifactDirectory "$OutputPrefix.stderr.log"
$stopPath = Join-Path $artifactDirectory "$OutputPrefix.stop"

if (-not $Run) {
  Write-Output 'Prepared only; pass -Run to start the isolated native capacity node.'
  Write-Output "HTTP 127.0.0.1:18450; metrics 127.0.0.1:19110; console 127.0.0.1:18451; maximum $MaxRuntimeSeconds seconds."
  Write-Output "Report: $reportPath"
  Write-Output "To request an orderly stop during a run, create: $stopPath"
  exit 0
}

foreach ($path in @($samplePath, $reportPath, $stdoutPath, $stderrPath, $stopPath)) {
  if (Test-Path $path) { throw "Output prefix already exists: $path" }
}

$node = Join-Path ${env:ProgramFiles} 'nodejs\node.exe'
if (-not (Test-Path $node)) { throw "Windows Node.js not found at $node" }
& $node $preflight
if ($LASTEXITCODE -ne 0) { throw 'Capacity database preflight failed; native Nakama was not started.' }

New-Item -ItemType Directory -Path $dataDirectory -Force | Out-Null
$env:GOMEMLIMIT = '9GiB'
$env:GOGC = [string]$GoGcPercent
$env:GOMAXPROCS = '10'
$env:NAKAMA_TELEMETRY = '0'
$arguments = @(
  '--name=bk-native-cap',
  "--config=`"$config`"",
  '--database.address=postgres:loadtest-local@127.0.0.1:55439/nakama',
  '--database.max_open_conns=100',
  '--database.max_idle_conns=30',
  "--data_dir=`"$dataDirectory`"",
  '--socket.address=127.0.0.1',
  '--socket.port=18450',
  '--socket.server_key=loadtest-key',
  '--socket.max_message_size_bytes=65536',
  '--socket.max_request_size_bytes=524288',
  '--console.address=127.0.0.1',
  '--console.port=18451',
  '--runtime.http_key=loadtest-http',
  "--runtime.path=`"$modules`"",
  '--runtime.js_entrypoint=index-lean-experiment.js',
  '--session.encryption_key=loadtest-session-key',
  '--session.refresh_encryption_key=loadtest-refresh-key',
  '--runtime.env=TELEGRAM_BOT_TOKEN=',
  '--runtime.env=ALLOW_INSECURE_TELEGRAM_AUTH=true',
  '--runtime.env=ADMIN_TELEGRAM_IDS=999000199',
  '--runtime.env=ADMIN_LOGIN_TOKEN=loadtest-admin',
  '--runtime.env=WEB_AUTH_PEPPER=loadtest-pepper',
  '--runtime.env=AI_SECRETS_ENCRYPTION_KEY=loadtest-ai-key',
  '--metrics.prometheus_port=19110',
  '--metrics.reporting_freq_sec=5'
)

$startedAt = [DateTimeOffset]::UtcNow
$ownedPid = $null
$nativeProcess = $null
$stopReason = 'launch_failed'
$status = 'failed'
$failure = $null
$sampleCount = 0
$peakWorkingSetBytes = [int64]0
$minimumFreePhysicalBytes = [int64]::MaxValue

function Get-OwnedProcess {
  if (-not $script:ownedPid) { return $null }
  $candidate = Get-Process -Id $script:ownedPid -ErrorAction SilentlyContinue
  if (-not $candidate) { return $null }
  if (-not $candidate.Path -or -not [string]::Equals($candidate.Path, $script:executable,
      [System.StringComparison]::OrdinalIgnoreCase)) {
    throw "PID $script:ownedPid is no longer the Nakama binary started by this script."
  }
  return $candidate
}

function Stop-OwnedProcess {
  $candidate = Get-OwnedProcess
  if ($candidate) { Stop-Process -Id $script:ownedPid -ErrorAction Stop }
}

try {
  $nativeProcess = Start-Process -FilePath $executable -ArgumentList $arguments -WorkingDirectory $repository `
    -RedirectStandardOutput $stdoutPath -RedirectStandardError $stderrPath -PassThru
  $ownedPid = $nativeProcess.Id
  $stopReason = 'runtime_error'
  Write-Output "Native Nakama started as owned PID $ownedPid. RAM samples: $samplePath"

  while ($true) {
    if (Test-Path $stopPath) {
      $stopReason = 'requested_stop'
      $status = 'stopped'
      break
    }
    if ($nativeProcess.HasExited) {
      $stopReason = 'process_exited'
      $status = if ($nativeProcess.ExitCode -eq 0) { 'completed' } else { 'failed' }
      break
    }
    $owned = Get-OwnedProcess
    if (-not $owned) {
      $stopReason = 'process_exited'
      $status = 'failed'
      break
    }
    $now = [DateTimeOffset]::UtcNow
    $freeBytes = [int64](Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory * 1KB
    $workingSetBytes = [int64]$owned.WorkingSet64
    $privateBytes = [int64]$owned.PrivateMemorySize64
    $cpuSeconds = [math]::Round($owned.TotalProcessorTime.TotalSeconds, 3)
    if ($workingSetBytes -gt $peakWorkingSetBytes) { $peakWorkingSetBytes = $workingSetBytes }
    if ($freeBytes -lt $minimumFreePhysicalBytes) { $minimumFreePhysicalBytes = $freeBytes }
    $sample = [ordered]@{
      timeUtc = $now.ToString('o')
      ownedPid = $ownedPid
      elapsedSeconds = [math]::Round(($now - $startedAt).TotalSeconds, 3)
      freePhysicalBytes = $freeBytes
      workingSetBytes = $workingSetBytes
      privateMemoryBytes = $privateBytes
      cpuSeconds = $cpuSeconds
    }
    ($sample | ConvertTo-Json -Compress) | Add-Content -Path $samplePath -Encoding UTF8
    $sampleCount++

    if ($freeBytes -lt 2GB) { $stopReason = 'free_ram_below_2_gib'; $status = 'guard_stopped'; break }
    if ($workingSetBytes -gt 11GB) { $stopReason = 'working_set_above_11_gib'; $status = 'guard_stopped'; break }
    if (($now - $startedAt).TotalSeconds -ge $MaxRuntimeSeconds) {
      $stopReason = 'max_runtime_reached'; $status = 'time_limit_stopped'; break
    }
    Start-Sleep -Seconds 2
  }
} catch {
  $failure = $_.Exception.Message
  $status = 'failed'
  $stopReason = 'runtime_error'
  Write-Error $failure
} finally {
  try { Stop-OwnedProcess } catch { $failure = "Cleanup: $($_.Exception.Message)"; $status = 'failed' }
  $endedAt = [DateTimeOffset]::UtcNow
  $report = [ordered]@{
    status = $status
    stopReason = $stopReason
    error = $failure
    ownedPid = $ownedPid
    startedAtUtc = $startedAt.ToString('o')
    endedAtUtc = $endedAt.ToString('o')
    runtimeSeconds = [math]::Round(($endedAt - $startedAt).TotalSeconds, 3)
    maxRuntimeSeconds = $MaxRuntimeSeconds
    sampleCount = $sampleCount
    peakWorkingSetBytes = $peakWorkingSetBytes
    minimumFreePhysicalBytes = if ($sampleCount) { $minimumFreePhysicalBytes } else { $null }
    limits = @{ minimumFreePhysicalBytes = 2GB; maximumWorkingSetBytes = 11GB; goMemLimit = '9GiB'; goMaxProcs = 10; goGcPercent = $GoGcPercent }
    paths = @{ samples = $samplePath; stdout = $stdoutPath; stderr = $stderrPath; report = $reportPath; stopRequest = $stopPath }
  }
  ($report | ConvertTo-Json -Depth 5) | Set-Content -Path $reportPath -Encoding UTF8
  Write-Output "Native runtime status $status ($stopReason); report: $reportPath"
}

if ($status -eq 'failed') { exit 1 }
