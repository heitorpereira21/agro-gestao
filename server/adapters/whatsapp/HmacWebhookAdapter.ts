import crypto from 'node:crypto';
import {
  NormalizedWebhookAudioMessage,
  NormalizedWebhookTextMessage,
  ParsedWebhookResult,
} from '../../types/whatsappAudio';
import { normalizePhoneToE164 } from '../../utils/phone';
import {
  assertSafeMediaUrl,
  assertValidAudioMimeType,
  AudioValidationError,
  DnsLookupFn,
  readBoundedResponseBuffer,
} from './mediaDownloadGuard';
import {
  DownloadedAudioMedia,
  WebhookAuthenticityInput,
  WhatsAppAdapter,
  WhatsAppConnectionDiagnostics,
} from './WhatsAppAdapter';

export interface HmacWebhookAdapterOptions {
  providerName?: string;
  webhookSecret: string;
  apiBaseUrl?: string;
  apiToken?: string;
  allowedMediaHosts?: string[];
  maxAudioBytes?: number;
  fetchImpl?: typeof fetch;
  dnsLookup?: DnsLookupFn;
}

function getHeaderValue(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string {
  const lowerTarget = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lowerTarget) {
      return Array.isArray(v) ? (v[0] ?? '') : (v ?? '');
    }
  }
  return '';
}

function extractPhoneFromJidOrRaw(raw: string): string {
  return normalizePhoneToE164(raw);
}

/**
 * Default webhook adapter supporting HMAC-SHA256 verification and normalized JSON payloads
 * (generic audio webhook or Evolution-style `messages.upsert` payload without assuming provider config).
 */
export class HmacWebhookAdapter implements WhatsAppAdapter {
  public readonly providerName: string;
  private readonly webhookSecret: string;
  private readonly apiBaseUrlHost: string;
  private readonly apiToken: string;
  private readonly allowedMediaHosts: string[];
  private readonly maxAudioBytes: number;
  private readonly fetchImpl: typeof fetch;
  private readonly dnsLookup?: DnsLookupFn;

  constructor(options: HmacWebhookAdapterOptions) {
    this.providerName = options.providerName ?? 'hmac-webhook';
    this.webhookSecret = options.webhookSecret.trim();
    this.apiToken = options.apiToken?.trim() ?? '';
    this.allowedMediaHosts = options.allowedMediaHosts ?? [];
    this.maxAudioBytes = options.maxAudioBytes ?? 10 * 1024 * 1024;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.dnsLookup = options.dnsLookup;

    if (options.apiBaseUrl) {
      try {
        this.apiBaseUrlHost = new URL(options.apiBaseUrl).hostname.toLowerCase();
      } catch {
        this.apiBaseUrlHost = '';
      }
    } else {
      this.apiBaseUrlHost = '';
    }
  }

  public verifyAuthenticity(input: WebhookAuthenticityInput): boolean {
    if (!this.webhookSecret) {
      return false;
    }

    const rawSigHeader =
      getHeaderValue(input.headers, 'x-whatsapp-signature') ||
      getHeaderValue(input.headers, 'x-hub-signature-256');
    if (!rawSigHeader) {
      return false;
    }

    const providedHex = rawSigHeader.replace(/^sha256=/i, '').trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(providedHex)) {
      return false;
    }

    const expectedHex = crypto
      .createHmac('sha256', this.webhookSecret)
      .update(input.rawBody)
      .digest('hex');

