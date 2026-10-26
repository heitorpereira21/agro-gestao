import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  centsToDecimalInput,
  formatCurrency,
  parseCurrencyToCents,
} from '../../lib/utils';
import {
  aggregateProductSales,
  BusinessRuleError,
  computeDashboardMetrics,
  computeStockTransition,
  evaluateOrderDraft,
  previewClientImport,
  previewInitialStockImport,
  previewProductImport,
  validateOrderTransition,
} from '../businessRules';
import {
  assertPermission,
  AuthorizationError,
  canAccessClientRecord,
  canAccessOrderRecord,
  canAccessSection,
  canSellerEditOrderContents,
  canViewCostPrice,
  getAllowedStatusTransitions,
} from '../permissions';
import { productFormSchema } from '../schemas';
import {
  BillingRoute,
  FulfillmentStatus,
  OperationalClassification,
  Order,
  OrderItem,
  OrderStatus,
  Product,
  StockMovementType,
  UserRole,
} from '../types';

function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: 'prod_1',
    internalCode: 'DLV-001',
    sku: 'SKU-DLV-001',
    name: 'Jogo de Teteiras DeLaval Silicone',
    description: 'Conjunto 4x1 original',
    category: 'Peças de Ordenha',
    brand: 'DeLaval',
    unit: 'JG',
    barcode: '7890001112223',
    imageUrl: '',
    salePriceCents: 38900, // R$ 389,00
    operationalClassification: OperationalClassification.ESTOQUE_PROPRIO,
    stockInitialized: true,
    physicalStock: 20,
    secondaryWarehouseStock: 0,
    reservedStock: 2,
    availableStock: 18,
    minStock: 5,
    supplierId: 'sup_dlv',
    supplierName: 'DeLaval Ltda',
    commercialInfo: '',
    internalNotes: '',
    maxDiscountBps: 1000, // 10%
    active: true,
    isDemo: false,
    authorizedEmails: ['hpff999@gmail.com'],
    createdByUid: 'uid_admin',
    ...overrides,
  };
}

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'ord_1',
    orderNumber: 'PED-2026-10001',
    clientId: 'cli_1',
    clientName: 'Fazenda Boa Esperança',
    clientDocument: '12.345.678/0001-90',
    clientCityState: 'Juiz de Fora/MG',
    sellerStaffId: 'stf_v1',
    sellerName: 'Marcos Vendedor',
    sellerEmail: 'marcos@agroreal.exemplo.br',
    status: OrderStatus.AGUARDANDO_FATURAMENTO,
    billingRoute: BillingRoute.AGRO_REAL,
    itemCount: 1,
    subtotalCents: 77800,
    discountCents: 0,
    discountReason: '',
    totalCents: 77800,
    paymentTerms: 'Boleto 30 dias',
    notes: '',
    billingNotes: '',
    returnReason: '',
    fiscalDocNumber: '',
    fiscalDocKey: '',
    externalPartnerRef: '',
    billedAtIso: '',
    billedByName: '',
    stockReserved: true,
    stockDeducted: false,
    hasOwnStockItems: true,
    hasOnDemandItems: false,
    hasRepresentationItems: false,
    hasThirdPartyItems: false,
    isDemo: false,
    authorizedEmails: ['hpff999@gmail.com'],
    createdByUid: 'uid_v1',
    createdAt: new Date('2026-03-10T10:00:00Z'),
    ...overrides,
  };
}

