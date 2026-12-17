import crypto from 'node:crypto';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OperationalClassification, UserRole } from '../../src/domain/types';
import { GroqExtractionProvider } from '../adapters/ai/GroqExtractionProvider';
import { OpenAiCompatibleTranscriptionProvider } from '../adapters/ai/TranscriptionProvider';
import { HmacWebhookAdapter } from '../adapters/whatsapp/HmacWebhookAdapter';
import { WahaAdapter } from '../adapters/whatsapp/WahaAdapter';
import { WhatsAppAdapter } from '../adapters/whatsapp/WhatsAppAdapter';
import { AudioValidationError } from '../adapters/whatsapp/mediaDownloadGuard';
import { createWhatsAppAudioApp } from '../app';
import { createSafeLogger, SafeLogger } from '../config/logger';
import { FileStockRequestRepository } from '../repositories/FileStockRequestRepository';
import {
  CommitStockApprovalInput,
  LiveFirestoreProduct,
  StockExecutionError,
  StockExecutionGateway,
} from '../services/firestoreRestGateway';
import { WhatsAppAudioIntakeService } from '../services/whatsappAudioIntakeService';
import {
  AuthorizedStaffRef,
  CatalogProductRef,
  ExtractedStockPayload,
} from '../types/whatsappAudio';

const TEST_SECRET = 'whsec_text_failure_test_secret';

const STAFF: AuthorizedStaffRef[] = [
  {
    id: 'staff_vend_01',
    staffCode: 'VEND-01',
    name: 'Carlos Silva',
    email: 'carlos@agroreal.com.br',
    phone: '+55 (34) 99988-7766',
    role: UserRole.VENDEDOR,
    active: true,
  },
  {
    id: 'staff_admin_01',
    staffCode: 'ADM-01',
    name: 'Henrique Admin',
    email: 'hpff999@gmail.com',
    phone: '+55 32 99955-8451',
    role: UserRole.ADMINISTRADOR,
    active: true,
  },
];

const CATALOG: CatalogProductRef[] = [
  {
    id: 'prod_milho',
    internalCode: 'AGRO-MILHO-60',
    sku: 'AGRO-MILHO-60',
    name: 'MILHO EM GRÃO SACO 60KG',
    category: 'Grãos',
    brand: 'Agro Real',
    unit: 'saco',
    operationalClassification: OperationalClassification.ESTOQUE_PROPRIO,
    availableStock: 100,
    physicalStock: 100,
    active: true,
  },
];

function sign(rawBody: Buffer): string {
  return `sha256=${crypto.createHmac('sha256', TEST_SECRET).update(rawBody).digest('hex')}`;
}

