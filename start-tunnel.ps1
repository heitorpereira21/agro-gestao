# ================================================================================
# TÚNEL PARA WEBHOOK DO WAHA
# Execute: .\start-tunnel.ps1
# ================================================================================

$ErrorActionPreference = "Stop"

$projectDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$envFile = Join-Path $projectDir ".env"
$port = "3001"

if (Test-Path -LiteralPath $envFile) {
    foreach ($line in (Get-Content -LiteralPath $envFile)) {
        if ($line -match '^\s*WHATSAPP_SERVER_PORT\s*=\s*"?([^"#]+)"?\s*$') {
            $port = $Matches[1].Trim()
        }
        elseif ($line -match '^\s*PORT\s*=\s*"?([^"#]+)"?\s*$') {
            $port = $Matches[1].Trim()
        }
    }
}

$cloudflared = Get-Command cloudflared -ErrorAction SilentlyContinue
if (-not $cloudflared) {
    Write-Host "ERRO: cloudflared nao encontrado no PATH." -ForegroundColor Red
    exit 1
}

try {
    $null = Invoke-RestMethod -Uri "http://localhost:$port/api/health" -TimeoutSec 5
} catch {
    Write-Host "ERRO: backend nao responde em http://localhost:$port/api/health." -ForegroundColor Red
    exit 1
}

Write-Host "Iniciando túnel Cloudflare para http://localhost:$port..." -ForegroundColor Cyan
Write-Host "Aguarde a URL pública ser gerada." -ForegroundColor Yellow
& cloudflared tunnel --url "http://localhost:$port"
if ($LASTEXITCODE -ne 0) {
    Write-Host "ERRO: o túnel Cloudflare terminou com falha." -ForegroundColor Red
    exit $LASTEXITCODE
}