describe('1. Autenticação, RBAC e Isolamento de Permissões por Perfil', () => {
  it('restringe custo de aquisição e auditoria exclusivamente ao Administrador', () => {
    expect(canViewCostPrice(UserRole.ADMINISTRADOR)).toBe(true);
    expect(canViewCostPrice(UserRole.VENDEDOR)).toBe(false);
    expect(canViewCostPrice(UserRole.ESTOQUISTA)).toBe(false);
    expect(canViewCostPrice(UserRole.FATURAMENTO)).toBe(false);

    expect(() =>
      assertPermission(UserRole.VENDEDOR, 'MANAGE_USERS', 'gerenciar usuários')
    ).toThrow(AuthorizationError);
    expect(() =>
      assertPermission(UserRole.ESTOQUISTA, 'PROCESS_BILLING', 'faturar pedidos')
    ).toThrow(AuthorizationError);
  });

  it('isola carteira de clientes e pedidos entre os vendedores, liberando leitura para Faturamento/Admin', () => {
    const client = {
      sellerEmail: 'vendedor1@agroreal.com',
      sellerStaffId: 'stf_1',
    };
    expect(
      canAccessClientRecord(UserRole.VENDEDOR, 'vendedor1@agroreal.com', 'stf_1', client)
    ).toBe(true);
    expect(
      canAccessClientRecord(UserRole.VENDEDOR, 'vendedor2@agroreal.com', 'stf_2', client)
    ).toBe(false);
    expect(
      canAccessClientRecord(UserRole.FATURAMENTO, 'faturamento@agroreal.com', 'stf_fat', client)
    ).toBe(true);
    expect(
      canAccessOrderRecord(UserRole.VENDEDOR, 'vendedor2@agroreal.com', 'stf_2', client)
    ).toBe(false);
  });

  it('bloqueia acesso a seções não autorizadas e impede edição de pedido enviado pelo vendedor', () => {
    expect(canAccessSection(UserRole.VENDEDOR, 'auditoria')).toBe(false);
    expect(canAccessSection(UserRole.VENDEDOR, 'novo-pedido')).toBe(true);
    expect(canAccessSection(UserRole.ESTOQUISTA, 'estoque')).toBe(true);
    expect(canAccessSection(UserRole.FATURAMENTO, 'faturamento')).toBe(true);

    expect(canSellerEditOrderContents(UserRole.VENDEDOR, OrderStatus.RASCUNHO)).toBe(true);
    expect(canSellerEditOrderContents(UserRole.VENDEDOR, OrderStatus.ENVIADO)).toBe(false);
    expect(canSellerEditOrderContents(UserRole.VENDEDOR, OrderStatus.FATURADO)).toBe(false);
  });
});

describe('2. Cadastro de Produtos e Classificações Operacionais', () => {
  it('valida schema de produto e exige campos obrigatórios', () => {
    const valid = productFormSchema.safeParse({
      internalCode: 'CRV-900',
      sku: 'SKU-CRV-900',
      name: 'Sêmen Bovino Girolando Provado',
      category: 'Genética e Reprodução',
      brand: 'CRV Lagoa',
      unit: 'DS',
      salePriceInput: '95,50',
      costPriceInput: '0,00',
      operationalClassification: OperationalClassification.REPRESENTACAO,
      minStock: 0,
    });
    expect(valid.success).toBe(true);

    const invalid = productFormSchema.safeParse({
      internalCode: 'A',
      sku: '',
      name: '',
      category: '',
      brand: '',
      unit: '',
      salePriceInput: '',
      operationalClassification: OperationalClassification.ESTOQUE_PROPRIO,
      minStock: -3,
    });
    expect(invalid.success).toBe(false);
  });

  it('impede movimentação física de estoque em produtos de Representação ou Terceiro', () => {
    const repProduct = makeProduct({
      name: 'Sêmen CRV Lagoa',
      operationalClassification: OperationalClassification.REPRESENTACAO,
      physicalStock: 0,
      reservedStock: 0,
      availableStock: 0,
    });

    expect(() =>
      computeStockTransition({
        product: repProduct,
        movementType: StockMovementType.ENTRADA_RECEBIMENTO,
        quantity: 50,
      })
    ).toThrow(BusinessRuleError);

    const thirdPartyProduct = makeProduct({
      name: 'Tanque Resfriador Expedição Direta',
      operationalClassification: OperationalClassification.TERCEIRO,
    });

    expect(() =>
      computeStockTransition({
        product: thirdPartyProduct,
        movementType: StockMovementType.SAIDA_AUTORIZADA,
        quantity: 1,
      })
    ).toThrow(BusinessRuleError);
  });
});

