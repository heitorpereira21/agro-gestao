import { GoogleGenAI } from '@google/genai';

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
  constructor(message: string, statusCode = 502, isUnintelligible = false) {
    super(message);
    this.name = 'TranscriptionUpstreamError';
    this.statusCode = statusCode;
    this.isUnintelligible = isUnintelligible;
  }
}

export interface OpenAiCompatibleTranscriptionOptions {
  apiUrl: string;
  apiKey: string;
  model?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface GeminiTranscriptionOptions {
  apiKey: string;
  model?: string;
  timeoutMs?: number;
  minConfidence?: number;
}

function extensionForMime(mimeType: string): string {
  if (mimeType.includes('mpeg') || mimeType.includes('mp3')) return 'mp3';
  if (mimeType.includes('mp4') || mimeType.includes('m4a')) return 'm4a';
  if (mimeType.includes('wav')) return 'wav';
  if (mimeType.includes('webm')) return 'webm';
  if (mimeType.includes('aac')) return 'aac';
  if (mimeType.includes('amr')) return 'amr';
  return 'ogg';
}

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

  constructor(options: OpenAiCompatibleTranscriptionOptions) {
    this.apiUrl = options.apiUrl.trim();
    this.apiKey = options.apiKey.trim();
    this.model = options.model ?? 'whisper-1';
    this.timeoutMs = options.timeoutMs ?? 25000;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  public async transcribe(input: TranscriptionInput): Promise<TranscriptionResult> {
    if (!this.apiUrl || !this.apiKey) {
      throw new TranscriptionUpstreamError(
        'Serviço de transcrição não configurado no ambiente do servidor.',
        503
      );
    }

    const formData = new FormData();
    const ext = extensionForMime(input.mimeType);
    const audioBlob = new Blob([new Uint8Array(input.audioBuffer)], {
      type: input.mimeType,
    });
    formData.append('file', audioBlob, `whatsapp_audio.${ext}`);
    formData.append('model', this.model);
    formData.append('language', input.language ?? 'pt');

    const response = await this.fetchImpl(this.apiUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: formData,
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (!response.ok) {
      throw new TranscriptionUpstreamError(
        `Falha na API de transcrição de áudio (HTTP ${response.status}).`,
        502
      );
    }

    const data = (await response.json()) as { text?: unknown; confidence?: unknown };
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
  mode: 'auto' | 'openai' | 'gemini';
  transcriptionApiUrl: string;
  transcriptionApiKey: string;
  transcriptionModel: string;
  geminiApiKey: string;
  geminiModel: string;
  timeoutMs: number;
}): AudioTranscriptionProvider {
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
      model: options.transcriptionModel,
      timeoutMs: options.timeoutMs,
    });
  }
  // 'auto': prefer explicit OpenAI-compatible endpoint if configured; otherwise Gemini if GEMINI_API_KEY is set
  if (options.transcriptionApiUrl.trim() && options.transcriptionApiKey.trim()) {
    return new OpenAiCompatibleTranscriptionProvider({
      apiUrl: options.transcriptionApiUrl,
      apiKey: options.transcriptionApiKey,
      model: options.transcriptionModel,
      timeoutMs: options.timeoutMs,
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
    model: options.transcriptionModel,
    timeoutMs: options.timeoutMs,
  });
}
