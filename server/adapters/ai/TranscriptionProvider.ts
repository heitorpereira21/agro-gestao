import { GoogleGenAI } from '@google/genai';
import {
  assertValidAudioMimeType,
  AudioValidationError,
} from '../whatsapp/mediaDownloadGuard';

export interface TranscriptionInput {
  audioBuffer: Buffer;
  mimeType: string;
  language?: string;
}

export interface TranscriptionResult {
  text: string;
  provider: string;
  confidence?: number;
  intelligible?: boolean;
}

export interface AudioTranscriptionProvider {
  transcribe(input: TranscriptionInput): Promise<TranscriptionResult>;
}

export class TranscriptionUpstreamError extends Error {
  public readonly statusCode: number;
  public readonly isUnintelligible: boolean;
  public readonly failureKind:
    | 'CONFIGURATION'
    | 'NOT_FOUND'
    | 'AUTHENTICATION'
    | 'FORBIDDEN'
    | 'BILLING'
    | 'RATE_LIMITED'
    | 'UNAVAILABLE'
    | 'INVALID_AUDIO'
    | 'UPSTREAM'
    | 'INVALID_RESPONSE';
  public readonly upstreamStatusCode?: number;
  constructor(
    message: string,
    statusCode = 502,
    isUnintelligible = false,
    failureKind: TranscriptionUpstreamError['failureKind'] = 'UPSTREAM',
    upstreamStatusCode?: number
  ) {
    super(message);
    this.name = 'TranscriptionUpstreamError';
    this.statusCode = statusCode;
    this.isUnintelligible = isUnintelligible;
    this.failureKind = failureKind;
    this.upstreamStatusCode = upstreamStatusCode;
  }
}

export interface OpenAiCompatibleTranscriptionOptions {
  apiUrl: string;
  apiKey: string;
  model?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  providerName?: string;
  apiKeyEnvironmentName?: string;
}

export interface GeminiTranscriptionOptions {
  apiKey: string;
  model?: string;
  timeoutMs?: number;
  minConfidence?: number;
}

function extensionForMime(mimeType: string): string {
  const normalized = mimeType.toLowerCase();
  if (normalized.includes('flac')) return 'flac';
  if (normalized.includes('mpga')) return 'mpga';
  if (normalized.includes('mpeg') || normalized.includes('mp3')) return 'mp3';
  if (normalized.includes('mp4') || normalized.includes('m4a')) return 'm4a';
  if (normalized.includes('wav')) return 'wav';
  if (normalized.includes('webm')) return 'webm';
  if (normalized.includes('aac')) return 'aac';
  if (normalized.includes('amr')) return 'amr';
  return 'ogg';
}

const GROQ_SUPPORTED_AUDIO_MIME_TYPES = new Set([
  'audio/flac',
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/mpga',
  'audio/ogg',
  'audio/wav',
  'audio/x-wav',
  'audio/webm',
]);

const UNINTELLIGIBLE_MARKERS = new Set([
  '',
  '[inaudivel]',
  '[inaudível]',
  '[silencio]',
  '[silêncio]',
  '[ruido]',
  '[ruído]',
  '[sem fala]',
  'inaudível',
  'inaudivel',
]);

function isTextUnintelligible(text: string): boolean {
  const cleaned = text.trim().toLowerCase();
  if (!cleaned || cleaned.length < 2) return true;
  if (UNINTELLIGIBLE_MARKERS.has(cleaned)) return true;
  return false;
}

export class OpenAiCompatibleTranscriptionProvider implements AudioTranscriptionProvider {
  private readonly apiUrl: string;
  private readonly apiKey: string;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly providerName: string;
  private readonly apiKeyEnvironmentName: string;

  constructor(options: OpenAiCompatibleTranscriptionOptions) {
    this.apiUrl = options.apiUrl.trim();
    this.apiKey = options.apiKey.trim();
    this.model = options.model ?? 'whisper-1';
    this.timeoutMs = options.timeoutMs ?? 25000;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.providerName = options.providerName ?? 'Transcription API';
    this.apiKeyEnvironmentName = options.apiKeyEnvironmentName ?? 'TRANSCRIPTION_API_KEY';
  }