describe('3. Importação de Planilhas Excel/CSV: Validação e Detecção de Duplicidade', () => {
  it('valida linhas de produtos, converte moeda pt-BR e bloqueia códigos/SKUs duplicados', () => {
    const existing = [{ internalCode: 'DLV-001', sku: 'SKU-DLV-001' }];
    const sheetRows = [
      {
        codigo_interno: 'DLV-002',
        sku: 'SKU-DLV-002',
        nome_comercial: 'Detergente Alcalino Clorado 20L',
        categoria: 'Higiene de Ordenha',
        marca: 'DeLaval',
        unidade: 'GL',
        preco_venda: '315,90',
        custo_aquisicao: '198,00',
        estoque_minimo: 8,
        classificacao: 'ESTOQUE_PROPRIO',
      },
      {
        codigo_interno: 'DLV-001', // Duplicado com banco existente
        sku: 'SKU-DLV-001',
        nome_comercial: 'Produto Duplicado',
        categoria: 'Peças',
        marca: 'DeLaval',
        unidade: 'UN',
        preco_venda: '100,00',
        classificacao: 'ESTOQUE_PROPRIO',
      },
      {
        codigo_interno: 'ERR-01',
        sku: 'SKU-ERR-01',
        nome_comercial: 'Produto Preço Zero',
        categoria: 'Peças',
        marca: 'DeLaval',
        unidade: 'UN',
        preco_venda: '0,00', // Inválido
        classificacao: 'CLASSIFICACAO_INEXISTENTE',
      },
    ];

    const preview = previewProductImport(sheetRows, existing);
    expect(preview.totalRows).toBe(3);
    expect(preview.validCount).toBe(1);
    expect(preview.duplicateCount).toBe(1);
    expect(preview.errorCount).toBe(2);
    expect(preview.rows[0].normalized?.salePriceCents).toBe(31590);
  });

  it('valida importação de clientes e implantação de estoque inicial', () => {
    const clientPreview = previewClientImport(
      [
        {
          codigo: 'CLI-500',
          nome_razao_social: 'Fazenda Cachoeira Ltda',
          tipo_documento: 'CNPJ',
          cpf_cnpj: '11.222.333/0001-44',
          municipio: 'Lima Duarte',
          uf: 'MG',
          limite_credito: '40000,00',
        },
      ],
      []
    );
    expect(clientPreview.validCount).toBe(1);
    expect(clientPreview.rows[0].normalized?.creditLimitCents).toBe(4000000);

    const uninitProd = makeProduct({
      id: 'prod_uninit',
      internalCode: 'DLV-777',
      stockInitialized: false,
      physicalStock: 0,
      reservedStock: 0,
      availableStock: 0,
    });
    const stockPreview = previewInitialStockImport(
      [{ codigo_interno: 'DLV-777', saldo_fisico_conferido: 34 }],
      [uninitProd]
    );
    expect(stockPreview.validCount).toBe(1);
    expect(stockPreview.rows[0].normalized?.physicalQuantity).toBe(34);
  });
});

describe('4. Controle de Estoque: Implantação, Entradas, Saídas, Transferências e Ajustes', () => {
  it('implanta estoque inicial sem permitir dupla inicialização e mantém invariante físico - reservado = disponível', () => {
    const freshProduct = makeProduct({
      stockInitialized: false,
      physicalStock: 0,
      reservedStock: 0,
      availableStock: 0,
    });

    const initStep = computeStockTransition({
      product: freshProduct,
      movementType: StockMovementType.ESTOQUE_INICIAL,
      quantity: 25,
    });
    expect(initStep.next.stockInitialized).toBe(true);
    expect(initStep.next.physicalStock).toBe(25);
    expect(initStep.next.availableStock).toBe(25);

    // Dupla inicialização deve ser bloqueada
    expect(() =>
      computeStockTransition({
        product: { ...freshProduct, ...initStep.next },
        movementType: StockMovementType.ESTOQUE_INICIAL,
        quantity: 10,
      })
    ).toThrow(BusinessRuleError);

    // Entrada por recebimento (+15 => 40)
    const entryStep = computeStockTransition({
      product: { ...freshProduct, ...initStep.next },
      movementType: StockMovementType.ENTRADA_RECEBIMENTO,
      quantity: 15,
    });
    expect(entryStep.next.physicalStock).toBe(40);
    expect(entryStep.next.availableStock).toBe(40);

    // Saída operacional autorizada (-6 => 34)
    const exitStep = computeStockTransition({
      product: { ...freshProduct, ...entryStep.next },
      movementType: StockMovementType.SAIDA_AUTORIZADA,
      quantity: 6,
    });
    expect(exitStep.next.physicalStock).toBe(34);
    expect(exitStep.next.availableStock).toBe(34);

    // Transferência entre depósitos (Matriz -> Unidade Auxiliar: -4 na Matriz, +4 no secundário)
    const transferStep = computeStockTransition({
      product: { ...freshProduct, ...exitStep.next },
      movementType: StockMovementType.TRANSFERENCIA_DEPOSITO,
      quantity: 4,
      warehouseOrigin: 'Depósito Matriz BR-040',
      warehouseDestination: 'Unidade Auxiliar / Exposição',
    });
    expect(transferStep.next.physicalStock).toBe(30);
    expect(transferStep.next.secondaryWarehouseStock).toBe(4);
    expect(transferStep.next.availableStock).toBe(30);
  });

  it('bloqueia saída ou ajuste de inventário que viole reservas ativas ou gere estoque negativo', () => {
    const prodWithReservation = makeProduct({
      physicalStock: 10,
      reservedStock: 4,
      availableStock: 6,
    });

    // Tentar retirar 7 quando apenas 6 estão disponíveis deve falhar
    expect(() =>
      computeStockTransition({
        product: prodWithReservation,
        movementType: StockMovementType.SAIDA_AUTORIZADA,
        quantity: 7,
      })
    ).toThrow(BusinessRuleError);

    // Ajustar inventário físico para 3 (menor que 4 reservados) deve falhar
    expect(() =>
      computeStockTransition({
        product: prodWithReservation,
        movementType: StockMovementType.AJUSTE_INVENTARIO,
        quantity: 1,
        adjustmentTargetPhysical: 3,
      })
    ).toThrow(BusinessRuleError);
  });
});

