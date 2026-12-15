import { afterEach, describe, expect, it, vi } from 'vitest';
import { WahaAdapter } from '../adapters/whatsapp/WahaAdapter';

const BASE_URL = 'http://waha.local:3000';
const SESSION = 'agroreal';
const SECRET = 'whsec_waha_test_secret';

function wahaHmacSignature(rawBody: Buffer, algorithm: 'sha512' | 'sha256' = 'sha512'): string {
  const crypto = require('node:crypto');
  const digest = crypto.createHmac(algorithm, SECRET).update(rawBody).digest('hex');
  return `${algorithm}=${digest}`;
}

function makeAdapter(overrides: {
  fetchImpl?: typeof fetch;
  apiKey?: string;
  webhookSecret?: string;
} = {}): WahaAdapter {
  return new WahaAdapter({
    providerName: 'waha',
    baseUrl: BASE_URL,
    sessionName: SESSION,
    apiKey: overrides.apiKey,
    webhookSecret: overrides.webhookSecret ?? SECRET,
    fetchImpl: overrides.fetchImpl,
  });
}

const serversToClose: Array<() => Promise<void>> = [];
afterEach(async () => {
  vi.useRealTimers();
  while (serversToClose.length > 0) {
    const close = serversToClose.pop();
    if (close) await close();
  }
});

