export enum UserRole {
  ADMINISTRADOR = 'ADMINISTRADOR',
  VENDEDOR = 'VENDEDOR',
  ESTOQUISTA = 'ESTOQUISTA',
  FATURAMENTO = 'FATURAMENTO',
}

export enum OperationalClassification {
  ESTOQUE_PROPRIO = 'ESTOQUE_PROPRIO',
  SOB_ENCOMENDA = 'SOB_ENCOMENDA',
  REPRESENTACAO = 'REPRESENTACAO',
  TERCEIRO = 'TERCEIRO',
}

export enum OrderStatus {
  RASCUNHO = 'RASCUNHO',
  ENVIADO = 'ENVIADO',
  EM_ANALISE = 'EM_ANALISE',
  AGUARDANDO_DISPONIBILIDADE = 'AGUARDANDO_DISPONIBILIDADE',
  AGUARDANDO_FATURAMENTO = 'AGUARDANDO_FATURAMENTO',
  FATURADO = 'FATURADO',
  CONCLUIDO = 'CONCLUIDO',
  RECUSADO = 'RECUSADO',
  CANCELADO = 'CANCELADO',
}

export enum BillingRoute {
  AGRO_REAL = 'AGRO_REAL',
  REPRESENTACAO_DIRETA = 'REPRESENTACAO_DIRETA',
  TERCEIRO_FORNECEDOR = 'TERCEIRO_FORNECEDOR',
  MISTO = 'MISTO',
}

export enum StockMovementType {
  ESTOQUE_INICIAL = 'ESTOQUE_INICIAL',
  ENTRADA_RECEBIMENTO = 'ENTRADA_RECEBIMENTO',
  SAIDA_FATURAMENTO = 'SAIDA_FATURAMENTO',
  SAIDA_AUTORIZADA = 'SAIDA_AUTORIZADA',
  RESERVA_PEDIDO = 'RESERVA_PEDIDO',
  LIBERACAO_RESERVA = 'LIBERACAO_RESERVA',
  TRANSFERENCIA_DEPOSITO = 'TRANSFERENCIA_DEPOSITO',
  AJUSTE_INVENTARIO = 'AJUSTE_INVENTARIO',
}

export enum FulfillmentStatus {
  PENDENTE = 'PENDENTE',
  RESERVADO = 'RESERVADO',
  AGUARDANDO_COMPRA = 'AGUARDANDO_COMPRA',
  ENCAMINHADO_REPRESENTADA = 'ENCAMINHADO_REPRESENTADA',
  ENCAMINHADO_TERCEIRO = 'ENCAMINHADO_TERCEIRO',
  FATURADO = 'FATURADO',
  ENTREGUE = 'ENTREGUE',
  CANCELADO = 'CANCELADO',
}

export enum AuditModule {
  AUTENTICACAO = 'AUTENTICACAO',
  USUARIOS = 'USUARIOS',
  PRODUTOS = 'PRODUTOS',
  ESTOQUE = 'ESTOQUE',
  WHATSAPP = 'WHATSAPP',
  CLIENTES = 'CLIENTES',
  PEDIDOS = 'PEDIDOS',
  FATURAMENTO = 'FATURAMENTO',
  FINANCEIRO = 'FINANCEIRO',
  IMPORTACAO = 'IMPORTACAO',
  CONFIGURACAO = 'CONFIGURACAO',
}

export type AppSection =
  | 'dashboard'
  | 'catalogo'
  | 'novo-pedido'
  | 'pedidos'
  | 'faturamento'
  | 'financeiro'
  | 'estoque'
  | 'solicitacoes-whatsapp'
  | 'clientes'
  | 'produtos'
  | 'fornecedores'
  | 'relatorios'
  | 'importacao'
  | 'usuarios'
  | 'auditoria'
  | 'configuracoes';

