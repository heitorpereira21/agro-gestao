import { describe, expect, it, vi } from 'vitest';
import {
  createConfiguredTranscriptionProvider,
  OpenAiCompatibleTranscriptionProvider,
  TranscriptionUpstreamError,
} from '../adapters/ai/TranscriptionProvider';
import { AudioValidationError } from '../adapters/whatsapp/mediaDownloadGuard';
import { loadServerEnv } from '../config/env';

const ENDPOINT = 'https://api.groq.com/openai/v1/audio/transcriptions';

function createProvider(fetchImpl: typeof fetch, apiUrl = ENDPOINT, apiKey = 'groq-test-key') {
  return new OpenAiCompatibleTranscriptionProvider({
    apiUrl,
    apiKey,
    model: 'whisper-large-v3-turbo',
    fetchImpl,
    providerName: 'Groq',
    apiKeyEnvironmentName: 'GROQ_API_KEY',
  });
}

describe('Groq transcription provider', () => {
  it('sends an OGG upload as multipart form data and parses the transcript', async () => {
    let request: RequestInit | undefined;
    let requestUrl = '';
    const fetchImpl: typeof fetch = async (input, init) => {
      requestUrl = input.toString();
      request = init;
      return Response.json({ text: 'Saída de cinco sacos de milho.' });
    };
    const provider = createProvider(fetchImpl);

    const result = await provider.transcribe({
      audioBuffer: Buffer.from('fake ogg data'),
      mimeType: 'audio/ogg; codecs=opus',
      language: 'pt',
    });

    expect(result.text).toBe('Saída de cinco sacos de milho.');
    expect(requestUrl).toBe(ENDPOINT);
    expect(request?.method).toBe('POST');
    expect(request?.headers).toEqual({ Authorization: 'Bearer groq-test-key' });
    expect(request?.body).toBeInstanceOf(FormData);

    const formData = request?.body as FormData;
    expect(formData.get('model')).toBe('whisper-large-v3-turbo');
    expect(formData.get('language')).toBe('pt');
    expect(formData.get('response_format')).toBe('json');
    const file = formData.get('file');
    expect(file).toBeInstanceOf(File);
    if (file instanceof File) {
      expect(file.name).toBe('whatsapp_audio.ogg');
      expect(file.type).toBe('audio/ogg');
    }
  });

  it.each([
    { status: 404, failureKind: 'NOT_FOUND' },
    { status: 401, failureKind: 'AUTHENTICATION' },
    { status: 403, failureKind: 'FORBIDDEN' },
    { status: 402, failureKind: 'BILLING' },
    { status: 413, failureKind: 'INVALID_AUDIO' },
    { status: 429, failureKind: 'RATE_LIMITED' },
    { status: 503, failureKind: 'UNAVAILABLE' },
  ] as const)(
    'classifies upstream HTTP $status without exposing its response body',
    async ({ status, failureKind }) => {
      const fetchImpl = vi.fn<typeof fetch>(async () =>
        new Response('private upstream details', { status })
      );
      const provider = createProvider(fetchImpl);

      let thrown: unknown;
      try {
        await provider.transcribe({
          audioBuffer: Buffer.from('fake ogg data'),
          mimeType: 'audio/ogg',
        });
      } catch (error) {
        thrown = error;
      }

      expect(thrown).toBeInstanceOf(TranscriptionUpstreamError);
      expect(thrown).toMatchObject({
        statusCode: 502,
        upstreamStatusCode: status,
        failureKind,
      });
      expect((thrown as Error).message).not.toContain('private upstream details');
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    }
  );

  it('rejects unsupported audio MIME types before making a request', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const provider = createProvider(fetchImpl);

    await expect(
      provider.transcribe({
        audioBuffer: Buffer.from('not audio'),
        mimeType: 'image/png',
      })
    ).rejects.toBeInstanceOf(AudioValidationError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects Groq-unsupported audio formats even if they are valid audio MIME types', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const provider = createProvider(fetchImpl);

    await expect(
      provider.transcribe({
        audioBuffer: Buffer.from('audio bytes'),
        mimeType: 'audio/amr',
      })
    ).rejects.toBeInstanceOf(AudioValidationError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('reports a missing Groq key as configuration, without making a request', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const provider = createProvider(fetchImpl, ENDPOINT, '');

    await expect(
      provider.transcribe({
        audioBuffer: Buffer.from('fake ogg data'),
        mimeType: 'audio/ogg',
      })
    ).rejects.toMatchObject({
      failureKind: 'CONFIGURATION',
      message: expect.stringContaining('GROQ_API_KEY'),
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('uses the Groq endpoint, key, and default model from backend configuration', async () => {
    let requestUrl = '';
    let requestBody: BodyInit | null | undefined;
    const fetchImpl: typeof fetch = async (input, init) => {
      requestUrl = input.toString();
      requestBody = init?.body;
      return Response.json({ text: 'Transcrição de teste.' });
    };
    const provider = createConfiguredTranscriptionProvider({
      mode: 'groq',
      transcriptionApiUrl: 'https://unused.invalid/audio/transcriptions',
      transcriptionApiKey: 'unused-key',
      transcriptionModel: '',
      groqApiKey: 'groq-test-key',
      geminiApiKey: '',
      geminiModel: '',
      timeoutMs: 25000,
      fetchImpl,
    });

    await provider.transcribe({
      audioBuffer: Buffer.from('fake ogg data'),
      mimeType: 'audio/ogg',
    });

    expect(requestUrl).toBe(ENDPOINT);
    expect(requestBody).toBeInstanceOf(FormData);
    expect((requestBody as FormData).get('model')).toBe('whisper-large-v3-turbo');
    expect((requestBody as FormData).get('language')).toBe('pt');
  });

  it('loads GROQ_API_KEY only into the server environment model', () => {
    const env = loadServerEnv({
      TRANSCRIPTION_PROVIDER: 'groq',
      TRANSCRIPTION_MODEL: 'whisper-large-v3-turbo',
      GROQ_API_KEY: 'test-key',
    });

    expect(env).toMatchObject({
      transcriptionProvider: 'groq',
      transcriptionModel: 'whisper-large-v3-turbo',
      groqApiKey: 'test-key',
    });
  });

  it('caps configured audio size at Groq free-tier limit', () => {
    expect(loadServerEnv({ MAX_AUDIO_BYTES: '25000000' }).maxAudioBytes).toBe(25_000_000);
    expect(() => loadServerEnv({ MAX_AUDIO_BYTES: '25000001' })).toThrow();
  });

  it('rejects a base URL as configuration instead of sending a doomed request', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const provider = createProvider(fetchImpl, 'https://openrouter.ai/api/v1');

    await expect(
      provider.transcribe({
        audioBuffer: Buffer.from('fake ogg data'),
        mimeType: 'audio/ogg',
      })
    ).rejects.toMatchObject({
      failureKind: 'CONFIGURATION',
      statusCode: 503,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