  public async transcribe(input: TranscriptionInput): Promise<TranscriptionResult> {
    const mimeType = assertValidAudioMimeType(input.mimeType);
    if (
      this.providerName === 'Groq' &&
      !GROQ_SUPPORTED_AUDIO_MIME_TYPES.has(mimeType)
    ) {
      throw new AudioValidationError('Audio format is not supported by Groq.', 415);
    }

    if (!this.apiUrl || !this.apiKey) {
      throw new TranscriptionUpstreamError(
        `${this.providerName} transcription is not configured; verify the endpoint and ${this.apiKeyEnvironmentName}.`,
        503,
        false,
        'CONFIGURATION'
      );
    }

    let endpoint: URL;
    try {
      endpoint = new URL(this.apiUrl);
    } catch {
      throw new TranscriptionUpstreamError(
        `${this.providerName} transcription endpoint is not a valid URL.`,
        503,
        false,
        'CONFIGURATION'
      );
    }
    if (
      (endpoint.protocol !== 'https:' && endpoint.protocol !== 'http:') ||
      !/\/audio\/transcriptions\/?$/.test(endpoint.pathname)
    ) {
      throw new TranscriptionUpstreamError(
        `${this.providerName} endpoint must end with /audio/transcriptions.`,
        503,
        false,
        'CONFIGURATION'
      );
    }

    const formData = new FormData();
    const ext = extensionForMime(mimeType);
    const audioBlob = new Blob([new Uint8Array(input.audioBuffer)], {
      type: mimeType,
    });
    formData.append('file', audioBlob, `whatsapp_audio.${ext}`);
    formData.append('model', this.model);
    formData.append('language', input.language ?? 'pt');
    formData.append('response_format', 'json');

    let response: Response;
    try {
      response = await this.fetchImpl(this.apiUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: formData,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      const timedOut =
        error instanceof Error &&
        (error.name === 'TimeoutError' || error.name === 'AbortError');
      throw new TranscriptionUpstreamError(
        timedOut
          ? `${this.providerName} transcription timed out.`
          : `${this.providerName} transcription service is unavailable.`,
        timedOut ? 504 : 502,
        false,
        'UNAVAILABLE'
      );
    }

    if (!response.ok) {
      let failureKind: TranscriptionUpstreamError['failureKind'] = 'UPSTREAM';
      let message = `${this.providerName} transcription API returned HTTP ${response.status}.`;
      if (response.status === 404) {
        failureKind = 'NOT_FOUND';
        message = `${this.providerName} transcription endpoint or model was not found (HTTP 404).`;
      } else if (response.status === 401) {
        failureKind = 'AUTHENTICATION';
        message = `${this.providerName} rejected authentication (HTTP 401); verify ${this.apiKeyEnvironmentName}.`;
      } else if (response.status === 403) {
        failureKind = 'FORBIDDEN';
        message = `${this.providerName} denied access (HTTP 403); verify key permissions and account limits.`;
      } else if (response.status === 402) {
        failureKind = 'BILLING';
        message = `${this.providerName} requires payment (HTTP 402); verify billing and spending limits.`;
      } else if (response.status === 413 || response.status === 400) {
        failureKind = 'INVALID_AUDIO';
        message = `${this.providerName} rejected the audio or request (HTTP ${response.status}); verify supported format and file size.`;
      } else if (response.status === 429) {
        failureKind = 'RATE_LIMITED';
        message = `${this.providerName} rate limit reached (HTTP 429); retry later. No automatic retry was made.`;
      } else if (response.status >= 500) {
        failureKind = 'UNAVAILABLE';
        message = `${this.providerName} transcription service is unavailable (HTTP ${response.status}).`;
      }
      throw new TranscriptionUpstreamError(
        message,
        502,
        false,
        failureKind,
        response.status
      );
    }

    let data: { text?: unknown; confidence?: unknown };
    try {
      data = (await response.json()) as { text?: unknown; confidence?: unknown };
    } catch {
      throw new TranscriptionUpstreamError(
        'Transcription API returned an invalid JSON response.',
        502,
        false,
        'INVALID_RESPONSE'
      );
    }
    const text = typeof data?.text === 'string' ? data.text.trim() : '';
    const confidence =
      typeof data?.confidence === 'number' && Number.isFinite(data.confidence)
        ? data.confidence
        : undefined;

    if (isTextUnintelligible(text)) {
      throw new TranscriptionUpstreamError(
        'Transcrição de áudio retornou conteúdo vazio ou sem fala compreensível.',
        422,
        true
      );
    }

    if (confidence !== undefined && confidence < 0.35) {
      throw new TranscriptionUpstreamError(
        `Áudio transcrito com baixa confiança (${Math.round(confidence * 100)}%).`,
        422,
        true
      );
    }

    return {
      text,
      provider: `transcription:${this.model}`,
      confidence,
      intelligible: true,
    };
  }
}

export class GeminiAudioTranscriptionProvider implements AudioTranscriptionProvider {
  private readonly apiKey: string;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly minConfidence: number;

  constructor(options: GeminiTranscriptionOptions) {
    this.apiKey = options.apiKey.trim();
    this.model = options.model ?? 'gemini-2.5-flash';
    this.timeoutMs = options.timeoutMs ?? 25000;
    this.minConfidence = options.minConfidence ?? 0.4;
  }

