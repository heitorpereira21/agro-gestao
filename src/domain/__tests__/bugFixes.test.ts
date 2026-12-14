import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MEDIA_ASSETS, resolveProductImageSrc } from '../../lib/mediaAssets';
import {
  buildAuthorizedEmails,
  MAX_AUTHORIZED_EMAILS,
} from '../../services/firestoreService';
import {
  aggregateProductSales,
  computeStockTransition,
  evaluateOrderDraft,
  previewInitialStockImport,
} from '../businessRules';
import { canSellerEditOrderContents } from '../permissions';
import { stockMovementFormSchema } from '../schemas';
import {
  BillingRoute,
  FulfillmentStatus,
  OperationalClassification,
  Order,
  OrderItem,
  OrderStatus,
  Product,
  StaffMember,
  StockMovementType,
  UserRole,
} from '../types';

function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: 'prod_1',
    internalCode: 'DLV-001',
    sku: 'SKU-DLV-001',
    name: 'Teteira Silicone DeLaval',
    description: 'Conjunto ordenha',
    category: 'Peças de Ordenha',
    brand: 'DeLaval',
    unit: 'UN',
    barcode: '',
    imageUrl: '',
    salePriceCents: 10000, // R$ 100,00
    operationalClassification: OperationalClassification.ESTOQUE_PROPRIO,
    stockInitialized: true,
    physicalStock: 20,
    secondaryWarehouseStock: 0,
    reservedStock: 0,
    availableStock: 20,
    minStock: 2,
    supplierId: 'sup_1',
    supplierName: 'DeLaval',
    commercialInfo: '',
    internalNotes: '',
    maxDiscountBps: 1000,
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
    orderNumber: 'PED-2026-0001',
    clientId: 'cli_1',
    clientName: 'Fazenda Teste',
    clientDocument: '12.345.678/0001-90',
    clientCityState: 'Juiz de Fora/MG',
    sellerStaffId: 'stf_1',
    sellerName: 'Vendedor Teste',
    sellerEmail: 'vendedor@agroreal.com',
    status: OrderStatus.FATURADO,
    billingRoute: BillingRoute.AGRO_REAL,
    itemCount: 1,
    subtotalCents: 10000,
    discountCents: 0,
    discountReason: '',
    totalCents: 10000,
    paymentTerms: 'À Vista',
    notes: '',
    billingNotes: '',
    returnReason: '',
    fiscalDocNumber: 'NF-100',
    fiscalDocKey: '',
    externalPartnerRef: '',
    billedAtIso: '2026-03-10T10:00:00Z',
    billedByName: 'Faturista',
    stockReserved: false,
    stockDeducted: true,
    hasOwnStockItems: true,
    hasOnDemandItems: false,
    hasRepresentationItems: false,
    hasThirdPartyItems: false,
    isDemo: false,
    authorizedEmails: ['hpff999@gmail.com'],
    createdByUid: 'uid_1',
    createdAt: new Date('2026-03-10T10:00:00Z'),
    ...overrides,
  };
}

function makeOrderItem(overrides: Partial<OrderItem> = {}): OrderItem {
  return {
    id: 'itm_1',
    orderId: 'ord_1',
    orderNumber: 'PED-2026-0001',
    productId: 'prod_1',
    productCode: 'DLV-001',
    productSku: 'SKU-DLV-001',
    productName: 'Teteira Silicone DeLaval',
    category: 'Peças de Ordenha',
    brand: 'DeLaval',
    unit: 'UN',
    operationalClassification: OperationalClassification.ESTOQUE_PROPRIO,
    quantity: 1,
    unitPriceCents: 10000,
    discountCents: 0,
    lineTotalCents: 10000,
    reservedQty: 0,
    fulfillmentStatus: FulfillmentStatus.ENTREGUE,
    supplierName: 'DeLaval',
    isDemo: false,
    authorizedEmails: ['hpff999@gmail.com'],
    createdByUid: 'uid_1',
    ...overrides,
  };
}

