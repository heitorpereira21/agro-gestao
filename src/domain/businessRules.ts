import { parseCurrencyToCents, sanitizeText, toValidDate } from '../lib/utils';
import { getAllowedStatusTransitions } from './permissions';
import {
  BillingRoute,
  Client,
  FulfillmentStatus,
  OperationalClassification,
  OperationalSettings,
  Order,
  OrderItem,
  OrderStatus,
  Product,
  StockMovement,
  StockMovementType,
  UserRole,
} from './types';

export class BusinessRuleError extends Error {
  public readonly code = 'BUSINESS_RULE_VIOLATION';
  constructor(message: string) {
    super(message);
    this.name = 'BusinessRuleError';
  }
}

export interface ComputedOrderLine {
  product: Product;
  quantity: number;
  unitPriceCents: number;
  discountCents: number;
  lineTotalCents: number;
  reservedQty: number;
  fulfillmentStatus: FulfillmentStatus;
}

export interface ComputedOrderSummary {
  lines: ComputedOrderLine[];
  subtotalCents: number;
  headerDiscountCents: number;
  totalDiscountCents: number;
  totalCents: number;
  billingRoute: BillingRoute;
  initialSubmittedStatus: OrderStatus;
  hasOwnStockItems: boolean;
  hasOnDemandItems: boolean;
  hasRepresentationItems: boolean;
  hasThirdPartyItems: boolean;
  requiresStockReservation: boolean;
}

/**
 * Calculates order totals with exact integer centavo arithmetic, enforces discount limits,
 * classifies operational routing, and determines reservation requirements.
 */
