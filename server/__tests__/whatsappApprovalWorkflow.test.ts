import crypto from 'node:crypto';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canAccessSection, hasPermission } from '../../src/domain/permissions';
import { OperationalClassification, UserRole } from '../../src/domain/types';
import { OpenRouterExtractionProvider } from '../adapters/ai/OpenRouterExtractionProvider';
import { OpenAiCompatibleTranscriptionProvider } from '../adapters/ai/TranscriptionProvider';
import { HmacWebhookAdapter } from '../adapters/whatsapp/HmacWebhookAdapter';
import { createWhatsAppAudioApp } from '../app';
import { createSafeLogger } from '../config/logger';
import { FileStockRequestRepository } from '../repositories/FileStockRequestRepository';
import {
  CommitDecisionAuditInput,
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

const TEST_SECRET = 'whsec_approval_workflow_test_secret';

const STAFF: AuthorizedStaffRef[] = [
  {
    id: 'staff_admin_01',
    staffCode: 'ADM-01',
    name: 'Henrique Admin',
    email: 'hpff999@gmail.com',
    phone: '+55 32 99955-8451',
    role: UserRole.ADMINISTRADOR,
    active: true,
  },
  {
    id: 'staff_admin_inactive',
    staffCode: 'ADM-02',
    name: 'Admin Desligado',
    email: 'exadmin@agroreal.com.br',
    phone: '+55 32 98888-0000',
    role: UserRole.ADMINISTRADOR,
    active: false,
  },
  {
    id: 'staff_vend_01',
    staffCode: 'VEND-01',
    name: 'Carlos Silva',
    email: 'carlos@agroreal.com.br',
    phone: '+55 34 99988-7766',
    role: UserRole.VENDEDOR,
    active: true,
  },
  {
    id: 'staff_est_01',
    staffCode: 'EST-01',
    name: 'Marcos Estoquista',
    email: 'estoquista@agroreal.com.br',
    phone: '+55 34 99911-2233',
    role: UserRole.ESTOQUISTA,
    active: true,
  },
];

const INITIAL_CATALOG: CatalogProductRef[] = [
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
  {
    id: 'prod_inativo',
    internalCode: '7700999',
    sku: 'INATIVO-01',
    name: 'PRODUTO DESATIVADO TESTE',
    category: 'Diversos',
    brand: 'Agro Real',
    unit: 'UN',
    operationalClassification: OperationalClassification.ESTOQUE_PROPRIO,
    availableStock: 5,
    physicalStock: 5,
    active: false,
  },
];

function sign(rawBody: Buffer): string {
  return `sha256=${crypto.createHmac('sha256', TEST_SECRET).update(rawBody).digest('hex')}`;
}

async function createWorkflowHarness(options?: {
  nextExtraction?: () => ExtractedStockPayload;
  nextTranscription?: () => string;
  failNextCommit?: Error | null;
  failNextDecisionAudit?: Error | null;
  commitDelayMs?: number;
}) {
  const repository = new FileStockRequestRepository(':memory:', {
    staff: [...STAFF],
    products: [...INITIAL_CATALOG],
  });

  const liveProducts = new Map<string, LiveFirestoreProduct>(
    INITIAL_CATALOG.map((p) => [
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
        salePriceCents: 2500,
        operationalClassification: p.operationalClassification,
        stockInitialized: p.operationalClassification === OperationalClassification.ESTOQUE_PROPRIO,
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

  const committedMovements: Array<CommitStockApprovalInput & { movementId: string; auditId: string }> = [];
  const committedAuditsOnly: Array<CommitDecisionAuditInput & { auditId: string }> = [];
  let failNextCommit = options?.failNextCommit ?? null;
  let failNextDecisionAudit = options?.failNextDecisionAudit ?? null;
  let seq = 0;

  const stockGateway: StockExecutionGateway = {
    getProduct: vi.fn(async ({ productId }) => {
      const p = liveProducts.get(productId);
      return p ? { ...p } : null;
    }),
    commitStockApproval: vi.fn(async (input) => {
      if (options?.commitDelayMs) {
        await new Promise((r) => setTimeout(r, options.commitDelayMs));
      }
      if (failNextCommit) {
        const err = failNextCommit;
        failNextCommit = null;
        throw err;
      }
      seq += 1;
      const movementId = `mov_test_${seq}`;
      const auditId = `aud_test_${seq}`;
      const existing = liveProducts.get(input.product.id);
      if (existing) {
        liveProducts.set(input.product.id, {
          ...existing,
          ...input.nextStock,
        });
      }
      committedMovements.push({ ...input, movementId, auditId });
      return { movementId, auditId };
    }),
    getClient: vi.fn(async () => null),
    commitOrderApproval: vi.fn(async () => {
      throw new Error('não usado no teste de aprovação de estoque');
    }),
    commitDecisionAuditOnly: vi.fn(async (input) => {
      if (failNextDecisionAudit) {
        const err = failNextDecisionAudit;
        failNextDecisionAudit = null;
        throw err;
      }
      seq += 1;
      const auditId = `aud_only_${seq}`;
      committedAuditsOnly.push({ ...input, auditId });
      return { auditId };
    }),
  };

  const logger = createSafeLogger(() => undefined);
  const adapter = new HmacWebhookAdapter({
    webhookSecret: TEST_SECRET,
    allowedMediaHosts: ['cdn.whatsapp-provider.example.com'],
    dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
  });

  const transcriptionProvider = new OpenAiCompatibleTranscriptionProvider({
    apiUrl: 'https://transcribe.example.com/v1/audio/transcriptions',
    apiKey: 'tr_test',
    model: 'whisper-1',
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          text:
            options?.nextTranscription?.() ??
            'Saída de 3 galões de Clorogel Plus 25L para Fazenda Esperança.',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      ),
  });

  const extractionProvider = new OpenRouterExtractionProvider({
    apiKey: 'or_test',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'google/gemini-2.5-flash',
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify(
                  options?.nextExtraction?.() ?? {
                    operation: 'SAIDA',
                    productQuery: 'Clorogel Plus 25L',
                    matchedProductId: 'prod_clorogel',
                    matchedProductCode: '23426328',
                    quantity: 3,
                    unit: 'GL',
                    notes: 'Entrega Fazenda Esperança',
                    ambiguities: [],
                    confidence: 0.95,
                  }
                ),
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      ),
  });

  const intakeService = new WhatsAppAudioIntakeService({
    adapter,
    transcriptionProvider,
    extractionProvider,
    repository,
    logger,
  });

  const app = createWhatsAppAudioApp({
    adapter,
    intakeService,
    repository,
    logger,
    allowedAdminEmails: ['hpff999@gmail.com'],
    stockGateway,
    verifyIdToken: async (token: string) => {
      if (token === 'admin-token') {
        return { uid: 'uid_adm', email: 'hpff999@gmail.com', email_verified: true, name: 'Henrique Admin' };
      }
      if (token === 'inactive-admin-token') {
        return { uid: 'uid_ex_adm', email: 'exadmin@agroreal.com.br', email_verified: true };
      }
      if (token === 'unverified-admin-token') {
        return { uid: 'uid_unv', email: 'hpff999@gmail.com', email_verified: false };
      }
      if (token === 'seller-token') {
        return { uid: 'uid_vend', email: 'carlos@agroreal.com.br', email_verified: true };
      }
      if (token === 'stockist-token') {
        return { uid: 'uid_est', email: 'estoquista@agroreal.com.br', email_verified: true };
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

  return {
    server,
    baseUrl: `http://127.0.0.1:${addr.port}`,
    repository,
    stockGateway,
    liveProducts,
    committedMovements,
    committedAuditsOnly,
    setFailNextCommit: (err: Error | null) => {
      failNextCommit = err;
    },
    setFailNextDecisionAudit: (err: Error | null) => {
      failNextDecisionAudit = err;
    },
  };
}

async function seedAudioRequest(baseUrl: string, messageId: string): Promise<string> {
  const rawBody = Buffer.from(
    JSON.stringify({
      messageId,
      from: '+55 34 99988-7766',
      senderName: 'Carlos Silva',
      audio: {
        base64: Buffer.from(`OggS-${messageId}`).toString('base64'),
        mimeType: 'audio/ogg',
      },
    })
  );
  const res = await fetch(`${baseUrl}/api/webhooks/whatsapp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-whatsapp-signature': sign(rawBody),
    },
    body: rawBody,
  });
  expect(res.status).toBe(202);
  const body = (await res.json()) as { requestId: string };
  return body.requestId;
}

describe('WhatsApp Stock Request Approval Workflow, Permissions & Failure Guarantees', () => {
  const servers: Server[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const s = servers.pop();
      if (s) await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  });

  it('restringe a seção e permissão de aprovação de áudios exclusivamente ao perfil ADMINISTRADOR', () => {
    expect(hasPermission(UserRole.ADMINISTRADOR, 'APPROVE_WHATSAPP_STOCK_REQUESTS')).toBe(true);
    expect(canAccessSection(UserRole.ADMINISTRADOR, 'solicitacoes-whatsapp')).toBe(true);

    for (const nonAdmin of [UserRole.VENDEDOR, UserRole.ESTOQUISTA, UserRole.FATURAMENTO]) {
      expect(hasPermission(nonAdmin, 'APPROVE_WHATSAPP_STOCK_REQUESTS')).toBe(false);
      expect(canAccessSection(nonAdmin, 'solicitacoes-whatsapp')).toBe(false);
    }
  });

  it('aprova solicitação com correção inline, revalida no backend, grava movimentação/auditoria e atualiza estoque', async () => {
    const ctx = await createWorkflowHarness();
    servers.push(ctx.server);

    const requestId = await seedAudioRequest(ctx.baseUrl, 'wamid.approve.ok.1');

    // Stock stays untouched before admin approval
    expect(ctx.liveProducts.get('prod_clorogel')?.physicalStock).toBe(10);

    // Admin reviews and corrects quantity 3 -> 4 before approving
    const res = await fetch(`${ctx.baseUrl}/api/whatsapp/stock-requests/${requestId}/review`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer admin-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        decision: 'APROVADA',
        reviewNotes: 'Conferido romaneio com motorista: foram 4 galões.',
        correction: {
          productId: 'prod_clorogel',
          operation: 'SAIDA',
          quantity: 4,
          referenceDoc: 'ROM-902',
        },
      }),
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      request: {
        status: string;
        reviewedByEmail: string;
        linkedMovementId: string;
        linkedAuditId: string;
        approvedValues: { quantity: number; operation: string; productId: string };
      };
      movementId: string;
      auditId: string;
      stockMutated: boolean;
      resultingStock: { physicalStock: number; availableStock: number };
    };

    expect(body.stockMutated).toBe(true);
    expect(body.movementId).toBe('mov_test_1');
    expect(body.auditId).toBe('aud_test_1');
    expect(body.resultingStock.physicalStock).toBe(6);
    expect(body.resultingStock.availableStock).toBe(6);
    expect(body.request.status).toBe('APROVADA');
    expect(body.request.reviewedByEmail).toBe('hpff999@gmail.com');
    expect(body.request.approvedValues.quantity).toBe(4);
    expect(body.request.approvedValues.operation).toBe('SAIDA');

    // Live Firestore product and cached catalog both reflect 6
    expect(ctx.liveProducts.get('prod_clorogel')?.physicalStock).toBe(6);
    expect((await ctx.repository.findProductById('prod_clorogel'))?.physicalStock).toBe(6);

    const audits = await ctx.repository.listAudits();
    expect(audits.some((a) => a.eventType === 'STOCK_REQUEST_APPROVED' && a.requestId === requestId)).toBe(true);
  });

  it('aprova NECESSIDADE_COMPRA registrando apenas auditoria sem alterar saldo físico', async () => {
    const ctx = await createWorkflowHarness({
      nextExtraction: () => ({
        operation: 'NECESSIDADE_COMPRA',
        productQuery: 'Tanque Resfriador 2000L',
        matchedProductId: 'prod_tanque_rep',
        matchedProductCode: '9911001',
        quantity: 2,
        unit: 'UN',
        notes: 'Cliente pediu cotação',
        ambiguities: [],
        confidence: 0.91,
      }),
    });
    servers.push(ctx.server);

    const requestId = await seedAudioRequest(ctx.baseUrl, 'wamid.compra.1');

    const res = await fetch(`${ctx.baseUrl}/api/whatsapp/stock-requests/${requestId}/review`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer admin-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        decision: 'APROVADA',
        reviewNotes: 'Encaminhado para cotação de compra',
      }),
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as { stockMutated: boolean; auditId: string; movementId?: string };
    expect(body.stockMutated).toBe(false);
    expect(body.movementId).toBeUndefined();
    expect(body.auditId).toBe('aud_only_1');
    expect(ctx.committedMovements).toHaveLength(0);
    expect(ctx.committedAuditsOnly).toHaveLength(1);
    expect(ctx.committedAuditsOnly[0].action).toBe('WHATSAPP_COMPRA_APROVADA');
  });

  it('exige correção manual quando produto é ambíguo e valida regras de estoque no backend', async () => {
    const ctx = await createWorkflowHarness({
      nextExtraction: () => ({
        operation: 'SAIDA',
        productQuery: 'bico injetor ordenha',
        matchedProductId: null,
        matchedProductCode: null,
        quantity: 5,
        unit: 'UN',
        notes: 'Retirada balcão',
        ambiguities: [],
        confidence: 0.65,
      }),
    });
    servers.push(ctx.server);

    const requestId = await seedAudioRequest(ctx.baseUrl, 'wamid.ambig.1');

    // Attempt approval WITHOUT selecting product -> 422
    const failNoProd = await fetch(`${ctx.baseUrl}/api/whatsapp/stock-requests/${requestId}/review`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer admin-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        decision: 'APROVADA',
        reviewNotes: 'Tentando aprovar sem escolher produto',
      }),
    });
    expect(failNoProd.status).toBe(422);
    expect(ctx.committedMovements).toHaveLength(0);

    // Selecting INACTIVE product -> 422
    const failInactive = await fetch(`${ctx.baseUrl}/api/whatsapp/stock-requests/${requestId}/review`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer admin-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        decision: 'APROVADA',
        reviewNotes: 'Produto inativo',
        correction: { productId: 'prod_inativo', operation: 'SAIDA', quantity: 2 },
      }),
    });
    expect(failInactive.status).toBe(422);

    // Selecting REPRESENTACAO product for SAIDA -> 422
    const failRep = await fetch(`${ctx.baseUrl}/api/whatsapp/stock-requests/${requestId}/review`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer admin-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        decision: 'APROVADA',
        reviewNotes: 'Produto de representação',
        correction: { productId: 'prod_tanque_rep', operation: 'SAIDA', quantity: 1 },
      }),
    });
    expect(failRep.status).toBe(422);

    // Requesting more stock than available (24 available vs 99 requested) -> 422
    const failStockShortage = await fetch(`${ctx.baseUrl}/api/whatsapp/stock-requests/${requestId}/review`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer admin-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        decision: 'APROVADA',
        reviewNotes: 'Quantidade acima do saldo',
        correction: { productId: 'prod_bico_verde', operation: 'SAIDA', quantity: 99 },
      }),
    });
    expect(failStockShortage.status).toBe(422);

    // Still pending after all validation rejections! Now manually disambiguate to prod_bico_verde (qty 5) -> 200
    const successRes = await fetch(`${ctx.baseUrl}/api/whatsapp/stock-requests/${requestId}/review`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer admin-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        decision: 'APROVADA',
        reviewNotes: 'Confirmado Bico Verde com o vendedor.',
        correction: { productId: 'prod_bico_verde', operation: 'SAIDA', quantity: 5 },
      }),
    });
    expect(successRes.status).toBe(200);
    expect(ctx.liveProducts.get('prod_bico_verde')?.availableStock).toBe(19);
  });

  it('rejeita solicitação sem alterar estoque, exige justificativa e grava auditoria', async () => {
    const ctx = await createWorkflowHarness();
    servers.push(ctx.server);

    const requestId = await seedAudioRequest(ctx.baseUrl, 'wamid.reject.1');

    // Missing/short reason -> 400
    const badReject = await fetch(`${ctx.baseUrl}/api/whatsapp/stock-requests/${requestId}/review`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer admin-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        decision: 'REJEITADA',
        reviewNotes: 'ok',
      }),
    });
    expect(badReject.status).toBe(400);

    const rejectRes = await fetch(`${ctx.baseUrl}/api/whatsapp/stock-requests/${requestId}/review`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer admin-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        decision: 'REJEITADA',
        reviewNotes: 'Venda já lançada manualmente pelo pedido PED-104.',
      }),
    });

    expect(rejectRes.status).toBe(200);
    const body = (await rejectRes.json()) as {
      request: { status: string; linkedAuditId: string };
      stockMutated: boolean;
      auditId: string;
    };
    expect(body.stockMutated).toBe(false);
    expect(body.request.status).toBe('REJEITADA');
    expect(ctx.stockGateway.commitStockApproval).not.toHaveBeenCalled();
    expect(ctx.liveProducts.get('prod_clorogel')?.physicalStock).toBe(10);
    expect(ctx.committedAuditsOnly[0].action).toBe('WHATSAPP_SOLICITACAO_REJEITADA');

    // Cannot approve a rejected request afterwards -> 409
    const approveAfterReject = await fetch(
      `${ctx.baseUrl}/api/whatsapp/stock-requests/${requestId}/review`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer admin-token',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ decision: 'APROVADA', reviewNotes: 'Tentativa pós-rejeição' }),
      }
    );
    expect(approveAfterReject.status).toBe(409);
  });

  it('impede aprovação duplicada tanto concorrente quanto sequencial', async () => {
    const ctx = await createWorkflowHarness({ commitDelayMs: 60 });
    servers.push(ctx.server);

    const requestId = await seedAudioRequest(ctx.baseUrl, 'wamid.concurrent.1');

    // Concurrent approval clicks
    const [r1, r2] = await Promise.all([
      fetch(`${ctx.baseUrl}/api/whatsapp/stock-requests/${requestId}/review`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer admin-token',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ decision: 'APROVADA', reviewNotes: 'Clique 1' }),
      }),
      fetch(`${ctx.baseUrl}/api/whatsapp/stock-requests/${requestId}/review`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer admin-token',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ decision: 'APROVADA', reviewNotes: 'Clique 2' }),
      }),
    ]);

    expect([r1.status, r2.status].sort((a, b) => a - b)).toEqual([200, 409]);
    expect(ctx.stockGateway.commitStockApproval).toHaveBeenCalledTimes(1);
    expect(ctx.liveProducts.get('prod_clorogel')?.physicalStock).toBe(7);

    // Third sequential replay -> 409
    const r3 = await fetch(`${ctx.baseUrl}/api/whatsapp/stock-requests/${requestId}/review`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer admin-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ decision: 'APROVADA', reviewNotes: 'Clique 3' }),
    });
    expect(r3.status).toBe(409);
    expect(ctx.stockGateway.commitStockApproval).toHaveBeenCalledTimes(1);
  });

  it('bloqueia usuários comuns, inativos ou sem token de chamarem revisão diretamente no backend', async () => {
    const ctx = await createWorkflowHarness();
    servers.push(ctx.server);

    const requestId = await seedAudioRequest(ctx.baseUrl, 'wamid.perm.1');

    const unauth = await fetch(`${ctx.baseUrl}/api/whatsapp/stock-requests/${requestId}/review`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ decision: 'APROVADA', reviewNotes: 'Bypass anônimo' }),
    });
    expect(unauth.status).toBe(401);

    for (const token of ['seller-token', 'stockist-token', 'inactive-admin-token', 'unverified-admin-token']) {
      const res = await fetch(`${ctx.baseUrl}/api/whatsapp/stock-requests/${requestId}/review`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          decision: 'APROVADA',
          reviewNotes: 'Tentativa não autorizada via HTTP direto',
        }),
      });
      expect(res.status).toBe(403);
    }

    expect(ctx.stockGateway.commitStockApproval).not.toHaveBeenCalled();
    expect(ctx.liveProducts.get('prod_clorogel')?.physicalStock).toBe(10);
    const reqAfter = await ctx.repository.findRequestById(requestId);
    expect(reqAfter?.status).toBe('PENDENTE_APROVACAO');

    const audits = await ctx.repository.listAudits();
    expect(audits.some((a) => a.eventType === 'ADMIN_PERMISSION_DENIED')).toBe(true);
  });

  it('mantém solicitação pendente e zero movimentação parcial se gravação atômica falhar', async () => {
    const ctx = await createWorkflowHarness({
      failNextCommit: new StockExecutionError('Firestore temporariamente indisponível', 502),
    });
    servers.push(ctx.server);

    const requestId = await seedAudioRequest(ctx.baseUrl, 'wamid.fail.1');

    // First attempt fails at atomic Firestore commit
    const failRes = await fetch(`${ctx.baseUrl}/api/whatsapp/stock-requests/${requestId}/review`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer admin-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ decision: 'APROVADA', reviewNotes: 'Tentativa com falha simulada' }),
    });
    expect(failRes.status).toBe(502);

    // Stock unchanged and request strictly remains PENDENTE_APROVACAO
    expect(ctx.liveProducts.get('prod_clorogel')?.physicalStock).toBe(10);
    expect((await ctx.repository.findRequestById(requestId))?.status).toBe('PENDENTE_APROVACAO');

    const audits = await ctx.repository.listAudits();
    expect(
      audits.some((a) => a.eventType === 'STOCK_REQUEST_APPROVAL_FAILED' && a.requestId === requestId)
    ).toBe(true);

    // Rejection failure also preserves PENDENTE_APROVACAO
    ctx.setFailNextDecisionAudit(new StockExecutionError('Falha ao gravar auditoria', 502));
    const failReject = await fetch(`${ctx.baseUrl}/api/whatsapp/stock-requests/${requestId}/review`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer admin-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ decision: 'REJEITADA', reviewNotes: 'Rejeição com erro simulado' }),
    });
    expect(failReject.status).toBe(502);
    expect((await ctx.repository.findRequestById(requestId))?.status).toBe('PENDENTE_APROVACAO');

    // Retry after transient failure recovers cleanly
    const retryOk = await fetch(`${ctx.baseUrl}/api/whatsapp/stock-requests/${requestId}/review`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer admin-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ decision: 'APROVADA', reviewNotes: 'Retry após recuperação' }),
    });
    expect(retryOk.status).toBe(200);
    expect(ctx.liveProducts.get('prod_clorogel')?.physicalStock).toBe(7);
    expect((await ctx.repository.findRequestById(requestId))?.status).toBe('APROVADA');
  });
});
