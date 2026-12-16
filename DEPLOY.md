# DEPLOY — Agro Real Gestão na VPS (Docker)

Guia de implantação para **VPS Hostinger com Ubuntu 26.04 LTS**, Docker e Docker Compose.

Arquitetura implantada:

```
Internet ──HTTPS──> Nginx/Caddy (VPS: 80/443)
                        │ proxy
                        ▼
                 app (Express + frontend dist)  :3001 interno
                        │ rede agro_net
                        ▼
                 waha (WhatsApp HTTP API)       :3000 interno
                        │
                        ▼
                 WhatsApp (celular conectado por QR Code)

Firebase/Firestore (externo, Google) <── app (ID Token do admin)
```

- `app`: backend Express servindo o frontend compilado (`dist/`) na mesma origem.
- `waha`: WhatsApp HTTP API; o webhook aponta para `http://app:3001/api/webhooks/whatsapp` **dentro da rede Docker** (não precisa de túnel público).
- `waha_sessions` e `app_data`: volumes persistentes.
- O Firebase/Firestore **não** é containerizado: continua sendo o serviço gerenciado do Google.

---

## 1. Requisitos da VPS

| Item | Recomendação |
|---|---|
| SO | Ubuntu 26.04 LTS (x64) |
| CPU/RAM | 2 vCPU / 4 GB RAM (WAHA + Chromium consomem memória) |
| Disco | 40 GB SSD |
| Software | Docker Engine + Docker Compose v2 (`docker compose`) |
| Rede | Portas 22 (SSH), 80 e 443 abertas. **Não** abra 3000/3001. |
| Domínio | Registro DNS `A` do app (ex.: `gestao.seudominio.com`) para o IP da VPS |

Instalação do Docker (script oficial):

```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER   # sair e entrar novamente na sessão SSH
docker --version
docker compose version
```

---

## 2. Variáveis de ambiente obrigatórias

Arquivo `.env` na raiz do projeto no servidor (nunca versionado):

| Variável | Obrigatória | Finalidade |
|---|---|---|
| `PORT`/`WHATSAPP_SERVER_PORT` | não (compose define 3001) | Porta do backend |
| `WHATSAPP_PROVIDER` | sim (`waha`) | Provedor de mensageria |
| `WAHA_BASE_URL` | sim (compose define `http://waha:3000`) | URL do WAHA na rede interna |
| `WAHA_SESSION_NAME` | sim (ex.: `agroreal`) | Sessão do WhatsApp |
| `WAHA_API_KEY` | sim | Chave da API do WAHA (mesma do `waha.env`) |
| `WAHA_WEBHOOK_SECRET` | sim | Segredo HMAC/cabeçalho do webhook |
| `WAHA_WEBHOOK_CUSTOM_HEADER_NAME` | recomendado (`X-Waha-Secret`) | Cabeçalho secreto do webhook |
| `WAHA_WEBHOOK_PUBLIC_URL` | opcional | URL exibida no diagnóstico |
| `GROQ_API_KEY` | sim | IA de interpretação (e transcrição) |
| `GROQ_INTERPRETATION_MODEL` | opcional | Modelo da IA (padrão `openai/gpt-oss-20b`) |
| `TRANSCRIPTION_PROVIDER` / `GROQ_API_KEY` | sim | Transcrição de áudio |
| `ADMIN_ALLOWED_EMAILS` | sim | Administradores de bootstrap |
| `ALLOW_ADMIN_SELF_APPROVAL` | não (`false`) | Autoaprovação |
| `STOCK_REQUESTS_STORE_PATH` | compose define `/app/data/stock-requests.json` | Persistência da fila |
| `CORS_ALLOWED_ORIGINS` | não (vazio na web) | CORS para app desktop |
| `WEBHOOK_RATE_LIMIT_PER_MINUTE` | não (300) | Limite do webhook |
| `API_RATE_LIMIT_PER_MINUTE` | não (120) | Limite da API admin |