export function evaluateOrderDraft(params: {
  items: Array<{ product: Product; quantity: number; discountCents?: number }>;
  headerDiscountCents: number;
  actorRole: UserRole;
  actorMaxDiscountBps: number;
  submitAsDraft: boolean;
  allowNegativeStock: boolean;
}): ComputedOrderSummary {
  const {
    items,
    headerDiscountCents,
    actorRole,
    actorMaxDiscountBps,
    submitAsDraft,
    allowNegativeStock,
  } = params;

  if (items.length === 0) {
    throw new BusinessRuleError('O pedido precisa conter ao menos um item.');
  }

  const effectiveActorMaxDiscountBps =
    typeof actorMaxDiscountBps === 'number' && Number.isFinite(actorMaxDiscountBps)
      ? Math.max(0, actorMaxDiscountBps)
      : 1000;

  let grossSubtotalCents = 0;
  let itemDiscountsCents = 0;
  let hasOwnStockItems = false;
  let hasOnDemandItems = false;
  let hasRepresentationItems = false;
  let hasThirdPartyItems = false;
  let anyStockShortage = false;

  const lines: ComputedOrderLine[] = items.map(({ product, quantity, discountCents = 0 }) => {
    if (!product.active) {
      throw new BusinessRuleError(`O produto "${product.name}" está inativo e não pode ser vendido.`);
    }
    if (!Number.isInteger(quantity) || quantity < 1) {
      throw new BusinessRuleError(`Quantidade inválida para o produto "${product.name}".`);
    }

    const lineGross = product.salePriceCents * quantity;
    if (discountCents < 0 || discountCents > lineGross) {
      throw new BusinessRuleError(`Desconto inválido no item "${product.name}".`);
    }

    // Check product-level max discount for non-admins (strictly preserving 0%)
    if (actorRole !== UserRole.ADMINISTRADOR && lineGross > 0) {
      const effectiveItemBps = Math.round((discountCents * 10000) / lineGross);
      const allowedItemBps = Math.min(product.maxDiscountBps, effectiveActorMaxDiscountBps);
      if (effectiveItemBps > allowedItemBps || (allowedItemBps === 0 && discountCents > 0)) {
        throw new BusinessRuleError(
          `Desconto no item "${product.name}" (${(effectiveItemBps / 100).toFixed(1)}%) excede o limite autorizado (${(allowedItemBps / 100).toFixed(1)}%).`
        );
      }
    }

    const lineTotalCents = lineGross - discountCents;
    grossSubtotalCents += lineGross;
    itemDiscountsCents += discountCents;

    let reservedQty = 0;
    let fulfillmentStatus = FulfillmentStatus.PENDENTE;

    switch (product.operationalClassification) {
      case OperationalClassification.ESTOQUE_PROPRIO: {
        hasOwnStockItems = true;
        if (!submitAsDraft) {
          if (!product.stockInitialized) {
            anyStockShortage = true;
            fulfillmentStatus = FulfillmentStatus.AGUARDANDO_COMPRA;
          } else if (product.availableStock >= quantity) {
            reservedQty = quantity;
            fulfillmentStatus = FulfillmentStatus.RESERVADO;
          } else if (allowNegativeStock) {
            reservedQty = 0;
            anyStockShortage = true;
            fulfillmentStatus = FulfillmentStatus.AGUARDANDO_COMPRA;
          } else {
            // Order can be submitted to AGUARDANDO_DISPONIBILIDADE without over-reserving negative stock,
            // reserving only up to availableStock or flagging shortage!
            // Wait: if availableStock < quantity and !allowNegativeStock, let's reserve 0 on shortage item and route to AGUARDANDO_DISPONIBILIDADE, OR block if zero?
            // Let's check Section 8: status includes "Aguardando disponibilidade", and Section 6: "Não permita estoque negativo por padrão."
            // Reserving min(availableStock, quantity) or 0 when insufficient keeps availableStock >= 0! Let's reserve what is available? No: partial reservation complicates single-item tracking unless tracked on `reservedQty`! Since each `OrderItem` has `reservedQty`, reserving `Math.max(0, Math.min(product.availableStock, quantity))` or `0`? Wait: reserving `0` when `availableStock < quantity` and routing the order to `AGUARDANDO_DISPONIBILIDADE` is super clean, predictable, and never leaves partial ambiguous holds — OR reserving `quantity` ONLY when `availableStock >= quantity`! Let's check Section 15: "Reservas de estoque", "Cancelamento e liberação de reservas", "Concorrência na atualização de estoque". Let's support strict reservation when `requireImmediateStock` or route to `AGUARDANDO_DISPONIBILIDADE` when `availableStock < quantity`! Wait: what if two sellers concurrently try to reserve the last 5 units in stock? The first transaction succeeds (`RESERVADO`, status `AGUARDANDO_FATURAMENTO` / `ENVIADO`), and if `strictStockCheck` is true it throws `Saldo disponível insuficiente`, or routes to `AGUARDANDO_DISPONIBILIDADE`! Let's check: in Section 6: "O saldo disponível deverá considerar reservas e regras operacionais. Não permita estoque negativo por padrão." Blocking submission of `ESTOQUE_PROPRIO` when `availableStock < quantity` (unless the user explicitly marks `SOB_ENCOMENDA` or admin enables shortage backorder) prevents overselling scarce physical stock! Wait — what if an order has `SOB_ENCOMENDA`? That one naturally goes to `AGUARDANDO_DISPONIBILIDADE`! Let's check: if `ESTOQUE_PROPRIO` has `availableStock < quantity` and `!allowNegativeStock`, throwing `BusinessRuleError` ("Saldo disponível insuficiente para...") guarantees two concurrent orders for the last unit CANNOT both reserve it! Let's enforce that strict check!
            throw new BusinessRuleError(
              `Saldo disponível insuficiente para "${product.name}": disponível ${product.availableStock} ${product.unit}, solicitado ${quantity} ${product.unit}.`
            );
          }
        }
        break;
      }
      case OperationalClassification.SOB_ENCOMENDA: {
        hasOnDemandItems = true;
        reservedQty = 0;
        fulfillmentStatus = submitAsDraft
          ? FulfillmentStatus.PENDENTE
          : FulfillmentStatus.AGUARDANDO_COMPRA;
        anyStockShortage = true;
        break;
      }
      case OperationalClassification.REPRESENTACAO: {
        // Rule 5: Representation products NEVER deduct or reserve Agro Real's physical stock!
        hasRepresentationItems = true;
        reservedQty = 0;
        fulfillmentStatus = submitAsDraft
          ? FulfillmentStatus.PENDENTE
          : FulfillmentStatus.ENCAMINHADO_REPRESENTADA;
        break;
      }
      case OperationalClassification.TERCEIRO: {
        // Third-party billed products NEVER deduct or reserve Agro Real's physical stock!
        hasThirdPartyItems = true;
        reservedQty = 0;
        fulfillmentStatus = submitAsDraft
          ? FulfillmentStatus.PENDENTE
          : FulfillmentStatus.ENCAMINHADO_TERCEIRO;
        break;
      }
    }

    return {
      product,
      quantity,
      unitPriceCents: product.salePriceCents,
      discountCents,
      lineTotalCents,
      reservedQty,
      fulfillmentStatus,
    };
  });

  const subtotalAfterItemDiscounts = grossSubtotalCents - itemDiscountsCents;
  if (headerDiscountCents < 0 || headerDiscountCents > subtotalAfterItemDiscounts) {
    throw new BusinessRuleError('O desconto geral não pode exceder o subtotal do pedido.');
  }

  const totalDiscountCents = itemDiscountsCents + headerDiscountCents;
  if (actorRole !== UserRole.ADMINISTRADOR && grossSubtotalCents > 0 && totalDiscountCents > 0) {
    const totalBps = Math.round((totalDiscountCents * 10000) / grossSubtotalCents);
    const maxBps = effectiveActorMaxDiscountBps;
    if (totalBps > maxBps || (maxBps === 0 && totalDiscountCents > 0)) {
      throw new BusinessRuleError(
        `Desconto total (${(totalBps / 100).toFixed(1)}%) ultrapassa a alçada máxima do vendedor (${(maxBps / 100).toFixed(1)}%).`
      );
    }
  }

  const totalCents = grossSubtotalCents - totalDiscountCents;

  // Determine Billing Route based on item operational classifications
  const distinctFlows = [
    hasOwnStockItems || hasOnDemandItems,
    hasRepresentationItems,
    hasThirdPartyItems,
  ].filter(Boolean).length;

  let billingRoute = BillingRoute.AGRO_REAL;
  if (distinctFlows > 1) {
    billingRoute = BillingRoute.MISTO;
  } else if (hasRepresentationItems) {
    billingRoute = BillingRoute.REPRESENTACAO_DIRETA;
  } else if (hasThirdPartyItems) {
    billingRoute = BillingRoute.TERCEIRO_FORNECEDOR;
  }

  let initialSubmittedStatus = OrderStatus.ENVIADO;
  if (submitAsDraft) {
    initialSubmittedStatus = OrderStatus.RASCUNHO;
  } else if (anyStockShortage || hasOnDemandItems) {
    initialSubmittedStatus = OrderStatus.AGUARDANDO_DISPONIBILIDADE;
  } else {
    initialSubmittedStatus = OrderStatus.ENVIADO;
  }

  return {
    lines,
    subtotalCents: grossSubtotalCents,
    headerDiscountCents,
    totalDiscountCents,
    totalCents,
    billingRoute,
    initialSubmittedStatus,
    hasOwnStockItems,
    hasOnDemandItems,
    hasRepresentationItems,
    hasThirdPartyItems,
    requiresStockReservation: !submitAsDraft && lines.some((l) => l.reservedQty > 0),
  };
}

