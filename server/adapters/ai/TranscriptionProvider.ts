export interface TranscriptionInput {
  audioBuffer: Buffer;
  mimeType: string;
  language?: string;
}

export interface TranscriptionResult {
  text: string;
  provider: string;
}

export interface AudioTranscriptionProvider {
  transcribe(input: TranscriptionInput): Promise<TranscriptionResult>;
}

export class TranscriptionUpstreamError extends Error {
  public readonly statusCode: number;
  constructor(message: string, statusCode = 502) {
    super(message);
    this.name = 'TranscriptionUpstreamError';
    this.statusCode = statusCode;
  }
}

export interface OpenAiCompatibleTranscriptionOptions {
  apiUrl: string;
  apiKey: string;
  model?: string;
  fetchImpl?: typeof fetch;
}

function extensionForMime(mimeType: string): string {
  if (mimeType.includes('mpeg') || mimeType.includes('mp3')) return 'mp3';
  if (mimeType.includes('mp4') || mimeType.includes('m4a')) return 'm4a';
  if (mimeType.includes('wav')) return 'wav';
  if (mimeType.includes('webm')) return 'webm';
  return 'ogg';
}

export class OpenAiCompatibleTranscriptionProvider implements AudioTranscriptionProvider {
  private readonly apiUrl: string;
  private readonly apiKey: string;
  private readonly model: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: OpenAiCompatibleTranscriptionOptions) {
    this.apiUrl = options.apiUrl.trim();
    this.apiKey = options.apiKey.trim();
    this.model = options.model ?? 'whisper-1';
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
      signal: AbortSignal.timeout(25000),
    });

    if (!response.ok) {
      throw new TranscriptionUpstreamError(
        `Falha na API de transcrição de áudio (HTTP ${response.status}).`,
        502
      );
    }

    const data = (await response.json()) as { text?: unknown };
    const text = typeof data?.text === 'string' ? data.text.trim() : '';
    if (!text) {
      throw new TranscriptionUpstreamError(
        'Transcrição de áudio retornou conteúdo vazio.',
        422
      );
    }

    return {
      text,
      provider: `transcription:${this.model}`,
    };
  }
}
