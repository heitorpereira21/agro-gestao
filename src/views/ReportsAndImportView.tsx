import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  FileText,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { BrandLogo } from '../components/ui/BrandLogo';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  Input,
  Select,
} from '../components/ui/Primitives';
import { useApp } from '../context/AppContext';
import {
  aggregateProductSales,
  computeDashboardMetrics,
  filterMovements,
  ImportPreviewReport,
  NormalizedClientImport,
  NormalizedInitialStockImport,
  NormalizedProductImport,
  previewClientImport,
  previewInitialStockImport,
  previewProductImport,
} from '../domain/businessRules';
import { computePendingDeliveryQty } from '../domain/financeRules';
import {
  buildLegacyCatalogPreview,
  LegacyBundleData,
  LegacyImportReconciliationPreview,
  PriceConflictStrategy,
} from '../domain/legacyImport';
import { canViewCostPrice, hasPermission } from '../domain/permissions';
import {
  BILLING_ROUTE_LABELS,
  CLASSIFICATION_LABELS,
  MOVEMENT_TYPE_LABELS,
  OperationalClassification,
  ORDER_STATUS_LABELS,
  OrderStatus,
  UserRole,
} from '../domain/types';
import {
  formatBpsPercent,
  formatCurrency,
  formatDateTimeBR,
  formatNumberBR,
  toValidDate,
} from '../lib/utils';
import {
  downloadImportTemplate,
  exportClientsWorkbook,
  exportLegacyInconsistencies,
  exportMovementsWorkbook,
  exportOrdersWorkbook,
  exportProductsWorkbook,
  exportRowsToCsv,
  exportRowsToExcel,
  generateManagerialReportPdf,
  parseSpreadsheetFile,
} from '../services/exportService';
import {
  commitConfirmedClientImport,
  commitConfirmedInitialStockImport,
  commitConfirmedProductImport,
  commitLegacyCatalogIdempotent,
  commitLegacyFinanceAndCompanyBaseline,
  commitLegacyInitialStockIdempotent,
} from '../services/firestoreService';

type ReportKind =
  | 'RESUMO_PERIODO'
  | 'POR_VENDEDOR'
  | 'POR_VENDEDOR_COMISSAO'
  | 'CATEGORIAS_VS_METAS'
  | 'POR_CANAL_COMERCIAL'
  | 'VOLUME_FISICO_TON_LITROS'
  | 'AUDITORIA_FORMACAO_PRECO'
  | 'ENTREGAS_PARCIAIS_PENDENTES'
  | 'INCONSISTENCIAS_LEGADAS'
  | 'POR_PRODUTO'
  | 'POR_CATEGORIA'
  | 'POR_CLASSIFICACAO'
  | 'FILA_FATURAMENTO'
  | 'CANCELADOS_DEVOLVIDOS'
  | 'POSICAO_ESTOQUE'
  | 'ESTOQUE_MINIMO'
  | 'PRODUTOS_SEM_GIRO'
  | 'EXTRATO_MOVIMENTACOES'
  | 'POR_CLIENTE';

interface ReportsAndImportViewProps {
  mode: 'reports' | 'import';
}

