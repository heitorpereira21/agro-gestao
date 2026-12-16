import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { GroqExtractionProvider } from './adapters/ai/GroqExtractionProvider';
import { createConfiguredTranscriptionProvider } from './adapters/ai/TranscriptionProvider';
import { HmacWebhookAdapter } from './adapters/whatsapp/HmacWebhookAdapter';
import { WahaAdapter } from './adapters/whatsapp/WahaAdapter';
import { WhatsAppAdapter } from './adapters/whatsapp/WhatsAppAdapter';
import { createWhatsAppAudioApp } from './app';
import { loadServerEnv } from './config/env';
import { createSafeLogger } from './config/logger';
import { FileStockRequestRepository } from './repositories/FileStockRequestRepository';
import { FirestoreRestStockGateway } from './services/firestoreRestGateway';
import { WhatsAppAudioIntakeService } from './services/whatsappAudioIntakeService';

function buildWhatsAppAdapter(
  env: ReturnType<typeof loadServerEnv>,
  logger: ReturnType<typeof createSafeLogger>
): WhatsAppAdapter {
  const common = {
    allowedMediaHosts: env.whatsappAllowedMediaHosts,
    maxAudioBytes: env.maxAudioBytes,
  };

  if (env.whatsappProvider === 'waha') {
    return new WahaAdapter({
      providerName: 'waha',
      baseUrl: env.wahaBaseUrl,
      sessionName: env.wahaSessionName,
      apiKey: env.wahaApiKey,
      webhookSecret: env.wahaWebhookSecret,
      webhookPublicUrl: env.wahaWebhookPublicUrl,
      webhookCustomHeaderName: env.wahaWebhookCustomHeaderName,
      maxAudioDurationSeconds: env.maxAudioDurationSeconds,
      requestTimeoutMs: env.wahaRequestTimeoutMs,
      reconnectAttempts: env.wahaReconnectAttempts,
      ...common,
    });
  }

  return new HmacWebhookAdapter({
    providerName: env.whatsappProvider,
    webhookSecret: env.whatsappWebhookSecret,
    apiBaseUrl: env.whatsappApiBaseUrl,
    apiToken: env.whatsappApiToken,
    ...common,
  });
}

export function bootstrapWhatsAppServer() {
  const env = loadServerEnv();
  const logger = createSafeLogger();
  if (env.transcriptionProvider === 'groq' && !env.groqApiKey.trim()) {
    logger.warn('transcription_provider_unconfigured', {
      provider: 'groq',
      missingVariable: 'GROQ_API_KEY',
    });
  }
  const repository = new FileStockRequestRepository(env.stockRequestsStorePath);
  const adapter = buildWhatsAppAdapter(env, logger);
  const transcriptionProvider = createConfiguredTranscriptionProvider({
    mode: env.transcriptionProvider,
    transcriptionApiUrl: env.transcriptionApiUrl,
    transcriptionApiKey: env.transcriptionApiKey,
    transcriptionModel: env.transcriptionModel,
    groqApiKey: env.groqApiKey,
    geminiApiKey: env.geminiApiKey,
    geminiModel: env.geminiTranscriptionModel,
    timeoutMs: env.transcriptionTimeoutMs,
  });
  // Interpretação de mensagens: Groq (mesma chave já usada na transcrição,
  // mas etapa independente). A transcrição continua intocada.
  const extractionProvider = new GroqExtractionProvider({
    apiKey: env.groqApiKey,
    model: env.groqInterpretationModel,
    timeoutMs: env.groqInterpretationTimeoutMs,
    maxRetries: env.groqInterpretationMaxRetries,
  });

  const sendReply = async (
    toPhoneE164: string,
    text: string,
    wahaChatId?: string,
    purpose?: 'clarification'
  ): Promise<boolean> => {
    if (!env.whatsappReplyEnabled && purpose !== 'clarification') {
      return false;
    }
    const result = await adapter.sendTextMessage?.({
      toPhoneE164,
      toChatId: wahaChatId,
      text,
    });
    if (!result?.sent) {
      logger.warn('whatsapp_reply_failed', {
        reason: result?.reason,
        provider: adapter.providerName,
      });
    }
    return Boolean(result?.sent);
  };

  const intakeService = new WhatsAppAudioIntakeService({
    adapter,
    transcriptionProvider,
    extractionProvider,
    repository,
    logger,
    sendReply,
    replyOnReceive: env.whatsappReplyOnReceive,
  });
  const stockGateway = new FirestoreRestStockGateway();

  const app = createWhatsAppAudioApp({
    adapter,
    intakeService,
    repository,
    logger,
    allowedAdminEmails: env.adminAllowedEmails,
    allowAdminSelfApproval: env.allowAdminSelfApproval,
    stockGateway,
    sendReply,
    whatsappReplyOnDecision: env.whatsappReplyOnDecision,
    corsAllowedOrigins: env.corsAllowedOrigins,
    webhookRateLimitPerMinute: env.webhookRateLimitPerMinute,
    apiRateLimitPerMinute: env.apiRateLimitPerMinute,
    diagnosticsConfig: {
      webhookPublicUrl: env.wahaWebhookPublicUrl,
      webhookSecretConfigured: Boolean(env.whatsappWebhookSecret),
    },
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

  const httpServer = app.listen(listenPort, '0.0.0.0', () => {
    logger.info('agro_real_server_started', {
      port: listenPort,
      provider: env.whatsappProvider,
      mode: process.env.NODE_ENV === 'production' ? 'production' : 'development',
    });
  });

  // Encerramento gracioso para Docker (SIGTERM) e Ctrl+C (SIGINT): para de
  // aceitar novas conexões, finaliza as em andamento e encerra o processo.
  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info('agro_real_server_shutdown', { signal });
    httpServer.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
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
