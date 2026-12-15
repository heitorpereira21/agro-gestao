# Guia de Execução Local — Desenvolvimento da Integração WhatsApp + IA

Este guia explica como rodar o **Agro Real Gestão** localmente para desenvolver, adaptar e testar a integração de **WhatsApp + Inteligência Artificial** (áudio, texto, provedor de mensageria e revisão administrativa).

---

## 1. Pré-requisitos

- **Node.js `>= 20.x`** e **`npm`** instalados na máquina.
- Acesso a uma conta Google cadastrada em `ADMIN_ALLOWED_EMAILS` (por padrão `hpff999@gmail.com`) para testar a tela de revisão no navegador com autenticação Firebase real.
- `firebase-applet-config.json` já está presente na raiz do repositório.
  - A validação de sessão admin (`firebase-admin/auth`) e a gravação transacional no Firestore (`firestoreRestGateway.ts`) usam o `projectId` e o **ID Token do próprio usuário logado** — **não é necessário configurar chave IAM, Service Account nem conta de faturamento** para rodar localmente.

---

## 2. Instalação e Variáveis de Ambiente

1. Instale as dependências:
   ```bash
   npm install
   ```

2. Crie o arquivo `.env` na raiz a partir do modelo:
   ```bash
   cp .env.example .env
   ```

3. Ajuste as variáveis no `.env` conforme o que você for testar:

   | Variável | Obrigatória para subir? | Descrição e Dicas Locais |
   |---|---|---|
   | `WHATSAPP_SERVER_PORT` | Opcional | Porta local do servidor unificado (Express + Vite). **Atenção:** `.env.example` traz `3001`; se preferir manter `http://localhost:3000`, altere para `3000`. (`PORT` tem prioridade se estiver definida no ambiente). |
   | `WHATSAPP_PROVIDER` | Sim (tem padrão) | Nome do adaptador ativo. Padrão: `waha` (WAHA WhatsApp HTTP API). Use outro valor para adaptadores HMAC genéricos. |
   | `WAHA_BASE_URL` | Necessário p/ WAHA | URL base da instância WAHA (ex.: `http://localhost:3000` ou `http://waha:3000` no Docker). |
   | `WAHA_SESSION_NAME` | Opcional | Nome da sessão WAHA (padrão: `default`). |
   | `WAHA_API_KEY` | Opcional | Chave de API do WAHA, quando exigida pela instância. |
   | `WAHA_WEBHOOK_PUBLIC_URL` | Necessário p/ webhook real | URL pública do webhook (ex.: `https://seu-dominio.com/api/webhooks/whatsapp`), registrada na sessão WAHA. |
   | `WAHA_WEBHOOK_SECRET` | Necessário p/ webhook real | Segredo para validar a assinatura HMAC-SHA512/SHA256 do webhook WAHA (`X-Webhook-Hmac`). |
   | `WAHA_WEBHOOK_CUSTOM_HEADER_NAME` | Opcional | Cabeçalho customizado com o segredo, quando usado. |
   | `WAHA_RECONNECT_ATTEMPTS` | Opcional | Tentativas de reconexão/envio (padrão: 3). |
   | `WAHA_REQUEST_TIMEOUT_MS` | Opcional | Timeout das chamadas à API WAHA (padrão: 15000 ms). |
   | `WHATSAPP_API_BASE_URL` / `WHATSAPP_API_TOKEN` / `WHATSAPP_ALLOWED_MEDIA_HOSTS` | Provedores genéricos | Compatibilidade com adaptadores HMAC genéricos (ex.: Evolution API). `ALLOWED_MEDIA_HOSTS` é a lista anti-SSRF de domínios para download de áudios. |
   | `WHATSAPP_WEBHOOK_SECRET` | Para testar webhook | Segredo HMAC-SHA256 do `POST /api/webhooks/whatsapp` (adaptadores genéricos). |
   | `WHATSAPP_REPLY_ENABLED` | Opcional | Ativa confirmações automáticas e notificações de decisão (padrão: `false`). Pedidos ambíguos ainda enviam somente a pergunta de esclarecimento necessária. |
   | `WHATSAPP_REPLY_ON_RECEIVE` / `WHATSAPP_REPLY_ON_DECISION` | Opcional | Envia confirmação ao receber a solicitação e notificação após decisão do admin (padrão: `true`). |
   | `TRANSCRIPTION_PROVIDER` | Opcional | Padrão `groq`. Use `openai` para outro endpoint OpenAI-compatible ou `gemini` para Gemini. |
   | `GROQ_API_KEY` | Necessária para Groq | Chave secreta do backend; não use prefixo `VITE_` nem a compartilhe. O endpoint Groq é configurado no servidor. |
   | `TRANSCRIPTION_MODEL` | Opcional | Modelo inicial: `whisper-large-v3-turbo`; Groq oferece também `whisper-large-v3`. |
   | `TRANSCRIPTION_API_URL` / `TRANSCRIPTION_API_KEY` | Alternativa | Usadas apenas com `TRANSCRIPTION_PROVIDER=openai`; configure a URL completa `/audio/transcriptions` e a chave desse provedor. |
   | `GEMINI_API_KEY` / `GEMINI_TRANSCRIPTION_MODEL` | Alternativa | Usa Gemini quando `TRANSCRIPTION_PROVIDER=gemini`. |
   | `OPENROUTER_API_KEY` | Só c/ extração real | Chave da API do OpenRouter para interpretar intenção (produto, quantidade, unidade, operação, cliente). |
   | `OPENROUTER_BASE_URL` / `OPENROUTER_MODEL` | Opcional | Padrões: `https://openrouter.ai/api/v1` e `google/gemini-2.5-flash`. Modelo configurável por variável de ambiente. |
   | `OPENROUTER_TIMEOUT_MS` / `OPENROUTER_MAX_RETRIES` | Opcional | Timeout por tentativa (padrão 25000 ms) e tentativas após falhas transitórias (padrão 2). |
   | `MAX_AUDIO_BYTES` / `MAX_AUDIO_DURATION_SECONDS` | Opcional | Limites de tamanho (padrão 10 MB) e duração (padrão 300 s) de áudio. |
   | `MAX_TEXT_LENGTH` / `PROCESSING_TIMEOUT_MS` | Opcional | Limite de texto (padrão 2000 chars) e tempo de processamento (padrão 120 s). |
   | `STOCK_REQUESTS_STORE_PATH` | Opcional | Caminho do repositório JSON local de propostas (padrão: `server/data/stock-requests.json`). |
   | `ADMIN_ALLOWED_EMAILS` | Recomendado | Lista separada por vírgula de e-mails autorizados como administrador no bootstrap (padrão: `hpff999@gmail.com`). |
   | `ALLOW_ADMIN_SELF_APPROVAL` | Opcional | Permite que um administrador aprove sua própria solicitação WhatsApp (padrão: `false`). |

