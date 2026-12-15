import crypto from 'node:crypto';
import {
  NormalizedWebhookAudioMessage,
  NormalizedWebhookTextMessage,
  ParsedWebhookResult,
} from '../../types/whatsappAudio';
import { maskE164Phone, normalizePhoneToE164 } from '../../utils/phone';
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
  WhatsAppSendTextInput,
  WhatsAppSendTextResult,
} from './WhatsAppAdapter';

export interface WahaAdapterOptions {
  providerName?: string;
  baseUrl: string;
  sessionName: string;
  apiKey?: string;
  webhookSecret: string;
  webhookPublicUrl?: string;
  webhookCustomHeaderName?: string;
  allowedMediaHosts?: string[];
  maxAudioBytes?: number;
  maxAudioDurationSeconds?: number;
  requestTimeoutMs?: number;
  reconnectAttempts?: number;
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

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf-8');
  const bufB = Buffer.from(b, 'utf-8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyHexHmac(
  rawBody: Buffer,
  secret: string,
  providedHeader: string,
  algorithm: 'sha512' | 'sha256'
): boolean {
  const expectedLen = algorithm === 'sha512' ? 128 : 64;
  const cleaned = providedHeader.replace(/^(sha512|sha256)=/i, '').trim().toLowerCase();
  if (!/^[0-9a-f]+$/.test(cleaned) || cleaned.length !== expectedLen) {
    return false;
  }
  const expectedHex = crypto.createHmac(algorithm, secret).update(rawBody).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(cleaned, 'hex'), Buffer.from(expectedHex, 'hex'));
}

function isIgnoredChatJid(jid: string): boolean {
  const lower = jid.trim().toLowerCase();
  return (
    !lower ||
    lower === 'status@broadcast' ||
    lower.endsWith('@g.us') ||
    lower.endsWith('@broadcast') ||
    lower.endsWith('@newsletter')
  );
}

function isDirectChatJid(jid: string): boolean {
  return /^\d+(?::\d+)?@(lid|c\.us|s\.whatsapp\.net)$/i.test(jid.trim());
}

function isLidJid(jid: string): boolean {
  return /^\d+@lid$/i.test(jid.trim());
}

function phoneFromPn(value: unknown): string | null {
  if (typeof value !== 'string' || !/@c\.us$/i.test(value.trim())) return null;
  return normalizePhoneToE164(value);
}

function phoneFromContact(value: unknown, requestedLid: string): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const contact = value as Record<string, unknown>;
  const id = typeof contact.id === 'string' ? contact.id.trim() : '';
  const phoneId = phoneFromPn(id);
  if (phoneId) return phoneId;

  // The number field is trusted only on the exact WAHA contact response for this LID.
  if (id === requestedLid && typeof contact.number === 'string') {
    return normalizePhoneToE164(contact.number);
  }
  return null;
}

function parseTimestampIso(ts: unknown): string {
  if (typeof ts === 'number' && Number.isFinite(ts) && ts > 0) {
    // WAHA payload.timestamp is Unix seconds; webhook top-level timestamp may be ms
    const ms = ts > 1e12 ? ts : ts * 1000;
    return new Date(ms).toISOString();
  }
  if (typeof ts === 'string' && ts.trim()) {
    const parsed = Date.parse(ts);
    if (Number.isFinite(parsed)) {
      return new Date(parsed).toISOString();
    }
  }
  return new Date().toISOString();
}

function isAudioPayload(payload: Record<string, unknown>, media: Record<string, unknown> | null): boolean {
  if (payload.type === 'ptt' || payload.type === 'audio') return true;
  if (!media) return false;
  const mime = typeof media.mimetype === 'string' ? media.mimetype.toLowerCase() : '';
  return mime.startsWith('audio/');
}

/**
 * Adapter for WAHA (WhatsApp HTTP API).
 * Supports WAHA webhook HMAC-SHA512 / HMAC-SHA256 verification, text & audio message parsing,
 * authenticated media download, session diagnostics, and outbound status notifications.
 */
