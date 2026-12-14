import { z } from 'zod';

const serverEnvSchema = z.object({
  WHATSAPP_SERVER_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  WHATSAPP_PROVIDER: z.string().trim().min(1).default('hmac-webhook'),
  WHATSAPP_WEBHOOK_SECRET: z.string().default(''),
  WHATSAPP_API_BASE_URL: z.string().trim().default(''),
  WHATSAPP_API_TOKEN: z.string().default(''),
  WHATSAPP_ALLOWED_MEDIA_HOSTS: z.string().default(''),
  OPENROUTER_API_KEY: z.string().default(''),
  OPENROUTER_BASE_URL: z.string().trim().default('https://openrouter.ai/api/v1'),
  OPENROUTER_MODEL: z.string().trim().default('google/gemini-2.5-flash'),
  TRANSCRIPTION_API_URL: z.string().trim().default(''),
  TRANSCRIPTION_API_KEY: z.string().default(''),
  TRANSCRIPTION_MODEL: z.string().trim().default('whisper-1'),
  STOCK_REQUESTS_STORE_PATH: z.string().trim().default('server/data/stock-requests.json'),
  ADMIN_ALLOWED_EMAILS: z.string().default('hpff999@gmail.com'),
  MAX_AUDIO_BYTES: z.coerce.number().int().min(1024).max(25 * 1024 * 1024).default(10 * 1024 * 1024),
});

export interface ServerEnv {
  port: number;
  whatsappProvider: string;
  whatsappWebhookSecret: string;
  whatsappApiBaseUrl: string;
  whatsappApiToken: string;
  whatsappAllowedMediaHosts: string[];
  openRouterApiKey: string;
  openRouterBaseUrl: string;
  openRouterModel: string;
  transcriptionApiUrl: string;
  transcriptionApiKey: string;
  transcriptionModel: string;
  stockRequestsStorePath: string;
  adminAllowedEmails: string[];
  maxAudioBytes: number;
}

export function loadServerEnv(source: Record<string, string | undefined> = process.env): ServerEnv {
  const parsed = serverEnvSchema.parse(source);
  return {
    port: parsed.WHATSAPP_SERVER_PORT,
    whatsappProvider: parsed.WHATSAPP_PROVIDER,
    whatsappWebhookSecret: parsed.WHATSAPP_WEBHOOK_SECRET,
    whatsappApiBaseUrl: parsed.WHATSAPP_API_BASE_URL.replace(/\/+$/, ''),
    whatsappApiToken: parsed.WHATSAPP_API_TOKEN,
    whatsappAllowedMediaHosts: parsed.WHATSAPP_ALLOWED_MEDIA_HOSTS.split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
    openRouterApiKey: parsed.OPENROUTER_API_KEY,
    openRouterBaseUrl: parsed.OPENROUTER_BASE_URL.replace(/\/+$/, ''),
    openRouterModel: parsed.OPENROUTER_MODEL,
    transcriptionApiUrl: parsed.TRANSCRIPTION_API_URL,
    transcriptionApiKey: parsed.TRANSCRIPTION_API_KEY,
    transcriptionModel: parsed.TRANSCRIPTION_MODEL,
    stockRequestsStorePath: parsed.STOCK_REQUESTS_STORE_PATH,
    adminAllowedEmails: parsed.ADMIN_ALLOWED_EMAILS.split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
    maxAudioBytes: parsed.MAX_AUDIO_BYTES,
  };
}