describe('Regressão Bug #1 — Caminhos e exibição de imagens dos produtos', () => {
  it('resolve caminhos legados /src/assets/images/... para URLs estáticas empacotadas pelo Vite', () => {
    expect(resolveProductImageSrc('/src/assets/images/prod_milking_liner_1793033013793.jpg')).toBe(
      MEDIA_ASSETS.prodMilkingLiner
    );
    expect(resolveProductImageSrc('src/assets/images/prod_cooling_tank_1793033015296.jpg')).toBe(
      MEDIA_ASSETS.prodCoolingTank
    );
    expect(resolveProductImageSrc('/assets/images/prod_hygiene_drum_1793033015857.jpg')).toBe(
      MEDIA_ASSETS.prodHygieneDrum
    );
    expect(resolveProductImageSrc('prod_cryogenic_tank_1793033017445.jpg')).toBe(
      MEDIA_ASSETS.prodCryogenicTank
    );
    expect(resolveProductImageSrc('/src/assets/images/login_agro_hero_1793033012673.jpg?v=1')).toBe(
      MEDIA_ASSETS.loginHero
    );
  });

  it('preserva URLs externas ou vazias sem alteração indevida', () => {
    expect(resolveProductImageSrc('')).toBe('');
    expect(resolveProductImageSrc(undefined)).toBe('');
    expect(resolveProductImageSrc('https://cdn.agroreal.com/img.jpg')).toBe(
      'https://cdn.agroreal.com/img.jpg'
    );
  });

  it('garante que todos os arquivos de imagem referenciados existem em src/assets/images e não há mais strings cruas nas views/serviços', () => {
    const assetsDir = path.resolve(process.cwd(), 'src/assets/images');
    const files = fs.readdirSync(assetsDir);
    expect(files).toContain('login_agro_hero_1793033012673.jpg');
    expect(files).toContain('prod_milking_liner_1793033013793.jpg');
    expect(files).toContain('prod_cooling_tank_1793033015296.jpg');
    expect(files).toContain('prod_hygiene_drum_1793033015857.jpg');
    expect(files).toContain('prod_cryogenic_tank_1793033017445.jpg');

    const filesToCheck = [
      'src/components/auth/LoginView.tsx',
      'src/views/CatalogAndProductsView.tsx',
      'src/services/demoSeedService.ts',
    ];
    for (const rel of filesToCheck) {
      const content = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf-8');
      expect(content).not.toContain('/src/assets/images/');
    }
  });
});

describe('Regressão Bug #3 — Estoque inicial com quantidade zero preservada', () => {
  it('aceita quantidade 0 no schema apenas para ESTOQUE_INICIAL/AJUSTE_INVENTARIO e rejeita 0 nas demais movimentações', () => {
    const initialZero = stockMovementFormSchema.safeParse({
      productId: 'prod_1',
      movementType: StockMovementType.ESTOQUE_INICIAL,
      quantity: 0,
      justification: 'Contagem inicial zerada em prateleira',
    });
    expect(initialZero.success).toBe(true);

    const receiptZero = stockMovementFormSchema.safeParse({
      productId: 'prod_1',
      movementType: StockMovementType.ENTRADA_RECEBIMENTO,
      quantity: 0,
      justification: 'Entrada zerada inválida',
    });
    expect(receiptZero.success).toBe(false);
  });

  it('mantém físico = 0, disponível = 0 e delta = 0 em computeStockTransition e na prévia de importação', () => {
    const uninitialized = makeProduct({
      id: 'prod_zero',
      internalCode: 'ZER-001',
      stockInitialized: false,
      physicalStock: 0,
      reservedStock: 0,
      availableStock: 0,
    });

    const transition = computeStockTransition({
      product: uninitialized,
      movementType: StockMovementType.ESTOQUE_INICIAL,
      quantity: 0,
    });
    expect(transition.deltaQuantity).toBe(0);
    expect(transition.next.stockInitialized).toBe(true);
    expect(transition.next.physicalStock).toBe(0);
    expect(transition.next.reservedStock).toBe(0);
    expect(transition.next.availableStock).toBe(0);

    const preview = previewInitialStockImport(
      [{ codigo_interno: 'ZER-001', saldo_fisico_conferido: 0 }],
      [uninitialized]
    );
    expect(preview.validCount).toBe(1);
    expect(preview.rows[0].normalized?.physicalQuantity).toBe(0);
  });

  it('não aplica Math.max(1, ...) sobre quantidade zero na persistência nem bloqueia zero na regra do Firestore', () => {
    const serviceSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/services/firestoreService.ts'),
      'utf-8'
    );
    expect(serviceSrc).not.toContain('Math.max(1, row.physicalQuantity)');
    expect(serviceSrc).not.toContain('Math.max(1, item.quantity)');

    const rulesSrc = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf-8');
    expect(rulesSrc).toContain("data.movementType == 'ESTOQUE_INICIAL' && data.quantity == 0");
  });
});