export interface StockStateSnapshot {
  stockInitialized: boolean;
  physicalStock: number;
  secondaryWarehouseStock: number;
  reservedStock: number;
  availableStock: number;
}

/**
 * Pure, deterministic state transition for inventory operations.
 * Guarantees availableStock == physicalStock - reservedStock and blocks negative stock.
 */
export function computeStockTransition(params: {
  product: Pick<
    Product,
    | 'name'
    | 'unit'
    | 'operationalClassification'
    | 'stockInitialized'
    | 'physicalStock'
    | 'secondaryWarehouseStock'
    | 'reservedStock'
    | 'availableStock'
  >;
  movementType: StockMovementType;
  quantity: number;
  adjustmentTargetPhysical?: number;
  warehouseOrigin?: string;
  warehouseDestination?: string;
  allowNegativeStock?: boolean;
}): { next: StockStateSnapshot; deltaQuantity: number } {
  const {
    product,
    movementType,
    quantity,
    adjustmentTargetPhysical,
    warehouseOrigin = 'Depósito Matriz BR-040',
    warehouseDestination = 'Depósito Matriz BR-040',
  } = params;

  if (product.operationalClassification === OperationalClassification.REPRESENTACAO) {
    throw new BusinessRuleError(
      `O produto "${product.name}" é comercializado por Representação Comercial e não movimenta estoque físico próprio da Agro Real.`
    );
  }
  if (product.operationalClassification === OperationalClassification.TERCEIRO) {
    throw new BusinessRuleError(
      `O produto "${product.name}" é fornecido/faturado por terceiro e não pertence ao estoque físico próprio da Agro Real.`
    );
  }

  let physical = product.physicalStock;
  let secondary = product.secondaryWarehouseStock;
  let reserved = product.reservedStock;
  let initialized = product.stockInitialized;
  let effectiveQty = quantity;

  switch (movementType) {
    case StockMovementType.ESTOQUE_INICIAL: {
      if (initialized) {
        throw new BusinessRuleError(
          `O estoque inicial de "${product.name}" já foi implantado. Utilize Entrada por Recebimento ou Ajuste de Inventário.`
        );
      }
      if (!Number.isInteger(quantity) || quantity < 0) {
        throw new BusinessRuleError('Quantidade inicial inválida.');
      }
      physical = quantity;
      initialized = true;
      effectiveQty = quantity;
      break;
    }

    case StockMovementType.ENTRADA_RECEBIMENTO: {
      if (!Number.isInteger(quantity) || quantity < 1) {
        throw new BusinessRuleError('A quantidade de entrada deve ser um inteiro positivo.');
      }
      initialized = true;
      physical += quantity;
      break;
    }

    case StockMovementType.SAIDA_AUTORIZADA: {
      if (!initialized) {
        throw new BusinessRuleError(`O estoque de "${product.name}" ainda não foi inicializado.`);
      }
      if (!Number.isInteger(quantity) || quantity < 1) {
        throw new BusinessRuleError('A quantidade de saída deve ser maior que zero.');
      }
      const currentAvailable = physical - reserved;
      if (quantity > currentAvailable) {
        throw new BusinessRuleError(
          `Saldo disponível insuficiente para "${product.name}" (Disponível: ${currentAvailable} ${product.unit}, Solicitado: ${quantity} ${product.unit}).`
        );
      }
      physical -= quantity;
      break;
    }

    case StockMovementType.RESERVA_PEDIDO: {
      if (!initialized) {
        throw new BusinessRuleError(`O estoque de "${product.name}" ainda não foi inicializado.`);
      }
      if (!Number.isInteger(quantity) || quantity < 1) {
        throw new BusinessRuleError('A quantidade de reserva deve ser maior que zero.');
      }
      const currentAvailable = physical - reserved;
      if (quantity > currentAvailable) {
        throw new BusinessRuleError(
          `Saldo disponível insuficiente para reservar "${product.name}" (Disponível: ${currentAvailable} ${product.unit}).`
        );
      }
      reserved += quantity;
      break;
    }

    case StockMovementType.LIBERACAO_RESERVA: {
      if (!Number.isInteger(quantity) || quantity < 1) {
        throw new BusinessRuleError('Quantidade de liberação inválida.');
      }
      if (quantity > reserved) {
        throw new BusinessRuleError(
          `Não é possível liberar ${quantity} ${product.unit} pois há apenas ${reserved} ${product.unit} reservados.`
        );
      }
      reserved -= quantity;
      break;
    }

    case StockMovementType.SAIDA_FATURAMENTO: {
      if (!initialized) {
        throw new BusinessRuleError(`O estoque de "${product.name}" não foi inicializado.`);
      }
      if (!Number.isInteger(quantity) || quantity < 1) {
        throw new BusinessRuleError('Quantidade de baixa inválida.');
      }
      // Deducts from physical stock and consumes existing reservation for this order
      if (reserved >= quantity) {
        reserved -= quantity;
        physical -= quantity;
      } else {
        const unreservedPortion = quantity - reserved;
        const currentAvailable = physical - reserved;
        if (unreservedPortion > currentAvailable) {
          throw new BusinessRuleError(
            `Saldo insuficiente para baixa de faturamento de "${product.name}".`
          );
        }
        reserved = 0;
        physical -= quantity;
      }
      break;
    }

    case StockMovementType.TRANSFERENCIA_DEPOSITO: {
      if (!initialized) {
        throw new BusinessRuleError(`O estoque de "${product.name}" não foi inicializado.`);
      }
      if (!Number.isInteger(quantity) || quantity < 1) {
        throw new BusinessRuleError('Quantidade de transferência deve ser maior que zero.');
      }
      if (warehouseOrigin === warehouseDestination) {
        throw new BusinessRuleError('Selecione depósitos de origem e destino diferentes.');
      }
      const isFromMain = warehouseOrigin.includes('Matriz');
      if (isFromMain) {
        const currentAvailable = physical - reserved;
        if (quantity > currentAvailable) {
          throw new BusinessRuleError(
            `Saldo disponível insuficiente na Matriz (${currentAvailable} ${product.unit}) para transferência.`
          );
        }
        physical -= quantity;
        secondary += quantity;
      } else {
        if (quantity > secondary) {
          throw new BusinessRuleError(
            `Saldo insuficiente no depósito secundário (${secondary} ${product.unit}) para retorno à Matriz.`
          );
        }
        secondary -= quantity;
        physical += quantity;
      }
      break;
    }

    case StockMovementType.AJUSTE_INVENTARIO: {
      const target =
        typeof adjustmentTargetPhysical === 'number' ? adjustmentTargetPhysical : quantity;
      if (!Number.isInteger(target) || target < 0) {
        throw new BusinessRuleError('O saldo ajustado não pode ser negativo.');
      }
      if (target < reserved) {
        throw new BusinessRuleError(
          `O saldo físico ajustado (${target}) não pode ser menor que o estoque reservado em pedidos ativos (${reserved}).`
        );
      }
      effectiveQty = Math.max(1, Math.abs(target - physical));
      physical = target;
      initialized = true;
      break;
    }
  }

  const available = physical - reserved;
  if (physical < 0 || reserved < 0 || available < 0) {
    throw new BusinessRuleError(
      `Operação bloqueada: resultaria em saldo negativo para "${product.name}".`
    );
  }

  return {
    next: {
      stockInitialized: initialized,
      physicalStock: physical,
      secondaryWarehouseStock: secondary,
      reservedStock: reserved,
      availableStock: available,
    },
    deltaQuantity: effectiveQty,
  };
}

