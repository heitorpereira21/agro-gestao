import crypto from 'node:crypto';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OperationalClassification, UserRole } from '../../src/domain/types';
import { HmacWebhookAdapter } from '../adapters/whatsapp/HmacWebhookAdapter';
import { createWhatsAppAudioApp } from '../app';
import { createSafeLogger } from '../config/logger';
import { FileStockRequestRepository } from '../repositories/FileStockRequestRepository';
import {
  CommitOrderApprovalInput,
  LiveFirestoreClient,
  LiveFirestoreProduct,
  StockExecutionGateway,
} from '../services/firestoreRestGateway';
import { WhatsAppAudioIntakeService } from '../services/whatsappAudioIntakeService';
import {
  AuthorizedStaffRef,
  CatalogProductRef,
  ExtractedStockPayload,
} from '../types/whatsappAudio';

const TEST_SECRET = 'whsec_order_approval_test';

const STAFF: AuthorizedStaffRef[] = [
  {
    id: 'staff_vend_01',
    staffCode: 'VEND-01',
    name: 'Carlos Silva',
    email: 'carlos@agroreal.com.br',
    phone: '+55 34 99988-7766',
    role: UserRole.VENDEDOR,
    active: true,
  },
];

const CATALOG: CatalogProductRef[] = [
  {
    id: 'prod_a',
    internalCode: 'A-001',
    sku: 'SKU-A',
    name: 'BICO INJETOR VERDE',
    category: 'Peças',
    brand: 'DeLaval',
    unit: 'UN',
    operationalClassification: OperationalClassification.ESTOQUE_PROPRIO,
    availableStock: 50,
    physicalStock: 50,
    active: true,
  },
  {
    id: 'prod_b',
    internalCode: 'B-002',
    sku: 'SKU-B',
    name: 'MANGUEIRA DE ORDENHA',
    category: 'Peças',
    brand: 'DeLaval',
    unit: 'UN',
    operationalClassification: OperationalClassification.ESTOQUE_PROPRIO,
    availableStock: 30,
    physicalStock: 30,
    active: true,
  },
];

const CLIENT: LiveFirestoreClient = {
  id: 'cli_1',
  code: 'CLI-1',
  name: 'Fazenda Boa Vista',
  documentNumber: '12.345.678/0001-90',
  city: 'Juiz de Fora',
  state: 'MG',
  sellerStaffId: 'staff_vend_01',
  sellerEmail: 'carlos@agroreal.com.br',
  authorizedEmails: ['hpff999@gmail.com'],
  allowedPaymentTerms: ['À Vista PIX/Transferência'],
  active: true,
};

function sign(rawBody: Buffer): string {
  return `sha256=${crypto.createHmac('sha256', TEST_SECRET).update(rawBody).digest('hex')}`;
}

function toLiveProduct(p: CatalogProductRef): LiveFirestoreProduct {
  return {
    id: p.id,
    internalCode: p.internalCode,
    sku: p.sku,
    name: p.name,
    category: p.category,
    brand: p.brand,
    unit: p.unit,
    supplierName: 'DeLaval',
    salePriceCents: 15000,
    operationalClassification: p.operationalClassification,
    stockInitialized: true,
    physicalStock: p.physicalStock,
    secondaryWarehouseStock: 0,
    reservedStock: 0,
    availableStock: p.availableStock,
    active: p.active,
    isDemo: false,
    authorizedEmails: ['hpff999@gmail.com'],
    updateTime: '2026-12-15T00:00:00.000Z',
  };
}

class FakeTranscriptionProvider {
  async transcribe(): Promise<{ text: string; provider: string; intelligible: boolean }> {
    return { text: 'Pedido de 2 bicos verdes e 1 mangueira para a Fazenda Boa Vista.', provider: 'transcription:fake', intelligible: true };
  }
}

