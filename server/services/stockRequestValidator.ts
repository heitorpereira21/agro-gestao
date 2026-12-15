import { OperationalClassification } from '../../src/domain/types';
import {
  CatalogProductRef,
  ExtractedStockPayload,
  ProposalIntent,
  ValidatedStockExtraction,
  ValidatedStockItem,
} from '../types/whatsappAudio';

const UNIT_ALIASES: Record<string, string> = {
  UN: 'UN',
  UNIDADE: 'UN',
  UNIDADES: 'UN',
  PC: 'UN',
  PECA: 'UN',
  PECAS: 'UN',
  JG: 'JG',
  JOGO: 'JG',
  JOGOS: 'JG',
  CX: 'CX',
  CAIXA: 'CX',
  CAIXAS: 'CX',
  GL: 'GL',
  GALAO: 'GL',
  GALOES: 'GL',
  BOMBONA: 'GL',
  BOMBONAS: 'GL',
  DS: 'DS',
  DOSE: 'DS',
  DOSES: 'DS',
  LT: 'LT',
  L: 'LT',
  LITRO: 'LT',
  LITROS: 'LT',
  MT: 'MT',
  M: 'MT',
  METRO: 'MT',
  METROS: 'MT',
  KG: 'KG',
  QUILO: 'KG',
  QUILOS: 'KG',
};

const INTEGER_ONLY_UNITS = new Set(['UN', 'JG', 'CX', 'DS']);

