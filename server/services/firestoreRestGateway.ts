import crypto from 'node:crypto';
import firebaseConfig from '../../firebase-applet-config.json';
import { StockStateSnapshot } from '../../src/domain/businessRules';
import {
  AuditModule,
  OperationalClassification,
  StockMovementType,
  UserRole,
} from '../../src/domain/types';

export interface LiveFirestoreProduct {
  id: string;
  internalCode: string;
  sku: string;
  name: string;
  category: string;
  brand: string;
  unit: string;
  supplierName: string;
  salePriceCents: number;
  operationalClassification: OperationalClassification;
  stockInitialized: boolean;
  physicalStock: number;
  secondaryWarehouseStock: number;
  reservedStock: number;
  availableStock: number;
  active: boolean;
  isDemo: boolean;
  authorizedEmails: string[];
  updateTime?: string;
}

export interface LiveFirestoreClient {
  id: string;
  code: string;
  name: string;
  documentNumber: string;
  city: string;
  state: string;
  sellerStaffId: string;
  sellerEmail: string;
  authorizedEmails: string[];
  allowedPaymentTerms: string[];
  active: boolean;
}

export interface CommitOrderApprovalInput {
  idToken: string;
  requestId: string;
  messageId: string;
  actorUid: string;
  actorName: string;
  actorEmail: string;
  actorRole: UserRole;
  /** Vendedor responsável pela solicitação original (não é o administrador aprovador). */
  sellerStaffId: string;
  sellerName: string;
  sellerEmail: string;
  client: LiveFirestoreClient;
  items: Array<{
    product: LiveFirestoreProduct;
    quantity: number;
    unitPriceCents: number;
  }>;
  orderNumber: string;
  paymentTerms: string;
  notes: string;
  justification: string;
}

export interface CommitStockApprovalInput {
  idToken: string;
  requestId: string;
  messageId: string;
  actorUid: string;
  actorName: string;
  actorEmail: string;
  actorRole: UserRole;
  product: LiveFirestoreProduct;
  movementType: StockMovementType;
  nextStock: StockStateSnapshot;
  deltaQuantity: number;
  warehouseOrigin: string;
  warehouseDestination: string;
  referenceDoc: string;
  justification: string;
  auditSummary: string;
  auditChangeDetails: string;
}

export interface CommitDecisionAuditInput {
  idToken: string;
  requestId: string;
  action: string;
  actorUid: string;
  actorName: string;
  actorEmail: string;
  actorRole: UserRole;
  entityType: string;
  entityId: string;
  summary: string;
  changeDetails: string;
}

export interface StockExecutionGateway {
  getProduct(params: {
    productId: string;
    idToken: string;
  }): Promise<LiveFirestoreProduct | null>;
  getClient(params: {
    clientId: string;
    idToken: string;
  }): Promise<LiveFirestoreClient | null>;
  commitStockApproval(
    input: CommitStockApprovalInput
  ): Promise<{ movementId: string; auditId: string }>;
  commitOrderApproval(
    input: CommitOrderApprovalInput
  ): Promise<{ orderId: string; orderNumber: string; auditId: string; totalCents: number }>;
  commitDecisionAuditOnly(
    input: CommitDecisionAuditInput
  ): Promise<{ auditId: string }>;
}

export class StockExecutionError extends Error {
  public readonly statusCode: number;
  constructor(message: string, statusCode = 502) {
    super(message);
    this.name = 'StockExecutionError';
    this.statusCode = statusCode;
  }
}

type FirestoreValue =
  | { stringValue: string }
  | { integerValue: string }
  | { booleanValue: boolean }
  | { arrayValue: { values?: FirestoreValue[] } };

function toFirestoreValue(v: string | number | boolean): FirestoreValue {
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return { integerValue: String(Math.trunc(v)) };
  return { stringValue: v };
}

