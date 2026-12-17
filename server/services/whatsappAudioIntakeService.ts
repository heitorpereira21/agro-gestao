import crypto from 'node:crypto';
import { UserRole } from '../../src/domain/types';
import { StockExtractionProvider } from '../adapters/ai/GroqExtractionProvider';
import { AudioTranscriptionProvider } from '../adapters/ai/TranscriptionProvider';
import { AudioValidationError } from '../adapters/whatsapp/mediaDownloadGuard';
import { WhatsAppAdapter } from '../adapters/whatsapp/WhatsAppAdapter';
import { maskPhoneNumber, SafeLogger } from '../config/logger';
import {
  normalizePhoneDigits,
} from '../repositories/FileStockRequestRepository';
import { normalizePhoneToE164 } from '../utils/phone';
import { StockRequestRepository } from '../repositories/StockRequestRepository';
import {
  AuthorizedStaffRef,
  IntakeExecutionResult,
  NormalizedWebhookAudioMessage,
  NormalizedWebhookTextMessage,
  PendingStockRequest,
  StockRequestStatus,
  ValidatedStockExtraction,
  ValidatedStockItem,
  WhatsAppReplySender,
} from '../types/whatsappAudio';
import { validateExtractedStockRequest } from './stockRequestValidator';

const AUTHORIZED_WHATSAPP_ROLES = new Set<UserRole>([
  UserRole.VENDEDOR,
  UserRole.ESTOQUISTA,
  UserRole.ADMINISTRADOR,
]);

/**
 * Janela de correlação de conversa: uma nova mensagem do mesmo remetente,
 * dentro desse intervalo, complementa a proposta que aguardava esclarecimento.
 */
const CLARIFICATION_WINDOW_MS = 30 * 60 * 1000;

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
  /** Envia confirmação curta ao vendedor após criar a proposta (best-effort, nunca bloqueia o fluxo). */
  sendReply?: WhatsAppReplySender;
  replyOnReceive?: boolean;
}

export class WhatsAppAudioIntakeService {
  private readonly adapter: WhatsAppAdapter;
  private readonly transcriptionProvider: AudioTranscriptionProvider;
  private readonly extractionProvider: StockExtractionProvider;
  private readonly repository: StockRequestRepository;
  private readonly logger: SafeLogger;
  private readonly sendReply?: WhatsAppReplySender;
  private readonly replyOnReceive: boolean;
  private readonly inFlightByMessageId = new Map<string, Promise<IntakeExecutionResult>>();

  constructor(deps: WhatsAppAudioIntakeDeps) {
    this.adapter = deps.adapter;
    this.transcriptionProvider = deps.transcriptionProvider;
    this.extractionProvider = deps.extractionProvider;
    this.repository = deps.repository;
    this.logger = deps.logger;
    this.sendReply = deps.sendReply;
    this.replyOnReceive = deps.replyOnReceive ?? false;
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

    if (parsed.kind === 'SESSION_STATUS') {
      this.logger.info('whatsapp_session_status', {
        provider: this.adapter.providerName,
        session: parsed.sessionName,
        status: parsed.status,
      });
      return {
        outcome: 'IGNORED',
        httpStatus: 200,
        reason: `Status de sessão WAHA: ${parsed.status}`,
      };
    }

    const message = parsed.message;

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

    const work = this.processSingleMessage(message);
    this.inFlightByMessageId.set(message.messageId, work);
    try {
      return await work;
    } finally {
      this.inFlightByMessageId.delete(message.messageId);
    }
  }

