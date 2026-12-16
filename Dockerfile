# syntax=docker/dockerfile:1

# ---------------------------------------------------------------------------
# Estágio 1: build do frontend (Vite -> dist/) com todas as dependências
# ---------------------------------------------------------------------------
FROM node:24-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
# O lockfile foi gerado com --legacy-peer-deps (conflito de peer pré-existente
# entre vite 8 e esbuild); o mesmo flag garante instalação determinística.
RUN npm ci --legacy-peer-deps --no-audit --no-fund

COPY . .
RUN npm run build

# ---------------------------------------------------------------------------
# Estágio 2: runtime enxuto (apenas dependências de produção)
# ---------------------------------------------------------------------------
FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --legacy-peer-deps --no-audit --no-fund \
  && npm cache clean --force

# Frontend compilado (servido pelo Express em produção)
COPY --from=build /app/dist ./dist
# Backend (executado via tsx, que é dependência de runtime do "npm start")
COPY server ./server
# Módulos de domínio compartilhados importados pelo backend
COPY src ./src
COPY tsconfig.json firebase-applet-config.json ./

# Usuário sem privilégios + diretório persistente de dados
RUN mkdir -p /app/data \
  && addgroup -S agro \
  && adduser -S agro -G agro \
  && chown -R agro:agro /app
USER agro

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3001/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "--import", "tsx", "server/index.ts"]