/**
 * Validates order transition rules and required billing records (Rule 6 & Section 9).
 */
export function validateOrderTransition(params: {
  order: Order;
  targetStatus: OrderStatus;
  actorRole: UserRole;
  fiscalDocNumber: string;
  externalPartnerRef: string;
  justification: string;
  settings: Pick<OperationalSettings, 'requireFiscalDocForBilling'>;
}): void {
  const {
    order,
    targetStatus,
    actorRole,
    fiscalDocNumber,
    externalPartnerRef,
    justification,
    settings,
  } = params;

  const allowed = getAllowedStatusTransitions(actorRole, order.status);
  if (!allowed.includes(targetStatus)) {
    throw new BusinessRuleError(
      `Transição não permitida: o perfil ${actorRole} não pode alterar o pedido de "${order.status}" para "${targetStatus}".`
    );
  }

  if (
    (targetStatus === OrderStatus.CANCELADO ||
      targetStatus === OrderStatus.RECUSADO ||
      targetStatus === OrderStatus.RASCUNHO) &&
    justification.trim().length < 3
  ) {
    throw new BusinessRuleError(
      'É obrigatório informar uma justificativa detalhada para devolução, recusa ou cancelamento.'
    );
  }

  if (targetStatus === OrderStatus.FATURADO || targetStatus === OrderStatus.CONCLUIDO) {
    const effectiveFiscalDoc = fiscalDocNumber.trim() || order.fiscalDocNumber.trim();
    const effectivePartnerRef = externalPartnerRef.trim() || order.externalPartnerRef.trim();

    if (settings.requireFiscalDocForBilling) {
      if (order.billingRoute === BillingRoute.AGRO_REAL && !effectiveFiscalDoc) {
        throw new BusinessRuleError(
          'Para faturamento Agro Real, informe o número do documento fiscal antes de marcar como Faturado/Concluído.'
        );
      }
      if (
        (order.billingRoute === BillingRoute.REPRESENTACAO_DIRETA ||
          order.billingRoute === BillingRoute.TERCEIRO_FORNECEDOR) &&
        !effectivePartnerRef &&
        !effectiveFiscalDoc
      ) {
        throw new BusinessRuleError(
          'Para pedidos de Representação ou Terceiro, registre o protocolo de encaminhamento à representada/fornecedor ou número fiscal.'
        );
      }
      if (
        order.billingRoute === BillingRoute.MISTO &&
        (!effectiveFiscalDoc || !effectivePartnerRef)
      ) {
        throw new BusinessRuleError(
          'Pedidos de Fluxo Misto exigem tanto o número fiscal dos itens Agro Real quanto o protocolo de encaminhamento dos itens de Representação/Terceiro.'
        );
      }
    }
  }
}