  private async processSingleMessage(
    incomingMessage: NormalizedWebhookTextMessage | NormalizedWebhookAudioMessage
  ): Promise<IntakeExecutionResult> {
    let message = incomingMessage;

    // 1. Check idempotency BEFORE downloading media or calling external AI models
    const duplicate = await this.repository.findRequestByMessageId(message.messageId);
    if (duplicate) {
      await this.repository.appendAudit({
        id: `waud_${crypto.randomUUID()}`,
        createdAtIso: new Date().toISOString(),
        eventType: 'DUPLICATE_MESSAGE_IGNORED',
        messageId: message.messageId,
        senderPhoneMasked: message.senderPhone
          ? maskPhoneNumber(message.senderPhone)
          : undefined,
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

    if (!message.senderPhone && message.wahaChatId) {
      try {
        const resolvedPhone = await this.adapter.resolveSenderPhone?.(message.wahaChatId);
        const normalizedPhone = resolvedPhone
          ? normalizePhoneToE164(resolvedPhone)
          : '';
        if (normalizedPhone) {
          message = { ...message, senderPhone: normalizedPhone };
        } else {
          this.logger.warn('whatsapp_lid_phone_unresolved', {
            provider: message.provider,
            session: message.sessionName,
          });
        }
      } catch (error) {
        this.logger.warn('whatsapp_lid_phone_lookup_failed', {
          provider: message.provider,
          session: message.sessionName,
          errorName: error instanceof Error ? error.name : 'UnknownError',
        });
      }
    } else if (!message.senderPhone) {
      this.logger.warn('whatsapp_sender_phone_unresolved', {
        provider: message.provider,
        session: message.sessionName,
      });
    }

    const maskedPhone = message.senderPhone
      ? maskPhoneNumber(message.senderPhone)
      : '';

    // 2. Verify active authorized sender against staff_directory before processing media/AI
    const senderDigits = message.senderPhone
      ? normalizePhoneDigits(message.senderPhone)
      : '';
    const staffMember = senderDigits
      ? await this.repository.findStaffByPhone(senderDigits)
      : null;
    if (!staffMember || !staffMember.active || !AUTHORIZED_WHATSAPP_ROLES.has(staffMember.role)) {
      try {
        await this.repository.recordUnknownSender({
          messageId: message.messageId,
          provider: message.provider,
          sessionName: message.sessionName,
          senderPhoneE164: message.senderPhone || undefined,
          wahaChatId: message.wahaChatId,
          channel: message.channel ?? 'AUDIO',
          previewText:
            message.channel === 'TEXT' ? message.text : `Áudio (${message.audio.mimeType})`,
        });
      } catch {
        // Fila de análise é best-effort; nunca bloqueia a resposta 403 ao remetente.
      }
      await this.repository.appendAudit({
        id: `waud_${crypto.randomUUID()}`,
        createdAtIso: new Date().toISOString(),
        eventType: 'SENDER_UNAUTHORIZED',
        messageId: message.messageId,
        senderPhoneMasked: maskedPhone,
        summary:
          'Mensagem bloqueada: remetente não cadastrado, inativo ou sem permissão operacional.',
      });
      this.logger.warn('whatsapp_sender_unauthorized', {
        ...(message.senderPhone ? { messageId: message.messageId } : {}),
        senderPhoneMasked: maskedPhone,
        channel: message.channel,
      });
      throw new UnauthorizedSenderError();
    }

    const nowIso = new Date().toISOString();

    // 3. Obter texto para interpretação: texto direto ou transcrição de áudio.
    let transcriptionText: string;
    let transcriptionProviderName: string;
    let extractionModel: string;
    const activeCatalog = await this.repository.listActiveCatalog();

    if (message.channel === 'TEXT') {
      transcriptionText = message.text;
      transcriptionProviderName = 'text-direct';
    } else {
      // 3a. Baixar e validar áudio com segurança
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

      // 3b. Transcrever áudio. Falha aqui gera proposta FAILED com motivo (sem baixar estoque).
      let transcription;
      try {
        transcription = await this.transcriptionProvider.transcribe({
          audioBuffer: media.buffer,
          mimeType: media.mimeType,
          language: 'pt',
        });
      } catch (err) {
        const failureReason = this.formatFailureReason(err, 'transcrição de áudio');
        await this.repository.appendAudit({
          id: `waud_${crypto.randomUUID()}`,
          createdAtIso: new Date().toISOString(),
          eventType: 'TRANSCRIPTION_FAILED',
          messageId: message.messageId,
          senderPhoneMasked: maskedPhone,
          actorEmail: staffMember.email,
          summary: `Falha na transcrição de áudio: ${failureReason}`,
        });
        this.logger.warn('whatsapp_transcription_failed', {
          messageId: message.messageId,
          reason: failureReason,
        });
        return this.persistFailedRequest({
          message,
          staffMember,
          maskedPhone,
          nowIso,
          failureReason,
          transcriptionText: '',
          transcriptionProviderName: 'unavailable',
          extractionModel: 'unavailable',
        });
      }
      transcriptionText = transcription.text;
      transcriptionProviderName = transcription.provider;
    }

    // 3c. Correlação de conversa: se a última proposta deste remetente aguarda
    // esclarecimento, a nova mensagem complementa a MESMA proposta.
    const clarificationTarget = senderDigits
      ? await this.repository.findOpenClarificationBySender(
          senderDigits,
          CLARIFICATION_WINDOW_MS
        )
      : null;

    if (clarificationTarget?.clarificationMessageIds?.includes(message.messageId)) {
      return {
        outcome: 'DUPLICATE_IGNORED',
        httpStatus: 200,
        messageId: message.messageId,
        request: clarificationTarget,
      };
    }

    const extractionSourceText = clarificationTarget
      ? `${clarificationTarget.transcription}\n${transcriptionText}`.trim().slice(0, 4000)
      : transcriptionText;

    // 4. Interpretar intenção com IA (texto ou transcrição). Nunca altera estoque diretamente.
    let extraction;
    try {
      extraction = await this.extractionProvider.extract({
        transcription: extractionSourceText,
        catalogSummary: activeCatalog,
      });
      extractionModel = extraction.model;
    } catch (err) {
      const failureReason = this.formatFailureReason(err, 'interpretação por IA');
      await this.repository.appendAudit({
        id: `waud_${crypto.randomUUID()}`,
        createdAtIso: new Date().toISOString(),
        eventType: 'EXTRACTION_FAILED',
        messageId: message.messageId,
        senderPhoneMasked: maskedPhone,
        actorEmail: staffMember.email,
        summary: `Falha na interpretação de texto via IA: ${failureReason}`,
      });
      this.logger.warn('whatsapp_extraction_failed', {
        messageId: message.messageId,
        reason: failureReason,
      });
      return this.persistFailedRequest({
        message,
        staffMember,
        maskedPhone,
        nowIso,
        failureReason,
        transcriptionText,
        transcriptionProviderName,
        extractionModel: 'unavailable',
      });
    }

    const validatedExtraction = validateExtractedStockRequest(
      extraction.payload,
      activeCatalog
    );

    // 5. Consulta de informação: NUNCA cria proposta de movimentação de estoque.
    if (validatedExtraction.intent === 'CONSULTA') {
      await this.repository.appendAudit({
        id: `waud_${crypto.randomUUID()}`,
        createdAtIso: new Date().toISOString(),
        eventType: 'CONSULTATION_RECEIVED',
        messageId: message.messageId,
        senderPhoneMasked: maskedPhone,
        actorEmail: staffMember.email,
        summary: 'Consulta recebida pelo WhatsApp; nenhuma proposta de estoque foi criada.',
      });
      this.logger.info('whatsapp_consultation_received', {
        messageId: message.messageId,
        channel: message.channel,
      });

      if (this.replyOnReceive && this.sendReply && message.senderPhone) {
        try {
          const productRef =
            validatedExtraction.matchedProduct?.name ??
            (validatedExtraction.productQuery || '');
          const replyText = productRef
            ? `Recebi sua consulta sobre "${productRef}". Um administrador da Agro Real confirmará saldo e preço pelo sistema. Nenhum estoque foi alterado.`
            : 'Recebi sua consulta. Um administrador da Agro Real responderá pelo sistema. Nenhum estoque foi alterado.';
          await this.sendReply(
            normalizePhoneDigits(message.senderPhone),
            replyText.slice(0, 300),
            message.wahaChatId
          );
        } catch {
          // Resposta é best-effort; a consulta já foi registrada na auditoria.
        }
      }

      return {
        outcome: 'IGNORED',
        httpStatus: 200,
        messageId: message.messageId,
        reason: 'Consulta recebida; nenhuma proposta de estoque criada.',
      };
    }

    // 5b. Mesclar a mensagem na proposta que aguardava esclarecimento.
    if (clarificationTarget) {
      const hasUsableData =
        validatedExtraction.matchedProduct !== null ||
        validatedExtraction.quantity !== null ||
        (validatedExtraction.validatedItems?.length ?? 0) > 0;
      const nextStatus: StockRequestStatus = hasUsableData
        ? 'PENDENTE_APROVACAO'
        : 'NEEDS_CLARIFICATION';
      const updatedAtIso = new Date().toISOString();

      const updated = await this.repository.updateRequestFromClarification(
        clarificationTarget.id,
        {
          transcription: extractionSourceText,
          extractedData: validatedExtraction,
          operation: validatedExtraction.operation,
          status: nextStatus,
          ambiguities: validatedExtraction.ambiguities,
          clarificationMessageId: message.messageId,
          updatedAtIso,
        }
      );

      if (updated) {
        await this.repository.appendAudit({
          id: `waud_${crypto.randomUUID()}`,
          createdAtIso: updatedAtIso,
          eventType: 'CLARIFICATION_APPLIED',
          requestId: updated.id,
          messageId: message.messageId,
          senderPhoneMasked: maskedPhone,
          actorEmail: staffMember.email,
          summary: `Esclarecimento do vendedor mesclado à proposta ${updated.id} (novo status ${nextStatus}).`,
        });

        if ((this.replyOnReceive || nextStatus === 'NEEDS_CLARIFICATION') && this.sendReply) {
          try {
            await this.sendReply(
              senderDigits,
              this.buildReceiveReplyText(validatedExtraction),
              message.wahaChatId,
              nextStatus === 'NEEDS_CLARIFICATION' ? 'clarification' : undefined
            );
          } catch {
            // Resposta best-effort; a proposta já foi atualizada.
          }
        }

        return {
          outcome: 'CREATED',
          httpStatus: 200,
          messageId: message.messageId,
          request: updated,
        };
      }
      // Se a proposta deixou de aguardar esclarecimento durante o processamento,
      // segue o fluxo normal criando uma nova solicitação abaixo.
    }

    // 5c. Movimentação com vários produtos: uma proposta por item, para que cada
    // produto seja aprovado individualmente (o fluxo de aprovação é por produto).
    const movementItems = validatedExtraction.validatedItems ?? [];
    if (validatedExtraction.intent !== 'PEDIDO' && movementItems.length > 1) {
      let firstResult: IntakeExecutionResult | null = null;
      for (const [index, item] of movementItems.entries()) {
        const result = await this.persistPendingRequest({
          message: { ...message, messageId: `${message.messageId}#${index + 1}` },
          staffMember,
          maskedPhone,
          nowIso,
          transcriptionText,
          transcriptionProviderName,
          extractionModel,
          validatedExtraction: this.buildItemExtraction(validatedExtraction, item),
          sendReply: index === movementItems.length - 1,
        });
        firstResult ??= result;
      }
      return firstResult!;
    }

    // 6. Persistir proposta pendente (estoque somente é alterado após aprovação administrativa)
    return this.persistPendingRequest({
      message,
      staffMember,
      maskedPhone,
      nowIso,
      transcriptionText,
      transcriptionProviderName,
      extractionModel,
      validatedExtraction,
    });
  }

  /** Converte a extração multi-item em uma extração de item único para aprovação. */
  private buildItemExtraction(
    base: ValidatedStockExtraction,
    item: ValidatedStockItem
  ): ValidatedStockExtraction {
    const ready =
      item.matchedProduct !== null &&
      item.quantity !== null &&
      item.ambiguities.length === 0;
    const genericAmbiguities = base.ambiguities.filter(
      (warning) => !warning.startsWith('Item ')
    );
    return {
      ...base,
      matchedProduct: item.matchedProduct,
      candidateProducts: item.candidateProducts,
      quantity: item.quantity,
      unit: item.unit,
      unitPriceCents: item.unitPriceCents ?? base.unitPriceCents ?? null,
      ambiguities: Array.from(
        new Set([...genericAmbiguities, ...item.ambiguities])
      ),
      validationStatus: ready ? 'READY_FOR_REVIEW' : 'NEEDS_DISAMBIGUATION',
      validatedItems: [item],
    };
  }

  private formatFailureReason(err: unknown, stage: string): string {
    if (err instanceof Error) {
      if (err.name === 'TranscriptionUpstreamError' || err.name === 'ExtractionUpstreamError') {
        return `${stage} indisponível: ${err.message}`;
      }
      return `${stage} falhou: ${err.message}`;
    }
    return `${stage} falhou com erro desconhecido.`;
  }

  private buildReceiveReplyText(validatedExtraction: ValidatedStockExtraction): string {
    if (validatedExtraction.intent === 'PEDIDO') {
      const itemCount = validatedExtraction.validatedItems?.length ?? 0;
      const needsAttention =
        validatedExtraction.validationStatus === 'NEEDS_DISAMBIGUATION' ||
        validatedExtraction.ambiguities.length > 0;
      if (needsAttention) {
        return 'Recebi seu pedido, mas alguns dados precisam ser esclarecidos (produto ou quantidade). Um administrador fará a conferência. O estoque não é alterado no registro do pedido.';
      }
      return `Recebi seu pedido${itemCount > 0 ? ` com ${itemCount} item(ns)` : ''}. Ele foi registrado para aprovação do administrador. O estoque não é alterado no registro do pedido.`.slice(0, 300);
    }

    const operationLabels: Record<string, string> = {
      ENTRADA: 'entrada no estoque',
      SAIDA: 'saída de estoque',
      VENDA: 'venda',
      DEVOLUCAO: 'devolução',
      TRANSFERENCIA: 'transferência entre depósitos',
      AJUSTE: 'ajuste de inventário',
      NECESSIDADE_COMPRA: 'necessidade de compra',
      INDEFINIDA: 'movimentação de estoque',
    };
    const op =
      operationLabels[validatedExtraction.operation] ?? 'movimentação de estoque';
    const product =
      validatedExtraction.matchedProduct?.name ??
      validatedExtraction.productQuery ??
      'o produto informado';
    const qty =
      validatedExtraction.quantity !== null && validatedExtraction.unit
        ? ` ${validatedExtraction.quantity} ${validatedExtraction.unit}`
        : '';
    const needsAttention =
      validatedExtraction.validationStatus === 'NEEDS_DISAMBIGUATION' ||
      validatedExtraction.ambiguities.length > 0;
    if (needsAttention) {
      return 'Recebi sua solicitação, mas alguns dados precisam ser esclarecidos antes da aprovação. Por favor, confirme a operação, o produto e a quantidade. Nenhum estoque será alterado antes da aprovação administrativa.';
    }
    return `Recebi sua solicitação de ${op}${qty} de ${product}. Ela foi encaminhada para aprovação do administrador.`.slice(
      0,
      300
    );
  }

  private async persistFailedRequest(params: {
    message: NormalizedWebhookTextMessage | NormalizedWebhookAudioMessage;
    staffMember: AuthorizedStaffRef;
    maskedPhone: string;
    nowIso: string;
    failureReason: string;
    transcriptionText: string;
    transcriptionProviderName: string;
    extractionModel: string;
  }): Promise<IntakeExecutionResult> {
    const { message, staffMember, maskedPhone, nowIso, failureReason } = params;
    const failedRequest: PendingStockRequest = {
      id: `req_${crypto.randomUUID()}`,
      messageId: message.messageId,
      provider: message.provider,
      status: 'FAILED',
      validationStatus: 'NEEDS_DISAMBIGUATION',
      operation: 'INDEFINIDA',
      senderPhone: normalizePhoneDigits(message.senderPhone),
      senderPhoneE164: message.senderPhone || undefined,
      wahaChatId: message.wahaChatId,
      sessionName: message.sessionName,
      channel: message.channel,
      senderStaffId: staffMember.id,
      senderName: staffMember.name,
      senderEmail: staffMember.email,
      senderRole: staffMember.role,
      receivedAtIso: message.receivedAtIso,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
      transcription: params.transcriptionText,
      transcriptionProvider: params.transcriptionProviderName,
      extractionModel: params.extractionModel,
      extractedData: {
        operation: 'INDEFINIDA',
        intent: 'INDEFINIDA',
        validatedItems: [],
        productQuery: '',
        matchedProduct: null,
        candidateProducts: [],
        customerQuery: undefined,
        matchedClient: null,
        candidateClients: [],
        quantity: null,
        unit: null,
        unitPriceCents: null,
        notes: '',
        ambiguities: [failureReason],
        validationStatus: 'NEEDS_DISAMBIGUATION',
        aiConfidence: 0,
      },
      ambiguities: [failureReason],
      failureReason,
      reviewNotes: '',
      syncedToFirestore: false,
      directStockMutationAttempted: false,
    };

    const persisted = await this.repository.createPendingRequestAtomic(failedRequest);
    const record = persisted.created ? persisted.record : failedRequest;

    if (persisted.created) {
      await this.repository.appendAudit({
        id: `waud_${crypto.randomUUID()}`,
        createdAtIso: nowIso,
        eventType: 'STOCK_REQUEST_CREATED',
        messageId: message.messageId,
        senderPhoneMasked: maskedPhone,
        actorEmail: staffMember.email,
        summary: `Solicitação ${record.id} criada com falha de processamento: ${failureReason}.`,
      });
    }

    this.logger.info('whatsapp_stock_request_failed', {
      requestId: record.id,
      messageId: message.messageId,
      reason: failureReason,
    });

    return {
      outcome: 'CREATED',
      httpStatus: 202,
      messageId: message.messageId,
      request: record,
    };
  }

  private async persistPendingRequest(params: {
    message: NormalizedWebhookTextMessage | NormalizedWebhookAudioMessage;
    staffMember: AuthorizedStaffRef;
    maskedPhone: string;
    nowIso: string;
    transcriptionText: string;
    transcriptionProviderName: string;
    extractionModel: string;
    validatedExtraction: ValidatedStockExtraction;
    /** false quando a mensagem gerou várias propostas e a resposta deve sair uma única vez. */
    sendReply?: boolean;
  }): Promise<IntakeExecutionResult> {
    const { message, staffMember, maskedPhone, nowIso, validatedExtraction } = params;
    const shouldSendReply = params.sendReply ?? true;

    const hasUsableData =
      validatedExtraction.matchedProduct !== null ||
      validatedExtraction.quantity !== null ||
      (validatedExtraction.validatedItems?.length ?? 0) > 0;
    const initialStatus: StockRequestStatus =
      validatedExtraction.intent === 'INDEFINIDA' && !hasUsableData
        ? 'NEEDS_CLARIFICATION'
        : 'PENDENTE_APROVACAO';

    const pendingRequest: PendingStockRequest = {
      id: `req_${crypto.randomUUID()}`,
      messageId: message.messageId,
      provider: message.provider,
      status: initialStatus,
      validationStatus: validatedExtraction.validationStatus,
      operation: validatedExtraction.operation,
      intent: validatedExtraction.intent,
      senderPhone: normalizePhoneDigits(message.senderPhone),
      senderPhoneE164: message.senderPhone || undefined,
      wahaChatId: message.wahaChatId,
      sessionName: message.sessionName,
      channel: message.channel,
      senderStaffId: staffMember.id,
      senderName: staffMember.name,
      senderEmail: staffMember.email,
      senderRole: staffMember.role,
      receivedAtIso: message.receivedAtIso,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
      transcription: params.transcriptionText,
      transcriptionProvider: params.transcriptionProviderName,
      extractionModel: params.extractionModel,
      extractedData: validatedExtraction,
      ambiguities: validatedExtraction.ambiguities,
      reviewNotes: '',
      syncedToFirestore: false,
      directStockMutationAttempted: false,
    };

    // 5. Persistir atomicamente com guarda de idempotência por messageId
    const persisted = await this.repository.createPendingRequestAtomic(pendingRequest);
    if (!persisted.created) {
      return {
        outcome: 'DUPLICATE_IGNORED',
        httpStatus: 200,
        messageId: message.messageId,
        request: persisted.record,
      };
    }

    const record = persisted.record;

    await this.repository.appendAudit({
      id: `waud_${crypto.randomUUID()}`,
      createdAtIso: nowIso,
      eventType: 'STOCK_REQUEST_CREATED',
      messageId: message.messageId,
      senderPhoneMasked: maskedPhone,
      actorEmail: staffMember.email,
      summary: `Solicitação ${record.id} criada (intenção ${validatedExtraction.intent ?? 'MOVIMENTACAO_ESTOQUE'}, operação ${validatedExtraction.operation}, validação ${validatedExtraction.validationStatus}, status ${initialStatus}).`,
    });

    this.logger.info('whatsapp_stock_request_created', {
      requestId: record.id,
      messageId: message.messageId,
      validationStatus: validatedExtraction.validationStatus,
      operation: validatedExtraction.operation,
      channel: message.channel,
    });

    // 6. Resposta curta ao vendedor (best-effort; falha no envio não desfaz a proposta)
    const needsClarification =
      validatedExtraction.validationStatus === 'NEEDS_DISAMBIGUATION' ||
      validatedExtraction.ambiguities.length > 0;
    if (shouldSendReply && (this.replyOnReceive || needsClarification) && this.sendReply) {
      try {
        const sent = await this.sendReply(
          normalizePhoneDigits(message.senderPhone),
          this.buildReceiveReplyText(validatedExtraction),
          message.wahaChatId,
          needsClarification ? 'clarification' : undefined
        );
        await this.repository.appendAudit({
          id: `waud_${crypto.randomUUID()}`,
          createdAtIso: new Date().toISOString(),
          eventType: sent ? 'WHATSAPP_REPLY_SENT' : 'WHATSAPP_REPLY_FAILED',
          messageId: message.messageId,
          senderPhoneMasked: maskedPhone,
          actorEmail: staffMember.email,
          summary: sent
            ? 'Confirmação de recebimento enviada ao vendedor por WhatsApp.'
            : 'Falha ao enviar confirmação de recebimento ao vendedor.',
        });
      } catch (err) {
        this.logger.warn('whatsapp_reply_send_failed', {
          messageId: message.messageId,
          reason: err instanceof Error ? err.message : String(err),
        });
      }
    }

    return {
      outcome: 'CREATED',
      httpStatus: 202,
      messageId: message.messageId,
      request: record,
    };
  }
}