async function startIntakeServer(options: {
  transcriptionFetch?: typeof fetch;
  openRouterFetch?: typeof fetch;
  mediaFetch?: typeof fetch;
  sendReply?: (
    to: string,
    text: string,
    wahaChatId?: string,
    purpose?: 'clarification'
  ) => Promise<boolean>;
  replyOnReceive?: boolean;
  adapter?: WhatsAppAdapter;
  logger?: SafeLogger;
} = {}) {
  const repository = new FileStockRequestRepository(':memory:', {
    staff: [...STAFF],
    products: [...CATALOG],
  });

  const adapter = options.adapter ?? new HmacWebhookAdapter({
    webhookSecret: TEST_SECRET,
    allowedMediaHosts: ['cdn.whatsapp-provider.example.com'],
    maxAudioBytes: 1024 * 1024,
    fetchImpl: options.mediaFetch,
    dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
  });

  const transcriptionFetch =
    options.transcriptionFetch ??
    vi.fn(async () =>
      new Response(JSON.stringify({ text: 'Transcrição de teste.' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );

  const openRouterFetch =
    options.openRouterFetch ??
    vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ operation: 'SAIDA', productQuery: 'milho', matchedProductId: 'prod_milho', matchedProductCode: 'AGRO-MILHO-60', quantity: 5, unit: 'saco', customerQuery: 'João', unitPrice: null, notes: '', ambiguities: [], missingInformation: [], confidence: 0.95 }) } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );

  const transcriptionProvider = new OpenAiCompatibleTranscriptionProvider({
    apiUrl: 'https://transcribe.example.com/v1/audio/transcriptions',
    apiKey: 'tr_key',
    model: 'whisper-1',
    fetchImpl: transcriptionFetch,
  });

  const extractionProvider = new GroqExtractionProvider({
    apiKey: 'or_key',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'google/gemini-2.5-flash',
    fetchImpl: openRouterFetch,
  });

  const intakeService = new WhatsAppAudioIntakeService({
    adapter,
    transcriptionProvider,
    extractionProvider,
    repository,
    logger: options.logger ?? createSafeLogger(),
    sendReply: options.sendReply,
    replyOnReceive: options.replyOnReceive ?? false,
  });

  const stockGateway: StockExecutionGateway = {
    getProduct: async ({ productId }) => {
      const p = CATALOG.find((c) => c.id === productId);
      if (!p) return null;
      return {
        id: p.id,
        internalCode: p.internalCode,
        sku: p.sku,
        name: p.name,
        category: p.category,
        brand: p.brand,
        unit: p.unit,
        supplierName: '',
        salePriceCents: 3000,
        operationalClassification: p.operationalClassification,
        stockInitialized: true,
        physicalStock: p.physicalStock,
        secondaryWarehouseStock: 0,
        reservedStock: 0,
        availableStock: p.availableStock,
        active: p.active,
        isDemo: false,
        authorizedEmails: ['hpff999@gmail.com'],
        updateTime: '2026-12-14T00:00:00.000Z',
      };
    },
    commitStockApproval: async (_input: CommitStockApprovalInput) => {
      throw new StockExecutionError('não usado neste teste', 502);
    },
    getClient: async () => null,
    commitOrderApproval: async () => {
      throw new StockExecutionError('não usado neste teste', 502);
    },
    commitDecisionAuditOnly: async () => ({ auditId: 'aud_x' }),
  };

  const app = createWhatsAppAudioApp({
    adapter,
    intakeService,
    repository,
    logger: options.logger ?? createSafeLogger(),
    allowedAdminEmails: ['hpff999@gmail.com'],
    stockGateway,
    verifyIdToken: async (token: string) => {
      if (token === 'valid-admin-token') {
        return { uid: 'uid_admin_1', email: 'hpff999@gmail.com', email_verified: true };
      }
      throw new Error('invalid token');
    },
  });

  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind port');
  }
  return { server, baseUrl: `http://127.0.0.1:${addr.port}`, repository, transcriptionFetch, openRouterFetch };
}

const servers: Server[] = [];
afterEach(async () => {
  while (servers.length > 0) {
    const s = servers.pop();
    if (s) await new Promise<void>((resolve) => s.close(() => resolve()));
  }
});