export class WahaAdapter implements WhatsAppAdapter {
  public readonly providerName: string;
  private readonly baseUrl: string;
  private readonly sessionName: string;
  private readonly apiKey: string;
  private readonly webhookSecret: string;
  private readonly webhookPublicUrl: string;
  private readonly webhookCustomHeaderName: string;
  private readonly allowedMediaHosts: string[];
  private readonly maxAudioBytes: number;
  private readonly maxAudioDurationSeconds: number;
  private readonly requestTimeoutMs: number;
  private readonly reconnectAttempts: number;
  private readonly fetchImpl: typeof fetch;
  private readonly dnsLookup?: DnsLookupFn;
  private readonly lidPhoneCache = new Map<
    string,
    { phoneE164: string | null; expiresAt: number }
  >();

  constructor(options: WahaAdapterOptions) {
    this.providerName = options.providerName ?? 'waha';
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.sessionName = options.sessionName.trim() || 'default';
    this.apiKey = options.apiKey?.trim() ?? '';
    this.webhookSecret = options.webhookSecret.trim();
    this.webhookPublicUrl = (options.webhookPublicUrl ?? '').replace(/\/+$/, '');
    this.webhookCustomHeaderName = (options.webhookCustomHeaderName ?? '').trim().toLowerCase();
    this.allowedMediaHosts = options.allowedMediaHosts ?? [];
    this.maxAudioBytes = options.maxAudioBytes ?? 10 * 1024 * 1024;
    this.maxAudioDurationSeconds = options.maxAudioDurationSeconds ?? 300;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 15000;
    this.reconnectAttempts = options.reconnectAttempts ?? 3;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.dnsLookup = options.dnsLookup;
  }

  public verifyAuthenticity(input: WebhookAuthenticityInput): boolean {
    if (!this.webhookSecret) {
      return false;
    }

    // 1. Official WAHA HMAC verification (`X-Webhook-Hmac` + `X-Webhook-Hmac-Algorithm`)
    const wahaHmac = getHeaderValue(input.headers, 'x-webhook-hmac');
    if (wahaHmac) {
      const algHeader = getHeaderValue(input.headers, 'x-webhook-hmac-algorithm').toLowerCase();
      if (algHeader === 'sha256') {
        return verifyHexHmac(input.rawBody, this.webhookSecret, wahaHmac, 'sha256');
      }
      if (!algHeader || algHeader === 'sha512') {
        return verifyHexHmac(input.rawBody, this.webhookSecret, wahaHmac, 'sha512');
      }
      return false;
    }

    // 2. Standard SHA-256 HMAC header (proxies / generic gateways)
    const sha256Header =
      getHeaderValue(input.headers, 'x-whatsapp-signature') ||
      getHeaderValue(input.headers, 'x-hub-signature-256');
    if (sha256Header) {
      return verifyHexHmac(input.rawBody, this.webhookSecret, sha256Header, 'sha256');
    }

    // 3. Explicit custom header secret ONLY when explicitly configured in WAHA_WEBHOOK_CUSTOM_HEADER_NAME
    if (this.webhookCustomHeaderName) {
      const providedSecret = getHeaderValue(input.headers, this.webhookCustomHeaderName);
      if (!providedSecret) return false;
      return timingSafeStringEqual(providedSecret.trim(), this.webhookSecret);
    }

    return false;
  }

  public parseWebhook(payload: unknown): ParsedWebhookResult {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return { kind: 'IGNORED', reason: 'Payload inválido ou vazio.' };
    }

    const record = payload as Record<string, unknown>;
    const eventName = typeof record.event === 'string' ? record.event.trim() : '';
    const session = typeof record.session === 'string' ? record.session.trim() : this.sessionName;

    if (session && this.sessionName && session !== this.sessionName) {
      return {
        kind: 'IGNORED',
        reason: `Evento de sessão divergente (${session} != ${this.sessionName}).`,
      };
    }

