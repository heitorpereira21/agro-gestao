# ==============================================================================
# AGRO REAL GESTAO - Setup WAHA + Backend
# Execute o arquivo inteiro no PowerShell:
#   .\setup-waha.ps1
# Execute a partir da pasta raiz do projeto.
# ==============================================================================

$ErrorActionPreference = "Stop"

function Stop-Setup {
    param([Parameter(Mandatory = $true)][string]$Message)
    Write-Host ""
    Write-Host "ERRO: $Message" -ForegroundColor Red
    exit 1
}

function Get-EnvValue {
    param([string]$Key, [string]$Content)
    foreach ($line in ($Content -split "`r?`n")) {
        if ($line -match ("^\s*" + [regex]::Escape($Key) + "=(.*)$")) {
            return $Matches[1].Trim().Trim('"').Trim("'")
        }
    }
    return ""
}

function Set-EnvVar {
    param([string]$Content, [string]$Key, [string]$Value)
    $lines = [System.Collections.Generic.List[string]]::new()

    if (-not [string]::IsNullOrWhiteSpace($Content)) {
        foreach ($line in ($Content -split "`r?`n")) {
            if ($line -ne "") { $lines.Add($line) }
        }
    }

    $pattern = "^\s*" + [regex]::Escape($Key) + "="
    $found = $false
    for ($i = 0; $i -lt $lines.Count; $i++) {
        if ($lines[$i] -match $pattern) {
            $lines[$i] = "$Key=$Value"
            $found = $true
        }
    }
    if (-not $found) { $lines.Add("$Key=$Value") }

    return ($lines -join "`r`n") + "`r`n"
}

# Resolve a pasta do projeto a partir da localizacao deste arquivo, nao do terminal.
$projectDir = Split-Path -Parent $MyInvocation.MyCommand.Path
if ([string]::IsNullOrWhiteSpace($projectDir)) {
    throw "Nao foi possivel identificar a pasta do projeto."
}
$envFile = [System.IO.Path]::Combine($projectDir, ".env")
$wahaEnvFile = [System.IO.Path]::Combine($projectDir, "waha.env")
$sessionsDir = [System.IO.Path]::Combine($projectDir, "sessions")
$wahaImage = "devlikeapro/waha"

Write-Host "========================================================" -ForegroundColor Cyan
Write-Host " AGRO REAL GESTAO - Setup WAHA + Backend" -ForegroundColor Cyan
Write-Host "========================================================" -ForegroundColor Cyan
Write-Host "Pasta do projeto: $projectDir"
Write-Host ""

# 1. Verificar backend
Write-Host "[1/6] Verificando pre-requisitos..." -ForegroundColor Yellow
try {
    $null = Invoke-RestMethod -Uri "http://localhost:3001/api/health" -TimeoutSec 5
    Write-Host " Backend na porta 3001: OK" -ForegroundColor Green
} catch {
    Stop-Setup "Backend nao responde em http://localhost:3001/api/health. Inicie-o conforme os comandos documentados no projeto e execute novamente."
}

# 2. Verificar Docker
try {
    $dockerVersion = docker --version 2>$null
    if ($LASTEXITCODE -ne 0 -or -not $dockerVersion) {
        Stop-Setup "Docker nao encontrado. Instale o Docker Desktop: https://www.docker.com/products/docker-desktop/"
    }
    $null = docker info 2>$null
    if ($LASTEXITCODE -ne 0) {
        Stop-Setup "Docker esta instalado, mas nao esta rodando. Abra o Docker Desktop e tente novamente."
    }
    Write-Host " Docker: $dockerVersion" -ForegroundColor Green
} catch {
    Stop-Setup "Falha ao verificar Docker. Confirme se o Docker Desktop esta instalado e aberto."
}
Write-Host ""

# 3. Baixar imagem
Write-Host "[2/6] Baixando imagem do WAHA..." -ForegroundColor Yellow
docker pull $wahaImage
if ($LASTEXITCODE -ne 0) { Stop-Setup "Falha ao baixar a imagem do WAHA." }
Write-Host " Imagem baixada." -ForegroundColor Green
Write-Host ""