// =========================================================================
// Spreadsheet Import Validation & Preview Engine (Section 10)
// =========================================================================

export type ImportEntityKind = 'PRODUTOS' | 'CLIENTES' | 'ESTOQUE_INICIAL' | 'PEDIDOS_HISTORICOS';

export interface ImportRowValidationResult<T> {
  rowNumber: number;
  valid: boolean;
  isDuplicate: boolean;
  errors: string[];
  normalized?: T;
  rawSummary: string;
}

export interface ImportPreviewReport<T> {
  kind: ImportEntityKind;
  totalRows: number;
  validCount: number;
  errorCount: number;
  duplicateCount: number;
  rows: ImportRowValidationResult<T>[];
}

export interface NormalizedProductImport {
  internalCode: string;
  sku: string;
  name: string;
  category: string;
  brand: string;
  unit: string;
  salePriceCents: number;
  costPriceCents: number;
  minStock: number;
  operationalClassification: OperationalClassification;
  supplierName: string;
  barcode: string;
  description: string;
}

export interface NormalizedClientImport {
  code: string;
  name: string;
  tradeName: string;
  documentType: 'CPF' | 'CNPJ' | 'ISENTO';
  documentNumber: string;
  phone: string;
  whatsapp: string;
  email: string;
  address: string;
  city: string;
  state: string;
  paymentTerms: string[];
  creditLimitCents: number;
  sellerEmail: string;
}

export interface NormalizedInitialStockImport {
  internalCode: string;
  productId: string;
  productName: string;
  physicalQuantity: number;
  referenceDoc: string;
  justification: string;
}

export function previewProductImport(
  rawRows: Record<string, unknown>[],
  existingProducts: Pick<Product, 'internalCode' | 'sku'>[]
): ImportPreviewReport<NormalizedProductImport> {
  const existingCodes = new Set(existingProducts.map((p) => p.internalCode.trim().toUpperCase()));
  const existingSkus = new Set(existingProducts.map((p) => p.sku.trim().toUpperCase()));
  const seenCodesInFile = new Set<string>();

  const rows: ImportRowValidationResult<NormalizedProductImport>[] = rawRows.map((raw, idx) => {
    const rowNumber = idx + 2; // Header is row 1
    const errors: string[] = [];
    let isDuplicate = false;

    const internalCode = sanitizeText(String(raw['codigo_interno'] ?? raw['codigo'] ?? ''), 40).toUpperCase();
    const sku = sanitizeText(String(raw['sku'] ?? internalCode), 60).toUpperCase();
    const name = sanitizeText(String(raw['nome'] ?? raw['nome_comercial'] ?? ''), 160);
    const category = sanitizeText(String(raw['categoria'] ?? ''), 80);
    const brand = sanitizeText(String(raw['marca'] ?? raw['fabricante'] ?? ''), 80);
    const unit = sanitizeText(String(raw['unidade'] ?? 'UN'), 20).toUpperCase();
    const priceRaw = raw['preco_venda'] ?? raw['preco'] ?? '';
    const costRaw = raw['custo_aquisicao'] ?? raw['custo'] ?? '0';
    const minStockRaw = Number(raw['estoque_minimo'] ?? 0);
    const classifRaw = sanitizeText(
      String(raw['classificacao'] ?? 'ESTOQUE_PROPRIO'),
      40
    ).toUpperCase();
    const supplierName = sanitizeText(String(raw['fornecedor'] ?? ''), 140);
    const barcode = sanitizeText(String(raw['codigo_barras'] ?? ''), 60);
    const description = sanitizeText(String(raw['descricao'] ?? ''), 1000);

    if (internalCode.length < 2) errors.push('Código interno obrigatório (mín. 2 caracteres).');
    if (sku.length < 2) errors.push('SKU obrigatório.');
    if (name.length < 2) errors.push('Nome comercial obrigatório.');
    if (category.length < 2) errors.push('Categoria obrigatória.');
    if (brand.length < 1) errors.push('Marca/fabricante obrigatória.');

    const salePriceCents = parseCurrencyToCents(priceRaw as string | number);
    if (String(priceRaw).trim() === '' || salePriceCents <= 0) {
      errors.push('Preço de venda deve ser maior que zero.');
    }
    const costPriceCents = parseCurrencyToCents(costRaw as string | number);
    const minStock = Number.isFinite(minStockRaw) && minStockRaw >= 0 ? Math.floor(minStockRaw) : -1;
    if (minStock < 0) errors.push('Estoque mínimo inválido.');

    const validClassifications = Object.values(OperationalClassification) as string[];
    if (!validClassifications.includes(classifRaw)) {
      errors.push(
        `Classificação inválida "${classifRaw}". Use ESTOQUE_PROPRIO, SOB_ENCOMENDA, REPRESENTACAO ou TERCEIRO.`
      );
    }

    if (internalCode) {
      if (existingCodes.has(internalCode) || existingSkus.has(sku) || seenCodesInFile.has(internalCode)) {
        isDuplicate = true;
        errors.push(`Registro duplicado para código/SKU "${internalCode}".`);
      }
      seenCodesInFile.add(internalCode);
    }

    const valid = errors.length === 0;
    return {
      rowNumber,
      valid,
      isDuplicate,
      errors,
      rawSummary: `${internalCode || 'SEM-COD'} · ${name || 'Sem nome'}`,
      normalized: valid
        ? {
            internalCode,
            sku,
            name,
            category,
            brand,
            unit,
            salePriceCents,
            costPriceCents,
            minStock,
            operationalClassification: classifRaw as OperationalClassification,
            supplierName,
            barcode,
            description,
          }
        : undefined,
    };
  });

  return {
    kind: 'PRODUTOS',
    totalRows: rows.length,
    validCount: rows.filter((r) => r.valid).length,
    errorCount: rows.filter((r) => !r.valid).length,
    duplicateCount: rows.filter((r) => r.isDuplicate).length,
    rows,
  };
}