describe('5. Reservas, Liberação por Cancelamento, Concorrência e Baixa por Faturamento', () => {
  it('reserva estoque próprio no pedido, libera no cancelamento e baixa definitivamente no faturamento', () => {
    const prod = makeProduct({
      physicalStock: 12,
      reservedStock: 0,
      availableStock: 12,
    });

    // 1. Reserva de 5 unidades para pedido
    const reserved = computeStockTransition({
      product: prod,
      movementType: StockMovementType.RESERVA_PEDIDO,
      quantity: 5,
    });
    expect(reserved.next.physicalStock).toBe(12);
    expect(reserved.next.reservedStock).toBe(5);
    expect(reserved.next.availableStock).toBe(7);

    // 2. Se pedido for cancelado -> Libera reserva (volta a 12 disponíveis)
    const released = computeStockTransition({
      product: { ...prod, ...reserved.next },
      movementType: StockMovementType.LIBERACAO_RESERVA,
      quantity: 5,
    });
    expect(released.next.physicalStock).toBe(12);
    expect(released.next.reservedStock).toBe(0);
    expect(released.next.availableStock).toBe(12);

    // 3. Se pedido reservado for faturado -> Consome reserva e abate saldo físico (12 -> 7 físico, 0 reservado, 7 disponível)
    const billed = computeStockTransition({
      product: { ...prod, ...reserved.next },
      movementType: StockMovementType.SAIDA_FATURAMENTO,
      quantity: 5,
    });
    expect(billed.next.physicalStock).toBe(7);
    expect(billed.next.reservedStock).toBe(0);
    expect(billed.next.availableStock).toBe(7);
  });

  it('garante proteção contra concorrência quando dois vendedores disputam as últimas unidades disponíveis', () => {
    // Saldo inicial de apenas 3 unidades disponíveis
    let sharedProductState = makeProduct({
      physicalStock: 3,
      reservedStock: 0,
      availableStock: 3,
    });

    // Vendedor 1 solicita 2 unidades -> transação 1 aprova e atualiza estado para disponível = 1
    const order1Eval = evaluateOrderDraft({
      items: [{ product: sharedProductState, quantity: 2 }],
      headerDiscountCents: 0,
      actorRole: UserRole.VENDEDOR,
      actorMaxDiscountBps: 800,
      submitAsDraft: false,
      allowNegativeStock: false,
    });
    const tx1 = computeStockTransition({
      product: sharedProductState,
      movementType: StockMovementType.RESERVA_PEDIDO,
      quantity: order1Eval.lines[0].reservedQty,
    });
    sharedProductState = { ...sharedProductState, ...tx1.next };
    expect(sharedProductState.availableStock).toBe(1);

    // Vendedor 2 tenta simultaneamente reservar 2 unidades na transação serializada seguinte -> bloqueado!
    expect(() =>
      evaluateOrderDraft({
        items: [{ product: sharedProductState, quantity: 2 }],
        headerDiscountCents: 0,
        actorRole: UserRole.VENDEDOR,
        actorMaxDiscountBps: 800,
        submitAsDraft: false,
        allowNegativeStock: false,
      })
    ).toThrow(/Saldo disponível insuficiente/);
  });
});