describe('Regressão Bug #4 — Desconto zero (0%) não é convertido em 10%', () => {
  it('bloqueia qualquer desconto em item ou cabeçalho quando actorMaxDiscountBps === 0 (inclusive 1 centavo)', () => {
    const prod = makeProduct({ salePriceCents: 500000, maxDiscountBps: 1000 }); // R$ 5.000,00

    // Desconto de 1 centavo arredondaria para 0 bps em 500.000 centavos — ainda assim deve ser bloqueado!
    expect(() =>
      evaluateOrderDraft({
        items: [{ product: prod, quantity: 1, discountCents: 1 }],
        headerDiscountCents: 0,
        actorRole: UserRole.VENDEDOR,
        actorMaxDiscountBps: 0,
        submitAsDraft: false,
        allowNegativeStock: false,
      })
    ).toThrow(/0\.0%/);

    expect(() =>
      evaluateOrderDraft({
        items: [{ product: prod, quantity: 1, discountCents: 0 }],
        headerDiscountCents: 1,
        actorRole: UserRole.VENDEDOR,
        actorMaxDiscountBps: 0,
        submitAsDraft: false,
        allowNegativeStock: false,
      })
    ).toThrow(/0\.0%/);

    const zeroOk = evaluateOrderDraft({
      items: [{ product: prod, quantity: 1, discountCents: 0 }],
      headerDiscountCents: 0,
      actorRole: UserRole.VENDEDOR,
      actorMaxDiscountBps: 0,
      submitAsDraft: false,
      allowNegativeStock: false,
    });
    expect(zeroOk.totalDiscountCents).toBe(0);
    expect(zeroOk.totalCents).toBe(500000);
  });

  it('não utiliza fallback `session.maxDiscountBps || settings.defaultMaxSellerDiscountBps` na UI ou transação', () => {
    const mobileSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/views/NewOrderMobileView.tsx'),
      'utf-8'
    );
    const serviceSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/services/firestoreService.ts'),
      'utf-8'
    );
    expect(mobileSrc).not.toContain('session.maxDiscountBps ||');
    expect(serviceSrc).not.toContain('session.maxDiscountBps ||');
  });
});

describe('Regressão Bug #5 — Filtro de período dos produtos mais vendidos no Dashboard', () => {
  it('aggregateProductSales respeita startDate e endDate para receita faturada e pedidos em aberto', () => {
    const oldOrder = makeOrder({
      id: 'ord_old',
      status: OrderStatus.CONCLUIDO,
      createdAt: new Date('2026-01-05T12:00:00Z'),
    });
    const recentBilledOrder = makeOrder({
      id: 'ord_recent_billed',
      status: OrderStatus.FATURADO,
      createdAt: new Date('2026-03-15T12:00:00Z'),
    });
    const recentOpenOrder = makeOrder({
      id: 'ord_recent_open',
      status: OrderStatus.ENVIADO,
      createdAt: new Date('2026-03-18T12:00:00Z'),
    });

    const items: OrderItem[] = [
      makeOrderItem({
        id: 'i_old',
        orderId: 'ord_old',
        productId: 'prod_old',
        productName: 'Produto Antigo',
        quantity: 10,
        lineTotalCents: 90000,
      }),
      makeOrderItem({
        id: 'i_recent_billed',
        orderId: 'ord_recent_billed',
        productId: 'prod_recent',
        productName: 'Produto Recente',
        quantity: 3,
        lineTotalCents: 30000,
      }),
      makeOrderItem({
        id: 'i_recent_open',
        orderId: 'ord_recent_open',
        productId: 'prod_recent',
        productName: 'Produto Recente',
        quantity: 2,
        lineTotalCents: 20000,
      }),
    ];

    const filtered = aggregateProductSales({
      orders: [oldOrder, recentBilledOrder, recentOpenOrder],
      orderItems: items,
      startDate: new Date('2026-03-01T00:00:00Z'),
      endDate: new Date('2026-03-31T23:59:59Z'),
    });

    expect(filtered).toHaveLength(1);
    expect(filtered[0].productId).toBe('prod_recent');
    expect(filtered[0].quantitySold).toBe(3);
    expect(filtered[0].billedRevenueCents).toBe(30000);
    expect(filtered[0].pendingOrdersValueCents).toBe(20000);

    const dashSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/views/DashboardView.tsx'),
      'utf-8'
    );
    expect(dashSrc).toMatch(/aggregateProductSales\(\{\s*orders:\s*visibleOrders,\s*orderItems:\s*scopedOrderItems,\s*startDate,/);
  });
});

describe('Regressão Bug #6 — Fluxo completo de edição e reenvio de pedidos em RASCUNHO', () => {
  it('permite edição de rascunho devolvido para Vendedor/Admin, bloqueia outros perfis/status e suporta atualização em firestore.rules', () => {
    expect(canSellerEditOrderContents(UserRole.VENDEDOR, OrderStatus.RASCUNHO)).toBe(true);
    expect(canSellerEditOrderContents(UserRole.ADMINISTRADOR, OrderStatus.RASCUNHO)).toBe(true);
    expect(canSellerEditOrderContents(UserRole.FATURAMENTO, OrderStatus.RASCUNHO)).toBe(false);
    expect(canSellerEditOrderContents(UserRole.VENDEDOR, OrderStatus.ENVIADO)).toBe(false);

    const rulesSrc = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf-8');
    expect(rulesSrc).toContain(
      "incoming().status in ['RASCUNHO', 'ENVIADO', 'AGUARDANDO_DISPONIBILIDADE', 'CANCELADO']"
    );
    expect(rulesSrc).toContain("match /order_items/{itemId}");
    expect(rulesSrc).toContain("allow delete: if isValidId(itemId) && (");
    expect(rulesSrc).toContain("data.status == 'RASCUNHO'");

    const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf-8');
    const ordersViewSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/views/OrdersAndBillingView.tsx'),
      'utf-8'
    );
    const newOrderSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/views/NewOrderMobileView.tsx'),
      'utf-8'
    );
    expect(appSrc).toContain('handleEditDraftOrder');
    expect(ordersViewSrc).toContain('onEditDraftOrder');
    expect(newOrderSrc).toContain('updateDraftOrderTransaction');
  });
});