const ORDER_EXTRACTION: ExtractedStockPayload = {
  operation: 'VENDA',
  intent: 'PEDIDO',
  productQuery: 'bico verde',
  matchedProductId: null,
  matchedProductCode: null,
  quantity: null,
  unit: null,
  customerQuery: 'Fazenda Boa Vista',
  unitPrice: null,
  items: [
    {
      productQuery: 'bico verde',
      matchedProductId: 'prod_a',
      matchedProductCode: 'A-001',
      quantity: 2,
      unit: 'UN',
      notes: null,
    },
    {
      productQuery: 'mangueira',
      matchedProductId: 'prod_b',
      matchedProductCode: 'B-002',
      quantity: 1,
      unit: 'UN',
      notes: null,
    },
  ],
  notes: 'Entrega na fazenda',
  ambiguities: [],
  missingInformation: [],
  confidence: 0.93,
};

class FakeExtractionProvider {
  private readonly payload: ExtractedStockPayload;
  constructor(payload: ExtractedStockPayload = ORDER_EXTRACTION) {
    this.payload = payload;
  }
  async extract(): Promise<{ payload: ExtractedStockPayload; model: string }> {
    return { payload: this.payload, model: 'fake-model' };
  }
}

async function createOrderHarness(options?: { extraction?: ExtractedStockPayload }) {
  const repository = new FileStockRequestRepository(':memory:', {
    staff: [...STAFF],
    products: [...CATALOG],
  });

  const liveProducts = new Map<string, LiveFirestoreProduct>(
    CATALOG.map((p) => [p.id, toLiveProduct(p)])
  );

  const committedOrders: CommitOrderApprovalInput[] = [];
  const committedMovements: unknown[] = [];
  let commitDelayMs = 0;

  const stockGateway: StockExecutionGateway = {
    getProduct: vi.fn(async ({ productId }) => liveProducts.get(productId) ?? null),
    getClient: vi.fn(async ({ clientId }) => (clientId === CLIENT.id ? { ...CLIENT } : null)),
    commitStockApproval: vi.fn(async (input) => {
      committedMovements.push(input);
      return { movementId: 'mov_stock_01', auditId: 'aud_stock_01' };
    }),
    commitOrderApproval: vi.fn(async (input) => {
      if (commitDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, commitDelayMs));
      }
      committedOrders.push(input);
      return {
        orderId: 'ord_test_01',
        orderNumber: input.orderNumber,
        auditId: 'aud_order_01',
        totalCents: input.items.reduce(
          (acc: number, i: { quantity: number; unitPriceCents: number }) =>
            acc + i.quantity * i.unitPriceCents,
          0
        ),
      };
    }),
    commitDecisionAuditOnly: vi.fn(async () => ({ auditId: 'aud_decision_01' })),
  };

  const adapter = new HmacWebhookAdapter({ webhookSecret: TEST_SECRET });
  const intakeService = new WhatsAppAudioIntakeService({
    adapter,
    transcriptionProvider: new FakeTranscriptionProvider(),
    extractionProvider: new FakeExtractionProvider(options?.extraction),
    repository,
    logger: createSafeLogger(),
  });

  const app = createWhatsAppAudioApp({
    adapter,
    intakeService,
    repository,
    logger: createSafeLogger(),
    allowedAdminEmails: ['hpff999@gmail.com'],
    stockGateway,
    verifyIdToken: async (token: string) => {
      if (token === 'admin-token') {
        return { uid: 'uid_admin', email: 'hpff999@gmail.com', email_verified: true, name: 'Admin' };
      }
      throw new Error('invalid token');
    },
  });

  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind port');

  return {
    server,
    baseUrl: `http://127.0.0.1:${addr.port}`,
    repository,
    stockGateway,
    committedOrders,
    committedMovements,
    setCommitDelay: (ms: number) => {
      commitDelayMs = ms;
    },
  };
}