describe('WahaAdapter (WAHA WhatsApp HTTP API)', () => {
  it('parseWebhook: mensagem de texto recebida é normalizada', () => {
    const adapter = makeAdapter();
    const payload = {
      event: 'message',
      session: SESSION,
      payload: {
        id: 'wamid.txt.001',
        from: '5534999887766@c.us',
        fromMe: false,
        timestamp: 1760000000,
        body: 'Saíram 5 sacos de milho para o cliente João.',
        _data: { notifyName: 'Carlos Silva' },
      },
    };
    const result = adapter.parseWebhook(payload);
    expect(result.kind).toBe('TEXT_MESSAGE');
    if (result.kind === 'TEXT_MESSAGE') {
      expect(result.message.messageId).toBe('wamid.txt.001');
      expect(result.message.senderPhone).toBe('+5534999887766');
      expect(result.message.wahaChatId).toBe('5534999887766@c.us');
      expect(result.message.senderDisplayName).toBe('Carlos Silva');
      expect(result.message.text).toBe('Saíram 5 sacos de milho para o cliente João.');
      expect(result.message.rawEventType).toBe('message');
    }
  });

  it('parseWebhook: preserva LID sem convertê-lo em telefone', () => {
    const adapter = makeAdapter();
    const lid = '5534999887766@lid';
    const result = adapter.parseWebhook({
      event: 'message',
      session: SESSION,
      payload: {
        id: 'wamid.lid.001',
        from: lid,
        to: '5534000000000@c.us',
        chatId: lid,
        participant: lid,
        fromMe: false,
        body: 'oi',
      },
    });

    expect(result.kind).toBe('TEXT_MESSAGE');
    if (result.kind === 'TEXT_MESSAGE') {
      expect(result.message.senderPhone).toBe('');
      expect(result.message.wahaChatId).toBe(lid);
    }
  });

  it('parseWebhook: aceita PN @c.us explícito em chatId sem ler dígitos do LID', () => {
    const adapter = makeAdapter();
    const result = adapter.parseWebhook({
      event: 'message',
      session: SESSION,
      payload: {
        id: 'wamid.lid.pn.001',
        from: '987654321012345@lid',
        chatId: '5534999887766@c.us',
        fromMe: false,
        body: 'oi',
      },
    });

    expect(result.kind).toBe('TEXT_MESSAGE');
    if (result.kind === 'TEXT_MESSAGE') {
      expect(result.message.senderPhone).toBe('+5534999887766');
      expect(result.message.wahaChatId).toBe('5534999887766@c.us');
    }
  });

  it('parseWebhook: mensagem de áudio recebida é normalizada com mídia', () => {
    const adapter = makeAdapter();
    const payload = {
      event: 'message',
      session: SESSION,
      payload: {
        id: 'wamid.audio.002',
        from: '5534999887766@c.us',
        fromMe: false,
        timestamp: '2026-12-14T10:00:00Z',
        hasMedia: true,
        duration: 12,
        media: {
          url: `${BASE_URL}/api/files/msg/audio.ogg`,
          mimetype: 'audio/ogg; codecs=opus',
          filesize: 45000,
        },
      },
    };
    const result = adapter.parseWebhook(payload);
    expect(result.kind).toBe('AUDIO_MESSAGE');
    if (result.kind === 'AUDIO_MESSAGE') {
      expect(result.message.senderPhone).toBe('+5534999887766');
      expect(result.message.audio.mediaUrl).toBe(`${BASE_URL}/api/files/msg/audio.ogg`);
      expect(result.message.audio.mimeType).toBe('audio/ogg; codecs=opus');
      expect(result.message.audio.durationSeconds).toBe(12);
    }
  });

  it('parseWebhook: ignora mensagem enviada pelo próprio número (fromMe)', () => {
    const adapter = makeAdapter();
    const result = adapter.parseWebhook({
      event: 'message',
      session: SESSION,
      payload: { id: 'wamid.own', from: '5534999887766@c.us', fromMe: true, body: 'oi' },
    });
    expect(result.kind).toBe('IGNORED');
    expect((result as { reason?: string }).reason).toContain('fromMe=true');
  });

  it('parseWebhook: ignora grupos, status e transmissões', () => {
    const adapter = makeAdapter();
    const group = adapter.parseWebhook({
      event: 'message',
      session: SESSION,
      payload: { id: 'wamid.g', from: '1203630001@g.us', fromMe: false, body: 'oi' },
    });
    expect(group.kind).toBe('IGNORED');

    const broadcast = adapter.parseWebhook({
      event: 'message',
      session: SESSION,
      payload: { id: 'wamid.b', from: 'status@broadcast', fromMe: false, body: 'oi' },
    });
    expect(broadcast.kind).toBe('IGNORED');

    const newsletter = adapter.parseWebhook({
      event: 'message',
      session: SESSION,
      payload: { id: 'wamid.n', from: '123456789@newsletter', fromMe: false, body: 'oi' },
    });
    expect(newsletter.kind).toBe('IGNORED');
  });

  it('parseWebhook: ignora evento de sessão divergente e eventos irrelevantes', () => {
    const adapter = makeAdapter();
    const otherSession = adapter.parseWebhook({
      event: 'message',
      session: 'outra-sessao',
      payload: { id: 'wamid.x', from: '5534999887766@c.us', fromMe: false, body: 'oi' },
    });
    expect(otherSession.kind).toBe('IGNORED');

    const ack = adapter.parseWebhook({
      event: 'message.ack',
      session: SESSION,
      payload: { id: 'wamid.ack', from: '5534999887766@c.us', fromMe: true, ack: 40 },
    });
    expect(ack.kind).toBe('IGNORED');
  });

  it('parseWebhook: evento session.status é reportado para diagnóstico', () => {
    const adapter = makeAdapter();
    const result = adapter.parseWebhook({
      event: 'session.status',
      session: SESSION,
      payload: { status: 'WORKING' },
    });
    expect(result.kind).toBe('SESSION_STATUS');
    expect((result as { status?: string }).status).toBe('WORKING');
  });

  it('verifyAuthenticity: aceita HMAC-SHA512 e HMAC-SHA256 oficiais do WAHA', () => {
    const adapter = makeAdapter();
    const body = Buffer.from(JSON.stringify({ event: 'message' }));

    const ok512 = adapter.verifyAuthenticity({
      headers: {
        'x-webhook-hmac': wahaHmacSignature(body, 'sha512'),
        'x-webhook-hmac-algorithm': 'sha512',
      },
      rawBody: body,
    });
    expect(ok512).toBe(true);

    const ok256 = adapter.verifyAuthenticity({
      headers: {
        'x-webhook-hmac': wahaHmacSignature(body, 'sha256'),
        'x-webhook-hmac-algorithm': 'sha256',
      },
      rawBody: body,
    });
    expect(ok256).toBe(true);
  });

  it('verifyAuthenticity: rejeita assinatura inválida, algoritmo desconhecido e falta de segredo', () => {
    const adapter = makeAdapter();
    const body = Buffer.from(JSON.stringify({ event: 'message' }));

    expect(
      adapter.verifyAuthenticity({
        headers: { 'x-webhook-hmac': 'sha512=' + '0'.repeat(128) },
        rawBody: body,
      })
    ).toBe(false);

    expect(
      adapter.verifyAuthenticity({
        headers: { 'x-webhook-hmac': wahaHmacSignature(body, 'sha512'), 'x-webhook-hmac-algorithm': 'sha384' },
        rawBody: body,
      })
    ).toBe(false);

    const noSecret = new WahaAdapter({
      providerName: 'waha',
      baseUrl: BASE_URL,
      sessionName: SESSION,
      webhookSecret: '',
    });
    expect(
      noSecret.verifyAuthenticity({ headers: {}, rawBody: body })
    ).toBe(false);
  });

  it('verifyAuthenticity: aceita cabeçalho customizado quando WAHA_WEBHOOK_CUSTOM_HEADER_NAME configurado', () => {
    const adapter = new WahaAdapter({
      providerName: 'waha',
      baseUrl: BASE_URL,
      sessionName: SESSION,
      webhookSecret: SECRET,
      webhookCustomHeaderName: 'X-Waha-Secret',
    });
    const body = Buffer.from('{}');
    expect(
      adapter.verifyAuthenticity({
        headers: { 'x-waha-secret': SECRET },
        rawBody: body,
      })
    ).toBe(true);
    expect(
      adapter.verifyAuthenticity({ headers: { 'x-waha-secret': 'errado' }, rawBody: body })
    ).toBe(false);
  });

  it('sendTextMessage: chama /api/sendText com sessão e chatId, devolve messageId', async () => {
    let capturedBody: unknown = null;
    const adapter = makeAdapter({
      apiKey: 'waha_api_key',
      fetchImpl: async (
        input: string | URL | Request,
        init?: RequestInit
      ) => {
        const url = String(input);
        expect(url).toBe(`${BASE_URL}/api/sendText`);
        expect(init?.headers).toMatchObject({
          'Content-Type': 'application/json',
          'X-Api-Key': 'waha_api_key',
        });
        capturedBody = JSON.parse(String(init?.body ?? '{}'));
        return new Response(JSON.stringify({ id: 'wamid.out.1' }), { status: 200 });
      },
    });

    const result = await adapter.sendTextMessage({
      toPhoneE164: '+5534999887766',
      text: 'Recebemos sua solicitação de estoque.',
    });
    expect(result.sent).toBe(true);
    expect(result.messageId).toBe('wamid.out.1');
    expect(capturedBody).toMatchObject({
      session: SESSION,
      chatId: '5534999887766@c.us',
      text: 'Recebemos sua solicitação de estoque.',
    });
  });

  it('resolveSenderPhone: resolve LID pela API oficial e envia API key', async () => {
    const lid = '987654321012345@lid';
    const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      expect(String(input)).toBe(
        `${BASE_URL}/api/${SESSION}/lids/${encodeURIComponent(lid)}`
      );
      expect(init?.headers).toMatchObject({ 'X-Api-Key': 'waha_api_key' });
      return new Response(JSON.stringify({ lid, pn: '5534999887766@c.us' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    const adapter = makeAdapter({ apiKey: 'waha_api_key', fetchImpl });

    await expect(adapter.resolveSenderPhone(lid)).resolves.toBe('+5534999887766');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('resolveSenderPhone: consulta contato após PN nulo e cacheia o telefone resolvido', async () => {
    const lid = '987654321012345@lid';
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ lid, pn: null }), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: lid, number: '5534999887766', name: 'Contato' }),
          { status: 200 }
        )
      );
    const adapter = makeAdapter({ fetchImpl });

    await expect(adapter.resolveSenderPhone(lid)).resolves.toBe('+5534999887766');
    await expect(adapter.resolveSenderPhone(lid)).resolves.toBe('+5534999887766');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('resolveSenderPhone: não inventa telefone para PN nulo e tenta novamente após cache curto', async () => {
    vi.useFakeTimers();
    const lid = '5534999887766@lid';
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ lid, pn: null }), { status: 200 }))
      .mockResolvedValueOnce(new Response('', { status: 404 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ lid, pn: '5534999887766@c.us' }), { status: 200 })
      );
    const adapter = makeAdapter({ fetchImpl });

    await expect(adapter.resolveSenderPhone(lid)).resolves.toBeNull();
    await expect(adapter.resolveSenderPhone(lid)).resolves.toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(15_001);
    await expect(adapter.resolveSenderPhone(lid)).resolves.toBe('+5534999887766');
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('sendTextMessage: responde ao chat LID original sem reconstruí-lo pelo telefone', async () => {
    let capturedBody: unknown;
    const lid = '987654321012345@lid';
    const adapter = makeAdapter({
      fetchImpl: async (_input: string | URL | Request, init?: RequestInit) => {
        capturedBody = JSON.parse(String(init?.body ?? '{}'));
        return new Response(JSON.stringify({ id: 'wamid.out.lid' }), { status: 200 });
      },
    });

    const result = await adapter.sendTextMessage({ toChatId: lid, text: 'Recebido.' });

    expect(result.sent).toBe(true);
    expect(capturedBody).toMatchObject({ chatId: lid });
  });

  it('sendTextMessage: falha silenciosamente quando WAHA não responde', async () => {
    const adapter = makeAdapter({
      fetchImpl: async () => {
        throw new Error('conexão recusada');
      },
    });
    const result = await adapter.sendTextMessage({
      toPhoneE164: '+5534999887766',
      text: 'x',
    });
    expect(result.sent).toBe(false);
    expect(result.reason).toBeDefined();
  });
});
