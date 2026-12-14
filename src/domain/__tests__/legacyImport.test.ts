import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildLegacyCatalogPreview,
  buildStableFinancialId,
  buildStableProductId,
  buildStableStockMovementId,
  buildStableSupplierId,
  LegacyBundleData,
} from '../legacyImport';
import { productFormSchema } from '../schemas';
import { OperationalClassification, Product } from '../types';

function makeMockBundle(): LegacyBundleData {
  return {
    schemaVersion: '1.0.0',
    extractedAt: '2026-12-07T00:00:00Z',
    privacySanitized: true,
    company: {
      companyName: 'Agro Real',
      legalName: 'Z.I.M REPRESENTAÇÃO COMERCIAL LTDA',
      cnpj: '23.553.651/0001-04',
      stateRegistration: '0045981560045',
      address: 'ROD BR-040 KM 794',
      cep: '36033-005',
      phone: '(32) 99955-8451',
      email: 'agroreal23@gmail.com',
    },
    stats: {
      matrizRawRows: 4,
      precosRawRows: 2,
      formacaoRawRows: 1,
      uniqueProductsTotal: 4,
      activePricedOrStocked: 3,
      inactiveUnpriced: 1,
      validPositiveStockCount: 1,
      quarantinedStockCount: 2,
      priceDivergenceCount: 1,
      formulaMismatchCount: 0,
      inconsistenciesTotal: 3,
    },
    catalogItems: [
      {
        internalCode: '5',
        sku: '5',
        name: 'Item Código Curto Válido',
        category: 'Peças DeLaval',
        brand: 'DeLaval',
        unit: 'UN',
        operationalClassification: OperationalClassification.ESTOQUE_PROPRIO,
        salePriceCents: 1500,
        priceMatrixCents: 1400,
        priceUpdatedTableCents: 1500,
        purchaseCostCents: 900,
        transferBps: 500,
        arrivalCostCents: 945,
        markupBps: 4500,
        simplesBps: 980,
        beforeTaxValueCents: 1353,
        areaTag: 'LOJA',
        commercialChannel: 'BALCÃO/LOJA',
        initialStockQty: 12,
        active: true,
        hasPriceConflict: true,
        stockQuarantinedReason: '',
      },
      {
        internalCode: '1002',
        sku: '1002',
        name: 'Item Sem Preço e Sem Saldo',
        category: 'Diversos',
        brand: 'Diversos',
        unit: 'UN',
        operationalClassification: OperationalClassification.ESTOQUE_PROPRIO,
        salePriceCents: 0,
        priceMatrixCents: 0,
        priceUpdatedTableCents: 0,
        purchaseCostCents: 0,
        transferBps: 0,
        arrivalCostCents: 0,
        markupBps: 0,
        simplesBps: 0,
        beforeTaxValueCents: 0,
        areaTag: 'LOJA',
        commercialChannel: 'BALCÃO/LOJA',
        initialStockQty: null,
        active: false,
        hasPriceConflict: false,
        stockQuarantinedReason: '',
      },
      {
        internalCode: 'NEG01',
        sku: 'NEG01',
        name: 'Item Estoque Negativo em Quarentena',
        category: 'Diversos',
        brand: 'Diversos',
        unit: 'UN',
        operationalClassification: OperationalClassification.ESTOQUE_PROPRIO,
        salePriceCents: 5000,
        priceMatrixCents: 5000,
        priceUpdatedTableCents: 0,
        purchaseCostCents: 0,
        transferBps: 0,
        arrivalCostCents: 0,
        markupBps: 0,
        simplesBps: 0,
        beforeTaxValueCents: 0,
        areaTag: 'LOJA',
        commercialChannel: 'BALCÃO/LOJA',
        initialStockQty: null,
        active: true,
        hasPriceConflict: false,
        stockQuarantinedReason: 'Estoque negativo na MATRIZ (-4)',
      },
      {
        internalCode: 'ART99',
        sku: 'ART99',
        name: 'Item Estoque Artificial 10M',
        category: 'Representação',
        brand: 'CRV Lagoa',
        unit: 'DOSE',
        operationalClassification: OperationalClassification.REPRESENTACAO,
        salePriceCents: 2000,
        priceMatrixCents: 2000,
        priceUpdatedTableCents: 0,
        purchaseCostCents: 0,
        transferBps: 0,
        arrivalCostCents: 0,
        markupBps: 0,
        simplesBps: 0,
        beforeTaxValueCents: 0,
        areaTag: 'SEMEN',
        commercialChannel: 'REPRESENTACAO',
        initialStockQty: null,
        active: true,
        hasPriceConflict: false,
        stockQuarantinedReason: 'Estoque artificial (10000000)',
      },
    ],
    inconsistencies: [
      {
        severity: 'ALTA',
        category: 'ESTOQUE_NEGATIVO',
        code: 'NEG01',
        name: 'Item Estoque Negativo em Quarentena',
        source: 'MATRIZ',
        detail: 'Saldo -4',
      },
    ],
    inserviceDeliveries: {
      clientName: 'Luiz',
      farmName: 'Fazenda',
      closingDateBr: '01/12/2026',
      fiscalDocNumber: '00001809',
      items: [],
    },
    contas2025: {
      referenceDateBr: '30/11/2026',
      referenceMonth: 'OUTUBRO',
      bankAccounts: [],
      summaryTotals: {
        totalBalanceCents: 0,
        overdueReceivableCents: 0,
        futureReceivableCents: 0,
        futurePayableCents: 0,
        octoberInflowCents: 0,
        octoberOutflowCents: 0,
        octoberNetCents: 0,
      },
      revenuesByMethod: [],
      expenseCategories: [],
      identifiedSuppliers: [],
      dailyProjection: [],
    },
    gestao2025: {
      periodLabel: '2025',
      annualGoalCents: 0,
      monthlyGoalCents: 0,
      quarterlyGoalCents: 0,
      sellers: [],
      channels: [],
      categoriesGoals: [],
      physicalSkus: [],
      auditWarnings: [],
    },
    commissionPoliciesNonPii: [],
  };
}