function readStringField(
  fields: Record<string, Record<string, unknown>>,
  key: string,
  fallback = ''
): string {
  const val = fields[key]?.stringValue;
  return typeof val === 'string' ? val : fallback;
}

function readIntField(
  fields: Record<string, Record<string, unknown>>,
  key: string,
  fallback = 0
): number {
  const raw = fields[key]?.integerValue ?? fields[key]?.doubleValue;
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.trunc(raw);
  if (typeof raw === 'string') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) return Math.trunc(parsed);
  }
  return fallback;
}

function readBoolField(
  fields: Record<string, Record<string, unknown>>,
  key: string,
  fallback = false
): boolean {
  const val = fields[key]?.booleanValue;
  return typeof val === 'boolean' ? val : fallback;
}

function readStringArrayField(
  fields: Record<string, Record<string, unknown>>,
  key: string
): string[] {
  const arr = fields[key]?.arrayValue as { values?: Array<{ stringValue?: unknown }> } | undefined;
  if (!arr?.values || !Array.isArray(arr.values)) return [];
  return arr.values
    .map((item) => (typeof item?.stringValue === 'string' ? item.stringValue : ''))
    .filter(Boolean);
}

function sanitizeText(raw: string, maxLen: number): string {
  return raw.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, maxLen);
}

function generateDocId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

/**
 * Executes atomic multi-document Firestore commits over the Firestore REST v1 API
 * using the authenticated Administrator's verified Firebase ID token.
 * No `firebase-admin` Firestore IAM is used; every write is governed by `firestore.rules`.
 */
