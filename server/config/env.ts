import { z } from 'zod';

const serverEnvSchema = z.object({
  WHATSAPP_SERVER_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  WHATSAPP_PROVIDER: z.string().trim().min(1).default('waha'),
  WHATSAPP_WEBHOOK_SECRET: z.string().default(''),
  WHATSAPP_API_BASE_URL: z.string().trim().default(''),
  WHATSAPP_API_TOKEN: z.string().default(''),
  WHATSAPP_ALLOWED_MEDIA_HOSTS: z.string().default(''),
  WHATSAPP_REPLY_ENABLED: z.string().default('false'),
  WHATSAPP_REPLY_ON_RECEIVE: z.string().default('true'),
  WHATSAPP_REPLY_ON_DECISION: z.string().default('true'),

  WAHA_BASE_URL: z.string().trim().default(''),
  WAHA_SESSION_NAME: z.string().trim().default('default'),
  WAHA_API_KEY: z.string().default(''),
  WAHA_WEBHOOK_PUBLIC_URL: z.string().trim().default(''),
  WAHA_WEBHOOK_SECRET: z.string().default(''),
  WAHA_WEBHOOK_CUSTOM_HEADER_NAME: z.string().trim().default(''),
  WAHA_RECONNECT_ATTEMPTS: z.coerce.number().int().min(0).max(10).default(3),
  WAHA_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(15000),

  OPENROUTER_API_KEY: z.string().default(''),
  OPENROUTER_BASE_URL: z.string().trim().default('https://openrouter.ai/api/v1'),
  OPENROUTER_MODEL: z.string().trim().default('google/gemini-2.5-flash'),
  OPENROUTER_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(25000),
  OPENROUTER_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(2),

  TRANSCRIPTION_PROVIDER: z.enum(['auto', 'openai', 'gemini', 'groq']).default('groq'),
  TRANSCRIPTION_API_URL: z.string().trim().default(''),
  TRANSCRIPTION_API_KEY: z.string().default(''),
  TRANSCRIPTION_MODEL: z.string().trim().default(''),
  TRANSCRIPTION_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(25000),
  GROQ_API_KEY: z.string().default(''),
  GEMINI_API_KEY: z.string().default(''),
  GEMINI_TRANSCRIPTION_MODEL: z.string().trim().default('gemini-2.5-flash'),

  MAX_AUDIO_BYTES: z.coerce.number().int().min(1024).max(25_000_000).default(10 * 1024 * 1024),
  MAX_AUDIO_DURATION_SECONDS: z.coerce.number().int().min(5).max(1800).default(300),
  MAX_TEXT_LENGTH: z.coerce.number().int().min(50).max(10000).default(2000),
  PROCESSING_TIMEOUT_MS: z.coerce.number().int().min(5000).max(3600000).default(120000),

  FIREBASE_PROJECT_ID: z.string().trim().default(''),
  FIREBASE_DATABASE_ID: z.string().trim().default(''),
  FIREBASE_SERVICE_ACCOUNT_JSON: z.string().default(''),
  FIREBASE_CLIENT_EMAIL: z.string().trim().default(''),
  FIREBASE_PRIVATE_KEY: z.string().default(''),

  STOCK_REQUESTS_STORE_PATH: z.string().trim().default('server/data/stock-requests.json'),
  ADMIN_ALLOWED_EMAILS: z.string().default('hpff999@gmail.com'),
  ALLOW_ADMIN_SELF_APPROVAL: z.string().default('false'),

  // Origens autorizadas para chamadas de API cross-origin (ex.: app desktop).
  // Vazio = sem CORS (somente mesma origem), que é o padrão da implantação web.
  CORS_ALLOWED_ORIGINS: z.string().default(''),
  WEBHOOK_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(0).max(100000).default(300),
  API_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(0).max(100000).default(120),
});

function parseBoolFlag(raw: string, fallback = false): boolean {
  const clean = raw.trim().toLowerCase();
  if (!clean) return fallback;
  return clean === 'true' || clean === '1' || clean === 'yes';
}

export interface ServerEnv {
  port: number;
  whatsappProvider: string;
  whatsappWebhookSecret: string;
  whatsappApiBaseUrl: string;
  whatsappApiToken: string;
  whatsappAllowedMediaHosts: string[];
  whatsappReplyEnabled: boolean;
  whatsappReplyOnReceive: boolean;
  whatsappReplyOnDecision: boolean;

  wahaBaseUrl: string;
  wahaSessionName: string;
  wahaApiKey: string;
  wahaWebhookPublicUrl: string;
  wahaWebhookSecret: string;
  wahaWebhookCustomHeaderName: string;
  wahaReconnectAttempts: number;
  wahaRequestTimeoutMs: number;

  openRouterApiKey: string;
  openRouterBaseUrl: string;
  openRouterModel: string;
  openRouterTimeoutMs: number;
  openRouterMaxRetries: number;

  transcriptionProvider: 'auto' | 'openai' | 'gemini' | 'groq';
  transcriptionApiUrl: string;
  transcriptionApiKey: string;
  transcriptionModel: string;
  transcriptionTimeoutMs: number;
  groqApiKey: string;
  geminiApiKey: string;
  geminiTranscriptionModel: string;

