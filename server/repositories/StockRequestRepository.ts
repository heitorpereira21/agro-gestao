import {
  ApprovedStockValueSnapshot,
  AuthorizedStaffRef,
  CatalogProductRef,
  MessageChannelKind,
  PendingStockRequest,
  ServerAuditEntry,
  StockRequestStatus,
  UnknownSenderRecord,
} from '../types/whatsappAudio';

export interface CreatePendingRequestResult {
  created: boolean;
  record: PendingStockRequest;
}

export class RequestNotFoundError extends Error {
  public readonly statusCode = 404;
  constructor(message = 'Solicitação de estoque não encontrada.') {
    super(message);
    this.name = 'RequestNotFoundError';
  }
}

export class DuplicateReviewError extends Error {
  public readonly statusCode = 409;
  constructor(message = 'Esta solicitação já foi revisada ou está em processamento.') {
    super(message);
    this.name = 'DuplicateReviewError';
  }
}

export interface ReviewFinalizePatch {
  status: 'APROVADA' | 'REJEITADA';
  reviewedByUid: string;
  reviewedByEmail: string;
  reviewedByName: string;
  reviewedAtIso: string;
  reviewNotes: string;
  approvedValues?: ApprovedStockValueSnapshot;
  linkedMovementId?: string;
  linkedOrderId?: string;
  linkedOrderNumber?: string;
  linkedAuditId?: string;
  syncedToFirestore?: boolean;
}

export interface StockRequestRepository {
  findStaffByPhone(normalizedDigits: string): Promise<AuthorizedStaffRef | null>;
  findStaffByEmail(email: string): Promise<AuthorizedStaffRef | null>;
  findProductById(productId: string): Promise<CatalogProductRef | null>;
  listActiveCatalog(): Promise<CatalogProductRef[]>;
  replaceReferenceData(input: {
    staff: AuthorizedStaffRef[];
    products: CatalogProductRef[];
  }): Promise<void>;
  findRequestById(id: string): Promise<PendingStockRequest | null>;
  findRequestByMessageId(messageId: string): Promise<PendingStockRequest | null>;
  /**
   * Localiza a proposta mais recente em NEEDS_CLARIFICATION do mesmo remetente,
   * dentro da janela de conversa, para correlacionar a nova mensagem.
   */
  findOpenClarificationBySender(
    normalizedDigits: string,
    withinMs: number
  ): Promise<PendingStockRequest | null>;
  /**
   * Mescla uma nova mensagem em uma proposta existente que aguardava esclarecimento.
   * Retorna null se a proposta não existir mais ou não estiver em NEEDS_CLARIFICATION.
   */
  updateRequestFromClarification(
    id: string,
    patch: {
      transcription: string;
      extractedData: PendingStockRequest['extractedData'];
      operation: PendingStockRequest['operation'];
      status: StockRequestStatus;
      ambiguities: string[];
      clarificationMessageId: string;
      updatedAtIso: string;
    }
  ): Promise<PendingStockRequest | null>;
  createPendingRequestAtomic(
    request: PendingStockRequest
  ): Promise<CreatePendingRequestResult>;
  listRequests(status?: StockRequestStatus): Promise<PendingStockRequest[]>;
  updateRequestReview(
    id: string,
    patch: {
      status: 'APROVADA' | 'REJEITADA';
      reviewedByEmail: string;
      reviewNotes: string;
      linkedMovementId?: string;
    }
  ): Promise<PendingStockRequest | null>;
  /**
   * Acquires an exclusive lock for a single pending request ID, executes the review
   * workflow, and only persists the final decision if the handler succeeds.
   */
  withRequestReviewLock<T>(
    id: string,
    handler: (
      current: PendingStockRequest
    ) => Promise<{ patch?: ReviewFinalizePatch; result: T }>
  ): Promise<T>;
  appendAudit(entry: ServerAuditEntry): Promise<void>;
  listAudits(limit?: number): Promise<ServerAuditEntry[]>;
  /**
   * Registra remetentes não cadastrados em uma fila de análise (sem criar proposta
   * nem tocar no estoque). Idempotente por messageId; incrementa ocorrências em
   * replays de webhook.
   */
  recordUnknownSender(input: {
    messageId: string;
    provider?: string;
    sessionName?: string;
    senderPhoneE164?: string;
    wahaChatId?: string;
    channel: MessageChannelKind;
    previewText: string;
  }): Promise<UnknownSenderRecord>;
  listUnknownSenders(): Promise<UnknownSenderRecord[]>;
}
