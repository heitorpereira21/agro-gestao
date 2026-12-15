import crypto from 'node:crypto';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OperationalClassification, UserRole } from '../../src/domain/types';
import { OpenRouterExtractionProvider } from '../adapters/ai/OpenRouterExtractionProvider';
import { OpenAiCompatibleTranscriptionProvider } from '../adapters/ai/TranscriptionProvider';
import { HmacWebhookAdapter } from '../adapters/whatsapp/HmacWebhookAdapter';
import {
  assertSafeMediaUrl,
  assertValidAudioMimeType,
  AudioValidationError,
} from '../adapters/whatsapp/mediaDownloadGuard';
import { createWhatsAppAudioApp } from '../app';
import { createSafeLogger } from '../config/logger';
import { FileStockRequestRepository } from '../repositories/FileStockRequestRepository';
import {
  LiveFirestoreProduct,
  StockExecutionGateway,
} from '../services/firestoreRestGateway';
import { validateExtractedStockRequest } from '../services/stockRequestValidator';
import { WhatsAppAudioIntakeService } from '../services/whatsappAudioIntakeService';
import { AuthorizedStaffRef, CatalogProductRef } from '../types/whatsappAudio';

const TEST_WEBHOOK_SECRET = 'whsec_agroreal_super_secret_key_for_tests';

const SAMPLE_STAFF: AuthorizedStaffRef[] = [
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
    id: 'staff_fat_01',
    staffCode: 'FAT-01',
    name: 'Ana Paula Faturamento',
    email: 'faturamento@agroreal.com.br',
    phone: '5534988881122',
    role: UserRole.FATURAMENTO,
    active: true,
  },
  {
    id: 'staff_inativo_01',
    staffCode: 'VEND-02',
    name: 'Ex Vendedor',
    email: 'inativo@agroreal.com.br',
    phone: '34977776655',
    role: UserRole.VENDEDOR,
    active: false,
  },
];

const SAMPLE_CATALOG: CatalogProductRef[] = [
  {
    id: 'prod_clorogel',
    internalCode: '23426328',
    sku: 'AGRO-CLORO-25L',
    name: 'CLOROGEL PLUS ALCALINO 25L',
    category: 'Higienização',
    brand: 'DeLaval',
    unit: 'GL',
    operationalClassification: OperationalClassification.ESTOQUE_PROPRIO,
    availableStock: 10,
    physicalStock: 10,
    active: true,
  },
  {
    id: 'prod_bico_verde',
    internalCode: '8877001',
    sku: 'AGRO-BICO-01',
    name: 'BICO INJETOR ORDENHA VERDE',
    category: 'Peças',
    brand: 'DeLaval',
    unit: 'UN',
    operationalClassification: OperationalClassification.ESTOQUE_PROPRIO,
    availableStock: 24,
    physicalStock: 24,
    active: true,
  },
  {
    id: 'prod_bico_azul',
    internalCode: '8877002',
    sku: 'AGRO-BICO-02',
    name: 'BICO INJETOR ORDENHA AZUL',
    category: 'Peças',
    brand: 'DeLaval',
    unit: 'UN',
    operationalClassification: OperationalClassification.ESTOQUE_PROPRIO,
    availableStock: 18,
    physicalStock: 18,
    active: true,
  },
  {
    id: 'prod_tanque_rep',
    internalCode: '9911001',
    sku: 'REP-TANQUE-2000',
    name: 'TANQUE RESFRIADOR 2000L',
    category: 'Equipamentos',
    brand: 'DeLaval',
    unit: 'UN',
    operationalClassification: OperationalClassification.REPRESENTACAO,
    availableStock: 0,
    physicalStock: 0,
    active: true,
  },
];