  maxAudioBytes: number;
  maxAudioDurationSeconds: number;
  maxTextLength: number;
  processingTimeoutMs: number;

  firebaseProjectId: string;
  firebaseDatabaseId: string;
  firebaseServiceAccountJson: string;
  firebaseClientEmail: string;
  firebasePrivateKey: string;

  stockRequestsStorePath: string;
  adminAllowedEmails: string[];
  allowAdminSelfApproval: boolean;

  corsAllowedOrigins: string[];
  webhookRateLimitPerMinute: number;
  apiRateLimitPerMinute: number;
}

export function loadServerEnv(source: Record<string, string | undefined> = process.env): ServerEnv {
  const parsed = serverEnvSchema.parse(source);
  const effectiveBaseUrl = (parsed.WAHA_BASE_URL || parsed.WHATSAPP_API_BASE_URL).replace(/\/+$/, '');
  const effectiveApiKey = parsed.WAHA_API_KEY || parsed.WHATSAPP_API_TOKEN;
  const effectiveWebhookSecret = parsed.WAHA_WEBHOOK_SECRET || parsed.WHATSAPP_WEBHOOK_SECRET;

  return {
    port: parsed.WHATSAPP_SERVER_PORT,
    whatsappProvider: parsed.WHATSAPP_PROVIDER,
    whatsappWebhookSecret: effectiveWebhookSecret,
    whatsappApiBaseUrl: effectiveBaseUrl,
    whatsappApiToken: effectiveApiKey,
    whatsappAllowedMediaHosts: parsed.WHATSAPP_ALLOWED_MEDIA_HOSTS.split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
    whatsappReplyEnabled: parseBoolFlag(parsed.WHATSAPP_REPLY_ENABLED, false),
    whatsappReplyOnReceive: parseBoolFlag(parsed.WHATSAPP_REPLY_ON_RECEIVE, true),
    whatsappReplyOnDecision: parseBoolFlag(parsed.WHATSAPP_REPLY_ON_DECISION, true),

    wahaBaseUrl: effectiveBaseUrl,
    wahaSessionName: parsed.WAHA_SESSION_NAME || 'default',
    wahaApiKey: effectiveApiKey,
    wahaWebhookPublicUrl: parsed.WAHA_WEBHOOK_PUBLIC_URL.replace(/\/+$/, ''),
    wahaWebhookSecret: effectiveWebhookSecret,
    wahaWebhookCustomHeaderName: parsed.WAHA_WEBHOOK_CUSTOM_HEADER_NAME.toLowerCase(),
    wahaReconnectAttempts: parsed.WAHA_RECONNECT_ATTEMPTS,
    wahaRequestTimeoutMs: parsed.WAHA_REQUEST_TIMEOUT_MS,

    openRouterApiKey: parsed.OPENROUTER_API_KEY,
    openRouterBaseUrl: parsed.OPENROUTER_BASE_URL.replace(/\/+$/, ''),
    openRouterModel: parsed.OPENROUTER_MODEL,
    openRouterTimeoutMs: parsed.OPENROUTER_TIMEOUT_MS,
    openRouterMaxRetries: parsed.OPENROUTER_MAX_RETRIES,

    transcriptionProvider: parsed.TRANSCRIPTION_PROVIDER,
    transcriptionApiUrl: parsed.TRANSCRIPTION_API_URL,
    transcriptionApiKey: parsed.TRANSCRIPTION_API_KEY,
    transcriptionModel: parsed.TRANSCRIPTION_MODEL,
    transcriptionTimeoutMs: parsed.TRANSCRIPTION_TIMEOUT_MS,
    groqApiKey: parsed.GROQ_API_KEY,
    geminiApiKey: parsed.GEMINI_API_KEY,
    geminiTranscriptionModel: parsed.GEMINI_TRANSCRIPTION_MODEL,

    maxAudioBytes: parsed.MAX_AUDIO_BYTES,
    maxAudioDurationSeconds: parsed.MAX_AUDIO_DURATION_SECONDS,
    maxTextLength: parsed.MAX_TEXT_LENGTH,
    processingTimeoutMs: parsed.PROCESSING_TIMEOUT_MS,

    firebaseProjectId: parsed.FIREBASE_PROJECT_ID,
    firebaseDatabaseId: parsed.FIREBASE_DATABASE_ID,
    firebaseServiceAccountJson: parsed.FIREBASE_SERVICE_ACCOUNT_JSON,
    firebaseClientEmail: parsed.FIREBASE_CLIENT_EMAIL,
    firebasePrivateKey: parsed.FIREBASE_PRIVATE_KEY,

    stockRequestsStorePath: parsed.STOCK_REQUESTS_STORE_PATH,
    adminAllowedEmails: parsed.ADMIN_ALLOWED_EMAILS.split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
    allowAdminSelfApproval: parseBoolFlag(parsed.ALLOW_ADMIN_SELF_APPROVAL, false),

    corsAllowedOrigins: parsed.CORS_ALLOWED_ORIGINS.split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
    webhookRateLimitPerMinute: parsed.WEBHOOK_RATE_LIMIT_PER_MINUTE,
    apiRateLimitPerMinute: parsed.API_RATE_LIMIT_PER_MINUTE,
  };
}
