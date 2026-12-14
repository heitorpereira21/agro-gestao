import { OperationalClassification, Product } from './types';

export interface LegacyCatalogBundleItem {
  internalCode: string;
  sku: string;
  name: string;
  category: string;
  brand: string;
  unit: string;
  operationalClassification: OperationalClassification;
  salePriceCents: number;
  priceMatrixCents: number;
  priceUpdatedTableCents: number;
  purchaseCostCents: number;
  transferBps: number;
  arrivalCostCents: number;
  markupBps: number;
  simplesBps: number;
  beforeTaxValueCents: number;
  areaTag: string;
  commercialChannel: string;
  initialStockQty: number | null;
  active: boolean;
  hasPriceConflict: boolean;
  stockQuarantinedReason: string;
}

export interface LegacyInconsistencyItem {
  severity: string;
  category: string;
  code: string;
  name: string;
  source: string;
  detail: string;
}

export interface LegacyBundleData {
  schemaVersion: string;
  extractedAt: string;
  privacySanitized: boolean;
  company: {
    companyName: string;
    legalName: string;
    cnpj: string;
    stateRegistration: string;
    address: string;
    cep: string;
    phone: string;
    email: string;
  };
  stats: {
    matrizRawRows: number;
    precosRawRows: number;
    formacaoRawRows: number;
    uniqueProductsTotal: number;
    activePricedOrStocked: number;
    inactiveUnpriced: number;
    validPositiveStockCount: number;
    quarantinedStockCount: number;
    priceDivergenceCount: number;
    formulaMismatchCount: number;
    inconsistenciesTotal: number;
  };
  catalogItems: LegacyCatalogBundleItem[];
  inconsistencies: LegacyInconsistencyItem[];
  inserviceDeliveries: {
    clientName: string;
    farmName: string;
    closingDateBr: string;
    fiscalDocNumber: string;
    items: Array<{
      code: string;
      productName: string;
      invoicedQty: number;
      deliveries: Array<{ date: string; qty: number }>;
      pendingQty: number;
    }>;
  };
  contas2025: {
    referenceDateBr: string;
    referenceMonth: string;
    bankAccounts: Array<{ id: string; name: string; balanceCents: number }>;
    summaryTotals: {
      totalBalanceCents: number;
      overdueReceivableCents: number;
      futureReceivableCents: number;
      futurePayableCents: number;
      octoberInflowCents: number;
      octoberOutflowCents: number;
      octoberNetCents: number;
    };
    revenuesByMethod: Array<{ method: string; budgetCents: number; realizedCents: number }>;
    expenseCategories: string[];
    identifiedSuppliers: Array<{
      code: string;
      name: string;
      relationshipType:
        | 'REVENDEDOR_AUTORIZADO'
        | 'REPRESENTACAO_COMERCIAL'
        | 'FORNECEDOR_PADRAO'
        | 'FATURAMENTO_DIRETO';
    }>;
    dailyProjection: Array<{
      dateIso: string;
      dateBr: string;
      inflowCents: number;
      outflowCents: number;
      projectedBalanceCents: number;
    }>;
  };
  gestao2025: {
    periodLabel: string;
    annualGoalCents: number;
    monthlyGoalCents: number;
    quarterlyGoalCents: number;
    sellers: Array<{
      sellerName: string;
      octoberCents: number;
      sharePercent: number;
      commissionRateBps: number;
      commissionCents: number;
      discountsCents: number;
    }>;
    channels: Array<{ channel: string; octoberCents: number; sharePercent: number }>;
    categoriesGoals: Array<{
      category: string;
      annualGoalCents: number;
      monthlyGoalCents: number;
      quarterlyGoalCents: number;
      octoberRealizedCents: number;
      quarterlyRealizedCents: number;
    }>;
    physicalSkus: Array<{
      group: string;
      skuName: string;
      qty: number;
      physicalValue: number;
      unit: string;
      revenueCents: number;
    }>;
    auditWarnings: string[];
  };
  commissionPoliciesNonPii: Array<{
    code: string;
    name: string;
    role: string;
    commissionRateBps: number;
    technicalServiceRateBps: number;
    notes: string;
  }>;
}

export type PriceConflictStrategy = 'PREFER_UPDATED' | 'PREFER_MATRIZ';

/**
 * Generates deterministic Firestore document IDs so re-running imports is 100% idempotent
 * (zero duplicate records across reruns).
 */