async function postWebhook(baseUrl: string, body: Record<string, unknown>): Promise<Response> {
  const rawBody = Buffer.from(JSON.stringify(body));
  return fetch(`${baseUrl}/api/webhooks/whatsapp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-whatsapp-signature': sign(rawBody) },
    body: rawBody,
  });
}

describe('WhatsApp Intake — texto, falhas de IA/transcrição, desconhecidos e respostas', () => {
  it('mensagem de texto válida cria proposta sem transcrição', async () => {
    const ctx = await startIntakeServer();
    servers.push(ctx.server);

    const res = await postWebhook(ctx.baseUrl, {
      messageId: 'wamid.text.001',
      from: '+55 (34) 99988-7766',
      senderName: 'Carlos Silva',
      text: 'Saíram 5 sacos de milho para o cliente João.',
    });
    expect(res.status).toBe(202);

    const body = (await res.json()) as { outcome: string; status: string; requestId: string };
    expect(body.outcome).toBe('CREATED');
    expect(body.status).toBe('PENDENTE_APROVACAO');
    expect(body.requestId).toBeDefined();

    const stored = await ctx.repository.findRequestByMessageId('wamid.text.001');
    expect(stored?.status).toBe('PENDENTE_APROVACAO');
    expect(stored?.transcription).toBe('Saíram 5 sacos de milho para o cliente João.');
    expect(stored?.transcriptionProvider).toBe('text-direct');
    expect(stored?.extractedData.matchedProduct?.internalCode).toBe('AGRO-MILHO-60');
    expect(stored?.extractedData.customerQuery).toBe('João');
    expect(ctx.transcriptionFetch).not.toHaveBeenCalled();
  });

  it('mensagem WAHA @c.us cria proposta com telefone real e chat ID original', async () => {
    const wahaAdapter = new WahaAdapter({
      baseUrl: 'http://waha.local:3000',
      sessionName: 'agroreal',
      webhookSecret: TEST_SECRET,
      fetchImpl: vi.fn(async () => {
        throw new Error('LID lookup should not run for @c.us messages.');
      }),
    });
    const ctx = await startIntakeServer({ adapter: wahaAdapter });
    servers.push(ctx.server);

    const res = await postWebhook(ctx.baseUrl, {
      event: 'message',
      session: 'agroreal',
      payload: {
        id: 'wamid.waha.phone.001',
        from: '5534999887766@c.us',
        chatId: '5534999887766@c.us',
        to: '5534000000000@c.us',
        fromMe: false,
        body: 'Saíram 5 sacos de milho.',
      },
    });

    expect(res.status).toBe(202);
    const stored = await ctx.repository.findRequestByMessageId('wamid.waha.phone.001');
    expect(stored?.senderPhoneE164).toBe('+5534999887766');
    expect(stored?.wahaChatId).toBe('5534999887766@c.us');
  });

  it('mensagem WAHA @lid resolve o PN antes de consultar remetente e preserva o chat ID', async () => {
    const lid = '987654321012345@lid';
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ lid, pn: '5532999001122@c.us' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );
    const wahaAdapter = new WahaAdapter({
      baseUrl: 'http://waha.local:3000',
      sessionName: 'agroreal',
      webhookSecret: TEST_SECRET,
      apiKey: 'test-waha-key',
      fetchImpl,
    });
    const ctx = await startIntakeServer({ adapter: wahaAdapter });
    servers.push(ctx.server);
    await ctx.repository.replaceReferenceData({
      staff: [
        {
          ...STAFF[0],
          whatsappPhoneE164: '+5532999001122',
          whatsappEnabled: true,
        },
        ...STAFF.slice(1),
      ],
      products: [...CATALOG],
    });

    const res = await postWebhook(ctx.baseUrl, {
      event: 'message',
      session: 'agroreal',
      payload: {
        id: 'wamid.waha.lid.resolved',
        from: lid,
        chatId: lid,
        to: '5534000000000@c.us',
        fromMe: false,
        body: 'Saíram 5 sacos de milho.',
      },
    });

    expect(res.status).toBe(202);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const stored = await ctx.repository.findRequestByMessageId('wamid.waha.lid.resolved');
    expect(stored?.senderPhoneE164).toBe('+5532999001122');
    expect(stored?.wahaChatId).toBe(lid);
  });

  it('LID sem PN não é convertido em telefone nem associado por dígitos; fila mantém chat ID', async () => {
    const lid = '5534999887766@lid';
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      if (String(input).includes('/lids/')) {
        return new Response(JSON.stringify({ lid, pn: null }), { status: 200 });
      }
      return new Response('', { status: 404 });
    });
    const wahaAdapter = new WahaAdapter({
      baseUrl: 'http://waha.local:3000',
      sessionName: 'agroreal',
      webhookSecret: TEST_SECRET,
      fetchImpl,
    });
    const logEntries: Record<string, unknown>[] = [];
    const logger = createSafeLogger((_level, payload) => {
      logEntries.push(payload);
    });
    const ctx = await startIntakeServer({ adapter: wahaAdapter, logger });
    servers.push(ctx.server);

    const res = await postWebhook(ctx.baseUrl, {
      event: 'message',
      session: 'agroreal',
      payload: {
        id: 'wamid.waha.lid.unknown',
        from: lid,
        chatId: lid,
        to: '5534000000000@c.us',
        fromMe: false,
        body: 'Saíram 5 sacos de milho.',
      },
    });

    expect(res.status).toBe(403);
    expect(ctx.openRouterFetch).not.toHaveBeenCalled();
    const unknowns = await ctx.repository.listUnknownSenders();
    expect(unknowns).toHaveLength(1);
    expect(unknowns[0].senderPhoneE164).toBeUndefined();
    expect(unknowns[0].senderPhoneMasked).toBeUndefined();
    expect(unknowns[0].wahaChatId).toBe(lid);
    expect(JSON.stringify(logEntries)).not.toContain(lid);
  });

  it('falha na transcrição de áudio gera proposta FAILED com motivo (sem baixar estoque)', async () => {
    const failTranscription = vi.fn(async () => {
      throw new Error('serviço de transcrição fora do ar');
    }) as unknown as typeof fetch;
    const ctx = await startIntakeServer({
      transcriptionFetch: failTranscription,
      mediaFetch: async () =>
        new Response(new Uint8Array([79, 103, 103, 83]), {
          status: 200,
          headers: { 'content-type': 'audio/ogg' },
        }),
    });
    servers.push(ctx.server);

    const res = await postWebhook(ctx.baseUrl, {
      messageId: 'wamid.audio.fail.001',
      from: '34999887766',
      audio: { url: 'https://cdn.whatsapp-provider.example.com/a.ogg', mimeType: 'audio/ogg' },
    });
    // mídia baixada com sucesso (fetch genérico resolve), transcrição falha
    expect(res.status).toBe(202);
    const body = (await res.json()) as { outcome: string; requestId: string };
    expect(body.outcome).toBe('CREATED');
    expect(body.requestId).toBeDefined();

    const stored = await ctx.repository.findRequestByMessageId('wamid.audio.fail.001');
    expect(stored?.status).toBe('FAILED');
    expect(stored?.failureReason).toContain('transcrição');
    expect(stored?.directStockMutationAttempted).toBe(false);

    const audits = await ctx.repository.listAudits();
    expect(audits.some((a) => a.eventType === 'TRANSCRIPTION_FAILED')).toBe(true);
  });

  it('falha do Groq (IA indisponível) gera proposta FAILED', async () => {
    const failGroq = vi.fn(async () => {
      throw new Error('Groq indisponível');
    }) as unknown as typeof fetch;
    // Transcrição ok, extração falha
    const ctx = await startIntakeServer({ transcriptionFetch: vi.fn(async () => new Response(JSON.stringify({ text: 'Saída de 5 sacos de milho' }), { status: 200 })), openRouterFetch: failGroq });
    servers.push(ctx.server);

    const res = await postWebhook(ctx.baseUrl, {
      messageId: 'wamid.ai.fail.001',
      from: '34999887766',
      audio: { base64: Buffer.from('OggS').toString('base64'), mimeType: 'audio/ogg' },
    });
    expect(res.status).toBe(202);
    const body = (await res.json()) as { requestId: string };
    expect(body.requestId).toBeDefined();

    const stored = await ctx.repository.findRequestByMessageId('wamid.ai.fail.001');
    expect(stored?.status).toBe('FAILED');
    expect(stored?.failureReason).toContain('interpretação por IA');

    const audits = await ctx.repository.listAudits();
    expect(audits.some((a) => a.eventType === 'EXTRACTION_FAILED')).toBe(true);
  });

  it('remetente desconhecido: 403, nada processado, registrado em fila de análise', async () => {
    const ctx = await startIntakeServer();
    servers.push(ctx.server);

    const res = await postWebhook(ctx.baseUrl, {
      messageId: 'wamid.unknown.001',
      from: '5534911110000',
      text: 'Saíram 5 sacos de milho.',
    });
    expect(res.status).toBe(403);
    expect(ctx.transcriptionFetch).not.toHaveBeenCalled();
    expect(ctx.openRouterFetch).not.toHaveBeenCalled();

    const unknowns = await ctx.repository.listUnknownSenders();
    expect(unknowns.length).toBe(1);
    expect(unknowns[0].messageId).toBe('wamid.unknown.001');
    expect(unknowns[0].senderPhoneMasked).not.toContain('911110000');
    expect(unknowns[0].occurrences).toBe(1);

    const audits = await ctx.repository.listAudits();
    expect(audits.some((a) => a.eventType === 'SENDER_UNAUTHORIZED')).toBe(true);
  });

  it('replay de remetente desconhecido incrementa ocorrências (idempotência da fila)', async () => {
    const ctx = await startIntakeServer();
    servers.push(ctx.server);

    const bodyBase = {
      messageId: 'wamid.unknown.replay.001',
      from: '5534911110000',
      text: 'Saíram 5 sacos de milho.',
    };
    await postWebhook(ctx.baseUrl, bodyBase);
    await postWebhook(ctx.baseUrl, bodyBase);

    const unknowns = await ctx.repository.listUnknownSenders();
    expect(unknowns.length).toBe(1);
    expect(unknowns[0].occurrences).toBe(2);
    const requests = await ctx.repository.listRequests();
    expect(requests).toHaveLength(0);
  });

  it('resposta ao vendedor é enviada após criar proposta (best-effort)', async () => {
    const sentMessages: Array<{ to: string; text: string }> = [];
    const ctx = await startIntakeServer({
      sendReply: async (to: string, text: string) => {
        sentMessages.push({ to, text });
        return true;
      },
      replyOnReceive: true,
    });
    servers.push(ctx.server);

    const res = await postWebhook(ctx.baseUrl, {
      messageId: 'wamid.reply.001',
      from: '34999887766',
      text: 'Recebi 20 unidades do produto X.',
    });
    expect(res.status).toBe(202);

    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0].to).toBe('34999887766');
    expect(sentMessages[0].text).toContain('saída de estoque');
    expect(sentMessages[0].text).toContain('aprovação do administrador');

    const audits = await ctx.repository.listAudits();
    expect(audits.some((a) => a.eventType === 'WHATSAPP_REPLY_SENT')).toBe(true);
  });

  it('resposta ao vendedor não é enviada quando desabilitada e falha no envio não desfaz proposta', async () => {
    const ctx = await startIntakeServer({
      sendReply: async () => {
        throw new Error('WAHA fora do ar');
      },
      replyOnReceive: true,
    });
    servers.push(ctx.server);

    const res = await postWebhook(ctx.baseUrl, {
      messageId: 'wamid.reply.fail.001',
      from: '34999887766',
      text: 'Saíram 3 sacos.',
    });
    expect(res.status).toBe(202);
    const stored = await ctx.repository.findRequestByMessageId('wamid.reply.fail.001');
    expect(stored?.status).toBe('PENDENTE_APROVACAO');
  });

  it('não envia resposta ao vendedor quando WHATSAPP_REPLY_ON_RECEIVE está desligado', async () => {
    const sentMessages: Array<{ to: string; text: string }> = [];
    const ctx = await startIntakeServer({
      sendReply: async (to: string, text: string) => {
        sentMessages.push({ to, text });
        return true;
      },
      replyOnReceive: false,
    });
    servers.push(ctx.server);

    await postWebhook(ctx.baseUrl, {
      messageId: 'wamid.noreply.001',
      from: '34999887766',
      text: 'Saíram 3 sacos.',
    });
    expect(sentMessages).toHaveLength(0);
    const stored = await ctx.repository.findRequestByMessageId('wamid.noreply.001');
    expect(stored?.status).toBe('PENDENTE_APROVACAO');
  });

  it('correlaciona esclarecimento em múltiplas mensagens na mesma proposta (sem duplicar)', async () => {
    let call = 0;
    const sequencedExtraction = vi.fn(async () => {
      call += 1;
      const payload =
        call === 1
          ? {
              operation: 'INDEFINIDA',
              productQuery: '',
              matchedProductId: null,
              matchedProductCode: null,
              quantity: null,
              unit: null,
              notes: '',
              ambiguities: [],
              missingInformation: ['Qual produto e quantidade?'],
              confidence: 0.3,
            }
          : {
              operation: 'SAIDA',
              productQuery: 'milho',
              matchedProductId: 'prod_milho',
              matchedProductCode: 'AGRO-MILHO-60',
              quantity: 5,
              unit: 'saco',
              notes: '',
              ambiguities: [],
              missingInformation: [],
              confidence: 0.92,
            };
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as unknown as typeof fetch;

    const ctx = await startIntakeServer({ openRouterFetch: sequencedExtraction });
    servers.push(ctx.server);

    // 1ª mensagem: incompleta -> NEEDS_CLARIFICATION
    const first = await postWebhook(ctx.baseUrl, {
      messageId: 'wamid.clar.001',
      from: '34999887766',
      text: 'Quero lançar uma movimentação de estoque.',
    });
    expect(first.status).toBe(202);
    const firstBody = (await first.json()) as { requestId: string; status: string };
    expect(firstBody.status).toBe('NEEDS_CLARIFICATION');

    // 2ª mensagem do mesmo remetente: complementa a MESMA proposta
    const second = await postWebhook(ctx.baseUrl, {
      messageId: 'wamid.clar.002',
      from: '34999887766',
      text: 'São 5 sacos de milho, saída.',
    });
    expect(second.status).toBe(200);
    const secondBody = (await second.json()) as { requestId?: string; outcome: string };
    expect(secondBody.outcome).toBe('CREATED');
    expect(secondBody.requestId).toBe(firstBody.requestId);

    const stored = await ctx.repository.findRequestById(firstBody.requestId);
    expect(stored?.status).toBe('PENDENTE_APROVACAO');
    expect(stored?.clarificationMessageIds).toContain('wamid.clar.002');
    expect(stored?.transcription).toContain('5 sacos de milho');
    expect(await ctx.repository.listRequests()).toHaveLength(1);

    // Replay da 2ª mensagem: duplicado, sem nova chamada de IA
    const replay = await postWebhook(ctx.baseUrl, {
      messageId: 'wamid.clar.002',
      from: '34999887766',
      text: 'São 5 sacos de milho, saída.',
    });
    const replayBody = (await replay.json()) as { outcome: string };
    expect(replayBody.outcome).toBe('DUPLICATE_IGNORED');
    expect(sequencedExtraction).toHaveBeenCalledTimes(2);
    expect(await ctx.repository.listRequests()).toHaveLength(1);
  });

  it('divide movimentação com vários produtos em uma proposta por item', async () => {
    const multiItemExtraction = vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  operation: 'SAIDA',
                  intent: 'MOVIMENTACAO_ESTOQUE',
                  productQuery: '',
                  matchedProductId: null,
                  matchedProductCode: null,
                  quantity: null,
                  unit: null,
                  customerQuery: null,
                  unitPrice: null,
                  items: [
                    {
                      productQuery: 'milho',
                      matchedProductId: 'prod_milho',
                      matchedProductCode: 'AGRO-MILHO-60',
                      quantity: 1,
                      unit: 'saco',
                      notes: null,
                    },
                    {
                      productQuery: 'milho',
                      matchedProductId: 'prod_milho',
                      matchedProductCode: 'AGRO-MILHO-60',
                      quantity: 5,
                      unit: 'saco',
                      notes: null,
                    },
                  ],
                  notes: '',
                  ambiguities: [],
                  missingInformation: [],
                  confidence: 0.9,
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    ) as unknown as typeof fetch;

    const ctx = await startIntakeServer({ openRouterFetch: multiItemExtraction });
    servers.push(ctx.server);

    const res = await postWebhook(ctx.baseUrl, {
      messageId: 'wamid.multi.001',
      from: '34999887766',
      text: 'saida 2 produtos',
    });
    expect(res.status).toBe(202);

    const requests = await ctx.repository.listRequests();
    expect(requests).toHaveLength(2);
    expect(requests.map((r) => r.extractedData.quantity).sort()).toEqual([1, 5]);
    expect(requests.every((r) => r.messageId.startsWith('wamid.multi.001#'))).toBe(true);
    expect(requests.every((r) => r.directStockMutationAttempted === false)).toBe(true);

    // Replay da mesma mensagem não duplica as propostas.
    const replay = await postWebhook(ctx.baseUrl, {
      messageId: 'wamid.multi.001',
      from: '34999887766',
      text: 'saida 2 produtos',
    });
    expect(((await replay.json()) as { outcome: string }).outcome).toBe(
      'DUPLICATE_IGNORED'
    );
    expect(await ctx.repository.listRequests()).toHaveLength(2);
  });

  it('texto com produto não cadastrado gera NEEDS_DISAMBIGUATION', async () => {
    const openRouterNoMatch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  operation: 'VENDA',
                  productQuery: 'produto misterioso ZZZ',
                  matchedProductId: null,
                  matchedProductCode: null,
                  quantity: 3,
                  unit: 'un',
                  notes: '',
                  customerQuery: null,
                  unitPrice: null,
                  ambiguities: [],
                  missingInformation: ['Produto não identificado no catálogo'],
                  confidence: 0.5,
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );
    const ctx = await startIntakeServer({ openRouterFetch: openRouterNoMatch });
    servers.push(ctx.server);

    await postWebhook(ctx.baseUrl, {
      messageId: 'wamid.nocat.001',
      from: '34999887766',
      text: 'Vendi 3 unidades do produto misterioso ZZZ.',
    });
    const stored = await ctx.repository.findRequestByMessageId('wamid.nocat.001');
    expect(stored?.status).toBe('PENDENTE_APROVACAO');
    expect(stored?.validationStatus).toBe('NEEDS_DISAMBIGUATION');
    expect(stored?.extractedData.matchedProduct).toBeNull();
    expect(stored?.extractedData.ambiguities.some((a) => a.includes('não identificado'))).toBe(true);
  });

  it('solicita esclarecimento ao vendedor quando a interpretação é ambígua', async () => {
    const sentMessages: Array<{ to: string; text: string; purpose?: string }> = [];
    const openRouterNeedsClarification = vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  operation: 'INDEFINIDA',
                  productQuery: 'milho',
                  matchedProductId: null,
                  matchedProductCode: null,
                  quantity: null,
                  unit: null,
                  customerQuery: null,
                  unitPrice: null,
                  notes: '',
                  ambiguities: ['Tipo de operação não identificado'],
                  missingInformation: ['operação', 'quantidade'],
                  confidence: 0.3,
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );
    const ctx = await startIntakeServer({
      openRouterFetch: openRouterNeedsClarification,
      replyOnReceive: false,
      sendReply: async (to: string, text: string, _wahaChatId, purpose) => {
        sentMessages.push({ to, text, purpose });
        return true;
      },
    });
    servers.push(ctx.server);

    await postWebhook(ctx.baseUrl, {
      messageId: 'wamid.clarification.001',
      from: '34999887766',
      text: 'Movimenta o milho.',
    });

    const stored = await ctx.repository.findRequestByMessageId('wamid.clarification.001');
    expect(stored?.status).toBe('PENDENTE_APROVACAO');
    expect(stored?.validationStatus).toBe('NEEDS_DISAMBIGUATION');
    expect(stored?.directStockMutationAttempted).toBe(false);
    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0].purpose).toBe('clarification');
    expect(sentMessages[0].text).toContain('confirme a operação, o produto e a quantidade');
    expect(sentMessages[0].text).toContain('Nenhum estoque será alterado');
  });

  it('áudio com MIME inválido é rejeitado antes da IA', async () => {
    const ctx = await startIntakeServer({
      mediaFetch: async () =>
        new Response(new ArrayBuffer(0), {
          status: 200,
          headers: { 'content-type': 'image/png' },
        }),
    });
    servers.push(ctx.server);

    const res = await postWebhook(ctx.baseUrl, {
      messageId: 'wamid.badmime.001',
      from: '34999887766',
      audio: { mediaUrl: 'https://cdn.whatsapp-provider.example.com/a.png', mimeType: 'image/png' },
    });
    expect(res.status).toBe(415);
    const audits = await ctx.repository.listAudits();
    expect(audits.some((a) => a.eventType === 'AUDIO_VALIDATION_FAILED')).toBe(true);
  });
});
