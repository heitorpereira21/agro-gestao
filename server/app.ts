import crypto from 'node:crypto';
import express, { Express, NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { OperationalClassification, UserRole } from '../src/domain/types';
import { ExtractionUpstreamError } from './adapters/ai/OpenRouterExtractionProvider';
import { TranscriptionUpstreamError } from './adapters/ai/TranscriptionProvider';
import { AudioValidationError } from './adapters/whatsapp/mediaDownloadGuard';
import { WhatsAppAdapter } from './adapters/whatsapp/WhatsAppAdapter';
import {
  AuthenticatedRequest,
  createFirebaseAdminAuthMiddleware,
  VerifyIdTokenFn,
} from './auth/firebaseIdTokenMiddleware';
import { SafeLogger } from './config/logger';
import {
  DuplicateReviewError,
  RequestNotFoundError,
  StockRequestRepository,
} from './repositories/StockRequestRepository';
import { WahaDiagnosticsSnapshot } from './types/whatsappAudio';
import { createCorsMiddleware, createRateLimiter } from './utils/httpGuards';
import {
  FirestoreRestStockGateway,
  StockExecutionError,
  StockExecutionGateway,
} from './services/firestoreRestGateway';
import {
  reviewDecisionBodySchema,
  ReviewValidationError,
  StockRequestReviewService,
} from './services/stockRequestReviewService';
import {
  UnauthorizedSenderError,
  WebhookAuthError,
  WhatsAppAudioIntakeService,
} from './services/whatsappAudioIntakeService';

const REQUEST_ID_PARAM_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

const statusQuerySchema = z.object({
  status: z
    .enum([
      'RECEIVED',
      'PROCESSING',
      'PENDENTE_APROVACAO',
      'NEEDS_CLARIFICATION',
      'APROVADA',
      'REJEITADA',
      'FAILED',
    ])
    .optional(),
});

const auditQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

const referenceSyncSchema = z.object({
  staff: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(128),
        staffCode: z.string().trim().min(1).max(40),
        name: z.string().trim().min(2).max(120),
        email: z.string().trim().email().max(160),
        phone: z.string().trim().max(32),
        whatsappPhoneE164: z.string().trim().max(32).optional().default(''),
        whatsappEnabled: z.boolean().optional().default(false),
        role: z.nativeEnum(UserRole),
        active: z.boolean(),
      })
    )
    .max(500),
  products: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(128),
        internalCode: z.string().trim().min(1).max(40),
        sku: z.string().trim().min(1).max(60),
        name: z.string().trim().min(2).max(160),
        category: z.string().trim().max(80),
        brand: z.string().trim().max(80),
        unit: z.string().trim().min(1).max(20),
        operationalClassification: z.nativeEnum(OperationalClassification),
        availableStock: z.number().int().min(0),
        physicalStock: z.number().int().min(0),
        active: z.boolean(),
      })
    )
    .max(2000),
});

export interface WhatsAppReplySender {
  (
    toPhoneE164: string,
    text: string,
    wahaChatId?: string,
    purpose?: 'clarification'
  ): Promise<boolean>;
}

export interface CreateWhatsAppAudioAppDeps {
  adapter: WhatsAppAdapter;
  intakeService: WhatsAppAudioIntakeService;
  repository: StockRequestRepository;
  logger: SafeLogger;
  allowedAdminEmails: string[];
  verifyIdToken?: VerifyIdTokenFn;
  stockGateway?: StockExecutionGateway;
  reviewService?: StockRequestReviewService;
  allowAdminSelfApproval?: boolean;
  /** Envia confirmação curta ao vendedor após decisão administrativa (best-effort). */
  sendReply?: WhatsAppReplySender;
  whatsappReplyOnDecision?: boolean;
  /** Origens autorizadas para CORS (vazio = mesma origem apenas). */
  corsAllowedOrigins?: string[];
  webhookRateLimitPerMinute?: number;
  apiRateLimitPerMinute?: number;
  /** Dados expostos na rotina de diagnóstico do WhatsApp. */
  diagnosticsConfig?: {
    webhookPublicUrl: string;
    webhookSecretConfigured: boolean;
  };
}

