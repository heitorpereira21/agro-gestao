import { OperationalClassification, UserRole } from '../../src/domain/types';

export type StockRequestOperation =
  | 'ENTRADA'
  | 'SAIDA'
  | 'VENDA'
  | 'DEVOLUCAO'
  | 'TRANSFERENCIA'
  | 'AJUSTE'
  | 'NECESSIDADE_COMPRA'
  | 'INDEFINIDA';

export type StockRequestStatus =
  | 'RECEIVED'
  | 'PROCESSING'
  | 'PENDENTE_APROVACAO'
  | 'NEEDS_CLARIFICATION'
  | 'APROVADA'
  | 'REJEITADA'
  | 'FAILED';

export type ValidationStatus = 'READY_FOR_REVIEW' | 'NEEDS_DISAMBIGUATION';

export type MessageChannelKind = 'AUDIO' | 'TEXT';

export interface NormalizedWebhookAudioMessage {
  channel?: 'AUDIO';
  provider: string;
  sessionName?: string;
  messageId: string;
  // Empty while an incoming WAHA LID is waiting for provider-side phone resolution.
  senderPhone: string;
  wahaChatId?: string;
  senderDisplayName?: string;
  receivedAtIso: string;
  audio: {
    mediaUrl?: string;
    base64Data?: string;
    mimeType: string;
    fileSizeBytes?: number;
    durationSeconds?: number;
    sha256?: string;
  };
  rawEventType: string;
}

export interface NormalizedWebhookTextMessage {
  channel: 'TEXT';
  provider: string;
  sessionName?: string;
  messageId: string;
  // Empty while an incoming WAHA LID is waiting for provider-side phone resolution.
  senderPhone: string;
  wahaChatId?: string;
  senderDisplayName?: string;
  receivedAtIso: string;
  text: string;
  rawEventType: string;
}

export type ParsedWebhookResult =
  | {
      kind: 'AUDIO_MESSAGE';
      message: NormalizedWebhookAudioMessage;
    }
  | {
      kind: 'TEXT_MESSAGE';
      message: NormalizedWebhookTextMessage;
    }
  | {
      kind: 'SESSION_STATUS';
      sessionName: string;
      status: string;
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
  whatsappPhoneE164?: string;
  whatsappEnabled?: boolean;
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
  salePriceCents?: number;
  operationalClassification: OperationalClassification;
  availableStock: number;
  physicalStock: number;
  active: boolean;
}

export interface CatalogClientRef {
  id: string;
  code: string;
  name: string;
  tradeName?: string;
  city?: string;
  state?: string;
  sellerStaffId?: string;
  sellerEmail?: string;
  allowedPaymentTerms?: string[];
  active: boolean;
}

/**
 * Intenção de alto nível da mensagem do vendedor.
 * Distingue um PEDIDO comercial de uma movimentação direta de estoque,
 * de uma consulta de informação, ou de mensagem não compreendida.
 */
export type ProposalIntent =
  | 'PEDIDO'
  | 'MOVIMENTACAO_ESTOQUE'
  | 'CONSULTA'
  | 'INDEFINIDA';

export interface ExtractedItemRef {
  productQuery: string;
  matchedProductId: string | null;
  matchedProductCode: string | null;
  quantity: number | null;
  unit: string | null;
  notes?: string | null;
}