function signWebhookBody(rawBody: Buffer, secret = TEST_WEBHOOK_SECRET): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`;
}

async function startTestServer(options?: {
  transcriptionFetch?: typeof fetch;
  openRouterFetch?: typeof fetch;
  mediaFetch?: typeof fetch;
  maxAudioBytes?: number;
}) {
  const logEvents: Array<{ level: string; payload: Record<string, unknown> }> = [];
  const logger = createSafeLogger((level, payload) => {
    logEvents.push({ level, payload });
  });

  const repository = new FileStockRequestRepository(':memory:', {
    staff: [...SAMPLE_STAFF],
    products: [...SAMPLE_CATALOG],
  });

  const adapter = new HmacWebhookAdapter({
    webhookSecret: TEST_WEBHOOK_SECRET,
    allowedMediaHosts: ['cdn.whatsapp-provider.example.com'],
    maxAudioBytes: options?.maxAudioBytes ?? 1024 * 1024,
    fetchImpl: options?.mediaFetch,
    dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
  });

  const transcriptionFetch =
    options?.transcriptionFetch ??
    vi.fn(async () =>
      new Response(JSON.stringify({ text: 'Saída de 3 galões de Clorogel Plus 25L para Fazenda Esperança.' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );

  const openRouterFetch =
    options?.openRouterFetch ??
    vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  operation: 'SAIDA',
                  productQuery: 'Clorogel Plus 25L',
                  matchedProductId: 'prod_clorogel',
                  matchedProductCode: '23426328',
                  quantity: 3,
                  unit: 'GL',
                  notes: 'Entrega na Fazenda Esperança',
                  ambiguities: [],
                  confidence: 0.96,
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );

  const transcriptionProvider = new OpenAiCompatibleTranscriptionProvider({
    apiUrl: 'https://transcribe.example.com/v1/audio/transcriptions',
    apiKey: 'tr_secret_key_do_not_log',
    model: 'whisper-1',
    fetchImpl: transcriptionFetch,
  });

  const extractionProvider = new OpenRouterExtractionProvider({
    apiKey: 'or_secret_key_do_not_log',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'google/gemini-2.5-flash',
    fetchImpl: openRouterFetch,
  });

  const intakeService = new WhatsAppAudioIntakeService({
    adapter,
    transcriptionProvider,
    extractionProvider,
    repository,
    logger,
  });

  const liveProducts = new Map<string, LiveFirestoreProduct>(
    SAMPLE_CATALOG.map((p) => [
      p.id,
      {
        id: p.id,
        internalCode: p.internalCode,
        sku: p.sku,
        name: p.name,
        category: p.category,
        brand: p.brand,
        unit: p.unit,
        supplierName: '',
        salePriceCents: 1500,
        operationalClassification: p.operationalClassification,
        stockInitialized: p.physicalStock > 0,
        physicalStock: p.physicalStock,
        secondaryWarehouseStock: 0,
        reservedStock: 0,
        availableStock: p.availableStock,
        active: p.active,
        isDemo: false,
        authorizedEmails: ['hpff999@gmail.com'],
        updateTime: '2026-12-11T00:00:00.000Z',
      },
    ])
  );

  const stockGateway: StockExecutionGateway = {
    getProduct: async ({ productId }) => liveProducts.get(productId) ?? null,
    commitStockApproval: async (input) => {
      const current = liveProducts.get(input.product.id);
      if (current) {
        liveProducts.set(input.product.id, {
          ...current,
          ...input.nextStock,
        });
      }
      return { movementId: 'mov_intake_test_01', auditId: 'aud_intake_test_01' };
    },
    getClient: async () => null,
    commitOrderApproval: async () => {
      throw new Error('não usado no teste de intake');
    },
    commitDecisionAuditOnly: async () => ({ auditId: 'aud_intake_decision_01' }),
  };

  const app = createWhatsAppAudioApp({
    adapter,
    intakeService,
    repository,
    logger,
    allowedAdminEmails: ['hpff999@gmail.com'],
    stockGateway,
    verifyIdToken: async (token: string) => {
      if (token === 'valid-admin-token') {
        return { uid: 'uid_admin_1', email: 'hpff999@gmail.com', email_verified: true };
      }
      if (token === 'valid-seller-token') {
        return { uid: 'uid_seller_1', email: 'carlos@agroreal.com.br', email_verified: true };
      }
      throw new Error('invalid token');
    },
  });

  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind ephemeral port');
  }
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    server,
    baseUrl,
    repository,
    logEvents,
    transcriptionFetch,
    openRouterFetch,
  };
}

describe('WhatsApp Audio Intake Architecture & Security', () => {
  const serversToClose: Server[] = [];

  afterEach(async () => {
    while (serversToClose.length > 0) {
      const s = serversToClose.pop();
      if (s) {
        await new Promise<void>((resolve) => s.close(() => resolve()));
      }
    }
  });

  it('rejeita webhook sem assinatura ou com HMAC inválido sem acionar transcrição/LLM', async () => {
    const ctx = await startTestServer();
    serversToClose.push(ctx.server);

    const payload = Buffer.from(
      JSON.stringify({
        messageId: 'wamid.unauth.1',
        from: '5534999887766',
        audio: { base64: Buffer.from('fake-ogg').toString('base64'), mimeType: 'audio/ogg' },
      })
    );

    const res = await fetch(`${ctx.baseUrl}/api/webhooks/whatsapp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-whatsapp-signature': 'sha256=' + '0'.repeat(64),
      },
      body: payload,
    });

    expect(res.status).toBe(401);
    expect(ctx.transcriptionFetch).not.toHaveBeenCalled();
    expect(ctx.openRouterFetch).not.toHaveBeenCalled();
    const audits = await ctx.repository.listAudits();
    expect(audits[0]?.eventType).toBe('WEBHOOK_AUTH_REJECTED');
  });

  it('rejeita JSON malformado autenticado com 400 e mantém 401 para payload sem autenticação', async () => {
    const ctx = await startTestServer();
    serversToClose.push(ctx.server);
    const malformedBody = Buffer.from('{"event":');

    const authenticated = await fetch(`${ctx.baseUrl}/api/webhooks/whatsapp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-whatsapp-signature': signWebhookBody(malformedBody),
      },
      body: malformedBody,
    });
    expect(authenticated.status).toBe(400);

    const unauthenticated = await fetch(`${ctx.baseUrl}/api/webhooks/whatsapp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: malformedBody,
    });
    expect(unauthenticated.status).toBe(401);
    expect(ctx.transcriptionFetch).not.toHaveBeenCalled();
    expect(ctx.openRouterFetch).not.toHaveBeenCalled();
  });

  it('bloqueia remetente não cadastrado, inativo ou sem permissão operacional (403) antes da IA', async () => {
    const ctx = await startTestServer();
    serversToClose.push(ctx.server);

    for (const [idx, phone] of ['5534911110000', '5534977776655', '5534988881122'].entries()) {
      const body = Buffer.from(
        JSON.stringify({
          messageId: `wamid.blocked.${idx}`,
          from: phone,
          audio: { base64: Buffer.from('fake-ogg').toString('base64'), mimeType: 'audio/ogg' },
        })
      );

      const res = await fetch(`${ctx.baseUrl}/api/webhooks/whatsapp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-whatsapp-signature': signWebhookBody(body),
        },
        body,
      });

      expect(res.status).toBe(403);
    }

    expect(ctx.transcriptionFetch).not.toHaveBeenCalled();
    expect(ctx.openRouterFetch).not.toHaveBeenCalled();
  });

  it('cria solicitação PENDENTE_APROVACAO sem alterar estoque real e redacta logs', async () => {
    const ctx = await startTestServer();
    serversToClose.push(ctx.server);

    const rawBody = Buffer.from(
      JSON.stringify({
        messageId: 'wamid.valid.001',
        from: '+55 (34) 99988-7766',
        senderName: 'Carlos Silva',
        audio: {
          base64: Buffer.from('OggS-audio-content').toString('base64'),
          mimeType: 'audio/ogg; codecs=opus',
        },
      })
    );

    const res = await fetch(`${ctx.baseUrl}/api/webhooks/whatsapp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-whatsapp-signature': signWebhookBody(rawBody),
      },
      body: rawBody,
    });

    expect(res.status).toBe(202);
    const body = (await res.json()) as {
      outcome: string;
      requestId: string;
      status: string;
      validationStatus: string;
    };
    expect(body.outcome).toBe('CREATED');
    expect(body.status).toBe('PENDENTE_APROVACAO');
    expect(body.validationStatus).toBe('READY_FOR_REVIEW');

    const stored = await ctx.repository.listRequests('PENDENTE_APROVACAO');
    expect(stored).toHaveLength(1);
    expect(stored[0].messageId).toBe('wamid.valid.001');
    expect(stored[0].senderStaffId).toBe('staff_vend_01');
    expect(stored[0].directStockMutationAttempted).toBe(false);
    expect(stored[0].extractedData.quantity).toBe(3);
    expect(stored[0].extractedData.matchedProduct?.internalCode).toBe('23426328');

    // Catalog stock remains strictly untouched until administrator explicit approval
    const catalogAfter = await ctx.repository.listActiveCatalog();
    const clorogel = catalogAfter.find((p) => p.id === 'prod_clorogel');
    expect(clorogel?.physicalStock).toBe(10);
    expect(clorogel?.availableStock).toBe(10);

    // Logs must never contain API keys or raw webhook secret
    const serializedLogs = JSON.stringify(ctx.logEvents);
    expect(serializedLogs).not.toContain(TEST_WEBHOOK_SECRET);
    expect(serializedLogs).not.toContain('or_secret_key_do_not_log');
    expect(serializedLogs).not.toContain('tr_secret_key_do_not_log');
  });

  it('impede processamento duplicado por messageId tanto sequencial quanto concorrente', async () => {
    const ctx = await startTestServer();
    serversToClose.push(ctx.server);

    const rawBody = Buffer.from(
      JSON.stringify({
        messageId: 'wamid.dup.999',
        from: '34999887766',
        audio: {
          base64: Buffer.from('OggS-audio-dup').toString('base64'),
          mimeType: 'audio/ogg',
        },
      })
    );
    const sig = signWebhookBody(rawBody);

    // Concurrent burst with identical messageId
    const [r1, r2] = await Promise.all([
      fetch(`${ctx.baseUrl}/api/webhooks/whatsapp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-whatsapp-signature': sig },
        body: rawBody,
      }),
      fetch(`${ctx.baseUrl}/api/webhooks/whatsapp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-whatsapp-signature': sig },
        body: rawBody,
      }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 202]);

    // Sequential replay
    const r3 = await fetch(`${ctx.baseUrl}/api/webhooks/whatsapp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-whatsapp-signature': sig },
      body: rawBody,
    });
    expect(r3.status).toBe(200);
    const json3 = (await r3.json()) as { outcome: string };
    expect(json3.outcome).toBe('DUPLICATE_IGNORED');

    expect(ctx.transcriptionFetch).toHaveBeenCalledTimes(1);
    expect(ctx.openRouterFetch).toHaveBeenCalledTimes(1);
    expect(await ctx.repository.listRequests()).toHaveLength(1);
  });

  it('valida mídias com segurança: bloqueia SSRF, MIME inválido, redirecionamento e áudio acima do limite', async () => {
    expect(() => assertValidAudioMimeType('image/png')).toThrow(AudioValidationError);
    await expect(
      assertSafeMediaUrl('http://cdn.whatsapp-provider.example.com/audio.ogg')
    ).rejects.toBeInstanceOf(AudioValidationError);
    await expect(assertSafeMediaUrl('https://127.0.0.1/audio.ogg')).rejects.toBeInstanceOf(
      AudioValidationError
    );
    await expect(assertSafeMediaUrl('https://169.254.169.254/latest/meta-data')).rejects.toBeInstanceOf(
      AudioValidationError
    );
    await expect(
      assertSafeMediaUrl('https://cdn.whatsapp-provider.example.com/audio.ogg', {
        allowedHosts: ['cdn.whatsapp-provider.example.com'],
        dnsLookup: async () => [{ address: '10.0.0.12', family: 4 }],
      })
    ).rejects.toBeInstanceOf(AudioValidationError);

    const redirectAdapter = new HmacWebhookAdapter({
      webhookSecret: TEST_WEBHOOK_SECRET,
      allowedMediaHosts: ['cdn.whatsapp-provider.example.com'],
      dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchImpl: async () => new Response(null, { status: 302, headers: { location: 'https://evil.example/payload' } }),
    });
    await expect(
      redirectAdapter.fetchAudioBuffer({
        provider: 'hmac-webhook',
        messageId: 'wamid.redir.1',
        senderPhone: '5534999887766',
        receivedAtIso: new Date().toISOString(),
        rawEventType: 'audio.received',
        audio: {
          mediaUrl: 'https://cdn.whatsapp-provider.example.com/audio.ogg',
          mimeType: 'audio/ogg',
        },
      })
    ).rejects.toBeInstanceOf(AudioValidationError);

    const ctx = await startTestServer({ maxAudioBytes: 1024 });
    serversToClose.push(ctx.server);

    const oversizedBody = Buffer.from(
      JSON.stringify({
        messageId: 'wamid.oversize.1',
        from: '34999887766',
        audio: {
          base64: Buffer.alloc(1600, 65).toString('base64'),
          mimeType: 'audio/ogg',
        },
      })
    );
    const res = await fetch(`${ctx.baseUrl}/api/webhooks/whatsapp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-whatsapp-signature': signWebhookBody(oversizedBody),
      },
      body: oversizedBody,
    });
    expect(res.status).toBe(413);
    expect(ctx.transcriptionFetch).not.toHaveBeenCalled();
  });

  it('identifica ambiguidades sem inventar quantidade, produto ou classificação incompatível', () => {
    const ambiguousProductResult = validateExtractedStockRequest(
      {
        operation: 'NECESSIDADE_COMPRA',
        productQuery: 'bico injetor ordenha',
        matchedProductId: null,
        matchedProductCode: null,
        quantity: null,
        unit: null,
        notes: 'Precisa repor bico injetor',
        ambiguities: [],
        confidence: 0.6,
      },
      SAMPLE_CATALOG
    );

    expect(ambiguousProductResult.validationStatus).toBe('NEEDS_DISAMBIGUATION');
    expect(ambiguousProductResult.matchedProduct).toBeNull();
    expect(ambiguousProductResult.quantity).toBeNull();
    expect(ambiguousProductResult.candidateProducts.length).toBeGreaterThanOrEqual(2);
    expect(
      ambiguousProductResult.ambiguities.some((a) => a.includes('Mais de um produto compatível'))
    ).toBe(true);
    expect(
      ambiguousProductResult.ambiguities.some((a) => a.includes('Quantidade ausente'))
    ).toBe(true);

    const classificationAndUnitMismatch = validateExtractedStockRequest(
      {
        operation: 'SAIDA',
        productQuery: 'Tanque Resfriador 2000L',
        matchedProductId: 'prod_tanque_rep',
        matchedProductCode: '9911001',
        quantity: 1,
        unit: 'CX',
        notes: '',
        ambiguities: [],
        confidence: 0.85,
      },
      SAMPLE_CATALOG
    );

    expect(classificationAndUnitMismatch.validationStatus).toBe('NEEDS_DISAMBIGUATION');
    expect(
      classificationAndUnitMismatch.ambiguities.some((a) => a.includes('diverge da unidade'))
    ).toBe(true);
    expect(
      classificationAndUnitMismatch.ambiguities.some((a) => a.includes('REPRESENTACAO'))
    ).toBe(true);
  });

  it('suporta payload estilo Evolution messages.upsert e ignora mensagens de grupo ou fromMe', async () => {
    const ctx = await startTestServer();
    serversToClose.push(ctx.server);

    const groupPayload = Buffer.from(
      JSON.stringify({
        event: 'messages.upsert',
        data: {
          key: { id: 'evo-group-1', remoteJid: '1203630001@g.us', fromMe: false },
          message: { audioMessage: { mimetype: 'audio/ogg', base64: 'AAAA' } },
        },
      })
    );
    const groupRes = await fetch(`${ctx.baseUrl}/api/webhooks/whatsapp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-whatsapp-signature': signWebhookBody(groupPayload),
      },
      body: groupPayload,
    });
    expect(groupRes.status).toBe(200);
    expect(((await groupRes.json()) as { outcome: string }).outcome).toBe('IGNORED');

    const evoAudioPayload = Buffer.from(
      JSON.stringify({
        event: 'messages.upsert',
        data: {
          key: { id: 'evo-msg-101', remoteJid: '5534999887766@s.whatsapp.net', fromMe: false },
          pushName: 'Carlos Silva',
          messageTimestamp: 1760000000,
          message: {
            audioMessage: {
              mimetype: 'audio/ogg; codecs=opus',
              base64: Buffer.from('OggS-evo').toString('base64'),
            },
          },
        },
      })
    );
    const evoRes = await fetch(`${ctx.baseUrl}/api/webhooks/whatsapp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-whatsapp-signature': signWebhookBody(evoAudioPayload),
      },
      body: evoAudioPayload,
    });
    expect(evoRes.status).toBe(202);
    expect(((await evoRes.json()) as { messageId: string }).messageId).toBe('evo-msg-101');
  });

  it('protege rotas administrativas de revisão e sincronização com Firebase ID token verificado', async () => {
    const ctx = await startTestServer();
    serversToClose.push(ctx.server);

    // 1. Seed a pending request via signed webhook
    const rawBody = Buffer.from(
      JSON.stringify({
        messageId: 'wamid.admin.flow.1',
        from: '34999887766',
        audio: {
          base64: Buffer.from('OggS-admin').toString('base64'),
          mimeType: 'audio/ogg',
        },
      })
    );
    const webhookRes = await fetch(`${ctx.baseUrl}/api/webhooks/whatsapp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-whatsapp-signature': signWebhookBody(rawBody),
      },
      body: rawBody,
    });
    const created = (await webhookRes.json()) as { requestId: string };

    // 2. Unauthenticated -> 401
    const noAuthRes = await fetch(`${ctx.baseUrl}/api/whatsapp/stock-requests`);
    expect(noAuthRes.status).toBe(401);

    // 3. Authenticated non-admin -> 403
    const sellerAuthRes = await fetch(`${ctx.baseUrl}/api/whatsapp/stock-requests`, {
      headers: { Authorization: 'Bearer valid-seller-token' },
    });
    expect(sellerAuthRes.status).toBe(403);

    // 4. Verified Admin lists and approves request -> 200
    const adminListRes = await fetch(`${ctx.baseUrl}/api/whatsapp/stock-requests`, {
      headers: { Authorization: 'Bearer valid-admin-token' },
    });
    expect(adminListRes.status).toBe(200);
    const listJson = (await adminListRes.json()) as { requests: Array<{ id: string }> };
    expect(listJson.requests.some((r) => r.id === created.requestId)).toBe(true);

    const approveRes = await fetch(
      `${ctx.baseUrl}/api/whatsapp/stock-requests/${created.requestId}/review`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer valid-admin-token',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          decision: 'APROVADA',
          reviewNotes: 'Conferido e aprovado pelo administrador.',
        }),
      }
    );
    expect(approveRes.status).toBe(200);
    const approvedJson = (await approveRes.json()) as {
      request: { status: string; reviewedByEmail: string; linkedMovementId: string };
      movementId: string;
      stockMutated: boolean;
    };
    expect(approvedJson.request.status).toBe('APROVADA');
    expect(approvedJson.request.reviewedByEmail).toBe('hpff999@gmail.com');
    expect(approvedJson.request.linkedMovementId).toBe('mov_intake_test_01');
    expect(approvedJson.stockMutated).toBe(true);

    // 5. Re-reviewing finalized request -> 409
    const duplicateReviewRes = await fetch(
      `${ctx.baseUrl}/api/whatsapp/stock-requests/${created.requestId}/review`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer valid-admin-token',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ decision: 'REJEITADA', reviewNotes: 'Tentativa duplicada' }),
      }
    );
    expect(duplicateReviewRes.status).toBe(409);
  });

  it('redacta informações sensíveis e telefone no logger', () => {
    const captured: Record<string, unknown>[] = [];
    const logger = createSafeLogger((_level, payload) => captured.push(payload));

    logger.info('test_redaction', {
      senderPhone: '+55 (34) 99988-7766',
      apiKey: 'secret_abc',
      groqApiKey: 'groq_secret_test',
      authorization: 'Bearer xyz',
      transcription: 'Conteúdo privado de áudio',
    });

    expect(captured).toHaveLength(1);
    expect(captured[0].apiKey).toBe('[REDACTED]');
    expect(captured[0].groqApiKey).toBe('[REDACTED]');
    expect(captured[0].authorization).toBe('[REDACTED]');
    expect(captured[0].transcription).toBe('[REDACTED]');
    expect(String(captured[0].senderPhone)).not.toContain('99988');
  });
});
