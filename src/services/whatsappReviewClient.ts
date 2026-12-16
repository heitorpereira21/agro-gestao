import { OperationalClassification, UserRole } from '../domain/types';
import { apiUrl } from '../lib/apiBase';

export type WhatsAppOperationType =
  | 'ENTRADA'
  | 'SAIDA'
  | 'VENDA'
  | 'DEVOLUCAO'
  | 'TRANSFERENCIA'
  | 'AJUSTE'
  | 'NECESSIDADE_COMPRA'
  | 'INDEFINIDA';

export type WhatsAppRequestStatus =
  | 'RECEIVED'
  | 'PROCESSING'
  | 'PENDENTE_APROVACAO'
  | 'NEEDS_CLARIFICATION'
  | 'APROVADA'
  | 'REJEITADA'
  | 'FAILED';

export type WhatsAppProposalIntent =
  | 'PEDIDO'
  | 'MOVIMENTACAO_ESTOQUE'
  | 'CONSULTA'
  | 'INDEFINIDA';

export type WhatsAppValidationStatus =
  | 'READY_FOR_REVIEW'
  | 'NEEDS_DISAMBIGUATION';

export interface WhatsAppApprovedValuesSnapshot {
  operation: Exclude<WhatsAppOperationType, 'INDEFINIDA'>;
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
  orderId?: string;
  orderNumber?: string;
  itemCount?: number;
  totalCents?: number;
}

export interface WhatsAppValidatedItem {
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
}

export interface WhatsAppStockRequestRecord {
  id: string;
  messageId: string;
  provider: string;
  channel?: 'AUDIO' | 'TEXT';
  status: WhatsAppRequestStatus;
  validationStatus: WhatsAppValidationStatus;
  operation: WhatsAppOperationType;
  intent?: WhatsAppProposalIntent;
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
  transcription: string;
  transcriptionProvider: string;
  extractionModel: string;
  extractedData: {
    operation: WhatsAppOperationType;
    intent?: WhatsAppProposalIntent;
    validatedItems?: WhatsAppValidatedItem[];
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
    customerQuery?: string | null;
    unitPriceCents?: number | null;
    notes: string;
    ambiguities: string[];
    validationStatus: WhatsAppValidationStatus;
    aiConfidence: number;
  };
  ambiguities: string[];
  reviewNotes: string;
  reviewedByUid?: string;
  reviewedByEmail?: string;
  reviewedByName?: string;
  reviewedAtIso?: string;
  approvedValues?: WhatsAppApprovedValuesSnapshot;
  linkedMovementId?: string;
  linkedOrderId?: string;
  linkedOrderNumber?: string;
  linkedAuditId?: string;
  syncedToFirestore: boolean;
  directStockMutationAttempted: false;
}

export interface WhatsAppServerAuditEntry {
  id: string;
  createdAtIso: string;
  eventType: string;
  messageId?: string;
  requestId?: string;
  senderPhoneMasked?: string;
  actorEmail?: string;
  summary: string;
}

export interface WhatsAppDiagnosticsSnapshot {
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

export async function fetchWhatsAppDiagnostics(
  idToken: string
): Promise<WhatsAppDiagnosticsSnapshot> {
  const res = await fetch(apiUrl('/api/whatsapp/diagnostics'), {
    method: 'GET',
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!res.ok) {
    throw await parseErrorResponse(res, 'Não foi possível carregar o diagnóstico do WhatsApp');
  }
  return (await res.json()) as WhatsAppDiagnosticsSnapshot;
}

export interface ReferenceSyncPayload {
  staff: Array<{
    id: string;
    staffCode: string;
    name: string;
    email: string;
    phone: string;
    whatsappPhoneE164?: string;
    whatsappEnabled?: boolean;
    role: UserRole;
    active: boolean;
  }>;
  products: Array<{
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
  }>;
}

export interface ReviewDecisionPayload {
  decision: 'APROVADA' | 'REJEITADA';
  reviewNotes: string;
  correction?: {
    productId?: string;
    operation?: WhatsAppOperationType;
    quantity?: number;
    adjustmentTargetPhysical?: number;
    warehouseOrigin?: string;
    warehouseDestination?: string;
    referenceDoc?: string;
    clientId?: string;
    items?: Array<{ productId: string; quantity: number }>;
  };
}

export interface ReviewDecisionResponse {
  request: WhatsAppStockRequestRecord;
  movementId?: string;
  orderId?: string;
  orderNumber?: string;
  auditId: string;
  stockMutated: boolean;
  resultingStock?: {
    physicalStock: number;
    availableStock: number;
    reservedStock: number;
  };
}

async function parseErrorResponse(res: Response, fallback: string): Promise<Error> {
  try {
    const data = (await res.json()) as { error?: string };
    if (data?.error && typeof data.error === 'string') {
      return new Error(data.error);
    }
  } catch {
    // Non-JSON upstream error
  }
  return new Error(`${fallback} (HTTP ${res.status})`);
}

export async function fetchWhatsAppRequests(
  idToken: string,
  status?: WhatsAppRequestStatus
): Promise<WhatsAppStockRequestRecord[]> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : '';
  const res = await fetch(apiUrl(`/api/whatsapp/stock-requests${qs}`), {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });
  if (!res.ok) {
    throw await parseErrorResponse(
      res,
      'Não foi possível carregar as solicitações de áudio do WhatsApp'
    );
  }
  const body = (await res.json()) as { requests?: WhatsAppStockRequestRecord[] };
  return Array.isArray(body.requests) ? body.requests : [];
}

export async function fetchWhatsAppAudits(
  idToken: string,
  limit = 100
): Promise<WhatsAppServerAuditEntry[]> {
  const res = await fetch(apiUrl(`/api/whatsapp/audits?limit=${encodeURIComponent(String(limit))}`), {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });
  if (!res.ok) {
    throw await parseErrorResponse(res, 'Não foi possível carregar os registros de auditoria');
  }
  const body = (await res.json()) as { audits?: WhatsAppServerAuditEntry[] };
  return Array.isArray(body.audits) ? body.audits : [];
}

export async function syncWhatsAppReferenceData(
  idToken: string,
  payload: ReferenceSyncPayload
): Promise<{ ok: boolean; staffCount: number; productCount: number }> {
  const res = await fetch(apiUrl('/api/whatsapp/reference-sync'), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw await parseErrorResponse(
      res,
      'Não foi possível sincronizar catálogo e equipe com o servidor de áudios'
    );
  }
  return (await res.json()) as { ok: boolean; staffCount: number; productCount: number };
}

export async function submitWhatsAppReviewDecision(
  idToken: string,
  requestId: string,
  payload: ReviewDecisionPayload
): Promise<ReviewDecisionResponse> {
  const res = await fetch(
    apiUrl(`/api/whatsapp/stock-requests/${encodeURIComponent(requestId)}/review`),
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res, 'Falha ao processar decisão administrativa');
  }
  return (await res.json()) as ReviewDecisionResponse;
}