export function normalizeTextForMatch(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeUnitCode(rawUnit?: string | null): string | null {
  if (!rawUnit) return null;
  const key = normalizeTextForMatch(rawUnit).toUpperCase().replace(/\s+/g, '');
  if (!key) return null;
  return UNIT_ALIASES[key] ?? key;
}

function findCatalogMatches(
  extracted: ExtractedStockPayload,
  catalog: CatalogProductRef[]
): {
  exact: CatalogProductRef | null;
  candidates: CatalogProductRef[];
} {
  const activeCatalog = catalog.filter((p) => p.active);

  if (extracted.matchedProductId) {
    const byId = activeCatalog.find((p) => p.id === extracted.matchedProductId);
    if (byId) {
      return { exact: byId, candidates: [byId] };
    }
  }

  if (extracted.matchedProductCode) {
    const targetCode = normalizeTextForMatch(extracted.matchedProductCode);
    const byCode = activeCatalog.filter(
      (p) =>
        normalizeTextForMatch(p.internalCode) === targetCode ||
        normalizeTextForMatch(p.sku) === targetCode
    );
    if (byCode.length === 1) {
      return { exact: byCode[0], candidates: byCode };
    }
    if (byCode.length > 1) {
      return { exact: null, candidates: byCode.slice(0, 5) };
    }
  }

  const queryNormalized = normalizeTextForMatch(extracted.productQuery);
  if (!queryNormalized) {
    return { exact: null, candidates: [] };
  }

  const directCodeMatches = activeCatalog.filter(
    (p) =>
      normalizeTextForMatch(p.internalCode) === queryNormalized ||
      normalizeTextForMatch(p.sku) === queryNormalized
  );
  if (directCodeMatches.length === 1) {
    return { exact: directCodeMatches[0], candidates: directCodeMatches };
  }

  const queryTokens = queryNormalized.split(' ').filter((t) => t.length >= 2);
  if (queryTokens.length === 0) {
    return { exact: null, candidates: [] };
  }

  const scored = activeCatalog
    .map((prod) => {
      const haystack = normalizeTextForMatch(
        `${prod.internalCode} ${prod.sku} ${prod.name} ${prod.brand} ${prod.category}`
      );
      let hits = 0;
      for (const token of queryTokens) {
        if (haystack.includes(token)) {
          hits += 1;
        }
      }
      const coverage = hits / queryTokens.length;
      return { prod, hits, coverage };
    })
    .filter((item) => item.hits > 0 && item.coverage >= 0.5)
    .sort((a, b) => b.coverage - a.coverage || b.hits - a.hits);

  if (scored.length === 0) {
    return { exact: null, candidates: [] };
  }

  if (scored.length === 1) {
    return { exact: scored[0].prod, candidates: [scored[0].prod] };
  }

  const topScore = scored[0].coverage;
  const topTied = scored.filter((item) => Math.abs(item.coverage - topScore) < 0.05);
  if (topTied.length === 1 && scored[0].coverage >= 0.8) {
    return { exact: topTied[0].prod, candidates: scored.slice(0, 5).map((s) => s.prod) };
  }

  return {
    exact: null,
    candidates: scored.slice(0, 5).map((s) => s.prod),
  };
}

/**
 * Resolves every item of a multi-product order against the active catalog.
 * Never invents products: unresolved or ambiguous items stay null with a candidate list.
 */
export function validateOrderItems(
  extracted: ExtractedStockPayload,
  catalog: CatalogProductRef[]
): ValidatedStockItem[] {
  const rawItems = extracted.items ?? [];

  return rawItems.slice(0, 20).map((item) => {
    const pseudoPayload: ExtractedStockPayload = {
      operation: extracted.operation,
      productQuery: item.productQuery,
      matchedProductId: item.matchedProductId,
      matchedProductCode: item.matchedProductCode,
      quantity: item.quantity,
      unit: item.unit,
      notes: item.notes ?? '',
      ambiguities: [],
      confidence: extracted.confidence,
    };

    const { exact, candidates } = findCatalogMatches(pseudoPayload, catalog);
    const itemAmbiguities: string[] = [];

    if (!exact) {
      if (candidates.length > 1) {
        itemAmbiguities.push(
          `Item "${item.productQuery || 'sem nome'}": mais de um produto compatível (${candidates
            .map((c) => c.internalCode)
            .join(', ')}); requer seleção manual.`
        );
      } else {
        itemAmbiguities.push(
          `Item "${item.productQuery || 'sem nome'}": produto não identificado no catálogo ativo.`
        );
      }
    }

    let itemQuantity = item.quantity;
    if (itemQuantity === null || !Number.isFinite(itemQuantity) || itemQuantity <= 0) {
      itemQuantity = null;
      itemAmbiguities.push(
        `Item "${item.productQuery || 'sem nome'}": quantidade ausente ou inválida.`
      );
    } else if (
      exact &&
      INTEGER_ONLY_UNITS.has(exact.unit.toUpperCase()) &&
      !Number.isInteger(itemQuantity)
    ) {
      itemAmbiguities.push(
        `Item "${exact.internalCode}": quantidade fracionada (${itemQuantity}) para unidade ${exact.unit}.`
      );
    }

    const normalizedItemUnit = normalizeUnitCode(item.unit);
    if (exact && normalizedItemUnit && normalizeUnitCode(exact.unit) !== normalizedItemUnit) {
      itemAmbiguities.push(
        `Item "${exact.internalCode}": unidade informada (${normalizedItemUnit}) diverge da cadastrada (${exact.unit}).`
      );
    }

    return {
      productQuery: item.productQuery,
      matchedProduct: exact
        ? {
            id: exact.id,
            internalCode: exact.internalCode,
            name: exact.name,
            unit: exact.unit,
            salePriceCents: exact.salePriceCents,
            operationalClassification: exact.operationalClassification,
          }
        : null,
      candidateProducts: candidates.map((c) => ({
        id: c.id,
        internalCode: c.internalCode,
        name: c.name,
        unit: c.unit,
      })),
      quantity: itemQuantity,
      unit: normalizedItemUnit ?? (exact ? exact.unit : null),
      unitPriceCents: null,
      notes: item.notes ?? '',
      ambiguities: itemAmbiguities,
    };
  });
}

/**
 * Deterministically validates AI extraction against the active catalog without inventing missing values.
 * Marks ambiguities clearly for human administrator review.
 */
export function validateExtractedStockRequest(
  extracted: ExtractedStockPayload,
  catalog: CatalogProductRef[]
): ValidatedStockExtraction {
  const ambiguities = new Set<string>(
    extracted.ambiguities.map((a) => a.trim()).filter(Boolean)
  );

  let intent: ProposalIntent =
    extracted.intent ??
    ((extracted.items?.length ?? 0) > 0 ? 'PEDIDO' : 'MOVIMENTACAO_ESTOQUE');

  // Nada utilizável na mensagem (operação indefinida, sem produto, quantidade ou itens):
  // trata como INDEFINIDA para que o fluxo peça esclarecimento em vez de criar
  // uma proposta pendente vazia.
  if (
    intent === 'MOVIMENTACAO_ESTOQUE' &&
    extracted.operation === 'INDEFINIDA' &&
    (extracted.items?.length ?? 0) === 0 &&
    !extracted.productQuery.trim() &&
    extracted.quantity === null
  ) {
    intent = 'INDEFINIDA';
  }

  const validatedItems = validateOrderItems(extracted, catalog);
  if (intent === 'PEDIDO') {
    if (validatedItems.length === 0) {
      ambiguities.add('Pedido sem itens identificados; confirme os produtos e quantidades.');
    }
    for (const item of validatedItems) {
      for (const warning of item.ambiguities) {
        ambiguities.add(warning);
      }
    }
  }

  const { exact, candidates } = findCatalogMatches(extracted, catalog);

  // Para PEDIDO com itens, a validação é feita item a item (validatedItems);
  // não penalizamos a proposta pelos campos únicos legados.
  const isItemizedOrder = intent === 'PEDIDO' && validatedItems.length > 0;

  if (!exact && !isItemizedOrder) {
    if (candidates.length > 1) {
      ambiguities.add(
        `Mais de um produto compatível encontrado (${candidates.map((c) => c.internalCode).join(', ')}); requer seleção manual.`
      );
    } else {
      ambiguities.add(
        extracted.productQuery
          ? `Produto "${extracted.productQuery}" não identificado de forma inequívoca no catálogo ativo.`
          : 'Produto não identificado na transcrição.'
      );
    }
  }

  if (extracted.operation === 'INDEFINIDA' && !isItemizedOrder) {
    ambiguities.add(
      'Tipo de operação de estoque ou necessidade de compra não ficou claro no áudio.'
    );
  }

  let validatedQuantity: number | null = extracted.quantity;
  if (isItemizedOrder) {
    // Quantidade única é opcional em pedidos multi-item.
    if (
      validatedQuantity === null ||
      !Number.isFinite(validatedQuantity) ||
      validatedQuantity <= 0
    ) {
      validatedQuantity = null;
    }
  } else if (
    validatedQuantity === null ||
    !Number.isFinite(validatedQuantity) ||
    validatedQuantity <= 0
  ) {
    validatedQuantity = null;
    ambiguities.add('Quantidade ausente, zero ou ambígua; não foi estimada automaticamente.');
  } else if (
    exact &&
    INTEGER_ONLY_UNITS.has(exact.unit.toUpperCase()) &&
    !Number.isInteger(validatedQuantity)
  ) {
    ambiguities.add(
      `Quantidade fracionada (${validatedQuantity}) para produto controlado em ${exact.unit}; confirmar valor inteiro.`
    );
  }

  const normalizedUnit = normalizeUnitCode(extracted.unit);
  if (exact && normalizedUnit && normalizeUnitCode(exact.unit) !== normalizedUnit) {
    ambiguities.add(
      `Unidade informada (${normalizedUnit}) diverge da unidade cadastrada no produto (${exact.unit}).`
    );
  } else if (!normalizedUnit && !exact) {
    ambiguities.add('Unidade de medida não informada.');
  }

  if (
    exact &&
    exact.operationalClassification !== OperationalClassification.ESTOQUE_PROPRIO &&
    ['ENTRADA', 'SAIDA', 'TRANSFERENCIA', 'AJUSTE'].includes(extracted.operation)
  ) {
    ambiguities.add(
      `Produto ${exact.internalCode} possui classificação ${exact.operationalClassification} e não movimenta estoque físico próprio.`
    );
  }

  const ambiguityList = Array.from(ambiguities);

  const itemsReady =
    !isItemizedOrder ||
    validatedItems.every((item) => item.matchedProduct !== null && item.quantity !== null);

  const baseReady = isItemizedOrder
    ? itemsReady && validatedItems.length > 0
    : exact !== null &&
      validatedQuantity !== null &&
      extracted.operation !== 'INDEFINIDA';

  const validationStatus =
    ambiguityList.length === 0 && baseReady ? 'READY_FOR_REVIEW' : 'NEEDS_DISAMBIGUATION';

  return {
    operation: extracted.operation,
    intent,
    validatedItems,
    productQuery: extracted.productQuery,
    customerQuery: extracted.customerQuery ?? null,
    matchedClient: null,
    candidateClients: [],
    matchedProduct: exact
      ? {
          id: exact.id,
          internalCode: exact.internalCode,
          name: exact.name,
          unit: exact.unit,
          operationalClassification: exact.operationalClassification,
        }
      : null,
    candidateProducts: candidates.map((c) => ({
      id: c.id,
      internalCode: c.internalCode,
      name: c.name,
      unit: c.unit,
    })),
    quantity: validatedQuantity,
    unit: normalizedUnit ?? (exact ? exact.unit : null),
    unitPriceCents: extracted.unitPrice ?? null,
    notes: extracted.notes,
    ambiguities: ambiguityList,
    validationStatus,
    aiConfidence: extracted.confidence,
  };
}
