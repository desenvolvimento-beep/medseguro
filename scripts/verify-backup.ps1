param(
  [Parameter(Mandatory = $true)]
  [string]$BackupPath
)

$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$resolvedBackup = (Resolve-Path -LiteralPath $BackupPath).Path
$database = "medseguro_restore_$PID"
$containerPath = "/tmp/medseguro-restore-$PID.dump"

Push-Location $projectRoot
try {
  docker compose cp $resolvedBackup "postgres:$containerPath"
  if ($LASTEXITCODE -ne 0) { throw 'Falha ao copiar o backup para o contêiner.' }
  docker compose exec -T postgres createdb -U medseguro $database
  if ($LASTEXITCODE -ne 0) { throw 'Falha ao criar o banco temporário de restauração.' }
  docker compose exec -T postgres pg_restore -U medseguro -d $database --exit-on-error $containerPath
  if ($LASTEXITCODE -ne 0) { throw 'Falha ao restaurar o backup.' }
  $tables = docker compose exec -T postgres psql -U medseguro -d $database -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('users','medical_records','audit_events');"
  if ($LASTEXITCODE -ne 0 -or $tables.Trim() -ne '3') {
    throw "Restauração incompleta: $tables tabelas essenciais encontradas."
  }
  Write-Output 'Backup restaurado e validado: 3 tabelas essenciais encontradas.'
} finally {
  docker compose exec -T postgres dropdb -U medseguro --if-exists $database | Out-Null
  docker compose exec -T postgres rm -f $containerPath | Out-Null
  Pop-Location
}