export const ReportsAndImportView: React.FC<ReportsAndImportViewProps> = ({ mode }) => {
  const {
    session,
    products,
    inactiveProductsLoaded,
    ensureInactiveProductsLoaded,
    productCostsMap,
    ensureProductCostsLoaded,
    visibleClients,
    visibleOrders,
    orderItems,
    orderDeliveries,
    stockMovements,
    staffDirectory,
  } = useApp();

  // Reports state
  const isStockist = session?.activeRole === UserRole.ESTOQUISTA;
  const [reportKind, setReportKind] = useState<ReportKind>(
    isStockist ? 'POSICAO_ESTOQUE' : 'RESUMO_PERIODO'
  );
  const [startDateStr, setStartDateStr] = useState('');
  const [endDateStr, setEndDateStr] = useState('');
  const [sellerFilter, setSellerFilter] = useState('ALL');

  // Spreadsheet Import state
  const [importTarget, setImportTarget] = useState<'PRODUTOS' | 'CLIENTES' | 'ESTOQUE_INICIAL'>(
    'PRODUTOS'
  );
  const [uploadedFileName, setUploadedFileName] = useState('');
  const [productPreview, setProductPreview] =
    useState<ImportPreviewReport<NormalizedProductImport> | null>(null);
  const [clientPreview, setClientPreview] =
    useState<ImportPreviewReport<NormalizedClientImport> | null>(null);
  const [stockPreview, setStockPreview] =
    useState<ImportPreviewReport<NormalizedInitialStockImport> | null>(null);
  const [committingImport, setCommittingImport] = useState(false);

  // Legacy PDF bundle safe reconciliation state
  const [legacyBundle, setLegacyBundle] = useState<LegacyBundleData | null>(null);
  const [loadingLegacyBundle, setLoadingLegacyBundle] = useState(false);
  const [legacyPreview, setLegacyPreview] =
    useState<LegacyImportReconciliationPreview | null>(null);
  const [priceStrategy, setPriceStrategy] =
    useState<PriceConflictStrategy>('PREFER_MATRIZ');
  const [legacyPreviewFilter, setLegacyPreviewFilter] = useState<'ALL' | 'CONFLICTS'>('ALL');
  const [legacyProgressText, setLegacyProgressText] = useState('');
  const [confirmLegacyAction, setConfirmLegacyAction] = useState<
    null | 'CATALOG' | 'STOCK' | 'FINANCE'
  >(null);

  useEffect(() => {
    let active = true;
    setLoadingLegacyBundle(true);
    fetch('/data/legacy_bundle.json')
      .then((res) => (res.ok ? (res.json() as Promise<LegacyBundleData>) : null))
      .then((data) => {
        if (active && data) setLegacyBundle(data);
      })
      .catch(() => {
        // Optional legacy reference pack
      })
      .finally(() => {
        if (active) setLoadingLegacyBundle(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const showCost = session ? canViewCostPrice(session.activeRole) : false;

  useEffect(() => {
    if (mode !== 'reports' || reportKind !== 'POSICAO_ESTOQUE' || !showCost) return;
    const stockedIds = products
      .filter(
        (p) =>
          p.operationalClassification === OperationalClassification.ESTOQUE_PROPRIO &&
          p.physicalStock + p.secondaryWarehouseStock > 0
      )
      .map((p) => p.id);
    if (stockedIds.length > 0) {
      void ensureProductCostsLoaded(stockedIds);
    }
  }, [mode, reportKind, showCost, products, ensureProductCostsLoaded]);
  const startDate = useMemo(
    () => (startDateStr ? new Date(`${startDateStr}T00:00:00`) : null),
    [startDateStr]
  );
  const endDate = useMemo(
    () => (endDateStr ? new Date(`${endDateStr}T23:59:59`) : null),
    [endDateStr]
  );

  const dateFilteredOrders = useMemo(() => {
    return visibleOrders.filter((ord) => {
      if (sellerFilter !== 'ALL' && ord.sellerStaffId !== sellerFilter) return false;
      const d = toValidDate(ord.createdAt);
      if (startDate && d && d < startDate) return false;
      if (endDate && d && d > endDate) return false;
      return true;
    });
  }, [visibleOrders, sellerFilter, startDate, endDate]);

  const filteredOrderIds = useMemo(
    () => new Set(dateFilteredOrders.map((o) => o.id)),
    [dateFilteredOrders]
  );

  const dateFilteredOrderItems = useMemo(
    () => orderItems.filter((i) => filteredOrderIds.has(i.orderId)),
    [orderItems, filteredOrderIds]
  );

  // Build tabular report dynamically for screen, Excel, CSV, and PDF
  const activeReportData = useMemo((): {
    title: string;
    subtitle: string;
    headers: string[];
    rows: (string | number)[][];
    excelObjects: Record<string, string | number>[];
    footerSummary: string;
  } => {
    switch (reportKind) {
      case 'RESUMO_PERIODO': {
        const rows = dateFilteredOrders.map((o) => {
          const isRealized =
            o.status === OrderStatus.FATURADO || o.status === OrderStatus.CONCLUIDO;
          return {
            cells: [
              o.orderNumber,
              formatDateTimeBR(o.createdAt),
              o.clientName,
              o.sellerName,
              ORDER_STATUS_LABELS[o.status],
              isRealized ? 'VENDA FATURADA/CONCLUÍDA' : 'PEDIDO REGISTRADO / PIPELINE',
              formatCurrency(o.totalCents),
            ],
            obj: {
              Pedido: o.orderNumber,
              Data: formatDateTimeBR(o.createdAt),
              Cliente: o.clientName,
              Vendedor: o.sellerName,
              Status: ORDER_STATUS_LABELS[o.status],
              Natureza_Receita: isRealized
                ? 'VENDA FATURADA/CONCLUÍDA'
                : 'PEDIDO REGISTRADO / PIPELINE',
              Total_Liquido: formatCurrency(o.totalCents),
            },
          };
        });
        const m = computeDashboardMetrics({
          orders: dateFilteredOrders,
          products,
        });
        return {
          title: 'Vendas Faturadas/Concluídas vs. Pedidos Registrados por Período',
          subtitle:
            'Separação rigorosa entre carteira de pedidos emitidos e receita efetivamente faturada/concluída',
          headers: [
            'Pedido',
            'Emissão',
            'Cliente',
            'Vendedor',
            'Status',
            'Classificação da Receita',
            'Valor Líquido',
          ],
          rows: rows.map((r) => r.cells),
          excelObjects: rows.map((r) => r.obj),
          footerSummary: `Pedidos Registrados Ativos: ${formatCurrency(
            m.registeredOrdersValueCents
          )} · Faturados: ${formatCurrency(m.billedOrdersValueCents)} · Vendas Concluídas: ${formatCurrency(
            m.concludedSalesValueCents
          )}`,
        };
      }

      case 'POR_VENDEDOR': {
        const m = computeDashboardMetrics({
          orders: dateFilteredOrders,
          products,
        });
        const rows = m.sellerPerformance.map((s) => {
          const avgTicket =
            s.ordersCount > 0 ? Math.round(s.registeredValueCents / s.ordersCount) : 0;
          return {
            cells: [
              s.sellerName,
              s.sellerEmail,
              s.ordersCount,
              formatCurrency(s.registeredValueCents),
              formatCurrency(s.billedOrConcludedValueCents),
              formatCurrency(avgTicket),
            ],
            obj: {
              Vendedor: s.sellerName,
              Email: s.sellerEmail,
              Qtd_Pedidos: s.ordersCount,
              Total_Registrado: formatCurrency(s.registeredValueCents),
              Total_Faturado_Concluido: formatCurrency(s.billedOrConcludedValueCents),
              Ticket_Medio: formatCurrency(avgTicket),
            },
          };
        });
        return {
          title: 'Desempenho Comercial por Vendedor',
          subtitle: 'Volume de pedidos emitidos, faturamento confirmado e ticket médio por representante',
          headers: [
            'Vendedor',
            'E-mail',
            'Pedidos Ativos',
            'Pedidos Registrados',
            'Faturado / Concluído',
            'Ticket Médio',
          ],
          rows: rows.map((r) => r.cells),
          excelObjects: rows.map((r) => r.obj),
          footerSummary: `${rows.length} vendedor(es) com movimentação no período filtrado.`,
        };
      }

      case 'POR_PRODUTO': {
        const sales = aggregateProductSales({
          orders: dateFilteredOrders,
          orderItems: dateFilteredOrderItems,
        });
        const rows = sales.map((s) => ({
          cells: [
            s.productCode,
            s.productName,
            s.brand,
            CLASSIFICATION_LABELS[s.classification],
            s.quantitySold,
            formatCurrency(s.billedRevenueCents),
            formatCurrency(s.pendingOrdersValueCents),
          ],
          obj: {
            Codigo: s.productCode,
            Produto: s.productName,
            Marca: s.brand,
            Classificacao: CLASSIFICATION_LABELS[s.classification],
            Qtd_Faturada: s.quantitySold,
            Receita_Faturada: formatCurrency(s.billedRevenueCents),
            Carteira_Em_Aberto: formatCurrency(s.pendingOrdersValueCents),
          },
        }));
        return {
          title: 'Vendas e Demanda por Produto',
          subtitle: 'Giro físico faturado separado do valor de pedidos ainda em processamento',
          headers: [
            'Código',
            'Produto',
            'Marca',
            'Classificação',
            'Qtd Faturada',
            'Receita Faturada',
            'Pedidos em Aberto',
          ],
          rows: rows.map((r) => r.cells),
          excelObjects: rows.map((r) => r.obj),
          footerSummary: `${rows.length} produto(s) comercializados no período.`,
        };
      }

      case 'POR_CATEGORIA': {
        const sales = aggregateProductSales({
          orders: dateFilteredOrders,
          orderItems: dateFilteredOrderItems,
        });
        const catMap = new Map<
          string,
          { qty: number; billedCents: number; openCents: number }
        >();
        for (const s of sales) {
          const cur = catMap.get(s.category) ?? { qty: 0, billedCents: 0, openCents: 0 };
          cur.qty += s.quantitySold;
          cur.billedCents += s.billedRevenueCents;
          cur.openCents += s.pendingOrdersValueCents;
          catMap.set(s.category, cur);
        }
        const rows = Array.from(catMap.entries()).map(([cat, v]) => ({
          cells: [
            cat,
            v.qty,
            formatCurrency(v.billedCents),
            formatCurrency(v.openCents),
          ],
          obj: {
            Categoria: cat,
            Unidades_Faturadas: v.qty,
            Receita_Faturada: formatCurrency(v.billedCents),
            Pedidos_Em_Aberto: formatCurrency(v.openCents),
          },
        }));
        return {
          title: 'Vendas por Categoria de Produto',
          subtitle: 'Consolidação gerencial por linha agropecuária',
          headers: ['Categoria', 'Unid. Faturadas', 'Receita Faturada', 'Em Aberto'],
          rows: rows.map((r) => r.cells),
          excelObjects: rows.map((r) => r.obj),
          footerSummary: `${rows.length} categoria(s) analisadas.`,
        };
      }

      case 'POR_CLASSIFICACAO': {
        const sales = aggregateProductSales({
          orders: dateFilteredOrders,
          orderItems: dateFilteredOrderItems,
        });
        const clsMap = new Map<
          OperationalClassification,
          { qty: number; billedCents: number; openCents: number }
        >();
        for (const s of sales) {
          const cur = clsMap.get(s.classification) ?? { qty: 0, billedCents: 0, openCents: 0 };
          cur.qty += s.quantitySold;
          cur.billedCents += s.billedRevenueCents;
          cur.openCents += s.pendingOrdersValueCents;
          clsMap.set(s.classification, cur);
        }
        const rows = Object.values(OperationalClassification).map((cls) => {
          const v = clsMap.get(cls) ?? { qty: 0, billedCents: 0, openCents: 0 };
          return {
            cells: [
              CLASSIFICATION_LABELS[cls],
              v.qty,
              formatCurrency(v.billedCents),
              formatCurrency(v.openCents),
            ],
            obj: {
              Classificacao_Operacional: CLASSIFICATION_LABELS[cls],
              Qtd_Faturada: v.qty,
              Receita_Faturada: formatCurrency(v.billedCents),
              Pedidos_Em_Aberto: formatCurrency(v.openCents),
            },
          };
        });
        return {
          title: 'Vendas por Classificação Operacional',
          subtitle:
            'Comparativo entre Estoque Próprio Agro Real, Encomendas, Representação Comercial e Terceiros',
          headers: [
            'Classificação Operacional',
            'Itens Faturados',
            'Receita Faturada',
            'Em Aberto',
          ],
          rows: rows.map((r) => r.cells),
          excelObjects: rows.map((r) => r.obj),
          footerSummary: 'Visão consolidada das 4 naturezas operacionais.',
        };
      }

      case 'FILA_FATURAMENTO': {
        const pending = dateFilteredOrders.filter((o) =>
          [
            OrderStatus.ENVIADO,
            OrderStatus.EM_ANALISE,
            OrderStatus.AGUARDANDO_DISPONIBILIDADE,
            OrderStatus.AGUARDANDO_FATURAMENTO,
          ].includes(o.status)
        );
        const rows = pending.map((o) => ({
          cells: [
            o.orderNumber,
            formatDateTimeBR(o.createdAt),
            o.clientName,
            o.sellerName,
            BILLING_ROUTE_LABELS[o.billingRoute],
            ORDER_STATUS_LABELS[o.status],
            formatCurrency(o.totalCents),
          ],
          obj: {
            Pedido: o.orderNumber,
            Emissao: formatDateTimeBR(o.createdAt),
            Cliente: o.clientName,
            Vendedor: o.sellerName,
            Rota: BILLING_ROUTE_LABELS[o.billingRoute],
            Status: ORDER_STATUS_LABELS[o.status],
            Total: formatCurrency(o.totalCents),
          },
        }));
        const sum = pending.reduce((a, b) => a + b.totalCents, 0);
        return {
          title: 'Pedidos Pendentes de Faturamento ou Disponibilidade',
          subtitle: 'Fila operacional aguardando conferência fiscal ou reposição sob encomenda',
          headers: ['Pedido', 'Data', 'Cliente', 'Vendedor', 'Fluxo', 'Status', 'Total'],
          rows: rows.map((r) => r.cells),
          excelObjects: rows.map((r) => r.obj),
          footerSummary: `${pending.length} pedido(s) pendentes totalizando ${formatCurrency(sum)}.`,
        };
      }

      case 'CANCELADOS_DEVOLVIDOS': {
        const list = dateFilteredOrders.filter(
          (o) =>
            o.status === OrderStatus.CANCELADO ||
            o.status === OrderStatus.RECUSADO ||
            Boolean(o.returnReason)
        );
        const rows = list.map((o) => ({
          cells: [
            o.orderNumber,
            formatDateTimeBR(o.createdAt),
            o.clientName,
            o.sellerName,
            ORDER_STATUS_LABELS[o.status],
            o.returnReason || '—',
            formatCurrency(o.totalCents),
          ],
          obj: {
            Pedido: o.orderNumber,
            Data: formatDateTimeBR(o.createdAt),
            Cliente: o.clientName,
            Vendedor: o.sellerName,
            Status: ORDER_STATUS_LABELS[o.status],
            Motivo: o.returnReason || '—',
            Valor: formatCurrency(o.totalCents),
          },
        }));
        return {
          title: 'Pedidos Devolvidos para Correção, Recusados ou Cancelados',
          subtitle: 'Auditoria comercial de motivos de devolução e reservas liberadas',
          headers: ['Pedido', 'Data', 'Cliente', 'Vendedor', 'Status', 'Motivo Registrado', 'Valor'],
          rows: rows.map((r) => r.cells),
          excelObjects: rows.map((r) => r.obj),
          footerSummary: `${rows.length} ocorrência(s) listadas.`,
        };
      }

      case 'POSICAO_ESTOQUE': {
        const ownProducts = products.filter(
          (p) => p.operationalClassification === OperationalClassification.ESTOQUE_PROPRIO
        );
        let totalSaleValuation = 0;
        let totalCostValuation = 0;

        const rows = ownProducts.map((p) => {
          const costCents = productCostsMap.get(p.id)?.costPriceCents ?? 0;
          const totalPhysical = p.physicalStock + p.secondaryWarehouseStock;
          totalSaleValuation += totalPhysical * p.salePriceCents;
          totalCostValuation += totalPhysical * costCents;

          const baseCells: (string | number)[] = [
            p.internalCode,
            p.name,
            p.stockInitialized ? `${p.physicalStock} ${p.unit}` : 'Não implantado',
            `${p.reservedStock} ${p.unit}`,
            `${p.availableStock} ${p.unit}`,
            formatCurrency(totalPhysical * p.salePriceCents),
          ];
          if (showCost) {
            baseCells.push(formatCurrency(totalPhysical * costCents));
          }

          const obj: Record<string, string | number> = {
            Codigo: p.internalCode,
            Produto: p.name,
            Fisico_Matriz: p.physicalStock,
            Reservado: p.reservedStock,
            Disponivel: p.availableStock,
            Valor_Venda_Estoque: formatCurrency(totalPhysical * p.salePriceCents),
          };
          if (showCost) {
            obj.Valor_Custo_Restrito = formatCurrency(totalPhysical * costCents);
          }
          return { cells: baseCells, obj };
        });

        const headers = [
          'Código',
          'Produto (Estoque Próprio)',
          'Físico Matriz',
          'Reservado',
          'Disponível',
          'Valor Venda',
        ];
        if (showCost) headers.push('Custo Restrito');

        return {
          title: 'Posição Atual de Estoque Próprio & Valorização',
          subtitle: 'Saldos físicos, reservas ativas e disponibilidade real no galpão Agro Real',
          headers,
          rows: rows.map((r) => r.cells),
          excelObjects: rows.map((r) => r.obj),
          footerSummary: showCost
            ? `Valorização a preço de venda: ${formatCurrency(
                totalSaleValuation
              )} · Custo de aquisição restrito: ${formatCurrency(totalCostValuation)}`
            : `Valorização comercial do estoque: ${formatCurrency(totalSaleValuation)}`,
        };
      }

      case 'ESTOQUE_MINIMO': {
        const critical = products.filter(
          (p) =>
            p.active &&
            p.operationalClassification === OperationalClassification.ESTOQUE_PROPRIO &&
            (!p.stockInitialized || p.availableStock < p.minStock)
        );
        const rows = critical.map((p) => {
          const deficit = Math.max(0, p.minStock - p.availableStock);
          return {
            cells: [
              p.internalCode,
              p.name,
              p.supplierName || p.brand,
              p.stockInitialized ? `${p.availableStock} ${p.unit}` : 'Aguardando contagem',
              `${p.minStock} ${p.unit}`,
              `${deficit} ${p.unit}`,
            ],
            obj: {
              Codigo: p.internalCode,
              Produto: p.name,
              Fornecedor: p.supplierName || p.brand,
              Disponivel: p.availableStock,
              Estoque_Minimo: p.minStock,
              Sugestao_Reposicao: deficit,
            },
          };
        });
        return {
          title: 'Produtos Abaixo do Estoque Mínimo ou Pendentes de Implantação',
          subtitle: 'Lista prioritária para compras e reposição junto à DeLaval e fornecedores',
          headers: [
            'Código',
            'Produto',
            'Fornecedor',
            'Saldo Disponível',
            'Mínimo',
            'Reposição Sugerida',
          ],
          rows: rows.map((r) => r.cells),
          excelObjects: rows.map((r) => r.obj),
          footerSummary: `${rows.length} item(ns) exigindo atenção de reposição.`,
        };
      }

      case 'PRODUTOS_SEM_GIRO': {
        const soldProductIds = new Set(
          dateFilteredOrderItems.map((item) => item.productId)
        );
        const stagnant = products.filter((p) => p.active && !soldProductIds.has(p.id));
        const rows = stagnant.map((p) => ({
          cells: [
            p.internalCode,
            p.name,
            p.category,
            CLASSIFICATION_LABELS[p.operationalClassification],
            p.operationalClassification === OperationalClassification.ESTOQUE_PROPRIO
              ? `${p.availableStock} ${p.unit}`
              : 'N/A',
            formatCurrency(p.salePriceCents),
          ],
          obj: {
            Codigo: p.internalCode,
            Produto: p.name,
            Categoria: p.category,
            Classificacao: CLASSIFICATION_LABELS[p.operationalClassification],
            Saldo_Disponivel: p.availableStock,
            Preco_Venda: formatCurrency(p.salePriceCents),
          },
        }));
        return {
          title: 'Produtos Ativos Sem Giro no Período',
          subtitle: 'Itens do catálogo sem nenhum pedido registrado no intervalo filtrado',
          headers: ['Código', 'Produto', 'Categoria', 'Classificação', 'Disponível', 'Preço'],
          rows: rows.map((r) => r.cells),
          excelObjects: rows.map((r) => r.obj),
          footerSummary: `${rows.length} produto(s) sem movimentação comercial no período.`,
        };
      }

      case 'EXTRATO_MOVIMENTACOES': {
        const movs = filterMovements(stockMovements, { startDate, endDate });
        const rows = movs.map((m) => ({
          cells: [
            formatDateTimeBR(m.createdAt),
            m.productCode,
            m.productName,
            MOVEMENT_TYPE_LABELS[m.movementType],
            `${m.quantity} ${m.unit}`,
            `${m.previousAvailable} -> ${m.resultingAvailable}`,
            m.actorName,
          ],
          obj: {
            Data_Hora: formatDateTimeBR(m.createdAt),
            Codigo: m.productCode,
            Produto: m.productName,
            Operacao: MOVEMENT_TYPE_LABELS[m.movementType],
            Quantidade: m.quantity,
            Disponivel_Antes: m.previousAvailable,
            Disponivel_Depois: m.resultingAvailable,
            Responsavel: m.actorName,
            Justificativa: m.justification,
          },
        }));
        return {
          title: 'Extrato Auditável de Movimentações de Estoque',
          subtitle: 'Histórico imutável de entradas, saídas, reservas, liberações e inventários',
          headers: [
            'Data/Hora',
            'Código',
            'Produto',
            'Operação',
            'Qtd',
            'Disp. (Antes -> Depois)',
            'Responsável',
          ],
          rows: rows.map((r) => r.cells),
          excelObjects: rows.map((r) => r.obj),
          footerSummary: `${rows.length} movimentação(ões) registradas no período.`,
        };
      }

      case 'POR_CLIENTE': {
        const map = new Map<
          string,
          {
            clientName: string;
            cityState: string;
            sellerName: string;
            ordersCount: number;
            billedCents: number;
            openCents: number;
          }
        >();
        for (const o of dateFilteredOrders) {
          if (
            o.status === OrderStatus.RASCUNHO ||
            o.status === OrderStatus.CANCELADO ||
            o.status === OrderStatus.RECUSADO
          ) {
            continue;
          }
          const cur = map.get(o.clientId) ?? {
            clientName: o.clientName,
            cityState: o.clientCityState,
            sellerName: o.sellerName,
            ordersCount: 0,
            billedCents: 0,
            openCents: 0,
          };
          cur.ordersCount += 1;
          if (o.status === OrderStatus.FATURADO || o.status === OrderStatus.CONCLUIDO) {
            cur.billedCents += o.totalCents;
          } else {
            cur.openCents += o.totalCents;
          }
          map.set(o.clientId, cur);
        }
        const sorted = Array.from(map.values()).sort(
          (a, b) => b.billedCents - a.billedCents || b.openCents - a.openCents
        );
        const rows = sorted.map((c) => ({
          cells: [
            c.clientName,
            c.cityState,
            c.sellerName,
            c.ordersCount,
            formatCurrency(c.billedCents),
            formatCurrency(c.openCents),
          ],
          obj: {
            Cliente: c.clientName,
            Municipio_UF: c.cityState,
            Vendedor: c.sellerName,
            Pedidos: c.ordersCount,
            Faturado_Concluido: formatCurrency(c.billedCents),
            Em_Aberto: formatCurrency(c.openCents),
          },
        }));
        return {
          title: 'Faturamento e Carteira por Cliente',
          subtitle: 'Volume comercial comprado por fazenda/empresa agropecuária',
          headers: [
            'Cliente',
            'Localidade',
            'Vendedor',
            'Pedidos',
            'Faturado / Concluído',
            'Em Aberto',
          ],
          rows: rows.map((r) => r.cells),
          excelObjects: rows.map((r) => r.obj),
          footerSummary: `${rows.length} cliente(s) com pedidos ativos no período.`,
        };
      }

      case 'POR_VENDEDOR_COMISSAO': {
        const legacySellers = legacyBundle?.gestao2025.sellers ?? [];
        const liveByName = new Map<string, number>();
        for (const o of dateFilteredOrders) {
          if (o.status !== OrderStatus.FATURADO && o.status !== OrderStatus.CONCLUIDO) continue;
          liveByName.set(o.sellerName, (liveByName.get(o.sellerName) ?? 0) + o.totalCents);
        }
        const rows = legacySellers.map((s) => {
          const liveTotal = liveByName.get(s.sellerName) ?? 0;
          return {
            cells: [
              s.sellerName,
              `${s.sharePercent.toFixed(1)}%`,
              formatBpsPercent(s.commissionRateBps),
              formatCurrency(s.octoberCents),
              formatCurrency(s.commissionCents),
              formatCurrency(s.discountsCents),
              formatCurrency(liveTotal),
            ],
            obj: {
              Vendedor: s.sellerName,
              Participacao_Ref: `${s.sharePercent}%`,
              Aliquota_Comissao: formatBpsPercent(s.commissionRateBps),
              Faturamento_Outubro_Ref: formatCurrency(s.octoberCents),
              Comissao_Ref: formatCurrency(s.commissionCents),
              Descontos_Ref: formatCurrency(s.discountsCents),
              Faturado_Sistema_Atual: formatCurrency(liveTotal),
            },
          };
        });
        return {
          title: 'Vendedores, Participação & Comissões (Modelo 2025 + Sistema Atual)',
          subtitle: 'Comparativo de carteira comercial por vendedor sem dados pessoais ou salários',
          headers: [
            'Vendedor',
            '% Part. Ref.',
            '% Comissão',
            'Outubro Ref. (2025)',
            'Comissão Ref.',
            'Descontos Ref.',
            'Faturado Sistema',
          ],
          rows: rows.map((r) => r.cells),
          excelObjects: rows.map((r) => r.obj),
          footerSummary: `${rows.length} vendedor(es) consolidados (Flávio 3%, Wladimir 3%, Léo 2%).`,
        };
      }

      case 'CATEGORIAS_VS_METAS': {
        const cats = legacyBundle?.gestao2025.categoriesGoals ?? [];
        const rows = cats.map((c) => {
          const pctMonth =
            c.monthlyGoalCents > 0
              ? ((c.octoberRealizedCents / c.monthlyGoalCents) * 100).toFixed(1)
              : '0.0';
          return {
            cells: [
              c.category,
              formatCurrency(c.annualGoalCents),
              formatCurrency(c.monthlyGoalCents),
              formatCurrency(c.quarterlyGoalCents),
              formatCurrency(c.octoberRealizedCents),
              `${pctMonth}%`,
              formatCurrency(c.quarterlyRealizedCents),
            ],
            obj: {
              Categoria: c.category,
              Meta_Anual: formatCurrency(c.annualGoalCents),
              Meta_Mensal: formatCurrency(c.monthlyGoalCents),
              Meta_Trimestral: formatCurrency(c.quarterlyGoalCents),
              Realizado_Outubro: formatCurrency(c.octoberRealizedCents),
              Atingimento_Mes: `${pctMonth}%`,
              Realizado_Trimestre: formatCurrency(c.quarterlyRealizedCents),
            },
          };
        });
        return {
          title: 'Categorias de Produto vs. Metas Anuais, Mensais e Trimestrais (2025)',
          subtitle:
            'Acompanhamento de metas estratégicas Agro Real (Meta Anual Global: R$ 3.295.000,00)',
          headers: [
            'Categoria',
            'Meta Anual',
            'Meta Mensal',
            'Meta Trimestral',
            'Realizado Out.',
            '% Mês',
            'Realizado Trim.',
          ],
          rows: rows.map((r) => r.cells),
          excelObjects: rows.map((r) => r.obj),
          footerSummary: `${rows.length} categoria(s) estratégicas acompanhadas.`,
        };
      }

      case 'POR_CANAL_COMERCIAL': {
        const channels = legacyBundle?.gestao2025.channels ?? [];
        const rows = channels.map((ch) => ({
          cells: [ch.channel, formatCurrency(ch.octoberCents), `${ch.sharePercent.toFixed(1)}%`],
          obj: {
            Canal_Comercial: ch.channel,
            Faturamento_Outubro: formatCurrency(ch.octoberCents),
            Participacao_Percent: `${ch.sharePercent}%`,
          },
        }));
        return {
          title: 'Faturamento por Canal Comercial (Balcão, Externa, Telemarketing, Ordens)',
          subtitle: 'Distribuição por frente de venda conforme histórico 2025',
          headers: ['Canal Comercial', 'Faturamento Outubro (Ref.)', 'Participação (%)'],
          rows: rows.map((r) => r.cells),
          excelObjects: rows.map((r) => r.obj),
          footerSummary:
            'Atenção de auditoria 2025: a soma dos percentuais originais no PDF fecha em 105% devido a arredondamento.',
        };
      }

      case 'VOLUME_FISICO_TON_LITROS': {
        const skus = legacyBundle?.gestao2025.physicalSkus ?? [];
        const rows = skus.map((item) => ({
          cells: [
            item.group,
            item.skuName,
            formatNumberBR(item.qty),
            `${formatNumberBR(item.physicalValue)} ${item.unit}`,
            formatCurrency(item.revenueCents),
          ],
          obj: {
            Grupo: item.group,
            SKU_Item: item.skuName,
            Unidades_Vendidas: item.qty,
            Volume_Fisico: item.physicalValue,
            Unidade_Medida: item.unit,
            Receita_Ref: formatCurrency(item.revenueCents),
          },
        }));
        return {
          title: 'Volume Físico Vendido (Toneladas / Litros — Adubo, Silagem, Ração e Químicos)',
          subtitle: 'Controle de peso e litragem estratégica extraído do relatório gerencial 2025',
          headers: ['Grupo', 'Item / Formulação', 'Qtd Embalagens', 'Volume Físico', 'Receita Ref.'],
          rows: rows.map((r) => r.cells),
          excelObjects: rows.map((r) => r.obj),
          footerSummary: `${rows.length} SKU(s) estratégicos de grande volume físico listados.`,
        };
      }

      case 'AUDITORIA_FORMACAO_PRECO': {
        const items = (legacyBundle?.catalogItems ?? []).filter(
          (i) => i.purchaseCostCents > 0 || i.hasPriceConflict
        );
        const rows = items.slice(0, 250).map((i) => {
          const liveCost = productCostsMap.get(`legacy_prod_${i.internalCode}`) ?? null;
          const costUsed = liveCost?.costPriceCents ?? i.purchaseCostCents;
          const cells: (string | number)[] = [
            i.internalCode,
            i.name,
            i.areaTag || i.category,
            formatCurrency(i.priceMatrixCents),
            formatCurrency(i.priceUpdatedTableCents),
            i.hasPriceConflict ? 'DIVERGENTE' : 'OK',
          ];
          if (showCost) {
            cells.push(
              formatCurrency(costUsed),
              formatBpsPercent(i.transferBps),
              formatCurrency(i.arrivalCostCents),
              formatBpsPercent(i.markupBps),
              formatBpsPercent(i.simplesBps),
              formatCurrency(i.beforeTaxValueCents)
            );
          }
          const obj: Record<string, string | number> = {
            Codigo: i.internalCode,
            Produto: i.name,
            Area_Canal: i.areaTag || i.category,
            Preco_MATRIZ: formatCurrency(i.priceMatrixCents),
            Preco_ATUALIZADO: formatCurrency(i.priceUpdatedTableCents),
            Status_Preco: i.hasPriceConflict ? 'DIVERGENTE' : 'OK',
          };
          if (showCost) {
            obj.Custo_Compra = formatCurrency(costUsed);
            obj.Transferencia_Pct = formatBpsPercent(i.transferBps);
            obj.Custo_Chegada = formatCurrency(i.arrivalCostCents);
            obj.Markup_Pct = formatBpsPercent(i.markupBps);
            obj.Simples_Pct = formatBpsPercent(i.simplesBps);
            obj.Valor_Antes_Imposto = formatCurrency(i.beforeTaxValueCents);
          }
          return { cells, obj };
        });
        const headers = [
          'Código',
          'Produto',
          'Área/Grupo',
          'Preço MATRIZ',
          'Preço ATUALIZADO',
          'Conciliação',
        ];
        if (showCost) {
          headers.push(
            'Custo Compra',
            'Transf.%',
            'Chegada',
            'Markup%',
            'Simples%',
            'Antes Imposto'
          );
        }
        return {
          title: 'Auditoria de Formação de Preço & Divergências (MATRIZ vs. ATUALIZADOS)',
          subtitle:
            'Reconciliação de markup, transferência, Simples Nacional (9,8%) e divergências entre tabelas (exibindo até 250 na tela; completo no Excel)',
          headers,
          rows: rows.map((r) => r.cells),
          excelObjects: rows.map((r) => r.obj),
          footerSummary: `${items.length} item(ns) com formação de custo ou divergência de preço identificados.`,
        };
      }

      case 'ENTREGAS_PARCIAIS_PENDENTES': {
        const orderMap = new Map(visibleOrders.map((o) => [o.id, o]));
        const livePending = orderItems
          .filter((i) => {
            const ord = orderMap.get(i.orderId);
            return (
              ord &&
              (ord.status === OrderStatus.FATURADO || ord.status === OrderStatus.CONCLUIDO) &&
              computePendingDeliveryQty(i) > 0
            );
          })
          .map((i) => {
            const ord = orderMap.get(i.orderId)!;
            const delivered = i.deliveredQuantity ?? 0;
            const pending = computePendingDeliveryQty(i);
            return {
              cells: [
                ord.orderNumber,
                ord.fiscalDocNumber || '—',
                ord.clientName,
                `${i.productCode} · ${i.productName}`,
                `${i.quantity} ${i.unit}`,
                `${delivered} ${i.unit}`,
                `${pending} ${i.unit}`,
              ],
              obj: {
                Pedido: ord.orderNumber,
                NF: ord.fiscalDocNumber || '—',
                Cliente: ord.clientName,
                Produto: `${i.productCode} · ${i.productName}`,
                Qtd_Faturada: i.quantity,
                Qtd_Entregue: delivered,
                Saldo_Pendente: pending,
              },
            };
          });

        const legacyInservice =
          livePending.length === 0 && legacyBundle
            ? legacyBundle.inserviceDeliveries.items.map((it) => ({
                cells: [
                  'REF-INSERVICE',
                  legacyBundle.inserviceDeliveries.fiscalDocNumber,
                  `${legacyBundle.inserviceDeliveries.clientName} (${legacyBundle.inserviceDeliveries.farmName})`,
                  `${it.code} · ${it.productName}`,
                  it.invoicedQty,
                  it.deliveries.reduce((acc, d) => acc + d.qty, 0),
                  it.pendingQty,
                ],
                obj: {
                  Pedido: 'REF-INSERVICE',
                  NF: legacyBundle.inserviceDeliveries.fiscalDocNumber,
                  Cliente: legacyBundle.inserviceDeliveries.clientName,
                  Produto: `${it.code} · ${it.productName}`,
                  Qtd_Faturada: it.invoicedQty,
                  Qtd_Entregue: it.deliveries.reduce((acc, d) => acc + d.qty, 0),
                  Saldo_Pendente: it.pendingQty,
                },
              }))
            : [];

        const combined = livePending.length > 0 ? livePending : legacyInservice;
        return {
          title: 'Entregas Parciais pós-NF-e & Saldo a Entregar (Modelo Inservice)',
          subtitle:
            livePending.length > 0
              ? `Acompanhamento em tempo real (${orderDeliveries.length} entrega(s) parcial(is) baixada(s))`
              : 'Exibindo ficha histórica de referência (Luiz Muniz da Cruz · NF 00001809) até existirem pedidos faturados com entrega parcial',
          headers: [
            'Pedido',
            'NF-e',
            'Cliente',
            'Produto',
            'Qtd Faturada',
            'Já Entregue',
            'Saldo a Entregar',
          ],
          rows: combined.map((r) => r.cells),
          excelObjects: combined.map((r) => r.obj),
          footerSummary: `${combined.length} item(ns) com saldo pendente de entrega.`,
        };
      }

      case 'INCONSISTENCIAS_LEGADAS': {
        const incs = legacyBundle?.inconsistencies ?? [];
        const rows = incs.slice(0, 300).map((inc) => ({
          cells: [inc.severity, inc.category, inc.code, inc.name, inc.source, inc.detail],
          obj: {
            Severidade: inc.severity,
            Categoria: inc.category,
            Codigo: inc.code,
            Produto: inc.name,
            Origem: inc.source,
            Detalhe: inc.detail,
          },
        }));
        const allExcel = incs.map((inc) => ({
          Severidade: inc.severity,
          Categoria: inc.category,
          Codigo: inc.code,
          Produto: inc.name,
          Origem: inc.source,
          Detalhe: inc.detail,
        }));
        return {
          title: 'Relatório de Inconsistências, Quarentena de Estoque e Divergências Legadas',
          subtitle:
            'Mostrando até 300 ocorrências na tabela (use Excel/CSV para exportar todas as ocorrências)',
          headers: ['Severidade', 'Categoria', 'Código', 'Produto', 'Origem', 'Detalhe'],
          rows: rows.map((r) => r.cells),
          excelObjects: allExcel,
          footerSummary: `${incs.length} inconsistência(s) registradas nos 9 PDFs originais.`,
        };
      }
    }
  }, [
    reportKind,
    dateFilteredOrders,
    dateFilteredOrderItems,
    products,
    productCostsMap,
    stockMovements,
    visibleOrders,
    orderItems,
    orderDeliveries,
    legacyBundle,
    showCost,
    startDate,
    endDate,
  ]);

  // =========================================================================
  // Spreadsheet Import Handlers (Section 10)
  // =========================================================================
  const clearPreviews = () => {
    setProductPreview(null);
    setClientPreview(null);
    setStockPreview(null);
    setUploadedFileName('');
  };

  const handleSpreadsheetUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadedFileName(file.name);

    try {
      const rawRows = await parseSpreadsheetFile(file);
      if (rawRows.length === 0) {
        toast.error('A planilha enviada está vazia.');
        return;
      }

      if (importTarget === 'PRODUTOS') {
        setProductPreview(previewProductImport(rawRows, products));
        setClientPreview(null);
        setStockPreview(null);
      } else if (importTarget === 'CLIENTES') {
        setClientPreview(previewClientImport(rawRows, visibleClients));
        setProductPreview(null);
        setStockPreview(null);
      } else {
        setStockPreview(previewInitialStockImport(rawRows, products));
        setProductPreview(null);
        setClientPreview(null);
      }
      toast.success('Pré-visualização gerada. Revise as validações antes de gravar.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Falha ao ler arquivo Excel/CSV.');
    } finally {
      e.target.value = '';
    }
  };

  const handleConfirmImport = async () => {
    if (!session) return;
    setCommittingImport(true);
    try {
      let savedCount = 0;
      if (importTarget === 'PRODUTOS' && productPreview) {
        const validItems = productPreview.rows
          .filter((r) => r.valid && r.normalized)
          .map((r) => r.normalized!);
        savedCount = await commitConfirmedProductImport({
          session,
          validItems,
          staffDirectory,
          sourceFileName: uploadedFileName,
        });
      } else if (importTarget === 'CLIENTES' && clientPreview) {
        const validItems = clientPreview.rows
          .filter((r) => r.valid && r.normalized)
          .map((r) => r.normalized!);
        savedCount = await commitConfirmedClientImport({
          session,
          validItems,
          staffDirectory,
          sourceFileName: uploadedFileName,
        });
      } else if (importTarget === 'ESTOQUE_INICIAL' && stockPreview) {
        const validItems = stockPreview.rows
          .filter((r) => r.valid && r.normalized)
          .map((r) => r.normalized!);
        savedCount = await commitConfirmedInitialStockImport({
          session,
          validItems,
          staffDirectory,
          sourceFileName: uploadedFileName,
        });
      }

      toast.success(`${savedCount} registro(s) importados e auditados com sucesso.`);
      clearPreviews();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao gravar dados importados.');
    } finally {
      setCommittingImport(false);
    }
  };

  const handleGenerateLegacyPreview = async () => {
    if (!legacyBundle) {
      toast.error('Pacote extraído dos PDFs ainda está carregando ou indisponível.');
      return;
    }
    let allProducts = products;
    if (!inactiveProductsLoaded) {
      const inactiveList = await ensureInactiveProductsLoaded();
      const ids = new Set(products.map((p) => p.id));
      allProducts = [...products, ...inactiveList.filter((p) => !ids.has(p.id))];
    }
    const preview = buildLegacyCatalogPreview(legacyBundle, allProducts, priceStrategy);
    setLegacyPreview(preview);
    toast.success(
      `Prévia pronta: ${formatNumberBR(preview.totalCatalogItems)} produtos analisados, ${preview.validInitialStockCount} estoques válidos e ${preview.inconsistencies.length} inconsistências.`
    );
  };

  const handleConfirmLegacyCommit = async () => {
    if (!session || !legacyBundle || !confirmLegacyAction) return;
    setCommittingImport(true);
    setLegacyProgressText('Iniciando operação segura...');
    try {
      if (confirmLegacyAction === 'CATALOG') {
        const currentPreview =
          legacyPreview ?? buildLegacyCatalogPreview(legacyBundle, products, priceStrategy);
        const res = await commitLegacyCatalogIdempotent({
          session,
          preview: currentPreview,
          staffDirectory,
          includeOnlyNew: true,
          onProgress: (done, total, stage) => {
            setLegacyProgressText(`${stage} (${done}/${total})`);
          },
        });
        toast.success(
          `Catálogo gravado: ${res.productsWritten} produto(s), ${res.costsWritten} formação(ões) de custo (${res.skippedExisting} já existentes preservados).`
        );
        setLegacyPreview(buildLegacyCatalogPreview(legacyBundle, products, priceStrategy));
      } else if (confirmLegacyAction === 'STOCK') {
        const currentPreview =
          legacyPreview ?? buildLegacyCatalogPreview(legacyBundle, products, priceStrategy);
        const res = await commitLegacyInitialStockIdempotent({
          session,
          preview: currentPreview,
          existingProducts: products,
          staffDirectory,
          onProgress: (done, total) => {
            setLegacyProgressText(`Implantando estoques iniciais válidos (${done}/${total})`);
          },
        });
        toast.success(
          `Estoque inicial implantado para ${res.initializedCount} produto(s) (${res.skippedAlreadyInitialized} já inicializados preservados).`
        );
      } else if (confirmLegacyAction === 'FINANCE') {
        const res = await commitLegacyFinanceAndCompanyBaseline({
          session,
          bundle: legacyBundle,
          staffDirectory,
        });
        toast.success(
          `Empresa, ${res.suppliersCreated} fornecedor(es), ${res.accountsCreated} conta(s) e ${res.entriesCreated} lançamento(s) sincronizados.`
        );
      }
      setConfirmLegacyAction(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro na importação segura.');
    } finally {
      setCommittingImport(false);
      setLegacyProgressText('');
    }
  };

  if (!session) return null;

  // =========================================================================
  // Render Import / Export Wizard Mode
  // =========================================================================
  if (mode === 'import') {
    if (!hasPermission(session.activeRole, 'IMPORT_EXPORT_DATA')) {
      return (
        <EmptyState
          showBrandMark
          title="Acesso restrito ao Administrador"
          description="A importação em lote de planilhas exige perfil administrativo."
        />
      );
    }

    const currentPreview = productPreview ?? clientPreview ?? stockPreview;
    const filteredLegacyRows = legacyPreview
      ? legacyPreview.preparedItems.filter((item) =>
          legacyPreviewFilter === 'CONFLICTS'
            ? item.hasPriceConflict || Boolean(item.stockQuarantinedReason)
            : true
        )
      : [];

    return (
      <div className="space-y-6">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Migração Segura de Planilhas Legadas & Exportação Operacional
          </p>
          <h1 className="text-2xl font-bold text-slate-900 font-display mt-1">
            Importação Segura, Conciliação & Exportação
          </h1>
        </div>

        {/* Safe Legacy PDF Bundle Reconciliation Card */}
        <div className="rounded-xl border border-[#DCE4EE] bg-white p-5 shadow-xs space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Database className="w-5 h-5 text-[#103E70]" />
                <h2 className="text-base font-semibold text-slate-900 font-display">
                  Reconciliação Completa dos 9 PDFs Legados Agro Real
                </h2>
              </div>
              <p className="text-xs text-slate-600">
                {loadingLegacyBundle
                  ? 'Carregando base extraída dos PDFs...'
                  : legacyBundle
                  ? `${formatNumberBR(legacyBundle.stats.uniqueProductsTotal)} produtos únicos extraídos (MATRIZ + PREÇOS ATUALIZADOS + FORMAÇÃO DE PREÇO), ${legacyBundle.stats.validPositiveStockCount} saldos válidos e ${legacyBundle.stats.inconsistenciesTotal} inconsistências catalogadas.`
                  : 'Pacote JSON legado não encontrado.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="w-64">
                <Select
                  value={priceStrategy}
                  onChange={(e) => {
                    const next = e.target.value as PriceConflictStrategy;
                    setPriceStrategy(next);
                    if (legacyBundle) {
                      setLegacyPreview(buildLegacyCatalogPreview(legacyBundle, products, next));
                    }
                  }}
                >
                  <option value="PREFER_UPDATED">
                    Conflito de Preço: Priorizar PREÇOS ATUALIZADOS
                  </option>
                  <option value="PREFER_MATRIZ">
                    Conflito de Preço: Priorizar MATRIZ LOJA
                  </option>
                </Select>
              </div>

              <Button
                type="button"
                disabled={!legacyBundle || loadingLegacyBundle}
                onClick={handleGenerateLegacyPreview}
              >
                Gerar Pré-Visualização Completa
              </Button>
            </div>
          </div>

          <div className="rounded-lg bg-amber-50 border border-amber-200 px-4 py-3 text-xs text-amber-900 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              <strong>Política de Importação Segura:</strong> Nenhum registro real é gravado ou
              sobrescrito automaticamente. Revise a prévia e as inconsistências abaixo e só confirme a
              gravação após autorização explícita. Todos os documentos utilizam IDs determinísticos
              (100% idempotentes contra duplicidade).
            </span>
          </div>

          {legacyPreview && (
            <div className="space-y-4 pt-2 border-t border-[#DCE4EE]">
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 text-xs">
                <div className="rounded-lg border border-[#DCE4EE] bg-[#F6F8FB] p-3">
                  <p className="text-slate-500">Catálogo Único</p>
                  <p className="text-base font-bold font-mono text-slate-900 tabular-nums mt-0.5">
                    {formatNumberBR(legacyPreview.totalCatalogItems)}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {formatNumberBR(legacyPreview.newProductsCount)} novos ·{' '}
                    {formatNumberBR(legacyPreview.existingSkippedOrUpdatedCount)} no banco
                  </p>
                </div>

                <div className="rounded-lg border border-[#DCE4EE] bg-[#F6F8FB] p-3">
                  <p className="text-slate-500">Ativos vs R$ 0,00</p>
                  <p className="text-base font-bold font-mono text-[#103E70] tabular-nums mt-0.5">
                    {formatNumberBR(legacyPreview.activeProductsCount)}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {formatNumberBR(legacyPreview.inactiveUnpricedCount)} aguardando preço
                  </p>
                </div>

                <div className="rounded-lg border border-[#DCE4EE] bg-[#F6F8FB] p-3">
                  <p className="text-slate-500">Estoque Inicial Válido</p>
                  <p className="text-base font-bold font-mono text-emerald-700 tabular-nums mt-0.5">
                    {formatNumberBR(legacyPreview.validInitialStockCount)} itens
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {formatNumberBR(legacyPreview.totalInitialStockUnits)} un. válidas
                  </p>
                </div>

                <div className="rounded-lg border border-[#DCE4EE] bg-[#F6F8FB] p-3">
                  <p className="text-slate-500">Quarentena Estoque</p>
                  <p className="text-base font-bold font-mono text-[#92141A] tabular-nums mt-0.5">
                    {legacyPreview.quarantinedStockCount}
                  </p>
                  <p className="text-[11px] text-slate-500">Negativos / 10M / 99k</p>
                </div>

                <div className="rounded-lg border border-[#DCE4EE] bg-[#F6F8FB] p-3">
                  <p className="text-slate-500">Conflitos de Preço</p>
                  <p className="text-base font-bold font-mono text-amber-800 tabular-nums mt-0.5">
                    {legacyPreview.priceConflictCount}
                  </p>
                  <p className="text-[11px] text-slate-500">Ambas tabelas preservadas</p>
                </div>

                <div className="rounded-lg border border-[#DCE4EE] bg-[#F6F8FB] p-3">
                  <p className="text-slate-500">Inconsistências</p>
                  <p className="text-base font-bold font-mono text-slate-900 tabular-nums mt-0.5">
                    {formatNumberBR(legacyPreview.inconsistencies.length)}
                  </p>
                  <p className="text-[11px] text-slate-500">Exportáveis para auditoria</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      void exportLegacyInconsistencies(legacyPreview.inconsistencies, 'xlsx')
                    }
                  >
                    <FileSpreadsheet className="w-4 h-4 text-[#103E70]" />
                    Exportar Inconsistências (.xlsx)
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      exportLegacyInconsistencies(legacyPreview.inconsistencies, 'csv')
                    }
                  >
                    <Download className="w-4 h-4" />
                    Exportar Inconsistências (.csv)
                  </Button>
                  <Select
                    value={legacyPreviewFilter}
                    onChange={(e) =>
                      setLegacyPreviewFilter(e.target.value as 'ALL' | 'CONFLICTS')
                    }
                    className="w-56"
                  >
                    <option value="ALL">Visualizar todos (amostra 100)</option>
                    <option value="CONFLICTS">Apenas conflitos e quarentena</option>
                  </Select>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={committingImport || legacyPreview.newProductsCount === 0}
                    onClick={() => setConfirmLegacyAction('CATALOG')}
                  >
                    1. Gravar Catálogo ({formatNumberBR(legacyPreview.newProductsCount)} novos)
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={committingImport || legacyPreview.validInitialStockCount === 0}
                    onClick={() => setConfirmLegacyAction('STOCK')}
                  >
                    2. Implantar Estoques Válidos ({legacyPreview.validInitialStockCount})
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={committingImport}
                    onClick={() => setConfirmLegacyAction('FINANCE')}
                  >
                    3. Sincronizar Empresa & Financeiro
                  </Button>
                </div>
              </div>

              {legacyProgressText && (
                <div className="text-xs font-mono text-[#103E70] bg-[#EFF4FA] border border-[#C8DAEE] rounded-lg px-3 py-2">
                  {legacyProgressText}
                </div>
              )}

              <div className="rounded-lg border border-[#DCE4EE] overflow-x-auto max-h-80 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#F0F4F9] border-b border-[#DCE4EE] font-semibold text-slate-700">
                      <th className="py-2 px-3">Código</th>
                      <th className="py-2 px-3">Produto</th>
                      <th className="py-2 px-3">Status</th>
                      <th className="py-2 px-3 text-right">MATRIZ</th>
                      <th className="py-2 px-3 text-right">ATUALIZADO</th>
                      <th className="py-2 px-3 text-right">Est. Inicial</th>
                      <th className="py-2 px-3">Validação / Alerta</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFF4FA]">
                    {filteredLegacyRows.slice(0, 100).map((item) => (
                      <tr key={item.stableId}>
                        <td className="py-2 px-3 font-mono font-medium">{item.internalCode}</td>
                        <td className="py-2 px-3 font-medium text-slate-900">{item.name}</td>
                        <td className="py-2 px-3">
                          {item.alreadyInFirestore
                            ? 'Já no banco'
                            : item.active
                            ? 'Ativo'
                            : 'Aguard. preço'}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          {formatCurrency(item.priceMatrixCents)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          {formatCurrency(item.priceUpdatedTableCents)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          {item.initialStockQty !== null ? item.initialStockQty : '—'}
                        </td>
                        <td className="py-2 px-3 text-slate-600">
                          {item.stockQuarantinedReason
                            ? `QUARENTENA: ${item.stockQuarantinedReason}`
                            : item.hasPriceConflict
                            ? 'Divergência entre planilhas (ambos salvos)'
                            : 'Validado'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        <ConfirmDialog
          open={confirmLegacyAction !== null}
          onClose={() => setConfirmLegacyAction(null)}
          onConfirm={handleConfirmLegacyCommit}
          loading={committingImport}
          destructive={false}
          title={
            confirmLegacyAction === 'CATALOG'
              ? 'Confirmar Gravação do Catálogo Legado'
              : confirmLegacyAction === 'STOCK'
              ? 'Confirmar Implantação de Estoques Iniciais Válidos'
              : 'Confirmar Sincronização de Empresa, Fornecedores e Financeiro'
          }
          description={
            confirmLegacyAction === 'CATALOG'
              ? `Serão gravados ${legacyPreview?.newProductsCount ?? 0} novos produtos (com ambas as tabelas de preço e custos restritos preservados) usando IDs determinísticos, mantendo ${legacyPreview?.existingSkippedOrUpdatedCount ?? 0} registros existentes intactos.`
              : confirmLegacyAction === 'STOCK'
              ? `Serão implantados exclusivamente os ${legacyPreview?.validInitialStockCount ?? 0} saldos iniciais positivos validados como ESTOQUE_INICIAL. Os ${legacyPreview?.quarantinedStockCount ?? 0} itens com saldo negativo ou artificial (10M/99k) permanecem bloqueados com saldo zero.`
              : 'Serão atualizados os dados cadastrais oficiais (CNPJ, IE, metas 2025), 19 fornecedores identificados em CONTAS 2025, 2 contas bancárias e saldos consolidados, sem duplicar registros.'
          }
          confirmLabel="Confirmar Execução"
        />

        {/* Step 1: Download Templates & Full Exports */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-xl border border-[#DCE4EE] bg-white p-5 shadow-xs space-y-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 font-display">
                1. Modelos Padronizados para Importação (.xlsx)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Baixe a planilha modelo oficial, preencha os dados reais e envie no painel ao lado
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => downloadImportTemplate('PRODUTOS')}
              >
                <FileSpreadsheet className="w-4 h-4 text-[#103E70]" />
                Modelo Produtos
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => downloadImportTemplate('CLIENTES')}
              >
                <FileSpreadsheet className="w-4 h-4 text-[#103E70]" />
                Modelo Clientes
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => downloadImportTemplate('ESTOQUE_INICIAL')}
              >
                <FileSpreadsheet className="w-4 h-4 text-[#103E70]" />
                Modelo Estoque Inicial
              </Button>
            </div>
          </div>

          <div className="rounded-xl border border-[#DCE4EE] bg-white p-5 shadow-xs space-y-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 font-display">
                Exportação Rápida da Base Atual
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Exporte cadastros, saldos, pedidos e movimentações para Excel ou CSV
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void exportProductsWorkbook(products, 'xlsx')}
              >
                <Download className="w-4 h-4" />
                Produtos & Estoque (.xlsx)
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void exportClientsWorkbook(visibleClients)}
              >
                <Download className="w-4 h-4" />
                Carteira Clientes (.xlsx)
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void exportOrdersWorkbook(visibleOrders, 'xlsx')}
              >
                <Download className="w-4 h-4" />
                Pedidos (.xlsx)
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void exportMovementsWorkbook(stockMovements, 'csv')}
              >
                <Download className="w-4 h-4" />
                Movimentações (.csv)
              </Button>
            </div>
          </div>
        </div>

        {/* Step 2: Upload & Preview Validation */}
        <div className="rounded-xl border border-[#DCE4EE] bg-white p-5 shadow-xs space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
            <div className="md:col-span-5">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                2. Tipo de Planilha a Validar e Importar
              </label>
              <Select
                value={importTarget}
                onChange={(e) => {
                  setImportTarget(
                    e.target.value as 'PRODUTOS' | 'CLIENTES' | 'ESTOQUE_INICIAL'
                  );
                  clearPreviews();
                }}
              >
                <option value="PRODUTOS">Catálogo de Produtos (sem inventar saldo físico)</option>
                <option value="CLIENTES">Cadastro de Clientes / Propriedades Rurais</option>
                <option value="ESTOQUE_INICIAL">
                  Implantação de Estoque Inicial (após contagem física)
                </option>
              </Select>
            </div>

            <div className="md:col-span-7">
              <label className="inline-flex items-center justify-center gap-2 min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-lg bg-[#103E70] text-white text-sm font-medium hover:bg-[#0B2D52] shadow-xs transition-colors cursor-pointer">
                <Upload className="w-4 h-4" />
                <span>Selecionar Arquivo Excel (.xlsx) ou CSV para Pré-Visualização</span>
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={handleSpreadsheetUpload}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          {currentPreview && (
            <div className="space-y-4 pt-4 border-t border-[#DCE4EE]">
              <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl bg-[#F6F8FB] border border-[#DCE4EE]">
                <div className="space-y-0.5">
                  <p className="text-sm font-semibold text-slate-900">
                    Relatório de Pré-Visualização — {uploadedFileName}
                  </p>
                  <p className="text-xs text-slate-600 tabular-nums">
                    Total lido: <strong>{currentPreview.totalRows}</strong> linha(s) · Válidas:{' '}
                    <strong className="text-emerald-700">{currentPreview.validCount}</strong> · Com
                    erro: <strong className="text-[#92141A]">{currentPreview.errorCount}</strong> ·
                    Duplicadas: <strong>{currentPreview.duplicateCount}</strong>
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={clearPreviews}>
                    Descartar Prévia
                  </Button>
                  <Button
                    type="button"
                    disabled={committingImport || currentPreview.validCount === 0}
                    onClick={handleConfirmImport}
                  >
                    {committingImport
                      ? 'Gravando no banco...'
                      : `Confirmar Gravação (${currentPreview.validCount} válidos)`}
                  </Button>
                </div>
              </div>

              <div className="rounded-lg border border-[#DCE4EE] overflow-x-auto max-h-96 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#F0F4F9] border-b border-[#DCE4EE] font-semibold text-slate-700">
                      <th className="py-2.5 px-3">Linha</th>
                      <th className="py-2.5 px-3">Resumo do Registro</th>
                      <th className="py-2.5 px-3">Status da Validação</th>
                      <th className="py-2.5 px-3">Detalhes / Inconsistências</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFF4FA]">
                    {currentPreview.rows.map((row) => (
                      <tr key={row.rowNumber}>
                        <td className="py-2.5 px-3 font-mono">#{row.rowNumber}</td>
                        <td className="py-2.5 px-3 font-medium text-slate-900">
                          {row.rawSummary}
                        </td>
                        <td className="py-2.5 px-3">
                          {row.valid ? (
                            <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Apto para gravar
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 font-semibold text-[#92141A]">
                              <AlertCircle className="w-3.5 h-3.5" />
                              {row.isDuplicate ? 'Duplicado / Bloqueado' : 'Erro de validação'}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600">
                          {row.valid
                            ? 'Campos obrigatórios e tipos numéricos validados.'
                            : row.errors.join(' | ')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // =========================================================================
  // Render Managerial Reports Mode (Section 11)
  // =========================================================================
  const periodLabel =
    startDateStr || endDateStr
      ? `${startDateStr || 'Início'} até ${endDateStr || 'Hoje'}`
      : 'Todo o histórico';

  return (
    <div data-tour="reports" className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Extração Confiável de Indicadores, Estoque e Faturamento
          </p>
          <h1 className="text-2xl font-bold text-slate-900 font-display mt-1">
            Relatórios Gerenciais & Operacionais
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={activeReportData.excelObjects.length === 0}
            onClick={() =>
              exportRowsToExcel(
                'Relatorio_AgroReal',
                `relatorio_${reportKind.toLowerCase()}`,
                activeReportData.excelObjects
              )
            }
          >
            <FileSpreadsheet className="w-4 h-4 text-[#103E70]" />
            Excel (.xlsx)
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={activeReportData.excelObjects.length === 0}
            onClick={() =>
              exportRowsToCsv(
                `relatorio_${reportKind.toLowerCase()}`,
                activeReportData.excelObjects
              )
            }
          >
            <Download className="w-4 h-4" />
            CSV
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={activeReportData.rows.length === 0}
            onClick={() =>
              void generateManagerialReportPdf({
                title: activeReportData.title,
                periodLabel,
                headers: activeReportData.headers,
                rows: activeReportData.rows,
                summaryFooter: activeReportData.footerSummary,
              })
            }
          >
            <FileText className="w-4 h-4" />
            Exportar PDF
          </Button>
        </div>
      </div>

      {/* Report Selector & Date Filters */}
      <div className="rounded-xl border border-[#DCE4EE] bg-white p-4 shadow-xs grid grid-cols-1 md:grid-cols-12 gap-3">
        <div className="md:col-span-5">
          <label className="block text-xs font-medium text-slate-700 mb-1">
            Tipo de Relatório
          </label>
          <Select
            value={reportKind}
            onChange={(e) => setReportKind(e.target.value as ReportKind)}
          >
            {!isStockist && (
              <optgroup label="Comercial & Faturamento">
                <option value="RESUMO_PERIODO">
                  1. Vendas Concluídas vs. Pedidos Registrados por Período
                </option>
                <option value="POR_VENDEDOR">2. Vendas e Pedidos por Vendedor</option>
                <option value="POR_PRODUTO">3. Vendas por Produto</option>
                <option value="POR_CATEGORIA">4. Vendas por Categoria</option>
                <option value="POR_CLASSIFICACAO">
                  5. Vendas por Classificação Operacional
                </option>
                <option value="FILA_FATURAMENTO">6. Pedidos Pendentes de Faturamento</option>
                <option value="CANCELADOS_DEVOLVIDOS">
                  7. Pedidos Devolvidos, Recusados ou Cancelados
                </option>
                <option value="POR_CLIENTE">8. Faturamento e Carteira por Cliente</option>
              </optgroup>
            )}
            <optgroup label="Estoque & Suprimentos">
              <option value="POSICAO_ESTOQUE">9. Posição Atual de Estoque Próprio</option>
              <option value="ESTOQUE_MINIMO">10. Produtos Abaixo do Estoque Mínimo</option>
              <option value="PRODUTOS_SEM_GIRO">11. Produtos Sem Giro no Período</option>
              <option value="EXTRATO_MOVIMENTACOES">
                12. Movimentações de Estoque por Período
              </option>
            </optgroup>
            <optgroup label="Histórico & Auditoria Legada (Agro Real)">
              <option value="POR_VENDEDOR_COMISSAO">
                13. Vendedores, Participação & Comissões (2025)
              </option>
              <option value="CATEGORIAS_VS_METAS">
                14. Categorias vs. Metas Anuais, Mensais e Trimestrais
              </option>
              <option value="POR_CANAL_COMERCIAL">
                15. Faturamento por Canal (Balcão, Externa, Telemarketing, Ordens)
              </option>
              <option value="VOLUME_FISICO_TON_LITROS">
                16. Volume Físico em Toneladas & Litros (SKUs Estratégicos)
              </option>
              <option value="AUDITORIA_FORMACAO_PRECO">
                17. Auditoria de Formação de Preço & Divergências MATRIZ vs ATUALIZADO
              </option>
              <option value="ENTREGAS_PARCIAIS_PENDENTES">
                18. Entregas Parciais pós-NF-e & Saldo Pendente (Inservice)
              </option>
              <option value="INCONSISTENCIAS_LEGADAS">
                19. Relatório de Inconsistências e Quarentena dos PDFs Legados
              </option>
            </optgroup>
          </Select>
        </div>

        <div className="md:col-span-2">
          <label className="block text-xs font-medium text-slate-700 mb-1">Data Inicial</label>
          <Input
            type="date"
            value={startDateStr}
            onChange={(e) => setStartDateStr(e.target.value)}
          />
        </div>

        <div className="md:col-span-2">
          <label className="block text-xs font-medium text-slate-700 mb-1">Data Final</label>
          <Input
            type="date"
            value={endDateStr}
            onChange={(e) => setEndDateStr(e.target.value)}
          />
        </div>

        {session.activeRole === UserRole.ADMINISTRADOR ||
        session.activeRole === UserRole.FATURAMENTO ? (
          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-slate-700 mb-1">Vendedor</label>
            <Select
              value={sellerFilter}
              onChange={(e) => setSellerFilter(e.target.value)}
            >
              <option value="ALL">Todos os vendedores</option>
              {staffDirectory
                .filter((s) => s.role === UserRole.VENDEDOR)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </Select>
          </div>
        ) : null}
      </div>

      {/* Audit Warning Banner from 2025.pdf when viewing legacy management reports */}
      {(reportKind === 'CATEGORIAS_VS_METAS' ||
        reportKind === 'POR_CANAL_COMERCIAL' ||
        reportKind === 'POR_VENDEDOR_COMISSAO') &&
        legacyBundle &&
        legacyBundle.gestao2025.auditWarnings.length > 0 && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 space-y-1">
            <p className="font-semibold flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              Ressalvas de Auditoria Documentadas no PDF Gerencial 2025.pdf
            </p>
            {legacyBundle.gestao2025.auditWarnings.map((w, idx) => (
              <p key={idx}>• {w}</p>
            ))}
          </div>
        )}

      {/* Report Output Card */}
      <div className="rounded-xl border border-[#DCE4EE] border-t-2 border-t-[#103E70] bg-white shadow-xs overflow-hidden">
        <div className="px-5 py-4 border-b border-[#DCE4EE] flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#F6F8FB]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="hidden sm:flex shrink-0">
              <BrandLogo variant="default" size="xs" />
            </div>
            <div className="hidden sm:block w-px h-7 bg-[#DCE4EE] shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-slate-900 font-display truncate">
                {activeReportData.title}
              </h2>
              <p className="text-xs text-slate-500">{activeReportData.subtitle}</p>
            </div>
          </div>
          <span className="text-xs font-medium text-slate-700 tabular-nums shrink-0">
            {activeReportData.rows.length} registro(s)
          </span>
        </div>

        {activeReportData.rows.length === 0 ? (
          <div className="p-6">
            <EmptyState
              showBrandMark
              title="Nenhum dado encontrado para os parâmetros selecionados."
              description="Ajuste o período, o vendedor ou o tipo de relatório acima para gerar os resultados."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[#DCE4EE] bg-[#F0F4F9] text-xs font-semibold text-slate-700">
                  {activeReportData.headers.map((h) => (
                    <th key={h} className="py-3 px-4 whitespace-nowrap">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFF4FA]">
                {activeReportData.rows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-[#F6F8FB]">
                    {row.map((cell, cIdx) => (
                      <td
                        key={cIdx}
                        className="py-3 px-4 text-xs text-slate-800 font-mono first:font-semibold whitespace-nowrap"
                      >
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="px-5 py-3.5 border-t border-[#DCE4EE] bg-[#F0F4F9] text-xs font-semibold text-slate-800 tabular-nums">
          {activeReportData.footerSummary}
        </div>
      </div>
    </div>
  );
};
