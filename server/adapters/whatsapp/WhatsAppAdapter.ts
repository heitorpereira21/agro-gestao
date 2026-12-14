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

/**
 * Provider-agnostic WhatsApp adapter contract.
 * Keeps provider payload formats, signature headers, and media fetching isolated from business logic.
 */
export interface WhatsAppAdapter {
  readonly providerName: string;
  verifyAuthenticity(input: WebhookAuthenticityInput): boolean;
  parseWebhook(payload: unknown): ParsedWebhookResult;
  fetchAudioBuffer(message: NormalizedWebhookAudioMessage): Promise<DownloadedAudioMedia>;
}