    // Session lifecycle events recorded for diagnostics, never processed as stock messages
    if (eventName === 'session.status' && record.payload && typeof record.payload === 'object') {
      const p = record.payload as Record<string, unknown>;
      return {
        kind: 'SESSION_STATUS',
        sessionName: session,
        status: typeof p.status === 'string' ? p.status : 'UNKNOWN',
      };
    }

    // Only process inbound message events from WAHA
    if (eventName !== 'message' && eventName !== 'message.any') {
      return {
        kind: 'IGNORED',
        reason: `Evento WAHA irrelevante ignorado (${eventName || 'desconhecido'}).`,
      };
    }

    const msgPayload =
      record.payload && typeof record.payload === 'object' && !Array.isArray(record.payload)
        ? (record.payload as Record<string, unknown>)
        : null;

    if (!msgPayload) {
      return { kind: 'IGNORED', reason: 'Evento WAHA sem bloco payload.' };
    }

    // Ignore own outbound messages and status broadcasts / groups / newsletters
    if (msgPayload.fromMe === true) {
      return { kind: 'IGNORED', reason: 'Mensagem enviada pelo próprio número (fromMe=true) ignorada.' };
    }

    const rawFrom = typeof msgPayload.from === 'string' ? msgPayload.from.trim() : '';
    const rawChatId = typeof msgPayload.chatId === 'string' ? msgPayload.chatId.trim() : '';
    if (isIgnoredChatJid(rawFrom)) {
      return { kind: 'IGNORED', reason: 'Mensagem de grupo, status ou transmissão ignorada.' };
    }
    if (rawChatId && isIgnoredChatJid(rawChatId)) {
      return { kind: 'IGNORED', reason: 'Mensagem de grupo, status ou transmissão ignorada.' };
    }

    // WAHA uses `from` for the sender; `to` is the recipient and `participant` is group context.
    // Never interpret the numeric portion of an @lid as a phone number.
    const senderPhone = isLidJid(rawFrom)
      ? phoneFromPn(rawChatId) ?? ''
      : normalizePhoneToE164(rawFrom);
    const wahaChatId = isDirectChatJid(rawChatId)
      ? rawChatId
      : isDirectChatJid(rawFrom)
        ? rawFrom
        : undefined;
    const messageId = typeof msgPayload.id === 'string' ? msgPayload.id.trim() : '';
    if ((!senderPhone && !isLidJid(rawFrom)) || !messageId) {
      return { kind: 'IGNORED', reason: 'Identificador da mensagem ou telefone E.164 inválido.' };
    }

    const _data =
      msgPayload._data && typeof msgPayload._data === 'object'
        ? (msgPayload._data as Record<string, unknown>)
        : null;
    const senderDisplayName =
      typeof _data?.notifyName === 'string'
        ? _data.notifyName.trim()
        : typeof _data?.pushName === 'string'
          ? _data.pushName.trim()
          : undefined;
    const receivedAtIso = parseTimestampIso(msgPayload.timestamp ?? record.timestamp);

    const media =
      msgPayload.media && typeof msgPayload.media === 'object' && !Array.isArray(msgPayload.media)
        ? (msgPayload.media as Record<string, unknown>)
        : null;

    if (msgPayload.hasMedia === true && isAudioPayload(msgPayload, media)) {
      const rawUrl = typeof media?.url === 'string' ? media.url.trim() : undefined;
      const base64Data =
        typeof media?.data === 'string'
          ? media.data.trim()
          : typeof media?.base64 === 'string'
            ? media.base64.trim()
            : undefined;
      const mimeType =
        typeof media?.mimetype === 'string' && media.mimetype.trim()
          ? media.mimetype.trim()
          : 'audio/ogg';
      const durationSeconds =
        typeof msgPayload.duration === 'number'
          ? msgPayload.duration
          : typeof _data?.seconds === 'number'
            ? _data.seconds
            : undefined;

      const normalized: NormalizedWebhookAudioMessage = {
        channel: 'AUDIO',
        provider: this.providerName,
        sessionName: session,
        messageId,
        senderPhone,
        wahaChatId,
        senderDisplayName,
        receivedAtIso,
        audio: {
          mediaUrl: rawUrl,
          base64Data,
          mimeType,
          fileSizeBytes: typeof media?.filesize === 'number' ? media.filesize : undefined,
          durationSeconds,
        },
        rawEventType: eventName,
      };
      return { kind: 'AUDIO_MESSAGE', message: normalized };
    }