# 4. Criar ou preservar credenciais WAHA
Write-Host "[3/6] Verificando credenciais do WAHA..." -ForegroundColor Yellow
if (-not (Test-Path $wahaEnvFile)) {
    [System.IO.File]::WriteAllText($wahaEnvFile, "", (New-Object System.Text.UTF8Encoding($false)))
}

$wahaEnvContent = Get-Content -LiteralPath $wahaEnvFile -Raw
if ([string]::IsNullOrWhiteSpace($wahaEnvContent)) {
    Write-Host " waha.env vazio; gerando credenciais persistentes..." -ForegroundColor Yellow
    $initDir = Join-Path ([System.IO.Path]::GetTempPath()) ("waha-init-" + [guid]::NewGuid().ToString("N"))
    New-Item -ItemType Directory -Path $initDir | Out-Null
    try {
        $initOutput = docker run --rm -v "${initDir}:/env" $wahaImage init-waha /env 2>&1
        if ($LASTEXITCODE -ne 0) { Stop-Setup "Falha ao gerar credenciais com init-waha. Consulte os logs do Docker sem compartilhar credenciais." }

        $generatedEnv = Join-Path $initDir ".env"
        if (-not (Test-Path -LiteralPath $generatedEnv)) {
            Stop-Setup "init-waha terminou sem criar o arquivo temporario .env."
        }
        Copy-Item -LiteralPath $generatedEnv -Destination $wahaEnvFile -Force
        $wahaEnvContent = Get-Content -LiteralPath $wahaEnvFile -Raw
    } finally {
        if (Test-Path -LiteralPath $initDir) {
            Remove-Item -LiteralPath $initDir -Recurse -Force
        }
    }
} else {
    Write-Host " waha.env existente sera preservado." -ForegroundColor Green
}
if ([string]::IsNullOrWhiteSpace($wahaEnvContent)) {
    Stop-Setup "O arquivo waha.env permaneceu vazio."
}

$dashboardUser = Get-EnvValue -Key "WAHA_DASHBOARD_USERNAME" -Content $wahaEnvContent
$apiKey = Get-EnvValue -Key "WAHA_API_KEY" -Content $wahaEnvContent
if ([string]::IsNullOrWhiteSpace($apiKey)) {
    Stop-Setup "WAHA_API_KEY nao foi encontrado em waha.env. Confira o arquivo conforme a documentacao da versao do WAHA."
}
if ([string]::IsNullOrWhiteSpace($dashboardUser)) { $dashboardUser = "(consulte waha.env)" }
Write-Host " Credenciais localizadas. Segredos nao serao impressos." -ForegroundColor Green
Write-Host ""

# 5. Atualizar .env preservando as demais variaveis
Write-Host "[4/6] Configurando .env do Agro Real..." -ForegroundColor Yellow
$envContent = ""
if (Test-Path -LiteralPath $envFile) { $envContent = Get-Content -LiteralPath $envFile -Raw }

$envContent = Set-EnvVar -Content $envContent -Key "WHATSAPP_PROVIDER" -Value "waha"
$envContent = Set-EnvVar -Content $envContent -Key "WAHA_BASE_URL" -Value "http://localhost:3000"
$envContent = Set-EnvVar -Content $envContent -Key "WAHA_SESSION_NAME" -Value "agroreal"
$envContent = Set-EnvVar -Content $envContent -Key "WAHA_API_KEY" -Value $apiKey
$envContent = Set-EnvVar -Content $envContent -Key "WAHA_WEBHOOK_CUSTOM_HEADER_NAME" -Value "X-Waha-Secret"
$envContent = Set-EnvVar -Content $envContent -Key "WHATSAPP_REPLY_ENABLED" -Value "false"
$envContent = Set-EnvVar -Content $envContent -Key "ALLOW_ADMIN_SELF_APPROVAL" -Value "false"