export function previewClientImport(
  rawRows: Record<string, unknown>[],
  existingClients: Pick<Client, 'code' | 'documentNumber'>[]
): ImportPreviewReport<NormalizedClientImport> {
  const existingCodes = new Set(existingClients.map((c) => c.code.trim().toUpperCase()));
  const existingDocs = new Set(
    existingClients
      .map((c) => c.documentNumber.replace(/\D/g, ''))
      .filter((d) => d.length > 0)
  );
  const seenCodes = new Set<string>();
  const seenDocsInFile = new Set<string>();

  const rows: ImportRowValidationResult<NormalizedClientImport>[] = rawRows.map((raw, idx) => {
    const rowNumber = idx + 2;
    const errors: string[] = [];
    let isDuplicate = false;

    const code = sanitizeText(String(raw['codigo'] ?? ''), 32).toUpperCase();
    const name = sanitizeText(String(raw['nome_razao_social'] ?? raw['nome'] ?? ''), 160);
    const tradeName = sanitizeText(String(raw['nome_propriedade'] ?? raw['fantasia'] ?? ''), 160);
    const docTypeRaw = sanitizeText(String(raw['tipo_documento'] ?? 'CNPJ'), 10).toUpperCase();
    const documentNumber = sanitizeText(String(raw['cpf_cnpj'] ?? raw['documento'] ?? ''), 24);
    const cleanDigits = documentNumber.replace(/\D/g, '');
    const phone = sanitizeText(String(raw['telefone'] ?? ''), 32);
    const whatsapp = sanitizeText(String(raw['whatsapp'] ?? phone), 32);
    const email = sanitizeText(String(raw['email'] ?? ''), 160).toLowerCase();
    const address = sanitizeText(String(raw['endereco'] ?? ''), 240);
    const city = sanitizeText(String(raw['municipio'] ?? raw['cidade'] ?? ''), 100);
    const state = sanitizeText(String(raw['uf'] ?? raw['estado'] ?? 'MG'), 2).toUpperCase();
    const termsRaw = sanitizeText(String(raw['condicoes_pagamento'] ?? 'À Vista PIX/Boleto; 30 dias'), 300);
    const creditLimitCents = parseCurrencyToCents((raw['limite_credito'] ?? 0) as string | number);
    const sellerEmail = sanitizeText(String(raw['email_vendedor'] ?? ''), 160).toLowerCase();

    if (code.length < 2) errors.push('Código do cliente obrigatório.');
    if (name.length < 2) errors.push('Nome ou razão social obrigatório.');
    if (city.length < 2) errors.push('Município obrigatório.');
    if (state.length !== 2) errors.push('UF deve conter 2 caracteres (ex: MG).');
    if (!['CPF', 'CNPJ', 'ISENTO'].includes(docTypeRaw)) {
      errors.push('Tipo de documento deve ser CPF, CNPJ ou ISENTO.');
    }

    if (
      existingCodes.has(code) ||
      seenCodes.has(code) ||
      (cleanDigits.length > 0 &&
        (existingDocs.has(cleanDigits) || seenDocsInFile.has(cleanDigits)))
    ) {
      isDuplicate = true;
      errors.push(
        `Cliente duplicado (código "${code}" ou documento repetido no arquivo/cadastro).`
      );
    }
    if (code) seenCodes.add(code);
    if (cleanDigits) seenDocsInFile.add(cleanDigits);

    const paymentTerms = termsRaw
      .split(/[;,]/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 10);

    const valid = errors.length === 0;
    return {
      rowNumber,
      valid,
      isDuplicate,
      errors,
      rawSummary: `${code || 'SEM-COD'} · ${name || 'Sem nome'} (${city}/${state})`,
      normalized: valid
        ? {
            code,
            name,
            tradeName,
            documentType: docTypeRaw as 'CPF' | 'CNPJ' | 'ISENTO',
            documentNumber,
            phone,
            whatsapp,
            email,
            address,
            city,
            state,
            paymentTerms: paymentTerms.length > 0 ? paymentTerms : ['À Vista PIX/Boleto'],
            creditLimitCents,
            sellerEmail,
          }
        : undefined,
    };
  });

  return {
    kind: 'CLIENTES',
    totalRows: rows.length,
    validCount: rows.filter((r) => r.valid).length,
    errorCount: rows.filter((r) => !r.valid).length,
    duplicateCount: rows.filter((r) => r.isDuplicate).length,
    rows,
  };
}

