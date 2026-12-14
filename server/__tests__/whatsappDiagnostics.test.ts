import crypto from 'node:crypto';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UserRole } from '../../src/domain/types';
import { createWhatsAppAudioApp } from '../app';
import { createSafeLogger } from '../config/logger';
import { FileStockRequestRepository } from '../repositories/FileStockRequestRepository';
import { WhatsAppAdapter, WhatsAppConnectionDiagnostics } from '../adapters/whatsapp/WhatsAppAdapter';
import { PendingStockRequest, ServerAuditEntry, WahaDiagnosticsSnapshot } from '../types/whatsappAudio';

function signWebhookBody(rawBody: Buffer, secret = 'whsec_diag_secret'): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`;
}

function startDiagnosticsServer(overrides: {
  adapterCheckDiagnostics?: WhatsAppConnectionDiagnostics;
  requests?: PendingStockRequest[];
  audits?: ServerAuditEntry[];
  verifyIdToken?: (token: string) => Promise<{ uid: string; email: string; email_verified: boolean }>;
} = {}) {
  const repository = new FileStockRequestRepository(':memory:', {
    staff: [
      {
        id: 'staff_vend_01',
        staffCode: 'VEND-01',
        name: 'Carlos Silva',
        email: 'carlos@agroreal.com.br',
        phone: '+55 (34) 99988-7766',
        role: UserRole.VENDEDOR,
        active: true,
      },
    ],
    products: [],
    requests: overrides.requests ?? [],
    audits: overrides.audits ?? [],
  });

  const adapter: WhatsAppAdapter = {
    providerName: 'waha',
    verifyAuthenticity: (input) => {
      const raw = Buffer.isBuffer(input.rawBody)
        ? input.rawBody
        : Buffer.from(typeof input.rawBody === 'string' ? input.rawBody : '');
      const sig =
        (input.headers['x-whatsapp-signature'] as string) ?? '';
      const expected = signWebhookBody(raw);
      return sig === expected;
    },
    parseWebhook: () => ({ kind: 'IGNORED', reason: 'não usado nos testes de diagnóstico' }),
    fetchAudioBuffer: async () => {
      throw new Error('não usado nos testes de diagnóstico');
    },
    checkDiagnostics: async () =>
      (overrides.adapterCheckDiagnostics ?? {
        apiConfigured: true,
        apiAvailable: true,
        sessionName: 'agroreal',
        sessionStatus: 'WORKING',
        connectedPhoneMasked: '+5532****558451',
        webhookConfigured: true,
      }) as WhatsAppConnectionDiagnostics,
  };

  const logger = createSafeLogger();
  const app = createWhatsAppAudioApp({
    adapter,
    intakeService: undefined as unknown as never, // não usado nesta rota
    repository,
    logger,
    allowedAdminEmails: ['hpff999@gmail.com'],
    verifyIdToken: overrides.verifyIdToken ?? (async (token) => {
      if (token === 'valid-admin-token') {
        return { uid: 'uid_admin_1', email: 'hpff999@gmail.com', email_verified: true };
      }
      throw new Error('invalid token');
    }),
    diagnosticsConfig: {
      webhookPublicUrl: 'https://tunnel.example.com/api/webhooks/whatsapp',
      webhookSecretConfigured: true,
    },
  });

  return new Promise<{ server: Server; baseUrl: string; repository: FileStockRequestRepository }>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => {
      const addr = s.address();
      if (!addr || typeof addr === 'string') {
        throw new Error('Failed to bind ephemeral port');
      }
      resolve({ server: s, baseUrl: `http://127.0.0.1:${addr.port}`, repository });
    });
  });
}

const serversToClose: Server[] = [];
afterEach(async () => {
  while (serversToClose.length > 0) {
    const s = serversToClose.pop();
    if (s) await new Promise<void>((resolve) => s.close(() => resolve()));
  }
});