export function buildStableProductId(internalCode: string): string {
  const safe = internalCode
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]+/g, '_');
  return `legacy_prod_${safe || 'EMPTY'}`.slice(0, 120);
}

export function buildStableSupplierId(code: string): string {
  const safe = code
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]+/g, '_');
  return `legacy_sup_${safe || 'EMPTY'}`.slice(0, 120);
}

export function buildStableStockMovementId(internalCode: string, tag = 'ESTOQUE_INICIAL'): string {
  const safe = internalCode
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]+/g, '_');
  return `legacy_mov_${tag}_${safe || 'EMPTY'}`.slice(0, 120);
}

export function buildStableFinancialId(slug: string): string {
  const safe = slug
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]+/g, '_');
  return `legacy_fin_${safe || 'EMPTY'}`.slice(0, 120);
}

export interface LegacyImportReconciliationPreview {
  totalCatalogItems: number;
  newProductsCount: number;
  existingSkippedOrUpdatedCount: number;
  activeProductsCount: number;
  inactiveUnpricedCount: number;
  validInitialStockCount: number;
  totalInitialStockUnits: number;
  quarantinedStockCount: number;
  priceConflictCount: number;
  resolvedCatalogValuePreviewCents: number;
  preparedItems: Array<
    LegacyCatalogBundleItem & {
      stableId: string;
      alreadyInFirestore: boolean;
      resolvedSalePriceCents: number;
    }
  >;
  inconsistencies: LegacyInconsistencyItem[];
}

export function buildLegacyCatalogPreview(
  bundle: LegacyBundleData,
  existingProducts: Pick<Product, 'id' | 'internalCode'>[],
  priceStrategy: PriceConflictStrategy = 'PREFER_MATRIZ'
): LegacyImportReconciliationPreview {
  const existingById = new Set(existingProducts.map((p) => p.id));
  const existingByCode = new Set(
    existingProducts.map((p) => p.internalCode.trim().toUpperCase())
  );

  let newProductsCount = 0;
  let existingSkippedOrUpdatedCount = 0;
  let activeProductsCount = 0;
  let inactiveUnpricedCount = 0;
  let validInitialStockCount = 0;
  let totalInitialStockUnits = 0;
  let quarantinedStockCount = 0;
  let priceConflictCount = 0;
  let resolvedCatalogValuePreviewCents = 0;

  const preparedItems = bundle.catalogItems.map((item) => {
    const stableId = buildStableProductId(item.internalCode);
    const normCode = item.internalCode.trim().toUpperCase();
    const alreadyInFirestore = existingById.has(stableId) || existingByCode.has(normCode);

    if (alreadyInFirestore) {
      existingSkippedOrUpdatedCount += 1;
    } else {
      newProductsCount += 1;
    }

    let resolvedSalePriceCents = item.salePriceCents;
    if (priceStrategy === 'PREFER_MATRIZ' && item.priceMatrixCents > 0) {
      resolvedSalePriceCents = item.priceMatrixCents;
    } else if (priceStrategy === 'PREFER_UPDATED' && item.priceUpdatedTableCents > 0) {
      resolvedSalePriceCents = item.priceUpdatedTableCents;
    }

    const isActive = resolvedSalePriceCents > 0 || (item.initialStockQty ?? 0) > 0;
    if (isActive) {
      activeProductsCount += 1;
    } else {
      inactiveUnpricedCount += 1;
    }

    if (
      item.operationalClassification === OperationalClassification.ESTOQUE_PROPRIO &&
      typeof item.initialStockQty === 'number' &&
      item.initialStockQty > 0 &&
      !item.stockQuarantinedReason
    ) {
      validInitialStockCount += 1;
      totalInitialStockUnits += item.initialStockQty;
      resolvedCatalogValuePreviewCents += item.initialStockQty * resolvedSalePriceCents;
    }

    if (item.stockQuarantinedReason) {
      quarantinedStockCount += 1;
    }
    if (item.hasPriceConflict) {
      priceConflictCount += 1;
    }

    return {
      ...item,
      stableId,
      alreadyInFirestore,
      resolvedSalePriceCents,
      active: isActive,
    };
  });

  return {
    totalCatalogItems: preparedItems.length,
    newProductsCount,
    existingSkippedOrUpdatedCount,
    activeProductsCount,
    inactiveUnpricedCount,
    validInitialStockCount,
    totalInitialStockUnits,
    quarantinedStockCount,
    priceConflictCount,
    resolvedCatalogValuePreviewCents,
    preparedItems,
    inconsistencies: bundle.inconsistencies,
  };
}