export interface UserProfile {
  id: string;
  uid: string;
  displayName: string;
  role: UserRole;
  sellerCode: string;
  region: string;
  commissionRateBps: number;
  maxDiscountBps: number;
  active: boolean;
  isDemo: boolean;
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StaffMember {
  id: string;
  staffCode: string;
  name: string;
  email: string;
  phone: string;
  whatsappPhoneE164?: string;
  whatsappEnabled?: boolean;
  role: UserRole;
  region: string;
  maxDiscountBps: number;
  linkedUid: string;
  active: boolean;
  isDemo: boolean;
  authorizedEmails: string[];
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Supplier {
  id: string;
  code: string;
  name: string;
  tradeName: string;
  cnpj: string;
  relationshipType: 'REVENDEDOR_AUTORIZADO' | 'REPRESENTACAO_COMERCIAL' | 'FORNECEDOR_PADRAO' | 'FATURAMENTO_DIRETO';
  contactName: string;
  phone: string;
  email: string;
  city: string;
  state: string;
  notes: string;
  active: boolean;
  isDemo: boolean;
  authorizedEmails: string[];
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Product {
  id: string;
  internalCode: string;
  sku: string;
  name: string;
  description: string;
  category: string;
  brand: string;
  unit: string;
  barcode: string;
  imageUrl: string;
  salePriceCents: number;
  priceMatrixCents?: number;
  priceUpdatedTableCents?: number;
  areaTag?: string;
  commercialChannel?: string;
  hasPriceConflict?: boolean;
  operationalClassification: OperationalClassification;
  stockInitialized: boolean;
  physicalStock: number;
  secondaryWarehouseStock: number;
  reservedStock: number;
  availableStock: number;
  minStock: number;
  supplierId: string;
  supplierName: string;
  commercialInfo: string;
  internalNotes: string;
  maxDiscountBps: number;
  active: boolean;
  isDemo: boolean;
  authorizedEmails: string[];
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ProductCost {
  id: string;
  productId: string;
  costPriceCents: number;
  transferBps?: number;
  arrivalCostCents?: number;
  markupBps?: number;
  simplesBps?: number;
  beforeTaxValueCents?: number;
  pricingAuditNote?: string;
  lastPurchaseDoc: string;
  internalMarginNotes: string;
  isDemo: boolean;
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Client {
  id: string;
  code: string;
  name: string;
  tradeName: string;
  documentType: 'CPF' | 'CNPJ' | 'ISENTO';
  documentNumber: string;
  stateRegistration: string;
  contactName: string;
  phone: string;
  whatsapp: string;
  email: string;
  address: string;
  city: string;
  state: string;
  commercialInfo: string;
  allowedPaymentTerms: string[];
  creditLimitCents: number;
  notes: string;
  sellerStaffId: string;
  sellerName: string;
  sellerEmail: string;
  active: boolean;
  isDemo: boolean;
  authorizedEmails: string[];
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Order {
  id: string;
  orderNumber: string;
  clientId: string;
  clientName: string;
  clientDocument: string;
  clientCityState: string;
  sellerStaffId: string;
  sellerName: string;
  sellerEmail: string;
  status: OrderStatus;
  billingRoute: BillingRoute;
  itemCount: number;
  subtotalCents: number;
  discountCents: number;
  discountReason: string;
  totalCents: number;
  paymentTerms: string;
  notes: string;
  billingNotes: string;
  returnReason: string;
  fiscalDocNumber: string;
  fiscalDocKey: string;
  externalPartnerRef: string;
  billedAtIso: string;
  billedByName: string;
  stockReserved: boolean;
  stockDeducted: boolean;
  hasOwnStockItems: boolean;
  hasOnDemandItems: boolean;
  hasRepresentationItems: boolean;
  hasThirdPartyItems: boolean;
  isDemo: boolean;
  authorizedEmails: string[];
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OrderItem {
  id: string;
  orderId: string;
  orderNumber: string;
  productId: string;
  productCode: string;
  productSku: string;
  productName: string;
  category: string;
  brand: string;
  unit: string;
  operationalClassification: OperationalClassification;
  quantity: number;
  unitPriceCents: number;
  discountCents: number;
  lineTotalCents: number;
  reservedQty: number;
  deliveredQuantity?: number;
  fulfillmentStatus: FulfillmentStatus;
  supplierName: string;
  isDemo: boolean;
  authorizedEmails: string[];
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OrderHistoryEntry {
  id: string;
  orderId: string;
  orderNumber: string;
  previousStatus: string;
  newStatus: string;
  actionLabel: string;
  justification: string;
  actorUid: string;
  actorName: string;
  actorRole: string;
  isDemo: boolean;
  authorizedEmails: string[];
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StockMovement {
  id: string;
  productId: string;
  productCode: string;
  productName: string;
  category: string;
  unit: string;
  movementType: StockMovementType;
  warehouseOrigin: string;
  warehouseDestination: string;
  quantity: number;
  previousPhysical: number;
  resultingPhysical: number;
  previousReserved: number;
  resultingReserved: number;
  previousAvailable: number;
  resultingAvailable: number;
  orderId: string;
  orderNumber: string;
  referenceDoc: string;
  justification: string;
  actorUid: string;
  actorName: string;
  actorRole: string;
  isDemo: boolean;
  authorizedEmails: string[];
  createdByUid: string;
  createdAt?: unknown;
}

export interface AuditLog {
  id: string;
  module: AuditModule;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  changeDetails: string;
  actorUid: string;
  actorName: string;
  actorEmail: string;
  actorRole: string;
  isDemo: boolean;
  authorizedEmails: string[];
  createdByUid: string;
  createdAt?: unknown;
}

export interface OperationalSettings {
  id: string;
  companyName: string;
  legalName?: string;
  cnpj?: string;
  stateRegistration?: string;
  email?: string;
  cep?: string;
  tradeRepresentationNotes: string;
  phone: string;
  address: string;
  allowNegativeStock: boolean;
  enableMultiWarehouse: boolean;
  requireFiscalDocForBilling: boolean;
  defaultMaxSellerDiscountBps: number;
  defaultPaymentTerms: string[];
  annualSalesGoalCents?: number;
  monthlySalesGoalCents?: number;
  quarterlySalesGoalCents?: number;
  updatedByName: string;
  authorizedEmails: string[];
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type FinancialEntryType =
  | 'RECEITA_REALIZADA'
  | 'RECEITA_PREVISTA'
  | 'DESPESA'
  | 'ATRASADO';

export type FinancialPaymentMethod =
  | 'BOLETO'
  | 'PIX'
  | 'DEPOSITO'
  | 'DINHEIRO'
  | 'CHEQUE'
  | 'CARTAO'
  | 'DELAVAL'
  | 'CRV_LAGOA';

export type FinancialEntryStatus = 'PENDENTE' | 'PAGO' | 'ATRASADO' | 'CANCELADO';

export interface FinancialEntry {
  id: string;
  entryType: FinancialEntryType;
  category: string;
  description: string;
  counterpartyName: string;
  paymentMethod: FinancialPaymentMethod;
  amountCents: number;
  budgetCents: number;
  dueDateIso: string;
  paidDateIso: string;
  status: FinancialEntryStatus;
  responsibleName: string;
  bankAccountId: string;
  orderId: string;
  referenceDoc: string;
  notes: string;
  isDemo: boolean;
  authorizedEmails: string[];
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BankAccount {
  id: string;
  name: string;
  bankName: string;
  accountNumber: string;
  balanceCents: number;
  referenceDateIso: string;
  active: boolean;
  isDemo: boolean;
  authorizedEmails: string[];
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SalesTarget {
  id: string;
  scope: 'GLOBAL' | 'CATEGORIA' | 'VENDEDOR' | 'CANAL';
  targetKey: string;
  periodLabel: string;
  annualGoalCents: number;
  quarterlyGoalCents: number;
  monthlyGoalCents: number;
  commissionRateBps: number;
  technicalServiceRateBps: number;
  isDemo: boolean;
  authorizedEmails: string[];
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OrderDelivery {
  id: string;
  orderId: string;
  orderNumber: string;
  orderItemId: string;
  productId: string;
  productCode: string;
  productName: string;
  quantityDelivered: number;
  deliveredAtIso: string;
  carrierOrReceiver: string;
  notes: string;
  actorUid: string;
  actorName: string;
  isDemo: boolean;
  authorizedEmails: string[];
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type OnboardingTourStatus = 'IN_PROGRESS' | 'COMPLETED' | 'DISMISSED';

export interface OnboardingProgress {
  id: string;
  userKey: string;
  ownerUid: string;
  staffId: string;
  roleSnapshot: UserRole;
  status: OnboardingTourStatus;
  currentStepId: string;
  currentStepIndex: number;
  totalSteps: number;
  startedCount: number;
  isDemo: boolean;
  authorizedEmails: string[];
  createdByUid: string;
  startedAtIso: string;
  completedAtIso: string;
  dismissedAtIso: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ActingSession {
  authUid: string;
  authEmail: string;
  isRealAdmin: boolean;
  activeRole: UserRole;
  activeName: string;
  activeEmail: string;
  activeStaffId: string;
  maxDiscountBps: number;
  isSimulatingRole: boolean;
}

export const ROLE_LABELS: Record<UserRole, string> = {
  [UserRole.ADMINISTRADOR]: 'Administrador',
  [UserRole.VENDEDOR]: 'Vendedor',
  [UserRole.ESTOQUISTA]: 'Estoquista',
  [UserRole.FATURAMENTO]: 'Faturamento',
};

export const CLASSIFICATION_LABELS: Record<OperationalClassification, string> = {
  [OperationalClassification.ESTOQUE_PROPRIO]: 'Estoque Próprio',
  [OperationalClassification.SOB_ENCOMENDA]: 'Sob Encomenda',
  [OperationalClassification.REPRESENTACAO]: 'Representação Comercial',
  [OperationalClassification.TERCEIRO]: 'Fornecido/Faturado por Terceiro',
};

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  [OrderStatus.RASCUNHO]: 'Rascunho',
  [OrderStatus.ENVIADO]: 'Enviado',
  [OrderStatus.EM_ANALISE]: 'Em Análise',
  [OrderStatus.AGUARDANDO_DISPONIBILIDADE]: 'Aguardando Disponibilidade',
  [OrderStatus.AGUARDANDO_FATURAMENTO]: 'Aguardando Faturamento',
  [OrderStatus.FATURADO]: 'Faturado',
  [OrderStatus.CONCLUIDO]: 'Concluído',
  [OrderStatus.RECUSADO]: 'Recusado',
  [OrderStatus.CANCELADO]: 'Cancelado',
};

export const BILLING_ROUTE_LABELS: Record<BillingRoute, string> = {
  [BillingRoute.AGRO_REAL]: 'Faturamento Agro Real',
  [BillingRoute.REPRESENTACAO_DIRETA]: 'Representação Direta (ex: CRV Lagoa)',
  [BillingRoute.TERCEIRO_FORNECEDOR]: 'Faturamento Direto Fornecedor',
  [BillingRoute.MISTO]: 'Fluxo Misto (Agro Real + Representada)',
};

export const MOVEMENT_TYPE_LABELS: Record<StockMovementType, string> = {
  [StockMovementType.ESTOQUE_INICIAL]: 'Implantação de Estoque Inicial',
  [StockMovementType.ENTRADA_RECEBIMENTO]: 'Entrada por Recebimento',
  [StockMovementType.SAIDA_FATURAMENTO]: 'Baixa por Faturamento',
  [StockMovementType.SAIDA_AUTORIZADA]: 'Saída Operacional Autorizada',
  [StockMovementType.RESERVA_PEDIDO]: 'Reserva para Pedido',
  [StockMovementType.LIBERACAO_RESERVA]: 'Liberação de Reserva',
  [StockMovementType.TRANSFERENCIA_DEPOSITO]: 'Transferência entre Depósitos',
  [StockMovementType.AJUSTE_INVENTARIO]: 'Ajuste de Inventário',
};
