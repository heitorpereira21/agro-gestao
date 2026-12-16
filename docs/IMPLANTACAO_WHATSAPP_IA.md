# Implantação — WhatsApp + IA no Agro Real Gestão

Este guia descreve o passo a passo para implantar a integração de **WhatsApp, inteligência artificial e controle de estoque** no Agro Real Gestão.

O fluxo final é:

1. Um vendedor envia texto ou áudio pelo WhatsApp para o **número único da empresa**.
2. O WAHA recebe a mensagem e dispara o webhook no backend.
3. O backend resolve o remetente (`@c.us` ou `@lid`) e identifica o vendedor pelo telefone, transcreve áudio (se houver) e interpreta a intenção via Groq (IA).
4. Uma **proposta pendente** é criada no banco — o estoque **não** é alterado ainda.
5. O administrador revisa e aprova ou rejeita pela tela do sistema.
6. Somente após aprovação o estoque é atualizado, com trilha de auditoria completa.

---

## 1. Pré-requisitos

- **Node.js** `>= 20.x` e **npm** instalados.
- Repositório clonado e dependências instaladas (`npm install`).
- Um projeto Firebase já provisionado com o arquivo `firebase-applet-config.json` na raiz (já presente no repositório).
- Conta Google com e-mail verificado cadastrada como administrador (padrão: `hpff999@gmail.com`).
- (Para produção) Um servidor com acesso à internet e domínio com HTTPS para receber webhooks do WAHA.

---

## 2. Instalar o backend

O backend é um servidor **Express + Node.js** que roda junto com o frontend React (mesma porta).

```bash
# Na raiz do projeto
cd C:\Users\Bernardo\Documents\AgroRealGestao\agro-gestao

# Instalar dependências (se ainda não fez)
npm install

```

Preserve o `.env` existente. Se ele ainda não existir, crie-o com as variáveis da Seção 5. **Não sobrescreva nem commite esse arquivo.**

Para iniciar em desenvolvimento:

```bash
npm run dev
```

O servidor ficará disponível em `http://localhost:3001` (ou na porta definida em `WHATSAPP_SERVER_PORT`).

Verifique se está no ar:

```bash
curl http://localhost:3001/api/health
```

Resposta esperada:

```json
{ "ok": true, "service": "agro-real-whatsapp-audio", "provider": "waha" }
```

---

## 3. Instalar e configurar o WAHA

O WAHA roda em Docker. Com o backend ativo em `http://localhost:3001`, execute o script completo na raiz do projeto:

```powershell
.\setup-waha.ps1
```

O script preserva `waha.env` quando já existe, protege a API com chave, vincula a porta 3000 somente ao loopback e persiste a sessão em `sessions/`. Ele também configura `agroreal` e o webhook autenticado. Não publique a porta 3000 nem compartilhe `.env` ou `waha.env`.

### Conectar a sessão via QR Code

1. Abra `http://localhost:3000/dashboard` e autentique com o usuário/senha de `waha.env`.
2. Se solicitado, informe a API Key de `waha.env` no Dashboard.
3. Abra a sessão `agroreal` e exiba o QR Code.
4. No celular, abra WhatsApp → **Configurações → Aparelhos conectados → Vincular um aparelho** e escaneie o QR Code.
5. Aguarde o status ficar `WORKING`. `SCAN_QR_CODE` significa que ainda não está conectado.

> **Dica:** Esse número de celular será o **número único da empresa**. Os vendedores enviarão mensagens para esse número a partir de seus próprios celulares. O sistema identifica cada vendedor pelo número de origem (`from`), não pelo número da empresa.

### Identificação de remetentes `@lid`

O WhatsApp pode enviar `payload.from` como um identificador `@lid`, em vez de um número `@c.us`. O backend consulta `GET /api/{session}/lids/{lid}` e, se necessário, o contato WAHA por ID exato. O número só é aceito quando retornado pela API como PN/contato; os dígitos do LID nunca são tratados como telefone.