    if (msgPayload.hasMedia === true && !isAudioPayload(msgPayload, media)) {
      // Non-audio media (image/sticker/document): if caption text exists, process caption only? No, safer to ignore unsupported media unless explicit text message
      return { kind: 'IGNORED', reason: 'Mídia não suportada (somente texto ou áudio são aceitos).' };
    }

    const bodyText = typeof msgPayload.body === 'string' ? msgPayload.body.trim() : '';
    if (!bodyText) {
      return { kind: 'IGNORED', reason: 'Mensagem de texto vazia ignorada.' };
    }

    const textMessage: NormalizedWebhookTextMessage = {
      channel: 'TEXT',
      provider: this.providerName,
      sessionName: session,
      messageId,
      senderPhone,
      wahaChatId,
      senderDisplayName,
      receivedAtIso,
      text: bodyText,
      rawEventType: eventName,
    };

    return { kind: 'TEXT_MESSAGE', message: textMessage };
  }

  public async resolveSenderPhone(wahaChatId: string): Promise<string | null> {
    const lid = wahaChatId.trim();
    if (!isLidJid(lid)) return null;

    const cached = this.lidPhoneCache.get(lid);
    if (cached && cached.expiresAt > Date.now()) return cached.phoneE164;
    if (!this.baseUrl) {
      throw new Error('WAHA_BASE_URL is not configured for LID resolution.');
    }

    const headers: Record<string, string> = {};
    if (this.apiKey) headers['X-Api-Key'] = this.apiKey;

    const fetchJson = async (url: string): Promise<unknown | null> => {
      const response = await this.fetchImpl(url, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(this.requestTimeoutMs),
      });
      if (response.status === 404) return null;
      if (!response.ok) {
        throw new Error(`WAHA returned HTTP ${response.status} during sender lookup.`);
      }
      try {
        return await response.json();
      } catch {
        throw new Error('WAHA returned an invalid sender lookup response.');
      }
    };

    let lidLookupError: unknown;
    try {
      const lidResult = await fetchJson(
        `${this.baseUrl}/api/${encodeURIComponent(this.sessionName)}/lids/${encodeURIComponent(lid)}`
      );
      if (lidResult && typeof lidResult === 'object' && !Array.isArray(lidResult)) {
        const phoneE164 = phoneFromPn((lidResult as Record<string, unknown>).pn);
        if (phoneE164) {
          this.cacheLidPhone(lid, phoneE164, 60 * 60 * 1000);
          return phoneE164;
        }
      }
    } catch (error) {
      lidLookupError = error;
    }

    const contactUrl = new URL(`${this.baseUrl}/api/contacts`);
    contactUrl.searchParams.set('contactId', lid);
    contactUrl.searchParams.set('session', this.sessionName);
    const contactResult = await fetchJson(contactUrl.toString());
    const contactPhone = phoneFromContact(contactResult, lid);
    if (contactPhone) {
      this.cacheLidPhone(lid, contactPhone, 60 * 60 * 1000);
      return contactPhone;
    }

    if (lidLookupError) throw lidLookupError;
    this.cacheLidPhone(lid, null, 15 * 1000);
    return null;
  }

  private cacheLidPhone(lid: string, phoneE164: string | null, ttlMs: number): void {
    if (this.lidPhoneCache.size >= 500 && !this.lidPhoneCache.has(lid)) {
      const oldestKey = this.lidPhoneCache.keys().next().value;
      if (oldestKey) this.lidPhoneCache.delete(oldestKey);
    }
    this.lidPhoneCache.set(lid, { phoneE164, expiresAt: Date.now() + ttlMs });
  }

  public async fetchAudioBuffer(
    message: NormalizedWebhookAudioMessage
  ): Promise<DownloadedAudioMedia> {
    const declaredMime = assertValidAudioMimeType(message.audio.mimeType);

    if (
      typeof message.audio.durationSeconds === 'number' &&
      message.audio.durationSeconds > this.maxAudioDurationSeconds
    ) {
      throw new AudioValidationError(
        `Duração do áudio (${message.audio.durationSeconds}s) excede o máximo permitido (${this.maxAudioDurationSeconds}s).`,
        413
      );
    }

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
      throw new AudioValidationError('Mensagem de áudio WAHA sem URL de mídia ou base64.', 400);
    }

    // Rewrite internal localhost WAHA media path onto configured WAHA baseUrl if WAHA reports localhost:3000 inside Docker
    let candidateUrl = message.audio.mediaUrl;
    if (this.baseUrl) {
      try {
        const mediaParsed = new URL(candidateUrl);
        const wahaParsed = new URL(this.baseUrl);
        if (
          (mediaParsed.hostname === 'localhost' || mediaParsed.hostname === '127.0.0.1') &&
          mediaParsed.pathname.startsWith('/api/files/') &&
          mediaParsed.origin !== wahaParsed.origin
        ) {
          candidateUrl = `${this.baseUrl}${mediaParsed.pathname}${mediaParsed.search}`;
        }
      } catch {
        // Keep original URL to be rejected by assertSafeMediaUrl
      }
    }

    const parsedUrl = await assertSafeMediaUrl(candidateUrl, {
      allowedHosts: this.allowedMediaHosts,
      trustedBaseUrl: this.baseUrl || undefined,
      dnsLookup: this.dnsLookup,
    });

    const headers: Record<string, string> = {};
    if (this.apiKey && this.baseUrl) {
      try {
        const wahaOrigin = new URL(this.baseUrl).origin;
        if (parsedUrl.origin === wahaOrigin) {
          headers['X-Api-Key'] = this.apiKey;
        }
      } catch {
        // ignore invalid baseUrl
      }
    }

    const response = await this.fetchImpl(parsedUrl.toString(), {
      method: 'GET',
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(this.requestTimeoutMs),
    });

    if (response.status >= 300 && response.status < 400) {
      throw new AudioValidationError('Redirecionamento HTTP não permitido no download de áudio.', 400);
    }

    if (!response.ok) {
      throw new AudioValidationError(
        `Falha ao baixar mídia de áudio no WAHA (HTTP ${response.status}).`,
        502
      );
    }

    const responseMime = response.headers.get('content-type');
    const effectiveMime = responseMime
      ? assertValidAudioMimeType(responseMime)
      : declaredMime;

    const buffer = await readBoundedResponseBuffer(response, this.maxAudioBytes);

    return {
      buffer,
      mimeType: effectiveMime,
      sizeBytes: buffer.byteLength,
    };
  }

  public async sendTextMessage(input: WhatsAppSendTextInput): Promise<WhatsAppSendTextResult> {
    if (!this.baseUrl) {
      return { sent: false, reason: 'WAHA_BASE_URL não configurada.' };
    }

    let chatId = '';
    if (input.toChatId) {
      const target = input.toChatId.trim();
      if (!isDirectChatJid(target)) {
        return { sent: false, reason: 'Identificador de conversa WAHA inválido.' };
      }
      chatId = target.replace(/:\d+@/, '@').replace(/@s\.whatsapp\.net$/i, '@c.us');
    } else {
      const e164 = normalizePhoneToE164(input.toPhoneE164 ?? '');
      if (!e164) {
        return { sent: false, reason: 'Telefone de destino inválido.' };
      }
      chatId = `${e164.slice(1)}@c.us`;
    }
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (this.apiKey) {
      headers['X-Api-Key'] = this.apiKey;
    }

    const body: Record<string, unknown> = {
      session: this.sessionName,
      chatId,
      text: input.text.slice(0, 1000),
    };
    if (input.replyToMessageId) {
      body.reply_to = input.replyToMessageId;
    }

    let lastReason = 'Falha desconhecida ao enviar resposta WAHA.';
    for (let attempt = 0; attempt <= Math.min(1, this.reconnectAttempts); attempt += 1) {
      try {
        const res = await this.fetchImpl(`${this.baseUrl}/api/sendText`, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(this.requestTimeoutMs),
        });

        if (res.ok) {
          const data = (await res.json().catch(() => ({}))) as { id?: string };
          return { sent: true, messageId: typeof data.id === 'string' ? data.id : undefined };
        }
        lastReason = `HTTP ${res.status} ao enviar mensagem via WAHA.`;
        if (res.status < 500 && res.status !== 429) {
          break;
        }
      } catch (err) {
        lastReason = err instanceof Error ? err.message : 'Erro de rede ao contatar WAHA.';
      }
    }

    return { sent: false, reason: lastReason };
  }

  public async checkDiagnostics(): Promise<WhatsAppConnectionDiagnostics> {
    if (!this.baseUrl) {
      return {
        apiConfigured: false,
        apiAvailable: false,
        sessionName: this.sessionName,
        sessionStatus: 'NOT_CONFIGURED',
        webhookConfigured: false,
        errorMessage: 'WAHA_BASE_URL não configurada no servidor.',
      };
    }

    const headers: Record<string, string> = {};
    if (this.apiKey) {
      headers['X-Api-Key'] = this.apiKey;
    }

    try {
      const res = await this.fetchImpl(
        `${this.baseUrl}/api/sessions/${encodeURIComponent(this.sessionName)}`,
        {
          method: 'GET',
          headers,
          signal: AbortSignal.timeout(this.requestTimeoutMs),
        }
      );

      if (res.status === 404) {
        return {
          apiConfigured: true,
          apiAvailable: true,
          sessionName: this.sessionName,
          sessionStatus: 'SESSION_NOT_FOUND',
          webhookConfigured: false,
          errorMessage: `Sessão WAHA "${this.sessionName}" não encontrada.`,
        };
      }

      if (!res.ok) {
        return {
          apiConfigured: true,
          apiAvailable: false,
          sessionName: this.sessionName,
          sessionStatus: `HTTP_${res.status}`,
          webhookConfigured: false,
          errorMessage: `WAHA retornou HTTP ${res.status} ao consultar sessão.`,
        };
      }

      const data = (await res.json()) as {
        status?: string;
        me?: { id?: string };
        config?: { webhooks?: Array<{ url?: string; events?: string[] }> };
      };

      const rawMeId = typeof data?.me?.id === 'string' ? data.me.id : '';
      const connectedPhoneMasked = rawMeId ? maskE164Phone(rawMeId) : undefined;
      const webhooks = Array.isArray(data?.config?.webhooks) ? data.config.webhooks : [];
      const webhookConfigured =
        webhooks.length > 0 &&
        (!this.webhookPublicUrl ||
          webhooks.some(
            (w) =>
              typeof w.url === 'string' &&
              w.url.replace(/\/+$/, '') === this.webhookPublicUrl
          ));

      return {
        apiConfigured: true,
        apiAvailable: true,
        sessionName: this.sessionName,
        sessionStatus: typeof data.status === 'string' ? data.status : 'UNKNOWN',
        connectedPhoneMasked,
        webhookConfigured,
      };
    } catch (err) {
      return {
        apiConfigured: true,
        apiAvailable: false,
        sessionName: this.sessionName,
        sessionStatus: 'UNREACHABLE',
        webhookConfigured: false,
        errorMessage: err instanceof Error ? err.message : 'Falha de conexão com a API WAHA.',
      };
    }
  }
}
