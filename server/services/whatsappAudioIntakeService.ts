import crypto from 'node:crypto';
import { UserRole } from '../../src/domain/types';
import { StockExtractionProvider } from '../adapters/ai/OpenRouterExtractionProvider';
import { AudioTranscriptionProvider } from '../adapters/ai/TranscriptionProvider';
import { AudioValidationError } from '../adapters/whatsapp/mediaDownloadGuard';
import { WhatsAppAdapter } from '../adapters/whatsapp/WhatsAppAdapter';
import { maskPhoneNumber, SafeLogger } from '../config/logger';
import {
  normalizePhoneDigits,
} from '../repositories/FileStockRequestRepository';
import { StockRequestRepository } from '../repositories/StockRequestRepository';
import {
  IntakeExecutionResult,
  PendingStockRequest,
} from '../types/whatsappAudio';
import { validateExtractedStockRequest } from './stockRequestValidator';

const AUTHORIZED_WHATSAPP_ROLES = new Set<UserRole>([
  UserRole.VENDEDOR,
  UserRole.ESTOQUISTA,
  UserRole.ADMINISTRADOR,
]);

export class WebhookAuthError extends Error {
  public readonly statusCode = 401;
  constructor(message = 'Assinatura do webhook inválida ou ausente.') {
    super(message);
    this.name = 'WebhookAuthError';
  }
}

export class UnauthorizedSenderError extends Error {
  public readonly statusCode = 403;
  constructor(message = 'Remetente não autorizado a registrar solicitações de estoque.') {
    super(message);
    this.name = 'UnauthorizedSenderError';
  }
}

export interface WhatsAppAudioIntakeDeps {
  adapter: WhatsAppAdapter;
  transcriptionProvider: AudioTranscriptionProvider;
  extractionProvider: StockExtractionProvider;
  repository: StockRequestRepository;
  logger: SafeLogger;
}

export class WhatsAppAudioIntakeService {
  private readonly adapter: WhatsAppAdapter;
  private readonly transcriptionProvider: AudioTranscriptionProvider;
  private readonly extractionProvider: StockExtractionProvider;
  private readonly repository: StockRequestRepository;
  private readonly logger: SafeLogger;
  private readonly inFlightByMessageId = new Map<string, Promise<IntakeExecutionResult>>();

  constructor(deps: WhatsAppAudioIntakeDeps) {
    this.adapter = deps.adapter;
    this.transcriptionProvider = deps.transcriptionProvider;
    this.extractionProvider = deps.extractionProvider;
    this.repository = deps.repository;
    this.logger = deps.logger;
  }

  public async handleWebhook(input: {
    headers: Record<string, string | string[] | undefined>;
    rawBody: Buffer;
    parsedBody: unknown;
  }): Promise<IntakeExecutionResult> {
    const isAuthentic = this.adapter.verifyAuthenticity({
      headers: input.headers,
      rawBody: input.rawBody,
    });

    if (!isAuthentic) {
      await this.repository.appendAudit({
        id: `waud_${crypto.randomUUID()}`,
        createdAtIso: new Date().toISOString(),
        eventType: 'WEBHOOK_AUTH_REJECTED',
        summary: `Webhook rejeitado por falha na validação de autenticidade (${this.adapter.providerName}).`,
      });
      this.logger.warn('whatsapp_webhook_auth_rejected', {
        provider: this.adapter.providerName,
      });
      throw new WebhookAuthError();
    }

    const parsed = this.adapter.parseWebhook(input.parsedBody);
    if (parsed.kind === 'IGNORED') {
      return {
        outcome: 'IGNORED',
        httpStatus: 200,
        reason: parsed.reason,
      };
    }

    const message = parsed.message;
    const maskedPhone = maskPhoneNumber(message.senderPhone);

    // Coalesce concurrent requests with the exact same messageId before touching media or AI APIs
    const existingFlight = this.inFlightByMessageId.get(message.messageId);
    if (existingFlight) {
      const prior = await existingFlight;
      return {
        outcome: 'DUPLICATE_IGNORED',
        httpStatus: 200,
        messageId: message.messageId,
        request: prior.request,
      };
    }

    const work = this.processSingleMessage(message, maskedPhone);
    this.inFlightByMessageId.set(message.messageId, work);
    try {
      return await work;
    } finally {
      this.inFlightByMessageId.delete(message.messageId);
    }
  }