async function seedOrderRequest(baseUrl: string, messageId = 'wamid.order.001'): Promise<string> {
  const rawBody = Buffer.from(
    JSON.stringify({
      messageId,
      from: '34999887766',
      text: 'Pedido de 2 bicos verdes e 1 mangueira para a Fazenda Boa Vista.',
    })
  );
  const res = await fetch(`${baseUrl}/api/webhooks/whatsapp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-whatsapp-signature': sign(rawBody) },
    body: rawBody,
  });
  expect(res.status).toBe(202);
  const body = (await res.json()) as { requestId: string };
  return body.requestId;
}

const servers: Server[] = [];
afterEach(async () => {
  while (servers.length > 0) {
    const s = servers.pop();
    if (s) await new Promise<void>((resolve) => s.close(() => resolve()));
  }
});

describe('Pedido por áudio/texto integrado ao estoque', () => {
  it('cria proposta PEDIDO sem alterar estoque (intenção distinta de movimentação)', async () => {
    const ctx = await createOrderHarness();
    servers.push(ctx.server);

    const requestId = await seedOrderRequest(ctx.baseUrl);
    const stored = await ctx.repository.findRequestById(requestId);
    expect(stored?.intent).toBe('PEDIDO');
    expect(stored?.status).toBe('PENDENTE_APROVACAO');
    expect(stored?.extractedData.validatedItems).toHaveLength(2);
    expect(stored?.directStockMutationAttempted).toBe(false);
    expect(ctx.stockGateway.commitStockApproval).not.toHaveBeenCalled();
    expect(ctx.committedOrders).toHaveLength(0);
  });

  it('aprova PEDIDO criando pedido com itens e SEM baixar estoque', async () => {
    const ctx = await createOrderHarness();
    servers.push(ctx.server);

    const requestId = await seedOrderRequest(ctx.baseUrl);

    const res = await fetch(`${ctx.baseUrl}/api/whatsapp/stock-requests/${requestId}/review`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-token', 'content-type': 'application/json' },
      body: JSON.stringify({
        decision: 'APROVADA',
        reviewNotes: 'Cliente confirmado por telefone.',
        correction: {
          clientId: CLIENT.id,
          items: [
            { productId: 'prod_a', quantity: 2 },
            { productId: 'prod_b', quantity: 1 },
          ],
        },
      }),
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      orderId: string;
      orderNumber: string;
      stockMutated: boolean;
      request: { status: string; linkedOrderId: string; linkedOrderNumber: string };
    };
    expect(body.stockMutated).toBe(false);
    expect(body.orderId).toBe('ord_test_01');
    expect(body.orderNumber).toMatch(/^PED-WA-/);
    expect(body.request.status).toBe('APROVADA');
    expect(body.request.linkedOrderId).toBe('ord_test_01');

    // Estoque jamais tocado; pedido gravado com 2 itens.
    expect(ctx.stockGateway.commitStockApproval).not.toHaveBeenCalled();
    expect(ctx.committedOrders).toHaveLength(1);
    expect(ctx.committedOrders[0].items).toHaveLength(2);
    expect(ctx.committedOrders[0].client.id).toBe(CLIENT.id);
    expect(ctx.committedOrders[0].items[0].unitPriceCents).toBe(15000);
    // O vendedor do pedido é quem enviou a mensagem; o admin é apenas o aprovador.
    expect(ctx.committedOrders[0].sellerEmail).toBe('carlos@agroreal.com.br');
    expect(ctx.committedOrders[0].actorEmail).toBe('hpff999@gmail.com');
  });

  it('exige cliente selecionado antes de aprovar pedido', async () => {
    const ctx = await createOrderHarness();
    servers.push(ctx.server);

    const requestId = await seedOrderRequest(ctx.baseUrl, 'wamid.order.noclient');
    const res = await fetch(`${ctx.baseUrl}/api/whatsapp/stock-requests/${requestId}/review`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-token', 'content-type': 'application/json' },
      body: JSON.stringify({ decision: 'APROVADA', reviewNotes: 'Sem cliente' }),
    });

    expect(res.status).toBe(422);
    expect(ctx.committedOrders).toHaveLength(0);
    expect((await ctx.repository.findRequestById(requestId))?.status).toBe(
      'PENDENTE_APROVACAO'
    );
  });

  it('impede dupla conversão do mesmo pedido em dois pedidos', async () => {
    const ctx = await createOrderHarness();
    ctx.setCommitDelay(60);
    servers.push(ctx.server);

    const requestId = await seedOrderRequest(ctx.baseUrl, 'wamid.order.concurrent');
    const reviewBody = JSON.stringify({
      decision: 'APROVADA',
      reviewNotes: 'Aprovação concorrente',
      correction: { clientId: CLIENT.id, items: [{ productId: 'prod_a', quantity: 1 }] },
    });

    const [r1, r2] = await Promise.all([
      fetch(`${ctx.baseUrl}/api/whatsapp/stock-requests/${requestId}/review`, {
        method: 'POST',
        headers: { Authorization: 'Bearer admin-token', 'content-type': 'application/json' },
        body: reviewBody,
      }),
      fetch(`${ctx.baseUrl}/api/whatsapp/stock-requests/${requestId}/review`, {
        method: 'POST',
        headers: { Authorization: 'Bearer admin-token', 'content-type': 'application/json' },
        body: reviewBody,
      }),
    ]);

    expect([r1.status, r2.status].sort((a, b) => a - b)).toEqual([200, 409]);
    expect(ctx.committedOrders).toHaveLength(1);
  });

  it('venda com cliente e preço gera pedido (regra B) sem baixar estoque', async () => {
    const ctx = await createOrderHarness({
      extraction: {
        operation: 'VENDA',
        intent: 'MOVIMENTACAO_ESTOQUE',
        productQuery: 'bico verde',
        matchedProductId: 'prod_a',
        matchedProductCode: 'A-001',
        quantity: 2,
        unit: 'UN',
        customerQuery: 'Fazenda Boa Vista',
        unitPrice: 150,
        items: [],
        notes: 'Venda no balcão',
        ambiguities: [],
        missingInformation: [],
        confidence: 0.9,
      },
    });
    servers.push(ctx.server);

    const requestId = await seedOrderRequest(ctx.baseUrl, 'wamid.sale.001');
    const res = await fetch(`${ctx.baseUrl}/api/whatsapp/stock-requests/${requestId}/review`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-token', 'content-type': 'application/json' },
      body: JSON.stringify({
        decision: 'APROVADA',
        reviewNotes: 'Venda confirmada com o cliente.',
        correction: { clientId: CLIENT.id },
      }),
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      stockMutated: boolean;
      orderId?: string;
      orderNumber?: string;
    };
    expect(body.stockMutated).toBe(false);
    expect(body.orderId).toBe('ord_test_01');
    expect(body.orderNumber).toMatch(/^PED-WA-/);

    // A venda vira pedido comercial: estoque intocado (baixa ocorre no faturamento).
    expect(ctx.stockGateway.commitStockApproval).not.toHaveBeenCalled();
    expect(ctx.committedOrders).toHaveLength(1);
    expect(ctx.committedOrders[0].items).toHaveLength(1);
    expect(ctx.committedOrders[0].items[0].quantity).toBe(2);
    expect(ctx.committedOrders[0].items[0].unitPriceCents).toBe(15000); // preço de tabela
  });

  it('saída operacional (SAIDA, sem cliente/preço) continua como movimentação direta', async () => {
    const ctx = await createOrderHarness({
      extraction: {
        operation: 'SAIDA',
        intent: 'MOVIMENTACAO_ESTOQUE',
        productQuery: 'bico verde',
        matchedProductId: 'prod_a',
        matchedProductCode: 'A-001',
        quantity: 1,
        unit: 'UN',
        customerQuery: null,
        unitPrice: null,
        items: [],
        notes: '',
        ambiguities: [],
        missingInformation: [],
        confidence: 0.9,
      },
    });
    servers.push(ctx.server);

    const requestId = await seedOrderRequest(ctx.baseUrl, 'wamid.exit.001');
    const res = await fetch(`${ctx.baseUrl}/api/whatsapp/stock-requests/${requestId}/review`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-token', 'content-type': 'application/json' },
      body: JSON.stringify({
        decision: 'APROVADA',
        reviewNotes: 'Retirada operacional conferida.',
        correction: { productId: 'prod_a', quantity: 1 },
      }),
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as { stockMutated: boolean };
    expect(body.stockMutated).toBe(true);
    expect(ctx.committedOrders).toHaveLength(0);
  });
});