As propostas guardam separadamente o telefone resolvido (`senderPhoneE164`) e o chat ID original do WAHA (`wahaChatId`), usado para responder à conversa. Quando WAHA não consegue revelar o PN, o remetente fica na fila de desconhecidos sem telefone inventado; a busca pode ser repetida após o cache curto expirar. O backend compara telefones resolvidos com os registros de equipe sincronizados a partir do Firestore.

Os endpoints e exemplos de `from`, `chatId`, `to`, `participant` e LID estão na [documentação oficial WAHA de mensagens recebidas](https://waha.devlike.pro/docs/how-to/receive-messages/) e na [API de contatos/LIDs](https://waha.devlike.pro/docs/how-to/contacts/).

---

## 4. Configurar o webhook

Na instalação local, `.\setup-waha.ps1` configura o webhook da sessão `agroreal` via API do WAHA. O endereço `http://host.docker.internal:3001/api/webhooks/whatsapp` permite que o container alcance o backend no host. O WAHA envia o segredo pelo cabeçalho `X-Waha-Secret`; o mesmo valor é carregado pelo backend de `WAHA_WEBHOOK_SECRET`.

Para uso remoto, configure primeiro um domínio HTTPS ou túnel e defina `WAHA_WEBHOOK_PUBLIC_URL` no `.env` para `https://<seu-dominio>/api/webhooks/whatsapp`. Reinicie o backend e execute `.\setup-waha.ps1` para sincronizar essa URL e o cabeçalho secreto na sessão. Não configure HMAC junto com `X-Waha-Secret`: o adaptador prioriza um cabeçalho HMAC presente e rejeita a solicitação caso a assinatura não corresponda.

O WAHA API e o Dashboard ficam vinculados ao loopback local; não publique a porta 3000 na internet. A API exige `X-Api-Key` e o Dashboard exige as credenciais de `waha.env`.

### Validar o webhook

No WAHA, envie uma mensagem de teste do celular de um vendedor para o número da empresa. No terminal do backend você deve ver logs de recebimento.

Ou simule um evento local autenticado com PowerShell (sem WhatsApp real):

```powershell
$line = Get-Content .env | Where-Object { $_ -match '^WAHA_WEBHOOK_SECRET=' } | Select-Object -Last 1
$secret = $line.Substring($line.IndexOf('=') + 1).Trim().Trim('"').Trim("'")
$payload = '{"event":"session.status","session":"agroreal","payload":{"status":"SCAN_QR_CODE"}}'
Invoke-RestMethod http://localhost:3001/api/webhooks/whatsapp `
  -Method Post -ContentType 'application/json' `
  -Headers @{ 'X-Waha-Secret' = $secret } -Body $payload
```

O evento de status deve responder HTTP 200 com `outcome: IGNORED`; um segredo incorreto deve responder HTTP 401.

---

## 5. Variáveis de ambiente (`.env`)

Copie `.env.example` para `.env` e preencha. Segredos nunca vão para o Git.

```env
# Servidor
WHATSAPP_SERVER_PORT="3001"
PORT="3001"

# WAHA
WHATSAPP_PROVIDER="waha"
WAHA_BASE_URL="http://localhost:3000"
WAHA_SESSION_NAME="agroreal"
WAHA_API_KEY="<copie de waha.env>"
WAHA_WEBHOOK_PUBLIC_URL="https://seu-dominio.com/api/webhooks/whatsapp"
WAHA_WEBHOOK_SECRET="segredo_aleatorio_forte"
WAHA_WEBHOOK_CUSTOM_HEADER_NAME="X-Waha-Secret"
WAHA_RECONNECT_ATTEMPTS="3"
WAHA_REQUEST_TIMEOUT_MS="15000"

# Respostas automáticas ao vendedor (opcional)
WHATSAPP_REPLY_ENABLED="false"
WHATSAPP_REPLY_ON_RECEIVE="true"
WHATSAPP_REPLY_ON_DECISION="true"

# Interpretação de mensagens com IA (Groq)
GROQ_INTERPRETATION_MODEL="openai/gpt-oss-20b"
GROQ_INTERPRETATION_TIMEOUT_MS="25000"
GROQ_INTERPRETATION_MAX_RETRIES="2"

# Transcrição de áudio (Groq Speech-to-Text)
TRANSCRIPTION_PROVIDER="groq"
GROQ_API_KEY="sua_chave_groq"
TRANSCRIPTION_MODEL="whisper-large-v3-turbo"
TRANSCRIPTION_TIMEOUT_MS="25000"
# Alternativa: TRANSCRIPTION_PROVIDER="gemini" com a chave abaixo
GEMINI_API_KEY="sua_chave_gemini"
GEMINI_TRANSCRIPTION_MODEL="gemini-2.5-flash"

# Limites
MAX_AUDIO_BYTES="10485760"
MAX_AUDIO_DURATION_SECONDS="300"
MAX_TEXT_LENGTH="2000"
PROCESSING_TIMEOUT_MS="120000"

# Firebase (credenciais de servidor apenas; não usar prefixo VITE_)
FIREBASE_PROJECT_ID=""
FIREBASE_DATABASE_ID=""
FIREBASE_SERVICE_ACCOUNT_JSON=""
FIREBASE_CLIENT_EMAIL=""
FIREBASE_PRIVATE_KEY=""

# Armazenamento local de propostas
STOCK_REQUESTS_STORE_PATH="server/data/stock-requests.json"

# Administradores autorizados
ADMIN_ALLOWED_EMAILS="hpff999@gmail.com"
ALLOW_ADMIN_SELF_APPROVAL="false"
```

### Como obter as chaves

- **Groq (interpretação e transcrição)**: crie uma chave em https://console.groq.com/keys e salve-a como `GROQ_API_KEY` no `.env` do backend. A interpretação usa `https://api.groq.com/openai/v1/chat/completions` com o modelo `openai/gpt-oss-20b` (configurável em `GROQ_INTERPRETATION_MODEL`); a transcrição usa o endpoint de áudio com `whisper-large-v3-turbo`. Não compartilhe nem use a chave em variáveis `VITE_`.
- **Transcrição alternativa**: para Gemini, defina `TRANSCRIPTION_PROVIDER=gemini` e `GEMINI_API_KEY`. Endpoints OpenAI-compatible legados usam `TRANSCRIPTION_PROVIDER=openai`, `TRANSCRIPTION_API_URL` e `TRANSCRIPTION_API_KEY`.

O backend solicita ao Groq uma resposta `json_schema` estrita e, se o modelo não suportar, degrada automaticamente para `json_object` e depois para texto puro (o prompt exige JSON e o servidor valida a resposta). Ao trocar `GROQ_INTERPRETATION_MODEL`, confirme que o modelo suporta saída estruturada. Dados ausentes ou ambíguos ficam marcados para esclarecimento e não alteram estoque; o backend envia somente a pergunta de esclarecimento necessária mesmo quando confirmações rotineiras estão desabilitadas. A aprovação administrativa permanece obrigatória para qualquer movimentação. Timeout e novas tentativas usam `GROQ_INTERPRETATION_TIMEOUT_MS` e `GROQ_INTERPRETATION_MAX_RETRIES`, respeitando `Retry-After` em HTTP 429.

---

## 6. Configurar o Firebase

O backend valida sessões administrativas com o Firebase ID Token do usuário logado e grava movimentações definitivas no Firestore via REST (usando o token do admin).

- O arquivo `firebase-applet-config.json` já contém o `projectId` e `firestoreDatabaseId`.
- Não é necessário Service Account nem faturamento para rodar localmente.
- Em produção, certifique-se de que o domínio esteja autorizado em **Firebase Console → Authentication → Settings → Authorized domains**.
- O e-mail do administrador deve ser verificado no Firebase Auth.

As regras do Firestore (`firestore.rules`) já protegem as coleções:

- `stock_requests`: apenas o backend escreve. O navegador **não** pode criar, aprovar ou rejeitar propostas diretamente.
- `whatsapp_diagnostics` e `whatsapp_unknown_senders`: apenas leitura por administradores.

Audite as regras antes de expor a produção:

```bash
npx eslint firestore.rules
```

---

## 7. Cadastrar vendedores com WhatsApp

No sistema Agro Real Gestão:

1. Entre como administrador.
2. Vá em **Usuários, Vendedores & Permissões**.
3. Clique em **Cadastrar Vendedor / Operador** (ou edite um existente).
4. Preencha:
   - **WhatsApp (E.164)**: número internacional do vendedor, ex: `+5534999887766`.
   - **Habilitar WhatsApp**: marque se ele pode enviar solicitações de estoque.
5. Salve.

> Apenas números cadastrados, ativos e com WhatsApp habilitado podem criar propostas. Números desconhecidos são ignorados e registrados em uma fila de análise, sem tocar no estoque.

---

## 8. Como testar o fluxo completo

### Opção A — Testes automatizados (sem WhatsApp real)

```bash
# Todos os testes (backend + frontend + domínio)
npm test

# Apenas testes do WhatsApp
npx vitest run server/__tests__
```

Cobertura: texto válido, áudio com falha de transcrição, áudio sem fala, produto inexistente, produtos similares, quantidade inválida, vendedor não cadastrado, admin sem permissão, mensagem duplicada, webhook repetido, Groq indisponível (429/timeout), transcrição indisponível, estoque insuficiente, aprovação simultânea, falha atômica, rejeição, acesso anônimo, tentativa de escrita direta pelo frontend.

### Opção B — Teste manual com curl (webhook simulado)

Use o comando da Seção 4. Depois entre como administrador na tela **Solicitações de Estoque via WhatsApp** e verifique se a proposta apareceu como pendente.

### Opção C — Teste com WhatsApp real

1. Conecte o WAHA e escaneie o QR Code (Seção 3).
2. Cadastre o número do celular de teste no sistema (Seção 7).
3. Envie uma mensagem de texto para o número da empresa:
   - "Saíram 5 sacos de milho para o cliente João."
4. Verifique no painel admin se a proposta foi criada.
5. Aprove a proposta e confira se o estoque foi baixado (tela **Controle de Estoque**).

---

## 9. Tela administrativa

Acesse **Solicitações de Estoque via WhatsApp** (menu do administrador).

Funcionalidades:

- Lista de propostas pendentes, aprovadas e rejeitadas.
- Filtros por vendedor, data, produto, tipo de operação e status.
- Texto original da mensagem e transcrição de áudio (quando houver).
- Dados extraídos pela IA (produto, quantidade, unidade, cliente, preço).
- Alertas para campos ausentes ou ambiguidades.
- Botão **Aprovar** (com confirmação explícita e possibilidade de corrigir dados antes de confirmar).
- Botão **Rejeitar** (exige justificativa de pelo menos 3 caracteres).
- Histórico de decisões com data, administrador e auditoria.

> Somente administradores verificados e ativos acessam essa tela. Vendedores não podem aprovar suas próprias propostas (exceto se `ALLOW_ADMIN_SELF_APPROVAL=true`, configurado pelo cliente).

---

## 10. Diagnóstico do WhatsApp

O endpoint `GET /api/whatsapp/diagnostics` (apenas administrador autenticado) reporta:

- Disponibilidade da API do WAHA.
- Estado da sessão (`WORKING`, `SESSION_NOT_FOUND`, `UNREACHABLE`, etc.).
- Telefone conectado (máscado).
- Se o webhook público está registrado.
- Último evento recebido e última falha de processamento.
- Métricas: recebidas, pendentes, aprovadas, rejeitadas, falhas, não identificados.

```bash
curl -H "Authorization: Bearer <ID_TOKEN_DO_ADMIN>" \
  http://localhost:3001/api/whatsapp/diagnostics
```

---

## 11. Recuperação da sessão após desconexão

Se o WAHA perder a conexão:

1. Acesse `http://localhost:3000` do WAHA.
2. Verifique o status da sessão. Se estiver `DELETED` ou `SCREEN_LOCKED`, clique em **Connect** e escaneie o QR Code novamente.
3. O backend continua funcionando; mensagens recebidas enquanto a sessão estava fora podem ser perdidas pelo WhatsApp (depende do WAHA reenviar).
4. Verifique o diagnóstico:

```bash
curl -H "Authorization: Bearer <ID_TOKEN>" \
  http://localhost:3001/api/whatsapp/diagnostics
```

---

## 12. Logs, erros e custos

- Logs são estruturados em JSON no console (`console.info/warn/error`).
- Chaves, tokens e transcrições são redatadas automaticamente nos logs (`SafeLogger`).
- Telefones são máscados nos logs.
- Cada mensagem recebida gera um registro de auditoria (`appendAudit`).
- Falhas de transcrição e IA geram propostas com status `FAILED` — o estoque nunca é alterado sem aprovação.
- HTTP 402 no serviço de transcrição indica cobrança/créditos ou limite de gasto do provedor; o backend registra a categoria sem expor o corpo da resposta nem credenciais.

### Custos da IA

- Groq (interpretação): o modelo `openai/gpt-oss-20b` é leve e rápido; mantenha `GROQ_INTERPRETATION_MAX_RETRIES` baixo para controlar consumo e siga os limites da conta no Console da Groq.
- Groq Speech-to-Text: a página do modelo lista US$ 0,04 por hora e mínimo faturável de 10 segundos; a documentação informa 25 MB no free tier e 100 MB no Developer tier. Este app limita a 10 MiB por padrão e a no máximo 25.000.000 bytes. Os limites exatos da organização devem ser confirmados no Console → Limits; veja a [documentação de speech-to-text](https://console.groq.com/docs/speech-to-text), [rate limits](https://console.groq.com/docs/rate-limits) e [modelo](https://console.groq.com/docs/model/whisper-large-v3-turbo).

---

## 13. Segurança

- O Firebase Admin SDK **não** é usado para gravar no Firestore do frontend; todas as escritas passam por regras do Firestore com o ID Token do administrador.
- O navegador **nunca** escreve diretamente em `stock_requests`, `stock_movements` ou `audit_logs`.
- A IA nunca altera estoque diretamente nem aprova suas próprias propostas.
- Webhooks são validados por `X-Waha-Secret` ou HMAC-SHA512/SHA256 antes de qualquer processamento.
- Download de áudio tem proteção anti-SSRF (somente HTTPS, hosts permitidos, bloqueio de IPs privados).
- Não registre chaves, tokens ou conteúdo de áudio nos logs.

---

## 14. Checklist de implantação

- [ ] `.env` preenchido e `.env.example` mantido sem segredos.
- [ ] `npm install` e `npm run dev` funcionando.
- [ ] `curl /api/health` retorna `ok: true`.
- [ ] WAHA rodando e sessão conectada (QR Code escaneado).
- [ ] Webhook do WAHA apontando para `/api/webhooks/whatsapp`.
- [ ] `WAHA_WEBHOOK_SECRET` configurado no `.env` e enviado pelo WAHA como `X-Waha-Secret`.
- [ ] Vendedores cadastrados com telefone E.164 e WhatsApp habilitado.
- [ ] Firebase acessível e e-mail do admin verificado.
- [ ] `npm test` passando (93/93).
- [ ] Regras do Firestore auditadas (`npx eslint firestore.rules`).
- [ ] Tela **Solicitações de Estoque via WhatsApp** acessível apenas por admin.

---

## 15. Suporte e manutenção

- Reinicie o backend após alterar qualquer variável de ambiente.
- Monitore o diagnóstico (`/api/whatsapp/diagnostics`) periodicamente para garantir que o WAHA esteja conectado.
- Em caso de falha no envio de resposta ao vendedor (`WHATSAPP_REPLY_ENABLED=true`), o fluxo continua normalmente — apenas a notificação ao vendedor não é entregue.
- Para alterar o modelo de IA, basta mudar `GROQ_INTERPRETATION_MODEL` no `.env` e reiniciar o backend.