> Todos os valores são configurados no servidor. Nenhum segredo vai para o Git.

---

## 3. Configuração dos arquivos secretos

No servidor, dentro do projeto:

```bash
cp .env.example .env
nano .env     # preencha os valores reais
chmod 600 .env

# Credenciais do WAHA (dashboard + API key)
nano waha.env
chmod 600 waha.env
```

Conteúdo mínimo de `waha.env` (use valores longos/aleatórios):

```env
WAHA_API_KEY=COLOQUE_UMA_CHAVE_LONGA_ALEATORIA
WAHA_DASHBOARD_USERNAME=admin
WAHA_DASHBOARD_PASSWORD=COLOQUE_UMA_SENHA_LONGA
```

A `WAHA_API_KEY` deve ser idêntica à `WAHA_API_KEY` do `.env`.
`WAHA_WEBHOOK_SECRET` deve ser um valor forte (ex.: UUID v4) e o mesmo cadastrado no webhook da sessão WAHA.

---

## 4. Comandos de build e inicialização

```bash
cd /opt/agro-gestao          # diretório onde o projeto foi clonado

# Build da imagem (frontend compilado + backend)
docker compose -f docker-compose.prod.yml build

# Subir os serviços
docker compose -f docker-compose.prod.yml up -d

# Estado dos serviços
docker compose -f docker-compose.prod.yml ps
```

O backend sobe em produção (`NODE_ENV=production`), servindo o frontend compilado.

Atualização do código:

```bash
git pull
docker compose -f docker-compose.prod.yml up -d --build
```

---

## 5. Domínio e HTTPS

O app escuta `127.0.0.1:3001` na VPS; use um proxy reverso.

Exemplo Nginx + Certbot:

```bash
sudo apt install -y nginx certbot python3-certbot-nginx
sudo nano /etc/nginx/sites-available/agro-real
```

```nginx
server {
    listen 80;
    server_name gestao.seudominio.com;

    client_max_body_size 5m;

    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/agro-real /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d gestao.seudominio.com
```

Firewall:

```bash
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
```

> As portas 3000 (WAHA) e 3001 (app) ficam presas ao `127.0.0.1` e não são expostas.

---

## 6. Webhook e sessão do WAHA

1. Acesse o dashboard do WAHA por túnel SSH (sem expor a porta):

   ```bash
   ssh -L 3000:127.0.0.1:3000 usuario@IP_DA_VPS
   ```

   Abra `http://localhost:3000/dashboard` na sua máquina e faça login com as credenciais do `waha.env`.

2. Crie/inicie a sessão `agroreal` e escaneie o QR Code:
   - WhatsApp do celular → **Aparelhos conectados → Vincular aparelho**.
   - Aguarde o status `WORKING`.

3. Configure o webhook da sessão (API do WAHA ou painel):

   - **URL:** `http://app:3001/api/webhooks/whatsapp`
   - **Eventos:** `message`, `message.any`, `session.status`
   - **Cabeçalho secreto:** `X-Waha-Secret: <valor de WAHA_WEBHOOK_SECRET>`

   Via API (na VPS, com a chave em mãos):

   ```bash
   curl -X PUT http://127.0.0.1:3000/api/sessions/agroreal \
     -H "X-Api-Key: $WAHA_API_KEY" -H "Content-Type: application/json" \
     -d '{"config":{"webhooks":[{"url":"http://app:3001/api/webhooks/whatsapp","events":["message","message.any","session.status"],"customHeaders":[{"name":"X-Waha-Secret","value":"SEGREDO"}]}]}}'
   ```

4. No sistema, abra **Solicitações de Estoque via WhatsApp** como administrador para sincronizar equipe e catálogo (necessário para autorizar remetentes).

---

## 7. Verificação de saúde dos serviços

