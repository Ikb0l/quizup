param(
  [string]$DbHost = "localhost",
  [int]$DbPort = 5432,
  [string]$DbName = "nakama",
  [string]$DbUser = "postgres",
  [string]$DbPassword = "",
  [string]$MigrationsDir = (Join-Path $PSScriptRoot "..\migrations"),
  [Parameter(ValueFromRemainingArguments = $true)][string[]]$RunnerArguments
)
$names = @('DB_HOST','DB_PORT','DB_NAME','DB_USER','DB_PASSWORD','MIGRATIONS_DIR')
$previous = @{}
foreach ($name in $names) { $previous[$name] = [Environment]::GetEnvironmentVariable($name,'Process') }
try {
  $env:DB_HOST=$DbHost; $env:DB_PORT="$DbPort"; $env:DB_NAME=$DbName; $env:DB_USER=$DbUser
  $env:DB_PASSWORD=if ($DbPassword) { $DbPassword } else { $env:POSTGRES_PASSWORD }
  $env:MIGRATIONS_DIR=(Resolve-Path $MigrationsDir -ErrorAction Stop).Path
  & node (Join-Path $PSScriptRoot 'migrate.cjs') @RunnerArguments
  if ($LASTEXITCODE -ne 0) { throw 'Application migration failed' }
} finally {
  foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name,$previous[$name],'Process') }
}
