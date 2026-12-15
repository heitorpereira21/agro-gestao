import crypto from 'node:crypto';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { OperationalClassification, UserRole } from '../../src/domain/types';
import { OpenRouterExtractionProvider } from '../adapters/ai/OpenRouterExtractionProvider';
import { OpenAiCompatibleTranscriptionProvider } from '../adapters/ai/TranscriptionProvider';
import { HmacWebhookAdapter } from '../adapters/whatsapp/HmacWebhookAdapter';
import { createWhatsAppAudioApp } from '../app';
import { createSafeLogger } from '../config/logger';
import { FileStockRequestRepository } from '../repositories/FileStockRequestRepository';
import {
  CommitStockApprovalInput,
  LiveFirestoreProduct,
  StockExecutionGateway,
} from '../services/firestoreRestGateway';
import { StockRequestReviewService } from '../services/stockRequestReviewService';
import { WhatsAppAudioIntakeService } from '../services/whatsappAudioIntakeService';
import {
  AuthorizedStaffRef,
  CatalogProductRef,
  ExtractedStockPayload,
} from '../types/whatsappAudio';

class FakeTranscriptionProvider {
  async transcribe(): Promise<{ text: string; provider: string; intelligible: boolean }> {
    return { text: 'Saíram 3 sacos de milho para o cliente João.', provider: 'transcription:whisper-1', intelligible: true };
  }
}

class FakeExtractionProvider {
  async extract(): Promise<{ payload: ExtractedStockPayload; model: string }> {
    return {
      payload: {
        operation: 'SAIDA',
        productQuery: 'milho',
        matchedProductId: 'prod_milho',
        matchedProductCode: 'AGRO-MILHO-60',
        quantity: 3,
        unit: 'saco',
        notes: '',
        customerQuery: 'João',
        unitPrice: null,
        ambiguities: [],
        missingInformation: [],
        confidence: 0.95,
      },
      model: 'google/gemini-2.5-flash',
    };
  }
}

const TEST_SECRET = 'whsec_selfapproval_secret';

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

async function startSelfApprovalHarness(allowAdminSelfApproval: boolean) {
  const repository = new FileStockRequestRepository(':memory:', {
    staff: [...STAFF],
    products: [...CATALOG],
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
        salePriceCents: 4000,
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
    commitStockApproval: async (_input: CommitStockApprovalInput) => ({
      movementId: 'mov_self_01',
      auditId: 'aud_self_01',
    }),
    getClient: async () => null,
    commitOrderApproval: async () => {
      throw new Error('não usado no teste de autoaprovação');
    },
    commitDecisionAuditOnly: async () => ({ auditId: 'aud_self_decision_01' }),
  };

  const reviewService = new StockRequestReviewService({
    repository,
    stockGateway,
    logger: createSafeLogger(),
    allowAdminSelfApproval,
  });

  const intakeService = new WhatsAppAudioIntakeService({
    adapter: new HmacWebhookAdapter({ webhookSecret: TEST_SECRET }),
    transcriptionProvider: new FakeTranscriptionProvider(),
    extractionProvider: new FakeExtractionProvider(),
    repository,
    logger: createSafeLogger(),
  });

  const app = createWhatsAppAudioApp({
    adapter: new HmacWebhookAdapter({ webhookSecret: TEST_SECRET }),
    intakeService,
    repository,
    logger: createSafeLogger(),
    allowedAdminEmails: ['hpff999@gmail.com'],
    reviewService,
    verifyIdToken: async (token: string) => {
      if (token === 'admin-token') {
        return { uid: 'uid_admin_1', email: 'hpff999@gmail.com', email_verified: true, name: 'Henrique Admin' };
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
  return { server, baseUrl: `http://127.0.0.1:${addr.port}`, repository };
}

const servers: Server[] = [];
afterEach(async () => {
  while (servers.length > 0) {
    const s = servers.pop();
    if (s) await new Promise<void>((resolve) => s.close(() => resolve()));
  }
});

async function seedSelfRequest(baseUrl: string): Promise<string> {
  // O próprio administrador (mesmo e-mail e telefone cadastrados) envia a solicitação
  const rawBody = Buffer.from(
    JSON.stringify({
      messageId: 'wamid.self.001',
      from: '+55 32 99955-8451',
      senderName: 'Henrique Admin',
      text: 'Saíram 3 sacos de milho para o cliente João.',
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

describe('Regra de negócio: auto-aprovação de solicitação WhatsApp', () => {
  it('administrador NÃO pode aprovar solicitação de WhatsApp de sua própria autoria', async () => {
    const ctx = await startSelfApprovalHarness(false);
    servers.push(ctx.server);

    const requestId = await seedSelfRequest(ctx.baseUrl);
    const request = await ctx.repository.findRequestById(requestId);
    expect(request?.senderEmail).toBe('hpff999@gmail.com');

    const res = await fetch(`${ctx.baseUrl}/api/whatsapp/stock-requests/${requestId}/review`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer admin-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        decision: 'APROVADA',
        reviewNotes: 'Tentativa de auto-aprovação.',
        correction: { productId: 'prod_milho', operation: 'SAIDA', quantity: 3 },
      }),
    });

    expect(res.status).toBe(403);
    expect((await ctx.repository.findRequestById(requestId))?.status).toBe('PENDENTE_APROVACAO');
    const audits = await ctx.repository.listAudits();
    expect(
      audits.some((a) => a.summary.includes('Auto-aprovação bloqueada'))
    ).toBe(true);
  });

  it('com ALLOW_ADMIN_SELF_APPROVAL=true a auto-aprovação é liberada', async () => {
    const ctx = await startSelfApprovalHarness(true);
    servers.push(ctx.server);

    const requestId = await seedSelfRequest(ctx.baseUrl);
    const res = await fetch(`${ctx.baseUrl}/api/whatsapp/stock-requests/${requestId}/review`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer admin-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        decision: 'APROVADA',
        reviewNotes: 'Regra de exceção autorizada pelo cliente.',
        correction: { productId: 'prod_milho', operation: 'SAIDA', quantity: 3 },
      }),
    });

    expect(res.status).toBe(200);
    expect((await ctx.repository.findRequestById(requestId))?.status).toBe('APROVADA');
  });
});