```bash
# Backend (dentro da VPS)
curl -s http://127.0.0.1:3001/api/health

# Containers e healthchecks
docker compose -f docker-compose.prod.yml ps

# WAHA
curl -s -H "X-Api-Key: $WAHA_API_KEY" http://127.0.0.1:3000/api/sessions
```

Esperado: `{"ok":true,...}` no backend e `healthy` nos containers.

---

## 8. Consultar logs

```bash
docker compose -f docker-compose.prod.yml logs -f app
docker compose -f docker-compose.prod.yml logs -f waha
docker compose -f docker-compose.prod.yml logs --tail 200 app | grep -i error
```

Logs são JSON estruturados, com telefones mascarados e segredos redigidos.

---

## 9. Reinicialização e atualização segura

```bash
# Reiniciar um serviço
docker compose -f docker-compose.prod.yml restart app

# Atualizar com segurança
git pull
docker compose -f docker-compose.prod.yml build
docker compose -f docker-compose.prod.yml up -d
docker compose -f docker-compose.prod.yml ps
```

Antes de atualizar, faça backup (seção 10). `restart: unless-stopped` garante retorno automático após reboot ou queda.

---

## 10. Backup e restauração

### Fila de propostas (volume `app_data`)

```bash
mkdir -p /opt/backups
docker run --rm \
  -v agro-real_app_data:/data \
  -v /opt/backups:/backup \
  alpine tar czf /backup/app_data_$(date +%F_%H%M).tgz -C /data .
```

### Sessão do WAHA (evita novo QR Code; contém credenciais — proteja o backup)

```bash
docker run --rm \
  -v agro-real_waha_sessions:/data \
  -v /opt/backups:/backup \
  alpine tar czf /backup/waha_sessions_$(date +%F).tgz -C /data .
```

### Firestore (dados operacionais principais)

```bash
gcloud firestore export gs://SEU_BUCKET_BACKUP --project SEU_PROJECT_ID
```

### Restauração

```bash
docker compose -f docker-compose.prod.yml stop app
docker run --rm \
  -v agro-real_app_data:/data \
  -v /opt/backups:/backup \
  alpine sh -c "rm -rf /data/* && tar xzf /backup/app_data_DATA.tgz -C /data"
docker compose -f docker-compose.prod.yml start app
```

> Agende o backup (cron) e teste a restauração periodicamente. O volume de dados contém informações operacionais; trate os arquivos de backup como confidenciais.

---

## 11. Rollback

```bash
# 1. Reverter o código para o commit anterior
git log --oneline -5
git checkout <commit_anterior>

# 2. Rebuild e subida
docker compose -f docker-compose.prod.yml up -d --build

# 3. Se necessário, restaurar o volume de dados do backup (seção 10)
```

O código em execução pode ser revertido sem tocar nos volumes. Restaure o volume apenas se a atualização tiver corrompido dados.

---

## 12. Checklist para liberar ao cliente

- [ ] `.env` e `waha.env` preenchidos, com permissão `600`, fora do Git.
- [ ] Domínio apontando para a VPS; HTTPS válido (Certbot).
- [ ] Firewall: apenas 22/80/443 expostos.
- [ ] `docker compose -f docker-compose.prod.yml ps` com `app` e `waha` healthy.
- [ ] Sessão WAHA `agroreal` em `WORKING` (QR Code lido).
- [ ] Webhook apontando para `http://app:3001/api/webhooks/whatsapp` com o segredo correto.
- [ ] Admin abriu a tela de solicitações e sincronizou equipe/catálogo.
- [ ] Regras do Firestore publicadas no projeto Firebase.
- [ ] Backup agendado (app_data, WAHA e Firestore) e teste de restauração realizado.
- [ ] Mensagem de teste de um vendedor autorizado gerou proposta pendente.
- [ ] Aprovação administrativa efetivou a movimentação (e nenhum pedido baixou estoque indevidamente).
- [ ] Logs sem segredos; monitoramento de disco/memória configurado.