  private async processSingleMessage(
    message: {
      provider: string;
      messageId: string;
      senderPhone: string;
      senderDisplayName?: string;
      receivedAtIso: string;
      audio: {
        mediaUrl?: string;
        base64Data?: string;
        mimeType: string;
        fileSizeBytes?: number;
        sha256?: string;
      };
      rawEventType: string;
    },
    maskedPhone: string
  ): Promise<IntakeExecutionResult> {
    // 1. Check idempotency BEFORE downloading audio or calling external AI models
    const duplicate = await this.repository.findRequestByMessageId(message.messageId);
    if (duplicate) {
      await this.repository.appendAudit({
        id: `waud_${crypto.randomUUID()}`,
        createdAtIso: new Date().toISOString(),
        eventType: 'DUPLICATE_MESSAGE_IGNORED',
        messageId: message.messageId,
        senderPhoneMasked: maskedPhone,
        summary: `Mensagem duplicada ${message.messageId} ignorada por idempotência.`,
      });
      this.logger.info('whatsapp_duplicate_ignored', {
        messageId: message.messageId,
        requestId: duplicate.id,
      });
      return {
        outcome: 'DUPLICATE_IGNORED',
        httpStatus: 200,
        messageId: message.messageId,
        request: duplicate,
      };
    }

    // 2. Verify active authorized sender against staff_directory before processing media
    const staffMember = await this.repository.findStaffByPhone(
      normalizePhoneDigits(message.senderPhone)
    );
    if (!staffMember || !staffMember.active || !AUTHORIZED_WHATSAPP_ROLES.has(staffMember.role)) {
      await this.repository.appendAudit({
        id: `waud_${crypto.randomUUID()}`,
        createdAtIso: new Date().toISOString(),
        eventType: 'SENDER_UNAUTHORIZED',
        messageId: message.messageId,
        senderPhoneMasked: maskedPhone,
        summary: 'Mensagem de áudio bloqueada: remetente não cadastrado, inativo ou sem permissão.',
      });
      this.logger.warn('whatsapp_sender_unauthorized', {
        messageId: message.messageId,
        senderPhone: message.senderPhone,
      });
      throw new UnauthorizedSenderError();
    }

    // 3. Download and validate audio safely
    let media;
    try {
      media = await this.adapter.fetchAudioBuffer(message);
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Falha ao validar mídia de áudio.';
      await this.repository.appendAudit({
        id: `waud_${crypto.randomUUID()}`,
        createdAtIso: new Date().toISOString(),
        eventType: 'AUDIO_VALIDATION_FAILED',
        messageId: message.messageId,
        senderPhoneMasked: maskedPhone,
        actorEmail: staffMember.email,
        summary: `Áudio rejeitado na validação de segurança: ${reason}`,
      });
      this.logger.warn('whatsapp_audio_validation_failed', {
        messageId: message.messageId,
        reason,
      });
      throw err instanceof AudioValidationError
        ? err
        : new AudioValidationError(reason, 400);
    }

    // 4. Transcribe audio and extract structured intent (never mutates stock directly)
    const transcription = await this.transcriptionProvider.transcribe({
      audioBuffer: media.buffer,
      mimeType: media.mimeType,
      language: 'pt',
    });

    const activeCatalog = await this.repository.listActiveCatalog();
    const extraction = await this.extractionProvider.extract({
      transcription: transcription.text,
      catalogSummary: activeCatalog,
    });

    const validatedExtraction = validateExtractedStockRequest(
      extraction.payload,
      activeCatalog
    );

    const nowIso = new Date().toISOString();
    const pendingRequest: PendingStockRequest = {
      id: `req_${crypto.randomUUID()}`,
      messageId: message.messageId,
      provider: message.provider,
      status: 'PENDENTE_APROVACAO',
      validationStatus: validatedExtraction.validationStatus,
      operation: validatedExtraction.operation,
      senderPhone: normalizePhoneDigits(message.senderPhone),
      senderStaffId: staffMember.id,
      senderName: staffMember.name,
      senderEmail: staffMember.email,
      senderRole: staffMember.role,
      receivedAtIso: message.receivedAtIso,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
      transcription: transcription.text,
      transcriptionProvider: transcription.provider,
      extractionModel: extraction.model,
      extractedData: validatedExtraction,
      ambiguities: validatedExtraction.ambiguities,
      reviewNotes: '',
      syncedToFirestore: false,
      directStockMutationAttempted: false,
    };

    // 5. Persist atomically with messageId idempotency guard
    const persisted = await this.repository.createPendingRequestAtomic(pendingRequest);
    if (!persisted.created) {
      return {
        outcome: 'DUPLICATE_IGNORED',
        httpStatus: 200,
        messageId: message.messageId,
        request: persisted.record,
      };
    }

    await this.repository.appendAudit({
      id: `waud_${crypto.randomUUID()}`,
      createdAtIso: nowIso,
      eventType: 'STOCK_REQUEST_CREATED',
      messageId: message.messageId,
      senderPhoneMasked: maskedPhone,
      actorEmail: staffMember.email,
      summary: `Solicitação pendente ${persisted.record.id} criada (${validatedExtraction.operation}, status ${validatedExtraction.validationStatus}).`,
    });

    this.logger.info('whatsapp_stock_request_created', {
      requestId: persisted.record.id,
      messageId: message.messageId,
      validationStatus: validatedExtraction.validationStatus,
      operation: validatedExtraction.operation,
    });

    return {
      outcome: 'CREATED',
      httpStatus: 202,
      messageId: message.messageId,
      request: persisted.record,
    };
  }
}