export class FirestoreRestStockGateway implements StockExecutionGateway {
  private readonly projectId: string;
  private readonly databaseId: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options?: {
    projectId?: string;
    databaseId?: string;
    fetchImpl?: typeof fetch;
  }) {
    this.projectId = options?.projectId ?? firebaseConfig.projectId;
    this.databaseId = options?.databaseId ?? firebaseConfig.firestoreDatabaseId;
    this.fetchImpl = options?.fetchImpl ?? fetch;
  }

  private get docRootPath(): string {
    return `projects/${this.projectId}/databases/${this.databaseId}/documents`;
  }

  private get baseUrl(): string {
    return `https://firestore.googleapis.com/v1/${this.docRootPath}`;
  }

  public async getProduct(params: {
    productId: string;
    idToken: string;
  }): Promise<LiveFirestoreProduct | null> {
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(params.productId)) {
      throw new StockExecutionError('Identificador de produto inválido.', 400);
    }

    const res = await this.fetchImpl(
      `${this.baseUrl}/products/${encodeURIComponent(params.productId)}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${params.idToken}`,
        },
        signal: AbortSignal.timeout(12000),
      }
    );

    if (res.status === 404) {
      return null;
    }
    if (res.status === 401 || res.status === 403) {
      throw new StockExecutionError(
        'Sessão administrativa sem permissão para ler o catálogo no Firestore.',
        res.status
      );
    }
    if (!res.ok) {
      throw new StockExecutionError(
        `Falha ao consultar produto no Firestore (HTTP ${res.status}).`,
        502
      );
    }

    const body = (await res.json()) as {
      updateTime?: string;
      fields?: Record<string, Record<string, unknown>>;
    };
    const fields = body.fields ?? {};
    const classification = readStringField(
      fields,
      'operationalClassification',
      OperationalClassification.ESTOQUE_PROPRIO
    ) as OperationalClassification;

    return {
      id: params.productId,
      internalCode: readStringField(fields, 'internalCode'),
      sku: readStringField(fields, 'sku'),
      name: readStringField(fields, 'name'),
      category: readStringField(fields, 'category'),
      brand: readStringField(fields, 'brand'),
      unit: readStringField(fields, 'unit', 'UN'),
      supplierName: readStringField(fields, 'supplierName'),
      salePriceCents: readIntField(fields, 'salePriceCents', 0),
      operationalClassification: classification,
      stockInitialized: readBoolField(fields, 'stockInitialized', false),
      physicalStock: readIntField(fields, 'physicalStock', 0),
      secondaryWarehouseStock: readIntField(fields, 'secondaryWarehouseStock', 0),
      reservedStock: readIntField(fields, 'reservedStock', 0),
      availableStock: readIntField(fields, 'availableStock', 0),
      active: readBoolField(fields, 'active', true),
      isDemo: readBoolField(fields, 'isDemo', false),
      authorizedEmails: readStringArrayField(fields, 'authorizedEmails'),
      updateTime: typeof body.updateTime === 'string' ? body.updateTime : undefined,
    };
  }

  public async getClient(params: {
    clientId: string;
    idToken: string;
  }): Promise<LiveFirestoreClient | null> {
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(params.clientId)) {
      throw new StockExecutionError('Identificador de cliente inválido.', 400);
    }

    const res = await this.fetchImpl(
      `${this.baseUrl}/clients/${encodeURIComponent(params.clientId)}`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${params.idToken}` },
        signal: AbortSignal.timeout(12000),
      }
    );

    if (res.status === 404) return null;
    if (res.status === 401 || res.status === 403) {
      throw new StockExecutionError(
        'Sessão administrativa sem permissão para ler clientes no Firestore.',
        res.status
      );
    }
    if (!res.ok) {
      throw new StockExecutionError(
        `Falha ao consultar cliente no Firestore (HTTP ${res.status}).`,
        502
      );
    }

    const body = (await res.json()) as {
      fields?: Record<string, Record<string, unknown>>;
    };
    const fields = body.fields ?? {};

    return {
      id: params.clientId,
      code: readStringField(fields, 'code'),
      name: readStringField(fields, 'name'),
      documentNumber: readStringField(fields, 'documentNumber'),
      city: readStringField(fields, 'city'),
      state: readStringField(fields, 'state'),
      sellerStaffId: readStringField(fields, 'sellerStaffId'),
      sellerEmail: readStringField(fields, 'sellerEmail'),
      authorizedEmails: readStringArrayField(fields, 'authorizedEmails'),
      allowedPaymentTerms: readStringArrayField(fields, 'allowedPaymentTerms'),
      active: readBoolField(fields, 'active', true),
    };
  }

  public async commitStockApproval(
    input: CommitStockApprovalInput
  ): Promise<{ movementId: string; auditId: string }> {
    const movementId = generateDocId('mov');
    const auditId = generateDocId('aud');

    const safeAuthorizedEmails = Array.from(
      new Set([
        'hpff999@gmail.com',
        input.actorEmail.toLowerCase(),
        ...input.product.authorizedEmails.map((e) => e.toLowerCase()),
      ])
    )
      .filter((e) => e.length >= 3 && e.length <= 160)
      .slice(0, 100);

    const productWrite: Record<string, unknown> = {
      update: {
        name: `${this.docRootPath}/products/${input.product.id}`,
        fields: {
          stockInitialized: toFirestoreValue(input.nextStock.stockInitialized),
          physicalStock: toFirestoreValue(input.nextStock.physicalStock),
          secondaryWarehouseStock: toFirestoreValue(input.nextStock.secondaryWarehouseStock),
          reservedStock: toFirestoreValue(input.nextStock.reservedStock),
          availableStock: toFirestoreValue(input.nextStock.availableStock),
        },
      },
      updateMask: {
        fieldPaths: [
          'stockInitialized',
          'physicalStock',
          'secondaryWarehouseStock',
          'reservedStock',
          'availableStock',
        ],
      },
      updateTransforms: [
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ],
    };

    if (input.product.updateTime) {
      productWrite.currentDocument = { updateTime: input.product.updateTime };
    }

    const movementWrite = {
      update: {
        name: `${this.docRootPath}/stock_movements/${movementId}`,
        fields: {
          productId: toFirestoreValue(input.product.id),
          productCode: toFirestoreValue(sanitizeText(input.product.internalCode, 40)),
          productName: toFirestoreValue(sanitizeText(input.product.name, 160)),
          category: toFirestoreValue(sanitizeText(input.product.category, 80)),
          unit: toFirestoreValue(sanitizeText(input.product.unit, 20)),
          movementType: toFirestoreValue(input.movementType),
          warehouseOrigin: toFirestoreValue(sanitizeText(input.warehouseOrigin, 60)),
          warehouseDestination: toFirestoreValue(sanitizeText(input.warehouseDestination, 60)),
          quantity: toFirestoreValue(input.deltaQuantity),
          previousPhysical: toFirestoreValue(input.product.physicalStock),
          resultingPhysical: toFirestoreValue(input.nextStock.physicalStock),
          previousReserved: toFirestoreValue(input.product.reservedStock),
          resultingReserved: toFirestoreValue(input.nextStock.reservedStock),
          previousAvailable: toFirestoreValue(input.product.availableStock),
          resultingAvailable: toFirestoreValue(input.nextStock.availableStock),
          orderId: toFirestoreValue(''),
          orderNumber: toFirestoreValue(''),
          referenceDoc: toFirestoreValue(sanitizeText(input.referenceDoc || `WA-${input.requestId.slice(0, 20)}`, 80)),
          justification: toFirestoreValue(sanitizeText(input.justification, 500)),
          actorUid: toFirestoreValue(input.actorUid),
          actorName: toFirestoreValue(sanitizeText(input.actorName, 120)),
          actorRole: toFirestoreValue(input.actorRole),
          isDemo: toFirestoreValue(input.product.isDemo),
          authorizedEmails: {
            arrayValue: {
              values: safeAuthorizedEmails.map((email) => toFirestoreValue(email)),
            },
          },
          createdByUid: toFirestoreValue(input.actorUid),
        },
      },
      currentDocument: { exists: false },
      updateTransforms: [
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ],
    };

    const auditWrite = {
      update: {
        name: `${this.docRootPath}/audit_logs/${auditId}`,
        fields: {
          module: toFirestoreValue(AuditModule.ESTOQUE),
          action: toFirestoreValue('WHATSAPP_SOLICITACAO_APROVADA'),
          entityType: toFirestoreValue('StockRequest'),
          entityId: toFirestoreValue(sanitizeText(input.requestId, 128)),
          summary: toFirestoreValue(sanitizeText(input.auditSummary, 500)),
          changeDetails: toFirestoreValue(sanitizeText(input.auditChangeDetails, 1000)),
          actorUid: toFirestoreValue(input.actorUid),
          actorName: toFirestoreValue(sanitizeText(input.actorName, 120)),
          actorEmail: toFirestoreValue(sanitizeText(input.actorEmail, 160)),
          actorRole: toFirestoreValue(input.actorRole),
          isDemo: toFirestoreValue(input.product.isDemo),
          authorizedEmails: {
            arrayValue: {
              values: [toFirestoreValue('hpff999@gmail.com'), toFirestoreValue(input.actorEmail.toLowerCase())].slice(0, 2),
            },
          },
          createdByUid: toFirestoreValue(input.actorUid),
        },
      },
      currentDocument: { exists: false },
      updateTransforms: [
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ],
    };

    const commitRes = await this.fetchImpl(`${this.baseUrl}:commit`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${input.idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        writes: [productWrite, movementWrite, auditWrite],
      }),
      signal: AbortSignal.timeout(15000),
    });

    if (commitRes.status === 409 || commitRes.status === 412) {
      throw new StockExecutionError(
        'Conflito de concorrência: o saldo do produto foi alterado durante a revisão. Reabra e tente novamente.',
        409
      );
    }
    if (commitRes.status === 401 || commitRes.status === 403) {
      throw new StockExecutionError(
        'Permissão negada pelo Firestore ao gravar movimentação de estoque.',
        commitRes.status
      );
    }
    if (!commitRes.ok) {
      throw new StockExecutionError(
        `Falha atômica ao gravar movimentação no Firestore (HTTP ${commitRes.status}). Nenhuma alteração foi aplicada.`,
        502
      );
    }

    return { movementId, auditId };
  }

  /**
   * Registra um PEDIDO comercial aprovado (Order + OrderItems + auditoria) de forma atômica.
   * NÃO altera saldo de estoque: a baixa ocorre somente no faturamento do pedido.
   */
  public async commitOrderApproval(
    input: CommitOrderApprovalInput
  ): Promise<{ orderId: string; orderNumber: string; auditId: string; totalCents: number }> {
    if (input.items.length === 0) {
      throw new StockExecutionError('Pedido sem itens não pode ser gravado.', 400);
    }

    // ID determinístico por solicitação: se a mesma proposta for reprocessada
    // após falha de rede ou reinício, a gravação colide com o documento já
    // existente (currentDocument exists:false -> 409) em vez de duplicar o pedido.
    const orderId = `ord_wa_${crypto
      .createHash('sha256')
      .update(input.requestId)
      .digest('hex')
      .slice(0, 20)}`;
    const auditId = generateDocId('aud');
    const orderNumber = sanitizeText(input.orderNumber, 32);
    const actorEmail = input.actorEmail.toLowerCase();

    const authorizedEmails = Array.from(
      new Set([
        actorEmail,
        input.sellerEmail.toLowerCase(),
        ...input.client.authorizedEmails.map((e) => e.toLowerCase()),
      ])
    )
      .filter((e) => e.length >= 3 && e.length <= 160)
      .slice(0, 100);

    const hasOwnStockItems = input.items.some(
      (i) => i.product.operationalClassification === OperationalClassification.ESTOQUE_PROPRIO
    );
    const hasOnDemandItems = input.items.some(
      (i) => i.product.operationalClassification === OperationalClassification.SOB_ENCOMENDA
    );
    const hasRepresentationItems = input.items.some(
      (i) => i.product.operationalClassification === OperationalClassification.REPRESENTACAO
    );
    const hasThirdPartyItems = input.items.some(
      (i) => i.product.operationalClassification === OperationalClassification.TERCEIRO
    );

    const distinctFlows = [
      hasOwnStockItems || hasOnDemandItems,
      hasRepresentationItems,
      hasThirdPartyItems,
    ].filter(Boolean).length;
    const billingRoute =
      distinctFlows > 1
        ? 'MISTO'
        : hasRepresentationItems
          ? 'REPRESENTACAO_DIRETA'
          : hasThirdPartyItems
            ? 'TERCEIRO_FORNECEDOR'
            : 'AGRO_REAL';

    const totalCents = input.items.reduce(
      (acc, item) => acc + item.quantity * item.unitPriceCents,
      0
    );

    const orderFields: Record<string, unknown> = {
      orderNumber: toFirestoreValue(orderNumber),
      clientId: toFirestoreValue(input.client.id),
      clientName: toFirestoreValue(sanitizeText(input.client.name, 160)),
      clientDocument: toFirestoreValue(sanitizeText(input.client.documentNumber, 24)),
      clientCityState: toFirestoreValue(
        sanitizeText(`${input.client.city}/${input.client.state}`, 120)
      ),
      sellerStaffId: toFirestoreValue(input.sellerStaffId),
      sellerName: toFirestoreValue(sanitizeText(input.sellerName, 120)),
      sellerEmail: toFirestoreValue(sanitizeText(input.sellerEmail, 160)),
      status: toFirestoreValue('ENVIADO'),
      billingRoute: toFirestoreValue(billingRoute),
      itemCount: toFirestoreValue(input.items.length),
      subtotalCents: toFirestoreValue(totalCents),
      discountCents: toFirestoreValue(0),
      discountReason: toFirestoreValue(''),
      totalCents: toFirestoreValue(totalCents),
      paymentTerms: toFirestoreValue(sanitizeText(input.paymentTerms, 100)),
      notes: toFirestoreValue(sanitizeText(input.notes, 1000)),
      billingNotes: toFirestoreValue(''),
      returnReason: toFirestoreValue(''),
      fiscalDocNumber: toFirestoreValue(''),
      fiscalDocKey: toFirestoreValue(''),
      externalPartnerRef: toFirestoreValue(''),
      billedAtIso: toFirestoreValue(''),
      billedByName: toFirestoreValue(''),
      stockReserved: toFirestoreValue(false),
      stockDeducted: toFirestoreValue(false),
      hasOwnStockItems: toFirestoreValue(hasOwnStockItems),
      hasOnDemandItems: toFirestoreValue(hasOnDemandItems),
      hasRepresentationItems: toFirestoreValue(hasRepresentationItems),
      hasThirdPartyItems: toFirestoreValue(hasThirdPartyItems),
      isDemo: toFirestoreValue(false),
      authorizedEmails: {
        arrayValue: { values: authorizedEmails.map((e) => toFirestoreValue(e)) },
      },
      createdByUid: toFirestoreValue(input.actorUid),
    };

    const orderWrite = {
      update: {
        name: `${this.docRootPath}/orders/${orderId}`,
        fields: orderFields,
      },
      currentDocument: { exists: false },
      updateTransforms: [
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ],
    };

    const itemWrites = input.items.map((item) => {
      const itemId = generateDocId('oit');
      const lineTotalCents = item.quantity * item.unitPriceCents;
      return {
        update: {
          name: `${this.docRootPath}/order_items/${itemId}`,
          fields: {
            orderId: toFirestoreValue(orderId),
            orderNumber: toFirestoreValue(orderNumber),
            productId: toFirestoreValue(item.product.id),
            productCode: toFirestoreValue(sanitizeText(item.product.internalCode, 40)),
            productSku: toFirestoreValue(
              sanitizeText(item.product.sku || item.product.internalCode, 60)
            ),
            productName: toFirestoreValue(sanitizeText(item.product.name, 160)),
            category: toFirestoreValue(sanitizeText(item.product.category, 80)),
            brand: toFirestoreValue(sanitizeText(item.product.brand, 80)),
            unit: toFirestoreValue(sanitizeText(item.product.unit, 20)),
            operationalClassification: toFirestoreValue(
              item.product.operationalClassification
            ),
            quantity: toFirestoreValue(item.quantity),
            unitPriceCents: toFirestoreValue(item.unitPriceCents),
            discountCents: toFirestoreValue(0),
            lineTotalCents: toFirestoreValue(lineTotalCents),
            reservedQty: toFirestoreValue(0),
            fulfillmentStatus: toFirestoreValue('PENDENTE'),
            supplierName: toFirestoreValue(sanitizeText(item.product.supplierName, 140)),
            isDemo: toFirestoreValue(false),
            authorizedEmails: {
              arrayValue: {
                values: authorizedEmails.map((e) => toFirestoreValue(e)),
              },
            },
            createdByUid: toFirestoreValue(input.actorUid),
          },
        },
        currentDocument: { exists: false },
        updateTransforms: [
          { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
          { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
        ],
      };
    });

    const auditWrite = {
      update: {
        name: `${this.docRootPath}/audit_logs/${auditId}`,
        fields: {
          module: toFirestoreValue(AuditModule.ESTOQUE),
          action: toFirestoreValue('WHATSAPP_PEDIDO_APROVADO'),
          entityType: toFirestoreValue('StockRequest'),
          entityId: toFirestoreValue(sanitizeText(input.requestId, 128)),
          summary: toFirestoreValue(
            sanitizeText(
              `Pedido ${orderNumber} criado a partir de solicitação WhatsApp (${input.items.length} item(ns), total ${totalCents} centavos). Sem baixa de estoque.`,
              500
            )
          ),
          changeDetails: toFirestoreValue(
            sanitizeText(
              `Cliente: ${input.client.name}; Vendedor: ${input.sellerName}; Aprovado por: ${input.actorName}; Justificativa: ${input.justification}`,
              1000
            )
          ),
          actorUid: toFirestoreValue(input.actorUid),
          actorName: toFirestoreValue(sanitizeText(input.actorName, 120)),
          actorEmail: toFirestoreValue(sanitizeText(input.actorEmail, 160)),
          actorRole: toFirestoreValue(input.actorRole),
          isDemo: toFirestoreValue(false),
          authorizedEmails: {
            arrayValue: {
              values: authorizedEmails
                .map((e) => toFirestoreValue(e))
                .slice(0, 2),
            },
          },
          createdByUid: toFirestoreValue(input.actorUid),
        },
      },
      currentDocument: { exists: false },
      updateTransforms: [
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ],
    };

    const commitRes = await this.fetchImpl(`${this.baseUrl}:commit`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${input.idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        writes: [orderWrite, ...itemWrites, auditWrite],
      }),
      signal: AbortSignal.timeout(15000),
    });

    if (commitRes.status === 409 || commitRes.status === 412) {
      throw new StockExecutionError(
        'Já existe um pedido gerado para esta solicitação (ou conflito de concorrência). Verifique a lista de pedidos antes de tentar novamente.',
        409
      );
    }
    if (commitRes.status === 401 || commitRes.status === 403) {
      throw new StockExecutionError(
        'Permissão negada pelo Firestore ao gravar pedido.',
        commitRes.status
      );
    }
    if (!commitRes.ok) {
      throw new StockExecutionError(
        `Falha atômica ao gravar pedido no Firestore (HTTP ${commitRes.status}). Nenhuma alteração foi aplicada.`,
        502
      );
    }

    return { orderId, orderNumber, auditId, totalCents };
  }

  public async commitDecisionAuditOnly(
    input: CommitDecisionAuditInput
  ): Promise<{ auditId: string }> {
    const auditId = generateDocId('aud');
    const safeEmails = Array.from(
      new Set(['hpff999@gmail.com', input.actorEmail.toLowerCase()])
    ).filter((e) => e.length >= 3);

    const auditWrite = {
      update: {
        name: `${this.docRootPath}/audit_logs/${auditId}`,
        fields: {
          module: toFirestoreValue(AuditModule.ESTOQUE),
          action: toFirestoreValue(sanitizeText(input.action, 100)),
          entityType: toFirestoreValue(sanitizeText(input.entityType, 60)),
          entityId: toFirestoreValue(sanitizeText(input.entityId, 128)),
          summary: toFirestoreValue(sanitizeText(input.summary, 500)),
          changeDetails: toFirestoreValue(sanitizeText(input.changeDetails, 1000)),
          actorUid: toFirestoreValue(input.actorUid),
          actorName: toFirestoreValue(sanitizeText(input.actorName, 120)),
          actorEmail: toFirestoreValue(sanitizeText(input.actorEmail, 160)),
          actorRole: toFirestoreValue(input.actorRole),
          isDemo: toFirestoreValue(false),
          authorizedEmails: {
            arrayValue: {
              values: safeEmails.map((email) => toFirestoreValue(email)),
            },
          },
          createdByUid: toFirestoreValue(input.actorUid),
        },
      },
      currentDocument: { exists: false },
      updateTransforms: [
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ],
    };

    const commitRes = await this.fetchImpl(`${this.baseUrl}:commit`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${input.idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ writes: [auditWrite] }),
      signal: AbortSignal.timeout(15000),
    });

    if (commitRes.status === 401 || commitRes.status === 403) {
      throw new StockExecutionError(
        'Permissão negada pelo Firestore ao registrar auditoria da decisão.',
        commitRes.status
      );
    }
    if (!commitRes.ok) {
      throw new StockExecutionError(
        `Falha ao gravar auditoria no Firestore (HTTP ${commitRes.status}).`,
        502
      );
    }

    return { auditId };
  }
}
