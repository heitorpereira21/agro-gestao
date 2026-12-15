import {
  NormalizedWebhookAudioMessage,
  ParsedWebhookResult,
} from '../../types/whatsappAudio';

export interface WebhookAuthenticityInput {
  headers: Record<string, string | string[] | undefined>;
  rawBody: Buffer;
}

export interface DownloadedAudioMedia {
  buffer: Buffer;
  mimeType: string;
  sizeBytes: number;
}

export interface WhatsAppSendTextInput {
  toPhoneE164?: string;
  toChatId?: string;
  text: string;
  replyToMessageId?: string;
}

export interface WhatsAppSendTextResult {
  sent: boolean;
  messageId?: string;
  reason?: string;
}

export interface WhatsAppConnectionDiagnostics {
  apiConfigured: boolean;
  apiAvailable: boolean;
  sessionName: string;
  sessionStatus: string;
  connectedPhoneMasked?: string;
  webhookConfigured: boolean;
  errorMessage?: string;
}

/**
 * Provider-agnostic WhatsApp adapter contract.
 * Keeps provider payload formats, signature headers, media fetching, diagnostics,
 * and outbound notifications isolated from business logic.
 */
export interface WhatsAppAdapter {
  readonly providerName: string;
  verifyAuthenticity(input: WebhookAuthenticityInput): boolean;
  parseWebhook(payload: unknown): ParsedWebhookResult;
  resolveSenderPhone?(wahaChatId: string): Promise<string | null>;
  fetchAudioBuffer(message: NormalizedWebhookAudioMessage): Promise<DownloadedAudioMedia>;
  sendTextMessage?(input: WhatsAppSendTextInput): Promise<WhatsAppSendTextResult>;
  checkDiagnostics?(): Promise<WhatsAppConnectionDiagnostics>;
}