> **Segurança:** nunca adicione prefixo `VITE_` nas chaves de WhatsApp, transcrição ou OpenRouter, e nunca faça commit do arquivo `.env`.

**Limites Groq verificados:** o endpoint aceita `flac`, `mp3`, `mp4`, `mpeg`, `mpga`, `m4a`, `ogg`, `wav` e `webm`, com `language=pt` em ISO-639-1. A documentação informa limite de arquivo de 25 MB (25.000.000 bytes) no free tier e 100 MB no Developer tier; este projeto limita o download a 10 MiB por padrão e no máximo 25.000.000 bytes. O modelo turbo está listado a US$ 0,04 por hora, com mínimo faturável de 10 segundos. Os limites de requisições/segundos de áudio dependem da organização e do plano: confira **Groq Console → Limits** antes de produção; a tabela pública de referência do Developer tier lista 10 RPM, 100 RPD, 1.800 segundos de áudio/hora e 7.200/dia.

---

## 3. Iniciar e parar localmente no Windows

Use **dois terminais PowerShell**. O frontend e o backend rodam juntos; o WAHA roda em um container Docker separado.

### Terminal A — backend e frontend

Abra o PowerShell na raiz do projeto e inicie o servidor:

```powershell
Set-Location 'C:\Users\Bernardo\Documents\AgroRealGestao\agro-gestao'
npm run dev
```

Com a configuração local padrão, o frontend e a API ficam em `http://localhost:3001`. Mantenha esse terminal aberto: fechar o terminal encerra o backend. O processo carrega o `.env` ao iniciar; reinicie-o após mudar qualquer variável de ambiente.

### Terminal B — WAHA no Docker

Inicie o Docker Desktop. Na raiz do projeto, confira se o container `waha` já existe:

```powershell
Set-Location 'C:\Users\Bernardo\Documents\AgroRealGestao\agro-gestao'
docker info
$container = docker ps -a --filter "name=^waha$" --format "{{.Names}}"
if ($container -eq 'waha') {
    $running = docker inspect -f "{{.State.Running}}" waha
    if ($running -ne 'true') { docker start waha }
} else {
    .\setup-waha.ps1
}
```

`setup-waha.ps1` é para a configuração inicial: ele exige o backend ativo, configura a sessão e **remove e recria** um container `waha` que já exista. No primeiro uso, reinicie o Terminal A depois do script para carregar o `.env` que ele atualizou. No uso diário, não execute o script novamente: use `docker start waha` somente se o container estiver parado. A sessão fica persistida em `sessions/`; `waha.env` guarda as credenciais e não deve ser compartilhado.