describe('6. Cálculos Monetários Precisos, Alçada de Desconto e Fluxo de Faturamento', () => {
  it('opera valores monetários em centavos exatos sem imprecisão decimal', () => {
    expect(parseCurrencyToCents('1.234,56')).toBe(123456);
    expect(parseCurrencyToCents('0,10')).toBe(10);
    expect(parseCurrencyToCents('0,20')).toBe(20);
    expect(parseCurrencyToCents('0,10') + parseCurrencyToCents('0,20')).toBe(30); // Jamais 0.30000000000000004
    expect(centsToDecimalInput(38900)).toBe('389,00');
    expect(formatCurrency(123456)).toContain('1.234,56');
  });

  it('classifica fluxo MISTO corretamente e valida alçada máxima de desconto do vendedor', () => {
    const ownStockProd = makeProduct({
      id: 'p_own',
      salePriceCents: 20000, // R$ 200,00
      operationalClassification: OperationalClassification.ESTOQUE_PROPRIO,
    });
    const repProd = makeProduct({
      id: 'p_rep',
      name: 'Dose Sêmen CRV Lagoa',
      salePriceCents: 10000, // R$ 100,00
      operationalClassification: OperationalClassification.REPRESENTACAO,
      physicalStock: 0,
      reservedStock: 0,
      availableStock: 0,
    });

    const draftSummary = evaluateOrderDraft({
      items: [
        { product: ownStockProd, quantity: 2, discountCents: 1000 }, // Bruto 400,00, desc 10,00
        { product: repProd, quantity: 5, discountCents: 0 }, // Bruto 500,00, sem reserva física!
      ],
      headerDiscountCents: 2000, // Desc geral R$ 20,00 -> Desc total R$ 30,00 sobre R$ 900,00 (3,33%)
      actorRole: UserRole.VENDEDOR,
      actorMaxDiscountBps: 800, // 8%
      submitAsDraft: false,
      allowNegativeStock: false,
    });

    expect(draftSummary.subtotalCents).toBe(90000);
    expect(draftSummary.totalDiscountCents).toBe(3000);
    expect(draftSummary.totalCents).toBe(87000);
    expect(draftSummary.billingRoute).toBe(BillingRoute.MISTO);
    expect(draftSummary.lines[0].reservedQty).toBe(2);
    expect(draftSummary.lines[1].reservedQty).toBe(0); // Representação nunca reserva estoque físico!
    expect(draftSummary.lines[1].fulfillmentStatus).toBe(
      FulfillmentStatus.ENCAMINHADO_REPRESENTADA
    );

    // Desconto acima da alçada de 8% do vendedor deve ser rejeitado
    expect(() =>
      evaluateOrderDraft({
        items: [{ product: ownStockProd, quantity: 1 }],
        headerDiscountCents: 2500, // 12,5% > 8%
        actorRole: UserRole.VENDEDOR,
        actorMaxDiscountBps: 800,
        submitAsDraft: false,
        allowNegativeStock: false,
      })
    ).toThrow(/alçada máxima/);
  });

  it('exige número fiscal ou protocolo da representada antes de marcar pedido como Faturado', () => {
    const orderAgroReal = makeOrder({
      status: OrderStatus.AGUARDANDO_FATURAMENTO,
      billingRoute: BillingRoute.AGRO_REAL,
    });

    // Vendedor não pode faturar pedido
    expect(
      getAllowedStatusTransitions(UserRole.VENDEDOR, OrderStatus.AGUARDANDO_FATURAMENTO)
    ).toEqual([]);

    // Analista de faturamento sem informar NF-e é bloqueado
    expect(() =>
      validateOrderTransition({
        order: orderAgroReal,
        targetStatus: OrderStatus.FATURADO,
        actorRole: UserRole.FATURAMENTO,
        fiscalDocNumber: '',
        externalPartnerRef: '',
        justification: 'Tentativa sem NF',
        settings: { requireFiscalDocForBilling: true },
      })
    ).toThrow(/número do documento fiscal/);

    // Com NF-e preenchida, faturamento é aprovado
    expect(() =>
      validateOrderTransition({
        order: orderAgroReal,
        targetStatus: OrderStatus.FATURADO,
        actorRole: UserRole.FATURAMENTO,
        fiscalDocNumber: 'NF-0009182',
        externalPartnerRef: '',
        justification: 'NF conferida e emitida',
        settings: { requireFiscalDocForBilling: true },
      })
    ).not.toThrow();
  });
});