describe('GET /api/whatsapp/diagnostics (rotina de diagnóstico do WhatsApp)', () => {
  it('retorna snapshot de diagnóstico para administrador autenticado', async () => {
    const now = new Date().toISOString();
    const ctx = await startDiagnosticsServer({
      requests: [
        {
          id: 'req_1',
          messageId: 'msg_1',
          provider: 'waha',
          status: 'PENDENTE_APROVACAO',
          validationStatus: 'NEEDS_DISAMBIGUATION',
          operation: 'SAIDA',
          senderPhone: '+5534999887766',
          senderStaffId: 'staff_vend_01',
          senderName: 'Carlos Silva',
          senderEmail: 'carlos@agroreal.com.br',
          senderRole: UserRole.VENDEDOR,
          channel: 'TEXT',
          receivedAtIso: now,
          createdAtIso: now,
          updatedAtIso: now,
          transcription: 'Saída de 5 sacos de milho',
          transcriptionProvider: 'text-direct',
          extractionModel: 'google/gemini-2.5-flash',
          extractedData: {
            operation: 'SAIDA',
            productQuery: 'milho',
            matchedProduct: null,
            candidateProducts: [],
            quantity: null,
            unit: null,
            notes: '',
            ambiguities: [],
            validationStatus: 'NEEDS_DISAMBIGUATION',
            aiConfidence: 0,
          },
          ambiguities: [],
          reviewNotes: '',
          syncedToFirestore: false,
          directStockMutationAttempted: false,
        },
        {
          id: 'req_2',
          messageId: 'msg_2',
          provider: 'waha',
          status: 'APROVADA',
          validationStatus: 'READY_FOR_REVIEW',
          operation: 'ENTRADA',
          senderPhone: '+5534999887766',
          senderStaffId: 'staff_vend_01',
          senderName: 'Carlos Silva',
          senderEmail: 'carlos@agroreal.com.br',
          senderRole: UserRole.VENDEDOR,
          receivedAtIso: now,
          createdAtIso: now,
          updatedAtIso: now,
          transcription: 'Entrada de 10 sacos',
          transcriptionProvider: 'text-direct',
          extractionModel: 'google/gemini-2.5-flash',
          extractedData: {
            operation: 'ENTRADA',
            productQuery: 'saco de milho',
            matchedProduct: null,
            candidateProducts: [],
            quantity: 10,
            unit: 'saco',
            notes: '',
            ambiguities: [],
            validationStatus: 'READY_FOR_REVIEW',
            aiConfidence: 0.9,
          },
          ambiguities: [],
          reviewNotes: '',
          syncedToFirestore: false,
          directStockMutationAttempted: false,
        },
      ],
      audits: [
        {
          id: 'waud_1',
          createdAtIso: now,
          eventType: 'TRANSCRIPTION_FAILED',
          messageId: 'msg_3',
          senderPhoneMasked: '+5534****7766',
          summary: 'Falha na transcrição de áudio: serviço indisponível',
        },
      ],
    });
    serversToClose.push(ctx.server);

    const res = await fetch(`${ctx.baseUrl}/api/whatsapp/diagnostics`, {
      headers: { Authorization: 'Bearer valid-admin-token' },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as WahaDiagnosticsSnapshot;
    expect(body.provider).toBe('waha');
    expect(body.apiConfigured).toBe(true);
    expect(body.apiAvailable).toBe(true);
    expect(body.sessionName).toBe('agroreal');
    expect(body.sessionStatus).toBe('WORKING');
    expect(body.webhookConfigured).toBe(true);
    expect(body.webhookPublicUrl).toBe('https://tunnel.example.com/api/webhooks/whatsapp');
    expect(body.webhookSecretConfigured).toBe(true);
    expect(body.lastEventReceivedAtIso).toBe(now);
    expect(body.lastEventType).toBe('TEXT');
    expect(body.lastFailureReason).toContain('Falha na transcrição');
    expect(body.metrics.totalReceived).toBe(2);
    expect(body.metrics.pending).toBe(1);
    expect(body.metrics.approved).toBe(1);
    expect(body.metrics.needsClarification).toBe(1);
    expect(body.metrics.failed).toBe(0);
    expect(typeof body.checkedAtIso).toBe('string');
  });

  it('rejeita acesso anônimo ao diagnóstico', async () => {
    const ctx = await startDiagnosticsServer();
    serversToClose.push(ctx.server);

    const res = await fetch(`${ctx.baseUrl}/api/whatsapp/diagnostics`);
    expect(res.status).toBe(401);
  });

  it('rejeita vendedor (não administrador) no diagnóstico', async () => {
    const ctx = await startDiagnosticsServer({
      verifyIdToken: async (token) => {
        if (token === 'seller-token') {
          return { uid: 'uid_seller', email: 'carlos@agroreal.com.br', email_verified: true };
        }
        throw new Error('invalid token');
      },
    });
    serversToClose.push(ctx.server);

    const res = await fetch(`${ctx.baseUrl}/api/whatsapp/diagnostics`, {
      headers: { Authorization: 'Bearer seller-token' },
    });
    expect(res.status).toBe(403);
  });
});