### Conferir se os serviços estão ativos

```powershell
Invoke-RestMethod http://localhost:3001/api/health
docker ps --filter "name=^waha$" --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
```

Para consultar a sessão sem imprimir a chave de API:

```powershell
$apiKeyLine = Select-String -Path .\waha.env -Pattern '^WAHA_API_KEY=' | Select-Object -Last 1
if (!$apiKeyLine) { throw 'WAHA_API_KEY não encontrada em waha.env.' }
$apiKey = $apiKeyLine.Line.Substring($apiKeyLine.Line.IndexOf('=') + 1).Trim().Trim('"').Trim("'")
$sessions = Invoke-RestMethod http://localhost:3000/api/sessions -Headers @{ 'X-Api-Key' = $apiKey }
$sessions | Select-Object name, status | Format-Table
Remove-Variable apiKey, apiKeyLine, sessions
```

Abra `http://localhost:3000/dashboard` para o Dashboard do WAHA e `http://localhost:3001` para o Agro Real Gestão. Na primeira conexão, escaneie o QR Code da sessão `agroreal` e aguarde `WORKING`; `SCAN_QR_CODE` significa que ainda falta escanear. A porta 3000 deve permanecer local, sem exposição pública.

Para parar manualmente, use `Ctrl+C` no Terminal A e, se também quiser parar o WAHA:

```powershell
docker stop waha
```

Fechar apenas o Terminal A não para o container Docker. Ao voltar, reabra o backend e inicie `waha` se estiver parado.

### Fluxo de teste real

1. Faça login no frontend com uma conta Google autorizada como administrador.
2. Abra **Áudios WhatsApp** e espere a sincronização de vendedores e catálogo; o vendedor precisa estar ativo, com WhatsApp habilitado e telefone cadastrado.
3. Envie, de um telefone autorizado, um áudio curto com operação, quantidade, unidade e produto identificável pelo catálogo. Exemplo: “Registrar uma saída de estoque de dois sacos do produto [código e nome exatos do catálogo].”
4. Confira a proposta no painel. Se estiver ambígua, esclareça os dados com o vendedor; não aprove uma proposta com produto/unidade/quantidade incertos.
5. A aprovação exige um administrador diferente do autor da solicitação. `ALLOW_ADMIN_SELF_APPROVAL=false` é a proteção padrão; o estoque só muda após aprovação autorizada.

### Rotina de diagnóstico do WhatsApp

O endpoint `GET /api/whatsapp/diagnostics` (somente administrador autenticado) reporta:

- disponibilidade da API do provedor e estado da sessão WAHA (`WORKING`, `SESSION_NOT_FOUND`, `UNREACHABLE`, etc.);
- telefone conectado (máscado) e se o webhook público está registrado na sessão;
- último evento recebido, última falha de processamento e contadores por status (pendentes, aprovadas, rejeitadas, falhas, não identificados).

```bash
curl -H "Authorization: Bearer <ID_TOKEN_DO_ADMIN>" \
  http://localhost:3001/api/whatsapp/diagnostics
```

---

## 4. Passo Obrigatório ao Usar a Interface Admin no Navegador

1. Acesse a URL local no navegador e clique em **Entrar com Google** (as rotas `/api/whatsapp/*` rejeitam acesso anônimo ou modo demonstração sem ID Token válido do Firebase).
   - Caso receba erro de domínio não autorizado no login Google, confirme no **Firebase Console → Authentication → Settings → Authorized domains** se `localhost` está listado.
2. Abra a tela **Áudios WhatsApp** no menu administrativo.
3. Ao carregar a tela, o frontend envia automaticamente `POST /api/whatsapp/reference-sync`, sincronizando **produtos** e **equipe (telefones autorizados)** do Firestore para `server/data/stock-requests.json`.
   - **Importante:** se testar o webhook antes de abrir a tela de revisão com um admin logado, o repositório local ainda não terá telefones nem produtos sincronizados, e o remetente será recusado como não autorizado.

---

## 5. Mapa dos Arquivos para Fazer Alterações do WhatsApp

