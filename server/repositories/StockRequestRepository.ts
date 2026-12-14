import {
  ApprovedStockValueSnapshot,
  AuthorizedStaffRef,
  CatalogProductRef,
  PendingStockRequest,
  ServerAuditEntry,
  StockRequestStatus,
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
}
