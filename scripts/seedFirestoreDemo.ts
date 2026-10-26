import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import {
  Client,
  OperationalClassification,
  OperationalSettings,
  Order,
  OrderItem,
  OrderStatus,
  Product,
  StaffMember,
  StockMovement,
  UserRole,
} from '../src/domain/types';
import { db } from '../src/lib/firebase';
import { DEMO_WORKSPACE_UID, seedDemoEnvironment } from '../src/services/demoSeedService';
import { BOOTSTRAPPED_ADMIN_EMAIL } from '../src/services/firestoreService';

async function main() {
  const adminDemoSession = {
    authUid: DEMO_WORKSPACE_UID,
    authEmail: BOOTSTRAPPED_ADMIN_EMAIL,
    isRealAdmin: true,
    activeRole: UserRole.ADMINISTRADOR,
    activeName: 'Henrique Almeida [DEMONSTRAÇÃO]',
    activeEmail: 'admin.demo@exemplo-agroreal.local',
    activeStaffId: 'demo_stf_admin1',
    maxDiscountBps: 5000,
    isSimulatingRole: false,
  };

  console.log('1) Executando carga inicial no Cloud Firestore...');
  const firstRun = await seedDemoEnvironment(adminDemoSession);
  console.log('Resultado 1ª execução:', JSON.stringify(firstRun, null, 2));

  console.log('\n2) Executando 2ª vez para validar idempotência (zero duplicações)...');
  const secondRun = await seedDemoEnvironment(adminDemoSession);
  console.log('Resultado 2ª execução:', JSON.stringify(secondRun, null, 2));

  if (secondRun.totalInserted !== 0) {
    throw new Error(
      `Falha de idempotência: a 2ª execução inseriu ${secondRun.totalInserted} registros em vez de 0.`
    );
  }

  console.log('\n3) Conferindo registros persistidos diretamente no Cloud Firestore...');
  const settingsSnap = await getDoc(doc(db, 'settings', 'global'));
  if (!settingsSnap.exists()) {
    throw new Error('Documento settings/global não encontrado após o seed.');
  }
  const settings = settingsSnap.data() as OperationalSettings;

  const fetchDemoDocs = async <T>(colName: string): Promise<Array<T & { id: string }>> => {
    const snap = await getDocs(query(collection(db, colName), where('isDemo', '==', true)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as T) }));
  };

  const [
    staff,
    suppliers,
    products,
    costs,
    clients,
    orders,
    orderItems,
    orderHistory,
    movements,
    audits,
  ] = await Promise.all([
    fetchDemoDocs<Omit<StaffMember, 'id'>>('staff_directory'),
    fetchDemoDocs<Record<string, unknown>>('suppliers'),
    fetchDemoDocs<Omit<Product, 'id'>>('products'),
    fetchDemoDocs<Record<string, unknown>>('product_costs'),
    fetchDemoDocs<Omit<Client, 'id'>>('clients'),
    fetchDemoDocs<Omit<Order, 'id'>>('orders'),
    fetchDemoDocs<Omit<OrderItem, 'id'>>('order_items'),
    fetchDemoDocs<Record<string, unknown>>('order_history'),
    fetchDemoDocs<Omit<StockMovement, 'id'>>('stock_movements'),
    fetchDemoDocs<Record<string, unknown>>('audit_logs'),
  ]);

  const productMap = new Map(products.map((p) => [p.id, p]));
  const clientMap = new Map(clients.map((c) => [c.id, c]));
  const staffMap = new Map(staff.map((s) => [s.id, s]));

  // Verify user role counts
  const roleCounts = staff.reduce<Record<string, number>>((acc, s) => {
    acc[s.role] = (acc[s.role] ?? 0) + 1;
    return acc;
  }, {});

  // Verify product classification counts & stock invariants
  const classCounts: Record<string, number> = {};
  let lowStockCount = 0;
  let zeroAvailableCount = 0;

  for (const p of products) {
    classCounts[p.operationalClassification] = (classCounts[p.operationalClassification] ?? 0) + 1;

    if (p.operationalClassification === OperationalClassification.ESTOQUE_PROPRIO) {
      if (p.availableStock + p.reservedStock !== p.physicalStock) {
        throw new Error(
          `Invariante de estoque violada em ${p.internalCode}: disp(${p.availableStock}) + res(${p.reservedStock}) != fis(${p.physicalStock})`
        );
      }
      const activeReservedInItems = orderItems
        .filter((it) => it.productId === p.id)
        .reduce((sum, it) => sum + it.reservedQty, 0);
      if (activeReservedInItems !== p.reservedStock) {
        throw new Error(
          `Divergência de reserva em ${p.internalCode}: reservado no produto (${p.reservedStock}) != soma nos itens (${activeReservedInItems})`
        );
      }
      if (p.availableStock < p.minStock) lowStockCount += 1;
      if (p.availableStock === 0) zeroAvailableCount += 1;
    } else {
      if (p.physicalStock !== 0 || p.reservedStock !== 0 || p.availableStock !== 0) {
        throw new Error(`Produto não-próprio ${p.internalCode} possui saldo artificial.`);
      }
    }
  }

  // Verify zero stock movements for non-own-stock products
  for (const m of movements) {
    const prod = productMap.get(m.productId);
    if (!prod) {
      throw new Error(`Movimentação ${m.id} referencia produto inexistente ${m.productId}.`);
    }
    if (prod.operationalClassification !== OperationalClassification.ESTOQUE_PROPRIO) {
      throw new Error(
        `Movimentação indevida ${m.id} para produto ${prod.internalCode} (${prod.operationalClassification}).`
      );
    }
  }

  // Verify orders, relationships, statuses, and financial totals
  const statusCounts: Record<string, number> = {};
  const ordersPerSeller: Record<string, number> = {};

  for (const ord of orders) {
    statusCounts[ord.status] = (statusCounts[ord.status] ?? 0) + 1;
    ordersPerSeller[ord.sellerStaffId] = (ordersPerSeller[ord.sellerStaffId] ?? 0) + 1;

    if (!clientMap.has(ord.clientId)) {
      throw new Error(`Pedido ${ord.orderNumber} referencia cliente inexistente ${ord.clientId}.`);
    }
    if (!staffMap.has(ord.sellerStaffId)) {
      throw new Error(
        `Pedido ${ord.orderNumber} referencia vendedor inexistente ${ord.sellerStaffId}.`
      );
    }

    const items = orderItems.filter((it) => it.orderId === ord.id);
    if (items.length !== ord.itemCount) {
      throw new Error(
        `Pedido ${ord.orderNumber}: itemCount (${ord.itemCount}) != itens gravados (${items.length}).`
      );
    }

    const grossSubtotal = items.reduce((sum, it) => sum + it.quantity * it.unitPriceCents, 0);
    if (grossSubtotal !== ord.subtotalCents) {
      throw new Error(
        `Pedido ${ord.orderNumber}: subtotalCents (${ord.subtotalCents}) != soma bruta dos itens (${grossSubtotal}).`
      );
    }
    if (ord.subtotalCents - ord.discountCents !== ord.totalCents) {
      throw new Error(
        `Pedido ${ord.orderNumber}: subtotal(${ord.subtotalCents}) - desconto(${ord.discountCents}) != total(${ord.totalCents}).`
      );
    }
  }

  const requiredStatuses: OrderStatus[] = [
    OrderStatus.RASCUNHO,
    OrderStatus.ENVIADO,
    OrderStatus.EM_ANALISE,
    OrderStatus.AGUARDANDO_DISPONIBILIDADE,
    OrderStatus.AGUARDANDO_FATURAMENTO,
    OrderStatus.FATURADO,
    OrderStatus.CONCLUIDO,
    OrderStatus.CANCELADO,
  ];
  for (const st of requiredStatuses) {
    if (!statusCounts[st]) {
      throw new Error(`Status obrigatório ausente nos pedidos de demonstração: ${st}`);
    }
  }

  console.log('\n=== AUDITORIA PÓS-GRAVAÇÃO APROVADA COM SUCESSO ===');
  console.log({
    empresa: settings.companyName,
    telefone: settings.phone,
    localizacao: settings.address,
    usuariosDemo: staff.length,
    usuariosPorPerfil: roleCounts,
    fornecedoresDemo: suppliers.length,
    produtosDemo: products.length,
    produtosPorClassificacao: classCounts,
    custosRestritosDemo: costs.length,
    abaixoEstoqueMinimo: lowStockCount,
    semSaldoDisponivel: zeroAvailableCount,
    clientesDemo: clients.length,
    movimentacoesEstoqueProprio: movements.length,
    pedidosDemo: orders.length,
    pedidosPorStatus: statusCounts,
    pedidosPorVendedor: ordersPerSeller,
    itensDePedidoDemo: orderItems.length,
    historicoPedidosDemo: orderHistory.length,
    logsAuditoriaDemo: audits.length,
  });

  process.exit(0);
}

main().catch((err) => {
  console.error('ERRO NO SEED DE DEMONSTRAÇÃO:', err);
  process.exit(1);
});