export function createWhatsAppAudioApp(deps: CreateWhatsAppAudioAppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(createCorsMiddleware(deps.corsAllowedOrigins ?? []));

  const webhookLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: deps.webhookRateLimitPerMinute ?? 300,
    label: 'webhook do WhatsApp',
  });
  const apiLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: deps.apiRateLimitPerMinute ?? 120,
    label: 'API administrativa',
  });
  app.use('/api/whatsapp', apiLimiter);

  const stockGateway = deps.stockGateway ?? new FirestoreRestStockGateway();
  const reviewService =
    deps.reviewService ??
    new StockRequestReviewService({
      repository: deps.repository,
      stockGateway,
      logger: deps.logger,
      allowAdminSelfApproval: deps.allowAdminSelfApproval,
    });

  const requireAdmin = createFirebaseAdminAuthMiddleware({
    allowedAdminEmails: deps.allowedAdminEmails,
    repository: deps.repository,
    verifyIdToken: deps.verifyIdToken,
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.status(200).json({
      ok: true,
      service: 'agro-real-whatsapp-audio',
      provider: deps.adapter.providerName,
    });
  });

  // Raw body middleware preserves exact bytes for HMAC webhook signature validation
  app.post(
    '/api/webhooks/whatsapp',
    webhookLimiter,
    express.raw({ type: '*/*', limit: '2mb' }),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const rawBody = Buffer.isBuffer(req.body)
          ? req.body
          : Buffer.from(typeof req.body === 'string' ? req.body : '');

        let parsedBody: unknown = null;
        let jsonParseFailed = false;
        if (rawBody.byteLength > 0) {
          try {
            parsedBody = JSON.parse(rawBody.toString('utf-8'));
          } catch {
            jsonParseFailed = true;
          }
        }

        // Always verify authenticity BEFORE rejecting invalid JSON payloads so unauthenticated probes get 401
        const authentic = deps.adapter.verifyAuthenticity({
          headers: req.headers,
          rawBody,
        });

        if (!authentic) {
          deps.logger.warn('whatsapp_webhook_auth_failed', {
            provider: deps.adapter.providerName,
            headerNames: Object.keys(req.headers).sort(),
            contentType: req.headers['content-type'],
            bodyLength: rawBody.byteLength,
          });

          await deps.repository.appendAudit({
            id: `waud_${crypto.randomUUID()}`,
            createdAtIso: new Date().toISOString(),
            eventType: 'WEBHOOK_AUTH_REJECTED',
            summary: `Webhook rejeitado por falha na validação de autenticidade (${deps.adapter.providerName}).`,
          });
          throw new WebhookAuthError();
        }

        if (jsonParseFailed) {
          res.status(400).json({ error: 'Corpo JSON do webhook inválido.' });
          return;
        }

        const result = await deps.intakeService.handleWebhook({
          headers: req.headers,
          rawBody,
          parsedBody,
        });

        res.status(result.httpStatus).json({
          outcome: result.outcome,
          messageId: result.messageId,
          requestId: result.request?.id,
          status: result.request?.status,
          validationStatus: result.request?.validationStatus,
          reason: result.reason,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  app.get(
    '/api/whatsapp/stock-requests',
    requireAdmin,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const parsedQuery = statusQuerySchema.safeParse(req.query);
        if (!parsedQuery.success) {
          res.status(400).json({ error: 'Filtro de status inválido.' });
          return;
        }
        const requests = await deps.repository.listRequests(parsedQuery.data.status);
        res.status(200).json({ requests });
      } catch (err) {
        next(err);
      }
    }
  );

  app.get(
    '/api/whatsapp/audits',
    requireAdmin,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const parsedQuery = auditQuerySchema.safeParse(req.query);
        if (!parsedQuery.success) {
          res.status(400).json({ error: 'Parâmetro limit inválido.' });
          return;
        }
        const audits = await deps.repository.listAudits(parsedQuery.data.limit);
        res.status(200).json({ audits });
      } catch (err) {
        next(err);
      }
    }
  );

  app.get(
    '/api/whatsapp/diagnostics',
    requireAdmin,
    async (_req: Request, res: Response, next: NextFunction) => {
      try {
        const adapterDiag = (await deps.adapter.checkDiagnostics?.()) ?? {
          apiConfigured: false,
          apiAvailable: false,
          sessionName: deps.adapter.providerName,
          sessionStatus: 'UNKNOWN',
          webhookConfigured: false,
        };

        const requests = await deps.repository.listRequests();
        const audits = await deps.repository.listAudits(200);

        const latestRequest = [...requests].sort(
          (a, b) =>
            (b.receivedAtIso ?? '').localeCompare(a.receivedAtIso ?? '')
        )[0];

        const failureEventTypes = new Set([
          'TRANSCRIPTION_FAILED',
          'EXTRACTION_FAILED',
          'AUDIO_VALIDATION_FAILED',
          'STOCK_REQUEST_APPROVAL_FAILED',
          'WEBHOOK_AUTH_REJECTED',
          'SENDER_UNAUTHORIZED',
        ]);
        const failures = audits.filter((a) => failureEventTypes.has(a.eventType));
        const lastFailure = failures[0];

        // Atividade por vendedor identificado (A-6 do dashboard).
        const sellerMap = new Map<
          string,
          { sellerName: string; pending: number; approved: number; rejected: number; failed: number }
        >();
        for (const request of requests) {
          const key = request.senderName || request.senderEmail || 'Não identificado';
          const entry =
            sellerMap.get(key) ??
            { sellerName: key, pending: 0, approved: 0, rejected: 0, failed: 0 };
          if (request.status === 'PENDENTE_APROVACAO' || request.status === 'NEEDS_CLARIFICATION') {
            entry.pending += 1;
          } else if (request.status === 'APROVADA') {
            entry.approved += 1;
          } else if (request.status === 'REJEITADA') {
            entry.rejected += 1;
          } else if (request.status === 'FAILED') {
            entry.failed += 1;
          }
          sellerMap.set(key, entry);
        }
        const bySeller = Array.from(sellerMap.values())
          .sort(
            (a, b) =>
              b.pending + b.approved + b.rejected + b.failed -
              (a.pending + a.approved + a.rejected + a.failed)
          )
          .slice(0, 12);

        const diagnostic: WahaDiagnosticsSnapshot = {
          checkedAtIso: new Date().toISOString(),
          provider: deps.adapter.providerName,
          apiConfigured: Boolean(adapterDiag.apiConfigured),
          apiAvailable: Boolean(adapterDiag.apiAvailable),
          sessionName: adapterDiag.sessionName ?? deps.adapter.providerName,
          sessionStatus: adapterDiag.sessionStatus ?? 'UNKNOWN',
          connectedPhoneMasked: adapterDiag.connectedPhoneMasked,
          webhookConfigured: Boolean(adapterDiag.webhookConfigured),
          webhookPublicUrl: deps.diagnosticsConfig?.webhookPublicUrl ?? '',
          webhookSecretConfigured: Boolean(
            deps.diagnosticsConfig?.webhookSecretConfigured
          ),
          lastEventReceivedAtIso: latestRequest?.receivedAtIso ?? null,
          lastEventType: latestRequest?.channel ?? null,
          lastSessionStatusAtIso: null,
          lastFailureAtIso: lastFailure?.createdAtIso ?? null,
          lastFailureReason: lastFailure?.summary ?? null,
          metrics: {
            totalReceived: requests.length,
            pending: requests.filter((r) => r.status === 'PENDENTE_APROVACAO').length,
            needsClarification: requests.filter(
              (r) => r.validationStatus === 'NEEDS_DISAMBIGUATION'
            ).length,
            approved: requests.filter((r) => r.status === 'APROVADA').length,
            rejected: requests.filter((r) => r.status === 'REJEITADA').length,
            failed: requests.filter((r) => r.status === 'FAILED').length,
            processing: requests.filter(
              (r) => r.status === 'PROCESSING' || r.status === 'RECEIVED'
            ).length,
            unknownSenders: audits.filter(
              (a) => a.eventType === 'SENDER_UNAUTHORIZED'
            ).length,
            bySeller,
          },
        };

        res.status(200).json(diagnostic);
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/whatsapp/reference-sync',
    requireAdmin,
    express.json({ limit: '2mb' }),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const parsed = referenceSyncSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({
            error: 'Payload de sincronização de referência inválido.',
          });
          return;
        }

        await deps.repository.replaceReferenceData(parsed.data);
        await deps.repository.appendAudit({
          id: `waud_${crypto.randomUUID()}`,
          createdAtIso: new Date().toISOString(),
          eventType: 'REFERENCE_SYNCED',
          actorEmail: req.adminUser?.email,
          summary: `Catálogo (${parsed.data.products.length}) e equipe (${parsed.data.staff.length}) sincronizados para validação de áudios.`,
        });

        res.status(200).json({
          ok: true,
          staffCount: parsed.data.staff.length,
          productCount: parsed.data.products.length,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/whatsapp/stock-requests/:id/review',
    requireAdmin,
    express.json({ limit: '64kb' }),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const requestId = req.params.id;
        if (!REQUEST_ID_PARAM_REGEX.test(requestId)) {
          res.status(400).json({ error: 'Identificador da solicitação inválido.' });
          return;
        }

        const parsed = reviewDecisionBodySchema.safeParse(req.body);
        if (!parsed.success) {
          const firstIssue = parsed.error.issues[0]?.message;
          res.status(400).json({
            error: firstIssue || 'Dados de revisão inválidos.',
          });
          return;
        }

        const result = await reviewService.reviewRequest({
          requestId,
          adminUser: req.adminUser!,
          input: parsed.data,
        });

        // Notificação opcional ao vendedor após decisão administrativa (best-effort;
        // falha no envio não desfaz a aprovação/rejeição registrada).
        if (deps.sendReply && deps.whatsappReplyOnDecision) {
          try {
            const current = await deps.repository.findRequestById(requestId);
            const targetPhone = current?.senderPhoneE164 ?? current?.senderPhone;
            if (current && targetPhone) {
              const decisionText =
                parsed.data.decision === 'APROVADA'
                  ? `Sua solicitação de estoque foi aprovada pelo administrador.${result.stockMutated ? ' O estoque foi atualizado.' : ''}`
                  : 'Sua solicitação de estoque foi rejeitada pelo administrador. Não houve alteração no estoque.';
              const sent = await deps.sendReply(
                targetPhone,
                decisionText,
                current.wahaChatId
              );
              await deps.repository.appendAudit({
                id: `waud_${crypto.randomUUID()}`,
                createdAtIso: new Date().toISOString(),
                eventType: sent ? 'WHATSAPP_REPLY_SENT' : 'WHATSAPP_REPLY_FAILED',
                requestId,
                messageId: current.messageId,
                actorEmail: req.adminUser?.email,
                summary: sent
                  ? 'Notificação de decisão enviada ao vendedor por WhatsApp.'
                  : 'Falha ao enviar notificação de decisão ao vendedor.',
              });
            }
          } catch (err) {
            deps.logger.error('whatsapp_reply_on_decision_failed', {
              requestId,
              errorName: err instanceof Error ? err.name : 'UnknownError',
            });
          }
        }

        res.status(200).json({
          request: result.request,
          movementId: result.movementId,
          orderId: result.orderId,
          orderNumber: result.orderNumber,
          auditId: result.auditId,
          stockMutated: result.stockMutated,
          resultingStock: result.resultingStock,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Endpoint de API não encontrado.' });
  });

  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (
      err instanceof WebhookAuthError ||
      err instanceof UnauthorizedSenderError ||
      err instanceof AudioValidationError ||
      err instanceof TranscriptionUpstreamError ||
      err instanceof ExtractionUpstreamError ||
      err instanceof RequestNotFoundError ||
      err instanceof DuplicateReviewError ||
      err instanceof ReviewValidationError ||
      err instanceof StockExecutionError
    ) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }

    deps.logger.error('whatsapp_server_unhandled_error', {
      errorName: err instanceof Error ? err.name : 'UnknownError',
    });
    res.status(500).json({
      error: 'Erro interno ao processar solicitação de WhatsApp.',
    });
  });

  return app;
}