export function previewInitialStockImport(
  rawRows: Record<string, unknown>[],
  products: Product[]
): ImportPreviewReport<NormalizedInitialStockImport> {
  const byCode = new Map(products.map((p) => [p.internalCode.trim().toUpperCase(), p]));
  const seenCodes = new Set<string>();

  const rows: ImportRowValidationResult<NormalizedInitialStockImport>[] = rawRows.map((raw, idx) => {
    const rowNumber = idx + 2;
    const errors: string[] = [];
    let isDuplicate = false;

    const internalCode = sanitizeText(String(raw['codigo_interno'] ?? raw['codigo'] ?? ''), 40).toUpperCase();
    const qtyNum = Number(raw['saldo_fisico_conferido'] ?? raw['quantidade'] ?? NaN);
    const referenceDoc = sanitizeText(String(raw['documento_referencia'] ?? 'INV-INICIAL'), 80);
    const justification = sanitizeText(
      String(raw['justificativa'] ?? 'Conferência física de implantação do estoque inicial'),
      500
    );

    const product = byCode.get(internalCode);
    if (!internalCode || !product) {
      errors.push(`Produto com código interno "${internalCode || 'vazio'}" não encontrado no catálogo.`);
    } else {
      if (product.operationalClassification !== OperationalClassification.ESTOQUE_PROPRIO) {
        errors.push(
          `Produto "${product.name}" possui classificação ${product.operationalClassification} e não mantém estoque próprio.`
        );
      }
      if (product.stockInitialized) {
        errors.push(`Estoque inicial já implantado para "${product.name}".`);
      }
    }

    if (!Number.isInteger(qtyNum) || qtyNum < 0) {
      errors.push('Saldo físico conferido deve ser um número inteiro maior ou igual a zero.');
    }

    if (internalCode && seenCodes.has(internalCode)) {
      isDuplicate = true;
      errors.push(`Código "${internalCode}" repetido na mesma planilha.`);
    }
    if (internalCode) seenCodes.add(internalCode);

    const valid = errors.length === 0 && Boolean(product);
    return {
      rowNumber,
      valid,
      isDuplicate,
      errors,
      rawSummary: `${internalCode || 'SEM-COD'} · Qtd: ${Number.isFinite(qtyNum) ? qtyNum : '?'}`,
      normalized:
        valid && product
          ? {
              internalCode,
              productId: product.id,
              productName: product.name,
              physicalQuantity: qtyNum,
              referenceDoc,
              justification,
            }
          : undefined,
    };
  });

  return {
    kind: 'ESTOQUE_INICIAL',
    totalRows: rows.length,
    validCount: rows.filter((r) => r.valid).length,
    errorCount: rows.filter((r) => !r.valid).length,
    duplicateCount: rows.filter((r) => r.isDuplicate).length,
    rows,
  };
}

// =========================================================================
// Dashboard & Analytical Aggregations (Section 11 — Strict Revenue Separation)
// =========================================================================

export interface DashboardMetrics {
  totalOrdersCount: number;
  registeredOrdersValueCents: number; // Todos os pedidos ativos (exceto rascunho/cancelado/recusado)
  awaitingProcessingCount: number;    // ENVIADO, EM_ANALISE, AGUARDANDO_DISPONIBILIDADE
  awaitingBillingCount: number;       // AGUARDANDO_FATURAMENTO
  awaitingBillingValueCents: number;
  billedOrdersCount: number;          // FATURADO (faturado, em trânsito/conclusão)
  billedOrdersValueCents: number;
  concludedSalesCount: number;        // CONCLUIDO (vendas efetivamente concluídas!)
  concludedSalesValueCents: number;
  cancelledOrRefusedCount: number;
  belowMinStockCount: number;
  zeroAvailableStockCount: number;
  sellerPerformance: Array<{
    sellerName: string;
    sellerEmail: string;
    ordersCount: number;
    registeredValueCents: number;
    billedOrConcludedValueCents: number;
  }>;
}

export function filterOrdersByDateRange(
  orders: Order[],
  startDate?: Date | null,
  endDate?: Date | null
): Order[] {
  if (!startDate && !endDate) return orders;
  return orders.filter((order) => {
    const created = toValidDate(order.createdAt);
    if (!created) return false;
    if (startDate && created < startDate) return false;
    if (endDate) {
      const endOfDay = new Date(endDate);
      endOfDay.setHours(23, 59, 59, 999);
      if (created > endOfDay) return false;
    }
    return true;
  });
}