$webhookSecret = Get-EnvValue -Key "WAHA_WEBHOOK_SECRET" -Content $envContent
if ([string]::IsNullOrWhiteSpace($webhookSecret) -or $webhookSecret -eq "whsec_meu_teste_local_123") {
    $bytes = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $rng.GetBytes($bytes)
    $rng.Dispose()
    $webhookSecret = [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+','-').Replace('/','_')
    $envContent = Set-EnvVar -Content $envContent -Key "WAHA_WEBHOOK_SECRET" -Value $webhookSecret
}

$webhookPublicUrl = Get-EnvValue -Key "WAHA_WEBHOOK_PUBLIC_URL" -Content $envContent
if ([string]::IsNullOrWhiteSpace($webhookPublicUrl)) {
    $webhookPublicUrl = "http://host.docker.internal:3001/api/webhooks/whatsapp"
    $envContent = Set-EnvVar -Content $envContent -Key "WAHA_WEBHOOK_PUBLIC_URL" -Value $webhookPublicUrl
}

$adminEmails = Get-EnvValue -Key "ADMIN_ALLOWED_EMAILS" -Content $envContent
if ([string]::IsNullOrWhiteSpace($adminEmails)) {
    Write-Host " AVISO: ADMIN_ALLOWED_EMAILS nao esta definido; o backend usara o valor padrao documentado." -ForegroundColor Yellow
}

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($envFile, $envContent, $utf8NoBom)
Write-Host " .env atualizado; outras variaveis foram preservadas." -ForegroundColor Green
Write-Host ""

# 6. Iniciar container
Write-Host "[5/6] Subindo o WAHA na porta 3000..." -ForegroundColor Yellow
if (-not (Test-Path $sessionsDir)) {
    New-Item -ItemType Directory -Path $sessionsDir | Out-Null
}

$existingContainer = docker ps -a --filter "name=^waha$" --format "{{.Names}}"
if ($existingContainer -eq "waha") {
    docker stop waha 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) { Stop-Setup "Falha ao parar o container WAHA existente." }
    docker rm waha 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) { Stop-Setup "Falha ao remover o container WAHA anterior." }
}

docker run -d `
    --name waha `
    --restart unless-stopped `
    --env-file "$wahaEnvFile" `
    -v "${sessionsDir}:/app/.sessions" `
    -p 127.0.0.1:3000:3000 `
    devlikeapro/waha

if ($LASTEXITCODE -ne 0) {
    Stop-Setup "Falha ao iniciar o WAHA. Verifique se a porta 3000 esta livre e se o Docker esta funcionando."
}

Write-Host " Container iniciado; aguardando 15 segundos..." -ForegroundColor Yellow
Start-Sleep -Seconds 15

try {
    $null = Invoke-RestMethod -Uri "http://localhost:3000/api/sessions" -TimeoutSec 10 -Headers @{ "X-Api-Key" = $apiKey }
    Write-Host " WAHA respondeu na porta 3000: OK" -ForegroundColor Green
} catch {
    Stop-Setup "WAHA iniciou, mas a API autenticada /api/sessions nao respondeu. Confira docker logs waha."
}

Write-Host "[6/6] Configurando sessao e webhook do WAHA..." -ForegroundColor Yellow
$wahaHeaders = @{
    "X-Api-Key" = $apiKey
    "Content-Type" = "application/json"
}