    const providedBuf = Buffer.from(providedHex, 'hex');
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    if (providedBuf.length !== expectedBuf.length) {
      return false;
    }
    return crypto.timingSafeEqual(providedBuf, expectedBuf);
  }

  public parseWebhook(payload: unknown): ParsedWebhookResult {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return { kind: 'IGNORED', reason: 'Payload inválido ou vazio.' };
    }

    const record = payload as Record<string, unknown>;

    // 1. Generic normalized webhook contract (audio or text)
    if (typeof record.messageId === 'string' && typeof record.from === 'string') {
      const eventName = typeof record.event === 'string' ? record.event : 'message.received';
      const senderPhone = extractPhoneFromJidOrRaw(record.from);
      if (!senderPhone) {
        return { kind: 'IGNORED', reason: 'Remetente inválido.' };
      }

      const audioObj =
        record.audio && typeof record.audio === 'object'
          ? (record.audio as Record<string, unknown>)
          : null;
      if (audioObj) {
        const normalized: NormalizedWebhookAudioMessage = {
          channel: 'AUDIO',
          provider: this.providerName,
          messageId: record.messageId.trim(),
          senderPhone,
          senderDisplayName:
            typeof record.senderName === 'string' ? record.senderName.trim() : undefined,
          receivedAtIso:
            typeof record.timestamp === 'string'
              ? record.timestamp
              : new Date().toISOString(),
          audio: {
            mediaUrl: typeof audioObj.url === 'string' ? audioObj.url.trim() : undefined,
            base64Data: typeof audioObj.base64 === 'string' ? audioObj.base64.trim() : undefined,
            mimeType: typeof audioObj.mimeType === 'string' ? audioObj.mimeType : 'audio/ogg',
            fileSizeBytes:
              typeof audioObj.sizeBytes === 'number' ? audioObj.sizeBytes : undefined,
            sha256: typeof audioObj.sha256 === 'string' ? audioObj.sha256 : undefined,
          },
          rawEventType: eventName,
        };

        return { kind: 'AUDIO_MESSAGE', message: normalized };
      }

      const rawText =
        typeof record.text === 'string'
          ? record.text.trim()
          : typeof record.body === 'string'
            ? record.body.trim()
            : '';
      if (rawText) {
        const textMessage: NormalizedWebhookTextMessage = {
          channel: 'TEXT',
          provider: this.providerName,
          messageId: record.messageId.trim(),
          senderPhone,
          senderDisplayName:
            typeof record.senderName === 'string' ? record.senderName.trim() : undefined,
          receivedAtIso:
            typeof record.timestamp === 'string'
              ? record.timestamp
              : new Date().toISOString(),
          text: rawText,
          rawEventType: eventName,
        };
        return { kind: 'TEXT_MESSAGE', message: textMessage };
      }

      return { kind: 'IGNORED', reason: `Evento ${eventName} sem bloco de áudio ou texto.` };
    }

    // 2. Evolution-like webhook contract (`messages.upsert`), only parsed if delivered via webhook
    if (record.event === 'messages.upsert' && record.data && typeof record.data === 'object') {
      const data = record.data as Record<string, unknown>;
      const key =
        data.key && typeof data.key === 'object'
          ? (data.key as Record<string, unknown>)
          : null;
      const msg =
        data.message && typeof data.message === 'object'
          ? (data.message as Record<string, unknown>)
          : null;

      if (!key || key.fromMe === true) {
        return { kind: 'IGNORED', reason: 'Mensagem própria ou chave ausente.' };
      }

      const remoteJid = typeof key.remoteJid === 'string' ? key.remoteJid : '';
      if (!remoteJid || remoteJid.endsWith('@g.us') || remoteJid === 'status@broadcast') {
        return { kind: 'IGNORED', reason: 'Mensagens de grupo, status ou sem remetente individual ignoradas.' };
      }

      const msgId = typeof key.id === 'string' ? key.id.trim() : '';
      const senderPhone = extractPhoneFromJidOrRaw(remoteJid);
      if (!msgId || !senderPhone) {
        return { kind: 'IGNORED', reason: 'Identificador ou telefone do remetente ausente.' };
      }

      const tsSec =
        typeof data.messageTimestamp === 'number' ? data.messageTimestamp : Math.floor(Date.now() / 1000);

      const audioMsg =
        msg?.audioMessage && typeof msg.audioMessage === 'object'
          ? (msg.audioMessage as Record<string, unknown>)
          : null;
      if (audioMsg) {
        const normalized: NormalizedWebhookAudioMessage = {
          channel: 'AUDIO',
          provider: this.providerName,
          messageId: msgId,
          senderPhone,
          senderDisplayName: typeof data.pushName === 'string' ? data.pushName.trim() : undefined,
          receivedAtIso: new Date(tsSec * 1000).toISOString(),
          audio: {
            mediaUrl: typeof audioMsg.url === 'string' ? audioMsg.url.trim() : undefined,
            base64Data:
              typeof audioMsg.base64 === 'string' ? audioMsg.base64.trim() : undefined,
            mimeType:
              typeof audioMsg.mimetype === 'string' ? audioMsg.mimetype : 'audio/ogg',
            fileSizeBytes:
              typeof audioMsg.fileLength === 'number' ? audioMsg.fileLength : undefined,
          },
          rawEventType: 'messages.upsert',
        };

        return { kind: 'AUDIO_MESSAGE', message: normalized };
      }

      const extendedTextObj =
        msg?.extendedTextMessage && typeof msg.extendedTextMessage === 'object'
          ? (msg.extendedTextMessage as Record<string, unknown>)
          : null;
      const textBody =
        typeof msg?.conversation === 'string'
          ? msg.conversation.trim()
          : typeof extendedTextObj?.text === 'string'
            ? extendedTextObj.text.trim()
            : '';
      if (textBody) {
        const textMsg: NormalizedWebhookTextMessage = {
          channel: 'TEXT',
          provider: this.providerName,
          messageId: msgId,
          senderPhone,
          senderDisplayName: typeof data.pushName === 'string' ? data.pushName.trim() : undefined,
          receivedAtIso: new Date(tsSec * 1000).toISOString(),
          text: textBody,
          rawEventType: 'messages.upsert',
        };
        return { kind: 'TEXT_MESSAGE', message: textMsg };
      }

      return { kind: 'IGNORED', reason: 'Mensagem recebida não é texto nem áudio.' };
    }

    return { kind: 'IGNORED', reason: 'Evento de webhook não corresponde a áudio suportado.' };
  }

  public async fetchAudioBuffer(
    message: NormalizedWebhookAudioMessage
  ): Promise<DownloadedAudioMedia> {
    const declaredMime = assertValidAudioMimeType(message.audio.mimeType);

    if (
      typeof message.audio.fileSizeBytes === 'number' &&
      message.audio.fileSizeBytes > this.maxAudioBytes
    ) {
      throw new AudioValidationError(
        `Tamanho declarado do áudio (${message.audio.fileSizeBytes} bytes) excede o máximo permitido.`,
        413
      );
    }

    if (message.audio.base64Data) {
      const rawBase64 = message.audio.base64Data.replace(/^data:[^;]+;base64,/i, '');
      const approxBytes = Math.floor((rawBase64.length * 3) / 4);
      if (approxBytes > this.maxAudioBytes) {
        throw new AudioValidationError(
          `Payload base64 de áudio excede o limite permitido de ${this.maxAudioBytes} bytes.`,
          413
        );
      }
      const buffer = Buffer.from(rawBase64, 'base64');
      if (buffer.byteLength === 0 || buffer.byteLength > this.maxAudioBytes) {
        throw new AudioValidationError('Buffer de áudio inválido ou fora do limite permitido.', 400);
      }
      return {
        buffer,
        mimeType: declaredMime,
        sizeBytes: buffer.byteLength,
      };
    }

    if (!message.audio.mediaUrl) {
      throw new AudioValidationError('Mensagem de áudio sem URL de download ou base64.', 400);
    }

    const parsedUrl = await assertSafeMediaUrl(message.audio.mediaUrl, {
      allowedHosts: this.allowedMediaHosts,
      dnsLookup: this.dnsLookup,
    });

    const headers: Record<string, string> = {};
    if (this.apiToken && this.apiBaseUrlHost && parsedUrl.hostname.toLowerCase() === this.apiBaseUrlHost) {
      headers.Authorization = `Bearer ${this.apiToken}`;
    }

    const response = await this.fetchImpl(parsedUrl.toString(), {
      method: 'GET',
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(20000),
    });

    if (response.status >= 300 && response.status < 400) {
      throw new AudioValidationError('Redirecionamento HTTP não permitido no download de áudio.', 400);
    }

    if (!response.ok) {
      throw new AudioValidationError(
        `Falha ao baixar áudio do provedor (HTTP ${response.status}).`,
        502
      );
    }

    const responseMime = response.headers.get('content-type');
    const effectiveMime = responseMime
      ? assertValidAudioMimeType(responseMime)
      : declaredMime;

    const buffer = await readBoundedResponseBuffer(response, this.maxAudioBytes);

    if (message.audio.sha256) {
      const actualHash = crypto.createHash('sha256').update(buffer).digest('hex');
      if (actualHash !== message.audio.sha256.toLowerCase()) {
        throw new AudioValidationError('Integridade SHA-256 do arquivo de áudio falhou.', 400);
      }
    }

    return {
      buffer,
      mimeType: effectiveMime,
      sizeBytes: buffer.byteLength,
    };
  }

  public async checkDiagnostics(): Promise<WhatsAppConnectionDiagnostics> {
    return {
      apiConfigured: Boolean(this.apiBaseUrlHost),
      apiAvailable: true,
      sessionName: this.providerName,
      sessionStatus: 'WEBHOOK_ONLY',
      connectedPhoneMasked: undefined,
      webhookConfigured: false,
    };
  }
}