describe('Legacy Safe & Idempotent Reconciliation Rules', () => {
  it('builds deterministic Firestore IDs for idempotent re-runs', () => {
    expect(buildStableProductId('5')).toBe('legacy_prod_5');
    expect(buildStableProductId('  DLV-101/A ')).toBe('legacy_prod_DLV-101_A');
    expect(buildStableSupplierId('DELAVAL')).toBe('legacy_sup_DELAVAL');
    expect(buildStableStockMovementId('5', 'MATRIZ_INICIAL')).toBe(
      'legacy_mov_MATRIZ_INICIAL_5'
    );
    expect(buildStableFinancialId('ATRASADOS_TOTAL')).toBe('legacy_fin_ATRASADOS_TOTAL');
  });

  it('allows 1-character legacy product codes like "5" in productFormSchema', () => {
    const parsed = productFormSchema.safeParse({
      internalCode: '5',
      sku: '5',
      name: 'Produto Código 5',
      category: 'Peças',
      brand: 'DeLaval',
      unit: 'UN',
      salePriceInput: '15,00',
      operationalClassification: OperationalClassification.ESTOQUE_PROPRIO,
      minStock: 0,
    });
    expect(parsed.success).toBe(true);
  });

  it('reconciles price conflicts, keeps R$ 0,00 inactive, quarantines anomalies, and detects existing products', () => {
    const bundle = makeMockBundle();
    const existing: Pick<Product, 'id' | 'internalCode'>[] = [
      { id: 'legacy_prod_1002', internalCode: '1002' },
    ];

    const preferUpdated = buildLegacyCatalogPreview(bundle, existing, 'PREFER_UPDATED');
    expect(preferUpdated.totalCatalogItems).toBe(4);
    expect(preferUpdated.existingSkippedOrUpdatedCount).toBe(1);
    expect(preferUpdated.newProductsCount).toBe(3);
    expect(preferUpdated.activeProductsCount).toBe(3);
    expect(preferUpdated.inactiveUnpricedCount).toBe(1);
    expect(preferUpdated.validInitialStockCount).toBe(1);
    expect(preferUpdated.totalInitialStockUnits).toBe(12);
    expect(preferUpdated.quarantinedStockCount).toBe(2);
    expect(preferUpdated.priceConflictCount).toBe(1);
    expect(preferUpdated.preparedItems[0].resolvedSalePriceCents).toBe(1500);
    expect(preferUpdated.preparedItems[1].active).toBe(false);

    const preferMatriz = buildLegacyCatalogPreview(bundle, existing, 'PREFER_MATRIZ');
    expect(preferMatriz.preparedItems[0].resolvedSalePriceCents).toBe(1400);
  });

  it('validates the real extracted public/data/legacy_bundle.json has zero CPFs and exact verified counts', () => {
    const bundlePath = path.resolve(process.cwd(), 'public/data/legacy_bundle.json');
    expect(fs.existsSync(bundlePath)).toBe(true);
    const rawText = fs.readFileSync(bundlePath, 'utf-8');

    // Privacy guard: zero CPF patterns anywhere in public bundle
    const cpfRegex = /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/;
    expect(cpfRegex.test(rawText)).toBe(false);

    const bundle = JSON.parse(rawText) as LegacyBundleData;
    expect(bundle.privacySanitized).toBe(true);
    expect(bundle.catalogItems.length).toBe(11550);
    expect(bundle.contas2025.dailyProjection.length).toBe(171);

    // Ensure MATRIZ table headers and section dividers were never imported as products
    const codes = new Set(bundle.catalogItems.map((c) => c.internalCode));
    expect(codes.has('FNOME DO PRODUTO')).toBe(false);
    expect(codes.has('CONVENCIONAL')).toBe(false);
    expect(codes.has('SEXADO')).toBe(false);
    expect(bundle.catalogItems.some((c) => c.internalCode.startsWith('RAÇA:'))).toBe(false);

    // Ensure wrapped/recovered MATRIZ initial stocks are intact
    const item723 = bundle.catalogItems.find((c) => c.internalCode === '723');
    const item1331 = bundle.catalogItems.find((c) => c.internalCode === '1331');
    const itemAb04 = bundle.catalogItems.find((c) => c.internalCode === 'AB04');
    const item40506 = bundle.catalogItems.find((c) => c.internalCode === '40506');
    expect(item723?.initialStockQty).toBe(7);
    expect(item723?.name).toContain('TAMPA DO COLETOR 450CC');
    expect(item1331?.initialStockQty).toBe(9);
    expect(itemAb04?.initialStockQty).toBe(100);
    expect(item40506?.initialStockQty).toBe(16);

    const preview = buildLegacyCatalogPreview(bundle, [], 'PREFER_UPDATED');
    expect(preview.validInitialStockCount).toBe(525);
    expect(preview.totalInitialStockUnits).toBe(8139);
    expect(preview.quarantinedStockCount).toBe(48);
    expect(preview.priceConflictCount).toBe(228);
    expect(preview.inactiveUnpricedCount).toBe(10278);
    expect(preview.activeProductsCount).toBe(1272);
  });
});