export function computeDashboardMetrics(params: {
  orders: Order[];
  products: Product[];
  startDate?: Date | null;
  endDate?: Date | null;
}): DashboardMetrics {
  const { orders, products, startDate, endDate } = params;

  const filteredOrders = filterOrdersByDateRange(orders, startDate, endDate);

  let registeredOrdersValueCents = 0;
  let awaitingProcessingCount = 0;
  let awaitingBillingCount = 0;
  let awaitingBillingValueCents = 0;
  let billedOrdersCount = 0;
  let billedOrdersValueCents = 0;
  let concludedSalesCount = 0;
  let concludedSalesValueCents = 0;
  let cancelledOrRefusedCount = 0;

  const sellerMap = new Map<
    string,
    {
      sellerName: string;
      sellerEmail: string;
      ordersCount: number;
      registeredValueCents: number;
      billedOrConcludedValueCents: number;
    }
  >();

  for (const order of filteredOrders) {
    const isCancelledOrRefused =
      order.status === OrderStatus.CANCELADO || order.status === OrderStatus.RECUSADO;
    const isDraft = order.status === OrderStatus.RASCUNHO;

    if (isCancelledOrRefused) {
      cancelledOrRefusedCount += 1;
      continue;
    }
    if (isDraft) {
      continue;
    }

    registeredOrdersValueCents += order.totalCents;

    if (
      order.status === OrderStatus.ENVIADO ||
      order.status === OrderStatus.EM_ANALISE ||
      order.status === OrderStatus.AGUARDANDO_DISPONIBILIDADE
    ) {
      awaitingProcessingCount += 1;
    } else if (order.status === OrderStatus.AGUARDANDO_FATURAMENTO) {
      awaitingBillingCount += 1;
      awaitingBillingValueCents += order.totalCents;
    } else if (order.status === OrderStatus.FATURADO) {
      billedOrdersCount += 1;
      billedOrdersValueCents += order.totalCents;
    } else if (order.status === OrderStatus.CONCLUIDO) {
      concludedSalesCount += 1;
      concludedSalesValueCents += order.totalCents;
    }

    const sellerKey = order.sellerEmail || order.sellerStaffId || order.sellerName;
    const current = sellerMap.get(sellerKey) ?? {
      sellerName: order.sellerName,
      sellerEmail: order.sellerEmail,
      ordersCount: 0,
      registeredValueCents: 0,
      billedOrConcludedValueCents: 0,
    };
    current.ordersCount += 1;
    current.registeredValueCents += order.totalCents;
    if (order.status === OrderStatus.FATURADO || order.status === OrderStatus.CONCLUIDO) {
      current.billedOrConcludedValueCents += order.totalCents;
    }
    sellerMap.set(sellerKey, current);
  }

  const ownStockActiveProducts = products.filter(
    (p) => p.active && p.operationalClassification === OperationalClassification.ESTOQUE_PROPRIO
  );

  const belowMinStockCount = ownStockActiveProducts.filter(
    (p) => p.stockInitialized && p.availableStock < p.minStock
  ).length;

  const zeroAvailableStockCount = ownStockActiveProducts.filter(
    (p) => !p.stockInitialized || p.availableStock === 0
  ).length;

  return {
    totalOrdersCount: filteredOrders.filter((o) => o.status !== OrderStatus.RASCUNHO).length,
    registeredOrdersValueCents,
    awaitingProcessingCount,
    awaitingBillingCount,
    awaitingBillingValueCents,
    billedOrdersCount,
    billedOrdersValueCents,
    concludedSalesCount,
    concludedSalesValueCents,
    cancelledOrRefusedCount,
    belowMinStockCount,
    zeroAvailableStockCount,
    sellerPerformance: Array.from(sellerMap.values()).sort(
      (a, b) => b.billedOrConcludedValueCents - a.billedOrConcludedValueCents || b.registeredValueCents - a.registeredValueCents
    ),
  };
}

export function aggregateProductSales(params: {
  orders: Order[];
  orderItems: OrderItem[];
  startDate?: Date | null;
  endDate?: Date | null;
}): Array<{
  productId: string;
  productCode: string;
  productName: string;
  category: string;
  brand: string;
  classification: OperationalClassification;
  quantitySold: number;
  billedRevenueCents: number;
  pendingOrdersValueCents: number;
}> {
  const scopedOrders = filterOrdersByDateRange(params.orders, params.startDate, params.endDate);
  const orderStatusMap = new Map(scopedOrders.map((o) => [o.id, o.status]));
  const map = new Map<
    string,
    {
      productId: string;
      productCode: string;
      productName: string;
      category: string;
      brand: string;
      classification: OperationalClassification;
      quantitySold: number;
      billedRevenueCents: number;
      pendingOrdersValueCents: number;
    }
  >();

  for (const item of params.orderItems) {
    const status = orderStatusMap.get(item.orderId);
    if (
      !status ||
      status === OrderStatus.RASCUNHO ||
      status === OrderStatus.CANCELADO ||
      status === OrderStatus.RECUSADO
    ) {
      continue;
    }
    const existing = map.get(item.productId) ?? {
      productId: item.productId,
      productCode: item.productCode,
      productName: item.productName,
      category: item.category,
      brand: item.brand,
      classification: item.operationalClassification,
      quantitySold: 0,
      billedRevenueCents: 0,
      pendingOrdersValueCents: 0,
    };

    if (status === OrderStatus.FATURADO || status === OrderStatus.CONCLUIDO) {
      existing.quantitySold += item.quantity;
      existing.billedRevenueCents += item.lineTotalCents;
    } else {
      existing.pendingOrdersValueCents += item.lineTotalCents;
    }
    map.set(item.productId, existing);
  }

  return Array.from(map.values()).sort((a, b) => b.billedRevenueCents - a.billedRevenueCents || b.quantitySold - a.quantitySold);
}

export function filterMovements(
  movements: StockMovement[],
  filters: {
    productId?: string;
    category?: string;
    movementType?: string;
    startDate?: Date | null;
    endDate?: Date | null;
  }
): StockMovement[] {
  return movements.filter((m) => {
    if (filters.productId && m.productId !== filters.productId) return false;
    if (filters.category && m.category !== filters.category) return false;
    if (filters.movementType && m.movementType !== filters.movementType) return false;
    const d = toValidDate(m.createdAt);
    if (filters.startDate && d && d < filters.startDate) return false;
    if (filters.endDate && d) {
      const end = new Date(filters.endDate);
      end.setHours(23, 59, 59, 999);
      if (d > end) return false;
    }
    return true;
  });
}
