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
   | `WHATSAPP_REPLY_ENABLED` | Opcional | Ativa respostas curtas automáticas ao vendedor pelo WhatsApp (padrão: `false`). |
   | `WHATSAPP_REPLY_ON_RECEIVE` / `WHATSAPP_REPLY_ON_DECISION` | Opcional | Envia confirmação ao receber a solicitação e notificação após decisão do admin (padrão: `true`). |
   | `TRANSCRIPTION_PROVIDER` | Opcional | Padrão `groq`. Use `openai` para outro endpoint OpenAI-compatible ou `gemini` para Gemini. |
   | `GROQ_API_KEY` | Necessária para Groq | Chave secreta do backend; não use prefixo `VITE_` nem a compartilhe. O endpoint Groq é configurado no servidor. |
   | `TRANSCRIPTION_MODEL` | Opcional | Modelo inicial: `whisper-large-v3-turbo`; Groq oferece também `whisper-large-v3`. |
   | `TRANSCRIPTION_API_URL` / `TRANSCRIPTION_API_KEY` | Alternativa | Usadas apenas com `TRANSCRIPTION_PROVIDER=openai`; configure a URL completa `/audio/transcriptions` e a chave desse provedor. |
   | `GEMINI_API_KEY` / `GEMINI_TRANSCRIPTION_MODEL` | Alternativa | Usa Gemini quando `TRANSCRIPTION_PROVIDER=gemini`. |
   | `OPENROUTER_API_KEY` | Só c/ extração real | Chave da API do OpenRouter para interpretar intenção (produto, quantidade, unidade, operação, cliente). |
   | `OPENROUTER_BASE_URL` / `OPENROUTER_MODEL` | Opcional | Padrões: `https://openrouter.ai/api/v1` e `google/gemini-2.5-flash`. Modelo configurável por variável de ambiente. |
   | `MAX_AUDIO_BYTES` / `MAX_AUDIO_DURATION_SECONDS` | Opcional | Limites de tamanho (padrão 10 MB) e duração (padrão 300 s) de áudio. |
   | `MAX_TEXT_LENGTH` / `PROCESSING_TIMEOUT_MS` | Opcional | Limite de texto (padrão 2000 chars) e tempo de processamento (padrão 120 s). |
   | `STOCK_REQUESTS_STORE_PATH` | Opcional | Caminho do repositório JSON local de propostas (padrão: `server/data/stock-requests.json`). |
   | `ADMIN_ALLOWED_EMAILS` | Recomendado | Lista separada por vírgula de e-mails autorizados como administrador no bootstrap (padrão: `hpff999@gmail.com`). |
   | `ALLOW_ADMIN_SELF_APPROVAL` | Opcional | Permite que um administrador aprove sua própria solicitação WhatsApp (padrão: `false`). |

> **Segurança:** nunca adicione prefixo `VITE_` nas chaves de WhatsApp, transcrição ou OpenRouter, e nunca faça commit do arquivo `.env`.

**Limites Groq verificados:** o endpoint aceita `flac`, `mp3`, `mp4`, `mpeg`, `mpga`, `m4a`, `ogg`, `wav` e `webm`, com `language=pt` em ISO-639-1. A documentação informa limite de arquivo de 25 MB (25.000.000 bytes) no free tier e 100 MB no Developer tier; este projeto limita o download a 10 MiB por padrão e no máximo 25.000.000 bytes. O modelo turbo está listado a US$ 0,04 por hora, com mínimo faturável de 10 segundos. Os limites de requisições/segundos de áudio dependem da organização e do plano: confira **Groq Console → Limits** antes de produção; a tabela pública de referência do Developer tier lista 10 RPM, 100 RPD, 1.800 segundos de áudio/hora e 7.200/dia.

---

## 3. Como Subir o Projeto Localmente

Rode um único comando na raiz do projeto:

```bash
npm run dev
```

Esse comando executa `tsx server/index.ts`, que inicia **um único servidor** contendo:
- **Backend Express** (`/api/health`, `/api/webhooks/whatsapp`, `/api/whatsapp/*`)
- **Frontend React + Vite** em modo middleware na mesma porta (`http://localhost:3000` se `WHATSAPP_SERVER_PORT="3000"`, ou `http://localhost:3001` se mantiver o valor padrão do `.env.example`).

Para conferir se o backend está no ar:
```bash
curl http://localhost:3001/api/health
```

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

### B) Testando o Webhook Manualmente com `curl` (HMAC local)
Com o servidor rodando e `WHATSAPP_WEBHOOK_SECRET="meu-segredo-local"` no `.env` (e após abrir a tela **Áudios WhatsApp** como admin para sincronizar um vendedor com telefone cadastrado), você pode simular um disparo assinado no terminal:

```bash
node -e '
const crypto = require("node:crypto");
const secret = process.env.WHATSAPP_WEBHOOK_SECRET || "meu-segredo-local";
const port = process.env.WHATSAPP_SERVER_PORT || "3001";
const payload = JSON.stringify({
  event: "audio.received",
  messageId: "msg-teste-001",
  from: "5532999999999",
  audio: {
    base64: Buffer.from("fake-ogg-bytes-apenas-para-teste-fluxo").toString("base64"),
    mimeType: "audio/ogg"
  }
});
const sig = "sha256=" + crypto.createHmac("sha256", secret).update(payload).digest("hex");
fetch(`http://localhost:${port}/api/webhooks/whatsapp`, {
  method: "POST",
  headers: {
    "content-type": "application/json",
    "x-whatsapp-signature": sig
  },
  body: payload
}).then(async r => console.log(r.status, await r.text()));
'
```

### C) Conectando um Provedor Real de WhatsApp em Desenvolvimento
Para receber webhooks reais da **Evolution API** ou **Meta WhatsApp Cloud API** direto na sua máquina:
1. Suba o projeto com `npm run dev`.
2. Exponha a porta local via túnel HTTPS (ex.: `cloudflared tunnel --url http://localhost:3001` ou `ngrok http 3001`).
3. Configure a URL pública gerada no provedor apontando para:
   `https://<seu-tunel>/api/webhooks/whatsapp`
4. Garanta que o adaptador escolhido valide os cabeçalhos/assinatura reais desse provedor antes de aceitar qualquer payload.
