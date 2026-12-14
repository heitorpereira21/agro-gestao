import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { OpenRouterExtractionProvider } from './adapters/ai/OpenRouterExtractionProvider';
import { OpenAiCompatibleTranscriptionProvider } from './adapters/ai/TranscriptionProvider';
import { HmacWebhookAdapter } from './adapters/whatsapp/HmacWebhookAdapter';
import { createWhatsAppAudioApp } from './app';
import { loadServerEnv } from './config/env';
import { createSafeLogger } from './config/logger';
import { FileStockRequestRepository } from './repositories/FileStockRequestRepository';
import { FirestoreRestStockGateway } from './services/firestoreRestGateway';
import { WhatsAppAudioIntakeService } from './services/whatsappAudioIntakeService';

export function bootstrapWhatsAppServer() {
  const env = loadServerEnv();
  const logger = createSafeLogger();
  const repository = new FileStockRequestRepository(env.stockRequestsStorePath);
  const adapter = new HmacWebhookAdapter({
    providerName: env.whatsappProvider,
    webhookSecret: env.whatsappWebhookSecret,
    apiBaseUrl: env.whatsappApiBaseUrl,
    apiToken: env.whatsappApiToken,
    allowedMediaHosts: env.whatsappAllowedMediaHosts,
    maxAudioBytes: env.maxAudioBytes,
  });
  const transcriptionProvider = new OpenAiCompatibleTranscriptionProvider({
    apiUrl: env.transcriptionApiUrl,
    apiKey: env.transcriptionApiKey,
    model: env.transcriptionModel,
  });
  const extractionProvider = new OpenRouterExtractionProvider({
    apiKey: env.openRouterApiKey,
    baseUrl: env.openRouterBaseUrl,
    model: env.openRouterModel,
  });
  const intakeService = new WhatsAppAudioIntakeService({
    adapter,
    transcriptionProvider,
    extractionProvider,
    repository,
    logger,
  });
  const stockGateway = new FirestoreRestStockGateway();

  const app = createWhatsAppAudioApp({
    adapter,
    intakeService,
    repository,
    logger,
    allowedAdminEmails: env.adminAllowedEmails,
    stockGateway,
  });

  return { app, env, logger, repository, adapter, intakeService, stockGateway };
}

async function startFullStackServer() {
  const { app, env, logger } = bootstrapWhatsAppServer();
  const listenPort = Number(process.env.PORT || process.env.WHATSAPP_SERVER_PORT || 3000);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(listenPort, '0.0.0.0', () => {
    logger.info('agro_real_server_started', {
      port: listenPort,
      provider: env.whatsappProvider,
      mode: process.env.NODE_ENV === 'production' ? 'production' : 'development',
    });
  });
}

const isDirectEntry =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectEntry) {
  startFullStackServer().catch((err) => {
    console.error('Falha ao iniciar servidor Agro Real Gestão:', err);
    process.exit(1);
  });
}