describe('Regressão Bug #7 — Limite de e-mails autorizados acima de 25', () => {
  it('preserva mais de 25 colaboradores ativos até MAX_AUTHORIZED_EMAILS = 100 priorizando perfis operacionais', () => {
    expect(MAX_AUTHORIZED_EMAILS).toBe(100);

    const staff: Pick<StaffMember, 'email' | 'active' | 'role'>[] = [];
    for (let i = 1; i <= 40; i++) {
      staff.push({
        email: `vendedor${i}@agroreal.com.br`,
        active: true,
        role: UserRole.VENDEDOR,
      });
    }
    staff.push({
      email: 'faturamento@agroreal.com.br',
      active: true,
      role: UserRole.FATURAMENTO,
    });
    staff.push({
      email: 'estoque@agroreal.com.br',
      active: true,
      role: UserRole.ESTOQUISTA,
    });
    staff.push({
      email: 'inativo@agroreal.com.br',
      active: false,
      role: UserRole.VENDEDOR,
    });

    const authorized = buildAuthorizedEmails(staff, ['extra@agroreal.com.br']);
    expect(authorized.length).toBe(44); // 1 bootstrapped + 1 extra + 42 ativos
    expect(authorized).toContain('faturamento@agroreal.com.br');
    expect(authorized).toContain('estoque@agroreal.com.br');
    expect(authorized).toContain('vendedor40@agroreal.com.br');
    expect(authorized).not.toContain('inativo@agroreal.com.br');
    // Faturamento e Estoquista aparecem antes da lista de vendedores
    expect(authorized.indexOf('faturamento@agroreal.com.br')).toBeLessThan(
      authorized.indexOf('vendedor1@agroreal.com.br')
    );

    const rulesSrc = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf-8');
    expect(rulesSrc).toContain('arr.size() <= 100');
    expect(rulesSrc).not.toContain('arr.size() <= 25');
  });
});

describe('Regressão Bug #8 — Paginação (limit) e limpeza de listeners em AppContext', () => {
  it('aplica limit() em todos os listeners de coleção e limpa estados ao trocar de perfil/desmontar', () => {
    const ctxSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/context/AppContext.tsx'),
      'utf-8'
    );

    const listenerCollections = [
      'staff_directory',
      'products',
      'clients',
      'orders',
      'order_items',
      'order_history',
      'order_deliveries',
      'stock_movements',
      'financial_entries',
      'bank_accounts',
      'sales_targets',
      'audit_logs',
    ];

    for (const col of listenerCollections) {
      const colRegex = new RegExp(`collection\\(db,\\s*'${col}'\\)[\\s\\S]{0,160}limit\\(\\d+\\)`);
      expect(ctxSrc).toMatch(colRegex);
    }

    expect(ctxSrc).toContain('let isMounted = true;');
    expect(ctxSrc).toContain('setAuditLogs([]);');
    expect(ctxSrc).toContain('setFinancialEntries([]);');
    expect(ctxSrc).toContain('setBankAccounts([]);');
    expect(ctxSrc).toContain('setSalesTargets([]);');
  });
});
