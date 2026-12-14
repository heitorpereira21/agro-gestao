import { OperationalClassification, UserRole } from '../../src/domain/types';

export type StockRequestOperation =
  | 'ENTRADA'
  | 'SAIDA'
  | 'TRANSFERENCIA'
  | 'AJUSTE'
  | 'NECESSIDADE_COMPRA'
  | 'INDEFINIDA';

export type StockRequestStatus =
  | 'PENDENTE_APROVACAO'
  | 'APROVADA'
  | 'REJEITADA';

export type ValidationStatus = 'READY_FOR_REVIEW' | 'NEEDS_DISAMBIGUATION';

export interface NormalizedWebhookAudioMessage {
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
}

export type ParsedWebhookResult =
  | {
      kind: 'AUDIO_MESSAGE';
      message: NormalizedWebhookAudioMessage;
    }
  | {
      kind: 'IGNORED';
      reason: string;
    };

export interface AuthorizedStaffRef {
  id: string;
  staffCode: string;
  name: string;
  email: string;
  phone: string;
  role: UserRole;
  active: boolean;
}

export interface CatalogProductRef {
  id: string;
  internalCode: string;
  sku: string;
  name: string;
  category: string;
  brand: string;
  unit: string;
  operationalClassification: OperationalClassification;
  availableStock: number;
  physicalStock: number;
  active: boolean;
}

export interface ExtractedStockPayload {
  operation: StockRequestOperation;
  productQuery: string;
  matchedProductId: string | null;
  matchedProductCode: string | null;
  quantity: number | null;
  unit: string | null;
  notes: string;
  ambiguities: string[];
  confidence: number;
}

export interface ValidatedStockExtraction {
  operation: StockRequestOperation;
  productQuery: string;
  matchedProduct: {
    id: string;
    internalCode: string;
    name: string;
    unit: string;
    operationalClassification: OperationalClassification;
  } | null;
  candidateProducts: Array<{
    id: string;
    internalCode: string;
    name: string;
    unit: string;
  }>;
  quantity: number | null;
  unit: string | null;
  notes: string;
  ambiguities: string[];
  validationStatus: ValidationStatus;
  aiConfidence: number;
}

export interface ApprovedStockValueSnapshot {
  operation: Exclude<StockRequestOperation, 'INDEFINIDA'>;
  productId: string;
  productCode: string;
  productName: string;
  unit: string;
  operationalClassification: OperationalClassification;
  quantity: number;
  adjustmentTargetPhysical?: number;
  warehouseOrigin: string;
  warehouseDestination: string;
  referenceDoc: string;
  stockMutated: boolean;
}

export interface PendingStockRequest {
  id: string;
  messageId: string;
  provider: string;
  status: StockRequestStatus;
  validationStatus: ValidationStatus;
  operation: StockRequestOperation;
  senderPhone: string;
  senderStaffId: string;
  senderName: string;
  senderEmail: string;
  senderRole: UserRole;
  receivedAtIso: string;
  createdAtIso: string;
  updatedAtIso: string;
  transcription: string;
  transcriptionProvider: string;
  extractionModel: string;
  extractedData: ValidatedStockExtraction;
  ambiguities: string[];
  reviewNotes: string;
  reviewedByUid?: string;
  reviewedByEmail?: string;
  reviewedByName?: string;
  reviewedAtIso?: string;
  approvedValues?: ApprovedStockValueSnapshot;
  linkedMovementId?: string;
  linkedAuditId?: string;
  syncedToFirestore: boolean;
  directStockMutationAttempted: false;
}

export interface ServerAuditEntry {
  id: string;
  createdAtIso: string;
  eventType:
    | 'WEBHOOK_AUTH_REJECTED'
    | 'SENDER_UNAUTHORIZED'
    | 'DUPLICATE_MESSAGE_IGNORED'
    | 'AUDIO_VALIDATION_FAILED'
    | 'STOCK_REQUEST_CREATED'
    | 'STOCK_REQUEST_REVIEWED'
    | 'STOCK_REQUEST_APPROVED'
    | 'STOCK_REQUEST_REJECTED'
    | 'STOCK_REQUEST_APPROVAL_FAILED'
    | 'ADMIN_PERMISSION_DENIED'
    | 'REFERENCE_SYNCED';
  messageId?: string;
  requestId?: string;
  senderPhoneMasked?: string;
  actorEmail?: string;
  summary: string;
}

export interface IntakeExecutionResult {
  outcome: 'CREATED' | 'DUPLICATE_IGNORED' | 'IGNORED';
  httpStatus: number;
  messageId?: string;
  request?: PendingStockRequest;
  reason?: string;
}
