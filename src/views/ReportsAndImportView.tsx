import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  Button,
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
import { formatCurrency, formatDateTimeBR, toValidDate } from '../lib/utils';
import {
  downloadImportTemplate,
  exportClientsWorkbook,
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
} from '../services/firestoreService';

type ReportKind =
  | 'RESUMO_PERIODO'
  | 'POR_VENDEDOR'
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
    productCostsMap,
    visibleClients,
    visibleOrders,
    orderItems,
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

  // Import state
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

  if (!session) return null;

  const showCost = canViewCostPrice(session.activeRole);
  const startDate = startDateStr ? new Date(`${startDateStr}T00:00:00`) : null;
  const endDate = endDateStr ? new Date(`${endDateStr}T23:59:59`) : null;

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
    }
  }, [
    reportKind,
    dateFilteredOrders,
    dateFilteredOrderItems,
    products,
    productCostsMap,
    stockMovements,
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

  // =========================================================================
  // Render Import / Export Wizard Mode
  // =========================================================================
  if (mode === 'import') {
    if (!hasPermission(session.activeRole, 'IMPORT_EXPORT_DATA')) {
      return (
        <EmptyState
          title="Acesso restrito ao Administrador"
          description="A importação em lote de planilhas exige perfil administrativo."
        />
      );
    }

    const currentPreview = productPreview ?? clientPreview ?? stockPreview;

    return (
      <div className="space-y-6">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Migração Segura de Planilhas Legadas & Exportação Operacional
          </p>
          <h1 className="text-2xl font-bold text-slate-900 font-display mt-1">
            Importação e Exportação Excel / CSV
          </h1>
        </div>

        {/* Step 1: Download Templates & Full Exports */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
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
                <FileSpreadsheet className="w-4 h-4 text-[#14532d]" />
                Modelo Produtos
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => downloadImportTemplate('CLIENTES')}
              >
                <FileSpreadsheet className="w-4 h-4 text-[#14532d]" />
                Modelo Clientes
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => downloadImportTemplate('ESTOQUE_INICIAL')}
              >
                <FileSpreadsheet className="w-4 h-4 text-[#14532d]" />
                Modelo Estoque Inicial
              </Button>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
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
                onClick={() => exportProductsWorkbook(products, 'xlsx')}
              >
                <Download className="w-4 h-4" />
                Produtos & Estoque (.xlsx)
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => exportClientsWorkbook(visibleClients)}
              >
                <Download className="w-4 h-4" />
                Carteira Clientes (.xlsx)
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => exportOrdersWorkbook(visibleOrders, 'xlsx')}
              >
                <Download className="w-4 h-4" />
                Pedidos (.xlsx)
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => exportMovementsWorkbook(stockMovements, 'csv')}
              >
                <Download className="w-4 h-4" />
                Movimentações (.csv)
              </Button>
            </div>
          </div>
        </div>

        {/* Step 2: Upload & Preview Validation */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-5">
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
              <label className="inline-flex items-center justify-center gap-2 min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-lg bg-[#14532d] text-white text-sm font-medium hover:bg-[#166534] cursor-pointer">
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
            <div className="space-y-4 pt-4 border-t border-slate-200">
              <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl bg-slate-50 border border-slate-200">
                <div className="space-y-0.5">
                  <p className="text-sm font-semibold text-slate-900">
                    Relatório de Pré-Visualização — {uploadedFileName}
                  </p>
                  <p className="text-xs text-slate-600 tabular-nums">
                    Total lido: <strong>{currentPreview.totalRows}</strong> linha(s) · Válidas:{' '}
                    <strong className="text-emerald-700">{currentPreview.validCount}</strong> · Com
                    erro: <strong className="text-red-700">{currentPreview.errorCount}</strong> ·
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

              <div className="rounded-lg border border-slate-200 overflow-x-auto max-h-96 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                      <th className="py-2.5 px-3">Linha</th>
                      <th className="py-2.5 px-3">Resumo do Registro</th>
                      <th className="py-2.5 px-3">Status da Validação</th>
                      <th className="py-2.5 px-3">Detalhes / Inconsistências</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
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
                            <span className="inline-flex items-center gap-1 font-semibold text-red-700">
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
            <FileSpreadsheet className="w-4 h-4 text-[#14532d]" />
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
              generateManagerialReportPdf({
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
      <div className="rounded-xl border border-slate-200 bg-white p-4 grid grid-cols-1 md:grid-cols-12 gap-3">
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

      {/* Report Output Card */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-50/50">
          <div>
            <h2 className="text-base font-semibold text-slate-900 font-display">
              {activeReportData.title}
            </h2>
            <p className="text-xs text-slate-500">{activeReportData.subtitle}</p>
          </div>
          <span className="text-xs font-medium text-slate-700 tabular-nums">
            {activeReportData.rows.length} registro(s)
          </span>
        </div>

        {activeReportData.rows.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            Nenhum dado encontrado para os parâmetros selecionados.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  {activeReportData.headers.map((h) => (
                    <th key={h} className="py-3 px-4 whitespace-nowrap">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {activeReportData.rows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/80">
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

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 text-xs font-semibold text-slate-800 tabular-nums">
          {activeReportData.footerSummary}
        </div>
      </div>
    </div>
  );
};