try {
    $sessionConfig = @{
        webhooks = @(
            @{
                url = $webhookPublicUrl
                events = @("message", "message.any", "session.status")
                customHeaders = @(
                    @{
                        name = "X-Waha-Secret"
                        value = $webhookSecret
                    }
                )
                retries = @{
                    policy = "constant"
                    delaySeconds = 2
                    attempts = 4
                }
            }
        )
    }

    $sessionExists = $true
    try {
        $null = Invoke-RestMethod -Uri "http://localhost:3000/api/sessions/agroreal" -TimeoutSec 10 -Headers $wahaHeaders
    } catch {
        if ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq 404) {
            $sessionExists = $false
        } else {
            throw
        }
    }

    if ($sessionExists) {
        $sessionUpdateBody = @{ config = $sessionConfig } | ConvertTo-Json -Depth 10
        $null = Invoke-RestMethod -Uri "http://localhost:3000/api/sessions/agroreal" -Method Put -TimeoutSec 15 -Headers $wahaHeaders -Body $sessionUpdateBody
    } else {
        $sessionCreateBody = @{
            name = "agroreal"
            config = $sessionConfig
        } | ConvertTo-Json -Depth 10
        $null = Invoke-RestMethod -Uri "http://localhost:3000/api/sessions" -Method Post -TimeoutSec 15 -Headers $wahaHeaders -Body $sessionCreateBody
    }

    $sessionStatus = Invoke-RestMethod -Uri "http://localhost:3000/api/sessions/agroreal" -TimeoutSec 10 -Headers $wahaHeaders
    $registeredWebhook = @($sessionStatus.config.webhooks) | Where-Object { $_.url -eq $webhookPublicUrl } | Select-Object -First 1
    if (-not $registeredWebhook) {
        Stop-Setup "WAHA nao confirmou o webhook esperado na sessao agroreal."
    }
    $registeredHeader = @($registeredWebhook.customHeaders) | Where-Object { $_.name -eq "X-Waha-Secret" -and $_.value -ceq $webhookSecret } | Select-Object -First 1
    if (-not $registeredHeader) {
        Stop-Setup "WAHA nao confirmou o cabecalho secreto esperado no webhook."
    }
    if ($null -ne $registeredWebhook.hmac) {
        Stop-Setup "WAHA manteve HMAC ativo junto com o cabecalho customizado; remova a configuracao HMAC conflitante."
    }

    if ($sessionStatus.status -eq "STOPPED") {
        $null = Invoke-RestMethod -Uri "http://localhost:3000/api/sessions/agroreal/start" -Method Post -TimeoutSec 30 -Headers $wahaHeaders
        $sessionStatus = Invoke-RestMethod -Uri "http://localhost:3000/api/sessions/agroreal" -TimeoutSec 10 -Headers $wahaHeaders
    }

    Write-Host " Sessao agroreal validada. Status: $($sessionStatus.status)" -ForegroundColor Green
    Write-Host " Webhook autenticado por X-Waha-Secret configurado e validado." -ForegroundColor Green
} catch {
    $statusCode = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 }
    $responseBody = ""
    if ($_.Exception.Response -and $null -ne $_.Exception.Response.GetResponseStream) {
        try {
            $reader = New-Object System.IO.StreamReader($_.Exception.Response.GetResponseStream())
            $responseBody = $reader.ReadToEnd()
        } catch {}
    }
    Stop-Setup "Falha ao criar/configurar/iniciar a sessao agroreal (HTTP $statusCode): $responseBody"
}

Write-Host ""
Write-Host "========================================================" -ForegroundColor Cyan
Write-Host " SETUP FINALIZADO" -ForegroundColor Green
Write-Host "========================================================" -ForegroundColor Cyan
Write-Host "Dashboard: http://localhost:3000/dashboard" -ForegroundColor Cyan
Write-Host "Usuario dashboard: $dashboardUser" -ForegroundColor Cyan
Write-Host "Senha e API Key: consulte waha.env; nao compartilhe esse arquivo." -ForegroundColor Yellow
Write-Host ""
Write-Host "PROXIMOS PASSOS:" -ForegroundColor Cyan
if ($sessionStatus.status -eq "SCAN_QR_CODE") {
    Write-Host " 1. Abra o dashboard e escaneie o QR Code da sessao 'agroreal'." -ForegroundColor Yellow
} else {
    Write-Host " 1. Confirme a conexao da sessao 'agroreal' no dashboard." -ForegroundColor Yellow
}
Write-Host " 2. Para acesso remoto, execute o tunel e atualize WAHA_WEBHOOK_PUBLIC_URL antes de executar novamente." -ForegroundColor Yellow
Write-Host " 3. Teste o recebimento de mensagens antes de usar dados reais." -ForegroundColor Yellow
Write-Host ""
Write-Host "IMPORTANTE: nao exponha dashboard ou webhook publicamente sem HTTPS e autenticacao." -ForegroundColor Yellow
Write-Host "========================================================" -ForegroundColor Cyan