describe('7. Relatórios Gerenciais: Separação entre Pedidos Registrados e Vendas Concluídas', () => {
  it('separa estritamente pedidos em aberto, faturados, concluídos, rascunhos e cancelados', () => {
    const orders: Order[] = [
      makeOrder({ id: 'o1', status: OrderStatus.RASCUNHO, totalCents: 50000 }), // Ignorado em receita
      makeOrder({ id: 'o2', status: OrderStatus.ENVIADO, totalCents: 100000 }), // Pipeline registrado
      makeOrder({ id: 'o3', status: OrderStatus.AGUARDANDO_FATURAMENTO, totalCents: 200000 }), // Fila faturamento
      makeOrder({ id: 'o4', status: OrderStatus.FATURADO, totalCents: 300000 }), // Faturado
      makeOrder({ id: 'o5', status: OrderStatus.CONCLUIDO, totalCents: 450000 }), // Concluído
      makeOrder({ id: 'o6', status: OrderStatus.CANCELADO, totalCents: 99000 }), // Cancelado
    ];

    const metrics = computeDashboardMetrics({
      orders,
      products: [makeProduct()],
    });

    // Registrados ativos = o2 (1.000) + o3 (2.000) + o4 (3.000) + o5 (4.500) = R$ 10.500,00
    expect(metrics.registeredOrdersValueCents).toBe(1050000);
    expect(metrics.awaitingBillingValueCents).toBe(200000);
    expect(metrics.billedOrdersValueCents).toBe(300000);
    expect(metrics.concludedSalesValueCents).toBe(450000);
    expect(metrics.cancelledOrRefusedCount).toBe(1);

    const items: OrderItem[] = [
      {
        id: 'i1',
        orderId: 'o2', // ENVIADO -> pendente
        orderNumber: 'PED-1',
        productId: 'prod_1',
        productCode: 'DLV-001',
        productSku: 'SKU-1',
        productName: 'Teteira',
        category: 'Ordenha',
        brand: 'DeLaval',
        unit: 'JG',
        operationalClassification: OperationalClassification.ESTOQUE_PROPRIO,
        quantity: 2,
        unitPriceCents: 50000,
        discountCents: 0,
        lineTotalCents: 100000,
        reservedQty: 2,
        fulfillmentStatus: FulfillmentStatus.RESERVADO,
        supplierName: 'DeLaval',
        isDemo: false,
        authorizedEmails: [],
        createdByUid: 'u1',
      },
      {
        id: 'i2',
        orderId: 'o5', // CONCLUIDO -> receita faturada!
        orderNumber: 'PED-5',
        productId: 'prod_1',
        productCode: 'DLV-001',
        productSku: 'SKU-1',
        productName: 'Teteira',
        category: 'Ordenha',
        brand: 'DeLaval',
        unit: 'JG',
        operationalClassification: OperationalClassification.ESTOQUE_PROPRIO,
        quantity: 9,
        unitPriceCents: 50000,
        discountCents: 0,
        lineTotalCents: 450000,
        reservedQty: 0,
        fulfillmentStatus: FulfillmentStatus.ENTREGUE,
        supplierName: 'DeLaval',
        isDemo: false,
        authorizedEmails: [],
        createdByUid: 'u1',
      },
    ];

    const productReport = aggregateProductSales({ orders, orderItems: items });
    expect(productReport).toHaveLength(1);
    expect(productReport[0].quantitySold).toBe(9);
    expect(productReport[0].billedRevenueCents).toBe(450000);
    expect(productReport[0].pendingOrdersValueCents).toBe(100000);
  });
});

describe('8. Regras de Segurança do Banco Persistente (firestore.rules)', () => {
  it('mantém trilha de auditoria e movimentações imutáveis, isola PII/custos e valida soma de estoque', () => {
    const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
    const rulesContent = fs.readFileSync(rulesPath, 'utf-8');

    expect(rulesContent).toContain("rules_version = '2';");
    // Trilha de auditoria e movimentações imutáveis
    expect(rulesContent).toContain('match /audit_logs/{logId}');
    expect(rulesContent).toContain('match /stock_movements/{movementId}');
    expect(rulesContent).toContain('allow update: if false;');
    expect(rulesContent).toContain('existing().isDemo == true');
    // Isolamento de PII e custos de aquisição
    expect(rulesContent).toContain('match /private/{docId}');
    expect(rulesContent).toContain('match /product_costs/{productId}');
    // Invariante matemática de saldo disponível + reservado == físico
    expect(rulesContent).toContain('data.availableStock + data.reservedStock == data.physicalStock');
  });
});