  public async transcribe(input: TranscriptionInput): Promise<TranscriptionResult> {
    if (!this.apiKey) {
      throw new TranscriptionUpstreamError(
        'GEMINI_API_KEY não configurada para transcrição de áudio.',
        503
      );
    }

    const ai = new GoogleGenAI({ apiKey: this.apiKey });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await ai.models.generateContent({
        model: this.model,
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: [
                  'Transcreva fielmente este áudio em português do Brasil enviado por um vendedor agropecuário.',
                  'Responda EXCLUSIVAMENTE em JSON válido com os campos:',
                  '{"text":"string","intelligible":boolean,"confidence":number,"reason":"string"}',
                  'Se houver apenas ruído, silêncio ou fala incompreensível, retorne intelligible=false, text="", confidence=0 e explique em reason.',
                ].join('\n'),
              },
              {
                inlineData: {
                  mimeType: input.mimeType.split(';')[0].trim(),
                  data: input.audioBuffer.toString('base64'),
                },
              },
            ],
          },
        ],
        config: {
          temperature: 0,
          responseMimeType: 'application/json',
          abortSignal: controller.signal,
        },
      });

      const raw = (response.text ?? '').trim();
      if (!raw) {
        throw new TranscriptionUpstreamError(
          'Gemini não retornou resposta de transcrição.',
          502
        );
      }

      let parsed: {
        text?: unknown;
        intelligible?: unknown;
        confidence?: unknown;
        reason?: unknown;
      };
      try {
        parsed = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/gi, '').trim());
      } catch {
        throw new TranscriptionUpstreamError(
          'Resposta da transcrição Gemini não está em JSON válido.',
          422
        );
      }

      const text = typeof parsed.text === 'string' ? parsed.text.trim() : '';
      const intelligible = parsed.intelligible !== false;
      const confidence =
        typeof parsed.confidence === 'number' && Number.isFinite(parsed.confidence)
          ? parsed.confidence
          : 0.8;

      if (!intelligible || isTextUnintelligible(text) || confidence < this.minConfidence) {
        const detail =
          typeof parsed.reason === 'string' && parsed.reason.trim()
            ? parsed.reason.trim()
            : 'Áudio sem fala compreensível ou com baixa confiança.';
        throw new TranscriptionUpstreamError(detail, 422, true);
      }

      return {
        text,
        provider: `gemini:${this.model}`,
        confidence,
        intelligible: true,
      };
    } catch (err) {
      if (err instanceof TranscriptionUpstreamError) {
        throw err;
      }
      const msg = err instanceof Error ? err.message : 'Erro ao transcrever áudio com Gemini.';
      throw new TranscriptionUpstreamError(msg, 502);
    } finally {
      clearTimeout(timer);
    }
  }
}

export function createConfiguredTranscriptionProvider(options: {
  mode: 'auto' | 'openai' | 'gemini' | 'groq';
  transcriptionApiUrl: string;
  transcriptionApiKey: string;
  transcriptionModel: string;
  groqApiKey: string;
  geminiApiKey: string;
  geminiModel: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}): AudioTranscriptionProvider {
  if (options.mode === 'groq') {
    return new OpenAiCompatibleTranscriptionProvider({
      apiUrl: 'https://api.groq.com/openai/v1/audio/transcriptions',
      apiKey: options.groqApiKey,
      model: options.transcriptionModel || 'whisper-large-v3-turbo',
      timeoutMs: options.timeoutMs,
      fetchImpl: options.fetchImpl,
      providerName: 'Groq',
      apiKeyEnvironmentName: 'GROQ_API_KEY',
    });
  }
  if (options.mode === 'gemini') {
    return new GeminiAudioTranscriptionProvider({
      apiKey: options.geminiApiKey,
      model: options.geminiModel,
      timeoutMs: options.timeoutMs,
    });
  }
  if (options.mode === 'openai') {
    return new OpenAiCompatibleTranscriptionProvider({
      apiUrl: options.transcriptionApiUrl,
      apiKey: options.transcriptionApiKey,
      model: options.transcriptionModel || 'whisper-1',
      timeoutMs: options.timeoutMs,
      fetchImpl: options.fetchImpl,
      providerName: 'OpenAI-compatible transcription API',
    });
  }
  // 'auto': prefer explicit OpenAI-compatible endpoint if configured; otherwise Gemini if GEMINI_API_KEY is set
  if (options.transcriptionApiUrl.trim() && options.transcriptionApiKey.trim()) {
    return new OpenAiCompatibleTranscriptionProvider({
      apiUrl: options.transcriptionApiUrl,
      apiKey: options.transcriptionApiKey,
      model: options.transcriptionModel || 'whisper-1',
      timeoutMs: options.timeoutMs,
      fetchImpl: options.fetchImpl,
      providerName: 'OpenAI-compatible transcription API',
    });
  }
  if (options.geminiApiKey.trim()) {
    return new GeminiAudioTranscriptionProvider({
      apiKey: options.geminiApiKey,
      model: options.geminiModel,
      timeoutMs: options.timeoutMs,
    });
  }
  return new OpenAiCompatibleTranscriptionProvider({
    apiUrl: options.transcriptionApiUrl,
    apiKey: options.transcriptionApiKey,
    model: options.transcriptionModel || 'whisper-1',
    timeoutMs: options.timeoutMs,
    fetchImpl: options.fetchImpl,
    providerName: 'OpenAI-compatible transcription API',
  });
}