### Backend (`server/`)
- **`server/adapters/whatsapp/WhatsAppAdapter.ts`**: contrato desacoplado do provedor (`verifyAuthenticity`, `parseWebhook`, `fetchAudioBuffer`).
- **`server/adapters/whatsapp/HmacWebhookAdapter.ts`**: implementação padrão (aceita contrato genérico e `messages.upsert` estilo Evolution). **Ponto principal para implementar suporte a mensagens de texto** (atualmente retorna `IGNORED` quando não há `audioMessage`) ou criar um novo adaptador para Evolution API / WhatsApp Cloud API.
- **`server/adapters/whatsapp/mediaDownloadGuard.ts`**: trava SSRF, validação de MIME de áudio e limite de tamanho (`MAX_AUDIO_BYTES`).
- **`server/adapters/ai/TranscriptionProvider.ts`**: cliente HTTP `multipart/form-data` para transcrição de áudio.
- **`server/adapters/ai/OpenRouterExtractionProvider.ts`**: chamada ao OpenRouter com prompt/JSON estruturado.
- **`server/services/whatsappAudioIntakeService.ts`**: fluxo de entrada do webhook (autenticidade → parsing → deduplicação por `messageId` → autorização do remetente por telefone → transcrição → extração → validação).
- **`server/services/stockRequestValidator.ts`**: casamento de produto no catálogo local, detecção de ambiguidade e proteção contra alucinação da IA.
- **`server/services/stockRequestReviewService.ts`**: regras de aprovação/rejeição no backend (bloqueio de dupla aprovação, validação de saldo e criação da movimentação).
- **`server/services/firestoreRestGateway.ts`**: execução transacional no Firestore usando o `idToken` do administrador.
- **`server/repositories/FileStockRequestRepository.ts`**: persistência local em JSON (`server/data/stock-requests.json`).
- **`server/app.ts` e `server/index.ts`**: rotas Express, middlewares e instanciação dos adaptadores.

### Frontend (`src/`)
- **`src/views/WhatsAppStockReviewView.tsx`**: tela de revisão administrativa (edição manual, aprovação, rejeição e trilha de auditoria).
- **`src/services/whatsappReviewClient.ts`**: chamadas tipadas para `/api/whatsapp/*`.

---

## 6. Como Testar Localmente

### A) Suíte Automatizada (sem precisar de chaves externas)
Os testes usam provedores simulados em memória e validam segurança, HMAC, duplicidade, alucinação, permissões e concorrência:

```bash
# Apenas testes do backend WhatsApp + IA + aprovação
npx vitest run server/__tests__

# Suíte completa (frontend + domínio + backend)
npm test

# Verificação de tipos TypeScript e build de produção
npm run lint
npm run build
```

### B) Testar a autenticação local do webhook WAHA

O adaptador WAHA usa `X-Waha-Secret` (não HMAC). O evento de teste abaixo é ignorado pelo backend; não cria solicitação nem altera o status da sessão ou o estoque. Os comandos leem o segredo localmente e não o imprimem:

```powershell
$secretLine = Select-String -Path .\.env -Pattern '^WAHA_WEBHOOK_SECRET=' | Select-Object -Last 1
if (!$secretLine) { throw 'WAHA_WEBHOOK_SECRET não encontrado no .env.' }
$secret = $secretLine.Line.Substring($secretLine.Line.IndexOf('=') + 1).Trim().Trim('"').Trim("'")
$payload = '{"event":"test.ignored","session":"agroreal","payload":{}}'
$valid = Invoke-WebRequest http://localhost:3001/api/webhooks/whatsapp `
    -Method Post -ContentType 'application/json' `
    -Headers @{ 'X-Waha-Secret' = $secret } -Body $payload -UseBasicParsing
"Segredo válido: HTTP $([int]$valid.StatusCode)"
$invalidStatus = 0
try {
    $null = Invoke-WebRequest http://localhost:3001/api/webhooks/whatsapp `
        -Method Post -ContentType 'application/json' `
        -Headers @{ 'X-Waha-Secret' = 'invalid-test-secret' } -Body $payload -UseBasicParsing
    $invalidStatus = 200
} catch {
    if ($_.Exception.Response) { $invalidStatus = [int]$_.Exception.Response.StatusCode }
}
if ($invalidStatus -ne 401) { throw "Segredo inválido retornou HTTP $invalidStatus; esperado 401." }
'Segredo inválido: HTTP 401'
Remove-Variable secret, secretLine, payload, valid, invalidStatus
```

Para o fluxo real, use um vendedor autorizado e envie uma mensagem nova pelo WhatsApp conectado; não use um áudio falso ou reenvie uma solicitação já processada.

### C) Conectando um Provedor Real de WhatsApp em Desenvolvimento
Para receber webhooks reais da **Evolution API** ou **Meta WhatsApp Cloud API** direto na sua máquina:
1. Suba o projeto com `npm run dev`.
2. Exponha a porta local via túnel HTTPS (ex.: `cloudflared tunnel --url http://localhost:3001` ou `ngrok http 3001`).
3. Configure a URL pública gerada no provedor apontando para:
   `https://<seu-tunel>/api/webhooks/whatsapp`
4. Garanta que o adaptador escolhido valide os cabeçalhos/assinatura reais desse provedor antes de aceitar qualquer payload.