export interface ValidatedStockItem {
  productQuery: string;
  matchedProduct: {
    id: string;
    internalCode: string;
    name: string;
    unit: string;
    salePriceCents?: number;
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
  unitPriceCents?: number | null;
  notes: string;
  ambiguities: string[];
}

export interface ExtractedStockPayload {
  operation: StockRequestOperation;
  intent?: ProposalIntent;
  productQuery: string;
  matchedProductId: string | null;
  matchedProductCode: string | null;
  quantity: number | null;
  unit: string | null;
  customerQuery?: string | null;
  matchedClientId?: string | null;
  unitPrice?: number | null;
  items?: ExtractedItemRef[];
  notes: string;
  ambiguities: string[];
  missingInformation?: string[];
  needsClarification?: boolean;
  confidence: number;
}

export interface ValidatedStockExtraction {
  operation: StockRequestOperation;
  intent?: ProposalIntent;
  validatedItems?: ValidatedStockItem[];
  productQuery: string;
  matchedProduct: {
    id: string;
    internalCode: string;
    name: string;
    unit: string;
    salePriceCents?: number;
    operationalClassification: OperationalClassification;
  } | null;
  candidateProducts: Array<{
    id: string;
    internalCode: string;
    name: string;
    unit: string;
  }>;
  customerQuery?: string | null;
  matchedClient?: {
    id: string;
    code: string;
    name: string;
    city?: string;
    state?: string;
  } | null;
  candidateClients?: Array<{
    id: string;
    code: string;
    name: string;
    city?: string;
    state?: string;
  }>;
  quantity: number | null;
  unit: string | null;
  unitPriceCents?: number | null;
  notes: string;
  ambiguities: string[];
  missingInformation?: string[];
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
  unitPriceCents?: number;
  clientId?: string;
  clientName?: string;
  adjustmentTargetPhysical?: number;
  warehouseOrigin: string;
  warehouseDestination: string;
  referenceDoc: string;
  stockMutated: boolean;
  orderId?: string;
  orderNumber?: string;
  itemCount?: number;
  totalCents?: number;
}

export interface PendingStockRequest {
  id: string;
  correlationId?: string;
  messageId: string;
  provider: string;
  sessionName?: string;
  channel?: MessageChannelKind;
  status: StockRequestStatus;
  validationStatus: ValidationStatus;
  operation: StockRequestOperation;
  intent?: ProposalIntent;
  senderPhone: string;
  senderPhoneE164?: string;
  wahaChatId?: string;
  senderStaffId: string;
  senderName: string;
  senderEmail: string;
  senderRole: UserRole;
  receivedAtIso: string;
  createdAtIso: string;
  updatedAtIso: string;
  originalText?: string;
  transcription: string;
  transcriptionProvider: string;
  extractionModel: string;
  extractedData: ValidatedStockExtraction;
  ambiguities: string[];
  failureReason?: string;
  reviewNotes: string;
  reviewedByUid?: string;
  reviewedByEmail?: string;
  reviewedByName?: string;
  reviewedAtIso?: string;
  approvedValues?: ApprovedStockValueSnapshot;
  linkedMovementId?: string;
  linkedOrderId?: string;
  linkedOrderNumber?: string;
  linkedAuditId?: string;
  /** IDs das mensagens que chegaram como esclarecimento desta mesma proposta. */
  clarificationMessageIds?: string[];
  syncedToFirestore: boolean;
  directStockMutationAttempted: false;
}

export interface UnknownSenderRecord {
  id: string;
  messageId: string;
  provider: string;
  sessionName?: string;
  senderPhoneE164?: string;
  senderPhoneMasked?: string;
  wahaChatId?: string;
  channel: MessageChannelKind;
  previewText: string;
  receivedAtIso: string;
  occurrences: number;
}

export interface ServerAuditEntry {
  id: string;
  correlationId?: string;
  createdAtIso: string;
  eventType:
    | 'WEBHOOK_AUTH_REJECTED'
    | 'SENDER_UNAUTHORIZED'
    | 'DUPLICATE_MESSAGE_IGNORED'
    | 'AUDIO_VALIDATION_FAILED'
    | 'TRANSCRIPTION_FAILED'
    | 'EXTRACTION_FAILED'
    | 'PROCESSING_RECOVERED'
    | 'STOCK_REQUEST_CREATED'
    | 'STOCK_REQUEST_REVIEWED'
    | 'STOCK_REQUEST_APPROVED'
    | 'STOCK_REQUEST_REJECTED'
    | 'STOCK_REQUEST_APPROVAL_FAILED'
    | 'WHATSAPP_REPLY_SENT'
    | 'WHATSAPP_REPLY_FAILED'
    | 'CONSULTATION_RECEIVED'
    | 'CLARIFICATION_APPLIED'
    | 'ADMIN_PERMISSION_DENIED'
    | 'REFERENCE_SYNCED';
  messageId?: string;
  requestId?: string;
  senderPhoneMasked?: string;
  actorEmail?: string;
  summary: string;
}

export type WhatsAppReplyPurpose = 'clarification';

export interface WhatsAppReplySender {
  (
    toPhoneE164: string,
    text: string,
    wahaChatId?: string,
    purpose?: WhatsAppReplyPurpose
  ): Promise<boolean>;
}

export interface IntakeExecutionResult {
  outcome: 'CREATED' | 'DUPLICATE_IGNORED' | 'IGNORED';
  httpStatus: number;
  correlationId?: string;
  messageId?: string;
  request?: PendingStockRequest;
  reason?: string;
}

export interface WahaDiagnosticsSnapshot {
  checkedAtIso: string;
  provider: string;
  apiConfigured: boolean;
  apiAvailable: boolean;
  sessionName: string;
  sessionStatus: string;
  connectedPhoneMasked?: string;
  webhookConfigured: boolean;
  webhookPublicUrl: string;
  webhookSecretConfigured: boolean;
  lastEventReceivedAtIso: string | null;
  lastEventType: string | null;
  lastSessionStatusAtIso: string | null;
  lastFailureAtIso: string | null;
  lastFailureReason: string | null;
  metrics: {
    totalReceived: number;
    pending: number;
    needsClarification: number;
    approved: number;
    rejected: number;
    failed: number;
    processing: number;
    unknownSenders: number;
    /** Atividade por vendedor identificado (A-6 do dashboard). */
    bySeller?: Array<{
      sellerName: string;
      pending: number;
      approved: number;
      rejected: number;
      failed: number;
    }>;
  };
  errorMessage?: string;
}
