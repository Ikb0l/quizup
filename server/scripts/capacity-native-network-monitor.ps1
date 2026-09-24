param(
  [switch] $Run,
  [ValidateRange(30, 3600)] [int] $MaxRuntimeSeconds = 1800,
  [ValidateRange(1, 65535)] [int] $ServerPort = 18450,
  [ValidateRange(1, 2147483647)] [int] $NativePid = 9712,
  [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$')] [string] $OutputPrefix
)

$ErrorActionPreference = 'Stop'
$repository = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$outputDirectory = (Resolve-Path (Join-Path $repository 'logs\capacity')).Path
if (-not $OutputPrefix) { $OutputPrefix = 'native-network-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + $PID }
$samplePath = Join-Path $outputDirectory "$OutputPrefix.ndjson"
$configPath = Join-Path $outputDirectory "$OutputPrefix.network-config.json"
$reportPath = Join-Path $outputDirectory "$OutputPrefix.report.json"
$stopPath = Join-Path $outputDirectory "$OutputPrefix.stop"
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

if (-not $Run) {
  Write-Output 'Prepared only; pass -Run to sample Windows TCP state once per second.'
  Write-Output "NDJSON: $samplePath"
  Write-Output "Stop request: $stopPath"
  exit 0
}
foreach ($path in @($samplePath, $configPath, $reportPath, $stopPath)) {
  if (Test-Path $path) { throw "Output prefix already exists: $path" }
}

$native = Get-CimInstance Win32_Process -Filter "ProcessId=$NativePid"
if (-not $native -or -not $native.ExecutablePath.EndsWith('nakama.exe', [StringComparison]::OrdinalIgnoreCase)) {
  throw "PID $NativePid is not the expected native Nakama process"
}

$dynamicRaw = (& netsh.exe int ipv4 show dynamicport tcp) -join "`n"
if ($LASTEXITCODE -ne 0) { throw 'Could not read Windows dynamic TCP port range' }
$excludedRaw = (& netsh.exe int ipv4 show excludedportrange protocol=tcp) -join "`n"
if ($LASTEXITCODE -ne 0) { throw 'Could not read Windows excluded TCP port ranges' }
if ($dynamicRaw -notmatch '(?m)^Start Port\s*:\s*(\d+)\s*$') { throw 'Could not parse dynamic TCP start port' }
$rangeStart = [int]$Matches[1]
if ($dynamicRaw -notmatch '(?m)^Number of Ports\s*:\s*(\d+)\s*$') { throw 'Could not parse dynamic TCP port count' }
$rangeCount = [int]$Matches[1]
$rangeEnd = $rangeStart + $rangeCount - 1
$excludedPorts = New-Object 'System.Collections.Generic.HashSet[int]'
$excludedRanges = @()
foreach ($line in ($excludedRaw -split "`n")) {
  if ($line -notmatch '^\s*(\d+)\s+(\d+)\s*(\*)?\s*$') { continue }
  $first = [int]$Matches[1]
  $last = [int]$Matches[2]
  $excludedRanges += @{ start = $first; end = $last; administered = [bool]$Matches[3] }
  for ($port = [Math]::Max($first, $rangeStart); $port -le [Math]::Min($last, $rangeEnd); $port++) {
    [void]$excludedPorts.Add($port)
  }
}
$usablePortCount = $rangeCount - $excludedPorts.Count
$networkConfig = [ordered]@{
  capturedAtUtc = [DateTimeOffset]::UtcNow.ToString('o')
  nativePid = $NativePid
  serverPort = $ServerPort
  dynamicRange = @{ start = $rangeStart; end = $rangeEnd; count = $rangeCount }
  excludedRanges = $excludedRanges
  excludedDynamicPortCount = $excludedPorts.Count
  usableDynamicPortCount = $usablePortCount
  netshDynamicOutput = $dynamicRaw
  netshExcludedOutput = $excludedRaw
}
[IO.File]::WriteAllText($configPath, ($networkConfig | ConvertTo-Json -Depth 5), $utf8NoBom)

$startedAt = [DateTimeOffset]::UtcNow
$clock = [Diagnostics.Stopwatch]::StartNew()
$sampleCount = 0
$status = 'running'
$stopReason = $null
$errorMessage = $null

try {
  while ($true) {
    if (Test-Path $stopPath) { $status = 'stopped'; $stopReason = 'requested_stop'; break }
    if ($clock.Elapsed.TotalSeconds -ge $MaxRuntimeSeconds) {
      $status = 'stopped'; $stopReason = 'max_runtime_reached'; break
    }
    $iteration = [Diagnostics.Stopwatch]::StartNew()
    $allStates = @{}
    $dynamicLocalStates = @{}
    $toServerStates = @{}
    $fromServerStates = @{}
    $allDynamicPorts = New-Object 'System.Collections.Generic.HashSet[int]'
    $serverClientPorts = New-Object 'System.Collections.Generic.HashSet[int]'
    $rows = 0
    $serverPidRows = 0

    foreach ($line in (& netstat.exe -ano -p tcp)) {
      if ($line -notmatch '^\s*TCP\s+(\S+)\s+(\S+)\s+(\S+)\s+(\d+)\s*$') { continue }
      $localEndpoint = $Matches[1]
      $remoteEndpoint = $Matches[2]
      $state = $Matches[3]
      $rowPid = [int]$Matches[4]
      $localPort = [int]$localEndpoint.Substring($localEndpoint.LastIndexOf(':') + 1)
      $remotePort = [int]$remoteEndpoint.Substring($remoteEndpoint.LastIndexOf(':') + 1)
      $rows++
      if (-not $allStates.ContainsKey($state)) { $allStates[$state] = 0 }
      $allStates[$state]++

      if ($localPort -ge $rangeStart -and $localPort -le $rangeEnd) {
        [void]$allDynamicPorts.Add($localPort)
        if (-not $dynamicLocalStates.ContainsKey($state)) { $dynamicLocalStates[$state] = 0 }
        $dynamicLocalStates[$state]++
      }
      if ($remotePort -eq $ServerPort) {
        if (-not $toServerStates.ContainsKey($state)) { $toServerStates[$state] = 0 }
        $toServerStates[$state]++
        if ($localPort -ge $rangeStart -and $localPort -le $rangeEnd) {
          [void]$serverClientPorts.Add($localPort)
        }
      }
      if ($localPort -eq $ServerPort -and $rowPid -eq $NativePid) {
        if (-not $fromServerStates.ContainsKey($state)) { $fromServerStates[$state] = 0 }
        $fromServerStates[$state]++
        $serverPidRows++
      }
    }

    $usedUsable = 0
    foreach ($port in $allDynamicPorts) { if (-not $excludedPorts.Contains($port)) { $usedUsable++ } }
    $os = Get-CimInstance Win32_OperatingSystem
    $sample = [ordered]@{
      timeUtc = [DateTimeOffset]::UtcNow.ToString('o')
      elapsedSeconds = [Math]::Round($clock.Elapsed.TotalSeconds, 3)
      sampleDurationMs = $iteration.ElapsedMilliseconds
      nativePid = $NativePid
      freePhysicalBytes = [int64]$os.FreePhysicalMemory * 1KB
      tcpRows = $rows
      tcpStateCounts = $allStates
      dynamicLocalStateCounts = $dynamicLocalStates
      toServerPortStateCounts = $toServerStates
      fromOwnedServerPortStateCounts = $fromServerStates
      ownedServerPortRows = $serverPidRows
      distinctDynamicLocalPorts = $allDynamicPorts.Count
      distinctDynamicLocalPortsToServer = $serverClientPorts.Count
      usableDynamicPorts = $usablePortCount
      estimatedAvailableDynamicPorts = [Math]::Max(0, $usablePortCount - $usedUsable)
    }
    [IO.File]::AppendAllText($samplePath, (($sample | ConvertTo-Json -Compress -Depth 5) + "`n"), $utf8NoBom)
    $sampleCount++
    $remainingMs = 1000 - $iteration.ElapsedMilliseconds
    if ($remainingMs -gt 0) { Start-Sleep -Milliseconds $remainingMs }
  }
} catch {
  $status = 'failed'
  $stopReason = 'sample_error'
  $errorMessage = $_.Exception.Message
} finally {
  $report = [ordered]@{
    status = $status
    stopReason = $stopReason
    error = $errorMessage
    nativePid = $NativePid
    startedAtUtc = $startedAt.ToString('o')
    endedAtUtc = [DateTimeOffset]::UtcNow.ToString('o')
    elapsedSeconds = [Math]::Round($clock.Elapsed.TotalSeconds, 3)
    sampleCount = $sampleCount
    paths = @{ samples = $samplePath; networkConfig = $configPath; report = $reportPath; stopRequest = $stopPath }
  }
  [IO.File]::WriteAllText($reportPath, ($report | ConvertTo-Json -Depth 5), $utf8NoBom)
  Write-Output "Network monitor $status ($stopReason), $sampleCount samples: $reportPath"
}
if ($status -eq 'failed') { exit 1 }
