param(
  [string]$OutputDirectory = (Join-Path (Resolve-Path (Join-Path $PSScriptRoot '..')) 'outputs\backups')
)

$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$resolvedOutput = [System.IO.Path]::GetFullPath($OutputDirectory)
New-Item -ItemType Directory -Path $resolvedOutput -Force | Out-Null

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$fileName = "medseguro-$stamp.dump"
$containerPath = "/tmp/$fileName"
$localPath = Join-Path $resolvedOutput $fileName

Push-Location $projectRoot
try {
  docker compose exec -T postgres pg_dump -U medseguro -d medseguro -Fc -f $containerPath
  if ($LASTEXITCODE -ne 0) { throw 'Falha ao gerar o backup no PostgreSQL.' }
  docker compose cp "postgres:$containerPath" $localPath
  if ($LASTEXITCODE -ne 0) { throw 'Falha ao copiar o backup para o host.' }
  docker compose exec -T postgres rm -f $containerPath
  if ($LASTEXITCODE -ne 0) { throw 'Falha ao remover o arquivo temporário do contêiner.' }
} finally {
  Pop-Location
}

Get-Item -LiteralPath $localPath
