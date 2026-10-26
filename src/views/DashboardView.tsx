import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Boxes,
  CheckCircle2,
  ClipboardCheck,
  Database,
  PlusCircle,
  ShoppingCart,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import {
  Button,
  ClassificationText,
  EmptyState,
  OrderStatusIndicator,
  Select,
  TableSkeleton,
} from '../components/ui/Primitives';
import { useApp } from '../context/AppContext';
import {
  aggregateProductSales,
  computeDashboardMetrics,
} from '../domain/businessRules';
import { canAccessSection } from '../domain/permissions';
import {
  AppSection,
  BILLING_ROUTE_LABELS,
  OperationalClassification,
  ROLE_LABELS,
  UserRole,
} from '../domain/types';
import { formatCurrency, formatDateTimeBR } from '../lib/utils';
import { seedDemoEnvironment } from '../services/demoSeedService';

interface DashboardViewProps {
  onNavigate: (section: AppSection) => void;
}

type PeriodPreset = 'ALL' | '7D' | '30D' | 'MONTH';

export const DashboardView: React.FC<DashboardViewProps> = ({ onNavigate }) => {
  const {
    session,
    isRealAdmin,
    dataLoading,
    products,
    visibleOrders,
    orderItems,
    visibleClients,
  } = useApp();

  const [period, setPeriod] = useState<PeriodPreset>('ALL');
  const [seeding, setSeeding] = useState(false);

  if (!session) return null;

  const startDate = useMemo(() => {
    const now = new Date();
    if (period === '7D') {
      const d = new Date(now);
      d.setDate(d.getDate() - 7);
      d.setHours(0, 0, 0, 0);
      return d;
    }
    if (period === '30D') {
      const d = new Date(now);
      d.setDate(d.getDate() - 30);
      d.setHours(0, 0, 0, 0);
      return d;
    }
    if (period === 'MONTH') {
      return new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    }
    return null;
  }, [period]);

  const metrics = useMemo(
    () =>
      computeDashboardMetrics({
        orders: visibleOrders,
        products,
        startDate,
        endDate: null,
      }),
    [visibleOrders, products, startDate]
  );

  const visibleOrderIds = useMemo(
    () => new Set(visibleOrders.map((o) => o.id)),
    [visibleOrders]
  );

  const scopedOrderItems = useMemo(
    () => orderItems.filter((item) => visibleOrderIds.has(item.orderId)),
    [orderItems, visibleOrderIds]
  );

  const topProducts = useMemo(
    () =>
      aggregateProductSales({
        orders: visibleOrders,
        orderItems: scopedOrderItems,
      }).slice(0, 6),
    [visibleOrders, scopedOrderItems]
  );

  const sellerChartData = useMemo(
    () =>
      metrics.sellerPerformance.map((s) => ({
        vendedor: s.sellerName.split(' ').slice(0, 2).join(' '),
        pedidosRegistrados: Number((s.registeredValueCents / 100).toFixed(2)),
        faturadoConcluido: Number((s.billedOrConcludedValueCents / 100).toFixed(2)),
        qtdPedidos: s.ordersCount,
      })),
    [metrics.sellerPerformance]
  );

  const lowStockItems = useMemo(
    () =>
      products
        .filter(
          (p) =>
            p.active &&
            p.operationalClassification === OperationalClassification.ESTOQUE_PROPRIO &&
            (!p.stockInitialized || p.availableStock < p.minStock)
        )
        .slice(0, 6),
    [products]
  );

  const recentOrders = useMemo(() => visibleOrders.slice(0, 6), [visibleOrders]);

  const isDatabaseEmpty =
    products.length === 0 && visibleOrders.length === 0 && visibleClients.length === 0;

  const handleLoadDemo = async () => {
    setSeeding(true);
    try {
      await seedDemoEnvironment(session);
      toast.success('Ambiente de demonstração ([EXEMPLO]) populado com sucesso.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Falha ao carregar dados de demonstração.');
    } finally {
      setSeeding(false);
    }
  };

  const totalRealizedRevenueCents =
    metrics.billedOrdersValueCents + metrics.concludedSalesValueCents;

  return (
    <div className="space-y-6">
      {/* Header & Period Filter */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">
            {ROLE_LABELS[session.activeRole]} · Operação Comercial & Estoque Integrado
          </p>
          <h1 className="text-2xl font-bold text-slate-900 font-display mt-1">
            Painel Executivo Agro Real
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="w-48">
            <Select
              value={period}
              onChange={(e) => setPeriod(e.target.value as PeriodPreset)}
              aria-label="Selecionar período de análise"
            >
              <option value="ALL">Todo o histórico</option>
              <option value="MONTH">Mês atual</option>
              <option value="30D">Últimos 30 dias</option>
              <option value="7D">Últimos 7 dias</option>
            </Select>
          </div>

          {canAccessSection(session.activeRole, 'novo-pedido') && (
            <Button type="button" onClick={() => onNavigate('novo-pedido')}>
              <PlusCircle className="w-4 h-4" />
              Novo Pedido
            </Button>
          )}
        </div>
      </div>

      {/* Empty Database Onboarding Banner */}
      {!dataLoading && isDatabaseEmpty && (
        <div className="rounded-xl border border-slate-200 bg-white p-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <h2 className="text-base font-semibold text-slate-900 font-display">
              Banco de dados pronto para operação comercial
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              O sistema está conectado ao banco persistente sem nenhum dado fictício pré-instalado.
              Você pode iniciar cadastrando ou importando planilhas reais de produtos e clientes,
              ou carregar um cenário completo identificado como <strong>[EXEMPLO]</strong> para
              avaliar os 4 vendedores, classificações DeLaval / CRV Lagoa, reservas e faturamento.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canAccessSection(session.activeRole, 'importacao') && (
              <Button
                type="button"
                variant="outline"
                onClick={() => onNavigate('importacao')}
              >
                Importar Planilhas Excel
              </Button>
            )}
            {isRealAdmin && (
              <Button type="button" onClick={handleLoadDemo} disabled={seeding}>
                <Database className="w-4 h-4" />
                {seeding ? 'Populando banco...' : 'Carregar Cenário [EXEMPLO]'}
              </Button>
            )}
          </div>
        </div>
      )}

      {/* 4 Disciplined KPI Cards — Strict Separation of Registered Orders vs Billed/Concluded Sales */}
      <div data-tour="dashboard" className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-2">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Pedidos Registrados (Ativos)</span>
            <ShoppingCart className="w-4 h-4 text-slate-400" />
          </div>
          <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums">
            {formatCurrency(metrics.registeredOrdersValueCents)}
          </p>
          <p className="text-xs text-slate-500 tabular-nums">
            {metrics.totalOrdersCount} pedido(s) no período · {metrics.awaitingProcessingCount} em análise/disp.
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-2">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Aguardando Faturamento</span>
            <ClipboardCheck className="w-4 h-4 text-amber-600" />
          </div>
          <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums">
            {formatCurrency(metrics.awaitingBillingValueCents)}
          </p>
          <p className="text-xs text-slate-500 tabular-nums">
            {metrics.awaitingBillingCount} pedido(s) prontos na fila fiscal
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-2">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Vendas Faturadas / Concluídas</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-700" />
          </div>
          <p className="text-2xl font-bold text-[#14532d] font-mono tabular-nums">
            {formatCurrency(totalRealizedRevenueCents)}
          </p>
          <p className="text-xs text-slate-500 tabular-nums">
            Concluídas: {formatCurrency(metrics.concludedSalesValueCents)} ({metrics.concludedSalesCount}) · Faturadas: {metrics.billedOrdersCount}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-2">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Alertas de Estoque Próprio</span>
            <Boxes className="w-4 h-4 text-slate-500" />
          </div>
          <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums">
            {metrics.belowMinStockCount + metrics.zeroAvailableStockCount}
          </p>
          <p className="text-xs text-slate-500 tabular-nums">
            {metrics.belowMinStockCount} abaixo do mínimo · {metrics.zeroAvailableStockCount} zerado/não inic.
          </p>
        </div>
      </div>

      {/* Charts Row (Hidden for Pure Stockist if no commercial orders, shown for Admin/Seller/Billing) */}
      {session.activeRole !== UserRole.ESTOQUISTA && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Seller Performance Chart */}
          <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-900 font-display">
                  Desempenho Comercial por Vendedor
                </h2>
                <p className="text-xs text-slate-500">
                  Comparativo entre volume de pedidos registrados e receita efetivamente faturada/concluída (R$)
                </p>
              </div>
            </div>

            {sellerChartData.length === 0 ? (
              <div className="h-64 flex items-center justify-center text-sm text-slate-500 border border-dashed border-slate-200 rounded-lg">
                Sem pedidos registrados no período selecionado para gerar gráfico comparativo.
              </div>
            ) : (
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={sellerChartData}
                    margin={{ top: 10, right: 16, left: 8, bottom: 8 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis
                      dataKey="vendedor"
                      tick={{ fontSize: 12, fill: '#475569' }}
                      axisLine={{ stroke: '#cbd5e1' }}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: '#475569' }}
                      axisLine={false}
                      tickFormatter={(val: number) =>
                        `R$ ${val >= 1000 ? `${(val / 1000).toFixed(0)}k` : val}`
                      }
                    />
                    <Tooltip
                      formatter={(value, name) => [
                        formatCurrency(Math.round(Number(value ?? 0) * 100)),
                        String(name ?? ''),
                      ]}
                      contentStyle={{
                        borderRadius: '8px',
                        borderColor: '#cbd5e1',
                        fontSize: '12px',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                    <Bar
                      dataKey="pedidosRegistrados"
                      name="Pedidos Registrados"
                      fill="#94a3b8"
                      radius={[4, 4, 0, 0]}
                    />
                    <Bar
                      dataKey="faturadoConcluido"
                      name="Faturado / Concluído"
                      fill="#14532d"
                      radius={[4, 4, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Top Products Table / Summary */}
          <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5 flex flex-col justify-between space-y-4">
            <div>
              <div className="flex items-center justify-between gap-2 mb-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-900 font-display">
                    Produtos de Maior Giro Comercial
                  </h2>
                  <p className="text-xs text-slate-500">
                    Receita faturada separada de carteira em aberto
                  </p>
                </div>
                {canAccessSection(session.activeRole, 'relatorios') && (
                  <button
                    type="button"
                    onClick={() => onNavigate('relatorios')}
                    className="text-xs font-semibold text-[#14532d] hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    Relatórios <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {topProducts.length === 0 ? (
                <p className="text-sm text-slate-500 py-10 text-center border border-dashed border-slate-200 rounded-lg">
                  Nenhuma movimentação comercial registrada ainda.
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {topProducts.map((item) => (
                    <div
                      key={item.productId}
                      className="py-2.5 first:pt-0 last:pb-0 flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 truncate">
                          {item.productName}
                        </p>
                        <div className="flex items-center gap-1.5 text-xs text-slate-500">
                          <span className="font-mono">{item.productCode}</span>
                          <span aria-hidden="true">·</span>
                          <ClassificationText value={item.classification} />
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-sm font-semibold font-mono text-slate-900 tabular-nums">
                          {formatCurrency(item.billedRevenueCents)}
                        </p>
                        <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                          {item.quantitySold} vendidos
                          {item.pendingOrdersValueCents > 0
                            ? ` · +${formatCurrency(item.pendingOrdersValueCents)} aberto`
                            : ''}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Operational Tables: Recent Orders & Critical Stock Alerts */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {canAccessSection(session.activeRole, 'pedidos') ||
        canAccessSection(session.activeRole, 'faturamento') ? (
          <div className="xl:col-span-8 rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900 font-display">
                  Últimos Pedidos Comerciais
                </h2>
                <p className="text-xs text-slate-500">
                  Acompanhamento de status, rota de faturamento e valores confirmados
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  onNavigate(
                    session.activeRole === UserRole.FATURAMENTO ? 'faturamento' : 'pedidos'
                  )
                }
              >
                Ver Todos
              </Button>
            </div>

            {dataLoading ? (
              <div className="p-5">
                <TableSkeleton rows={4} />
              </div>
            ) : recentOrders.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  title="Nenhum pedido registrado"
                  description="Os pedidos enviados pelos vendedores aparecerão aqui em tempo real com rastreabilidade completa."
                  actionLabel={
                    canAccessSection(session.activeRole, 'novo-pedido')
                      ? 'Emitir Primeiro Pedido'
                      : undefined
                  }
                  onAction={
                    canAccessSection(session.activeRole, 'novo-pedido')
                      ? () => onNavigate('novo-pedido')
                      : undefined
                  }
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4">Pedido / Data</th>
                      <th className="py-3 px-4">Cliente / Vendedor</th>
                      <th className="py-3 px-4">Fluxo</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Total Líquido</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {recentOrders.map((ord) => (
                      <tr key={ord.id} className="hover:bg-slate-50/80">
                        <td className="py-3 px-4 whitespace-nowrap">
                          <p className="font-mono text-xs font-semibold text-slate-900">
                            {ord.orderNumber}
                          </p>
                          <p className="text-xs text-slate-500">
                            {formatDateTimeBR(ord.createdAt)}
                          </p>
                        </td>
                        <td className="py-3 px-4">
                          <p className="font-medium text-slate-900">{ord.clientName}</p>
                          <p className="text-xs text-slate-500">
                            Vend: {ord.sellerName} · {ord.clientCityState}
                          </p>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600">
                          {BILLING_ROUTE_LABELS[ord.billingRoute]}
                        </td>
                        <td className="py-3 px-4">
                          <OrderStatusIndicator status={ord.status} />
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                          {formatCurrency(ord.totalCents)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : null}

        {/* Low Stock / Pending Initialization Panel */}
        <div
          className={`${
            canAccessSection(session.activeRole, 'pedidos') ||
            canAccessSection(session.activeRole, 'faturamento')
              ? 'xl:col-span-4'
              : 'xl:col-span-12'
          } rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col justify-between`}
        >
          <div>
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-900 font-display">
                  Atenção no Estoque Próprio
                </h2>
                <p className="text-xs text-slate-500">
                  Reposição mínima e saldos pendentes de implantação
                </p>
              </div>
              {canAccessSection(session.activeRole, 'estoque') && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => onNavigate('estoque')}
                >
                  Abrir Estoque
                </Button>
              )}
            </div>

            {lowStockItems.length === 0 ? (
              <div className="p-6 text-sm text-slate-600 text-center">
                Todos os itens de estoque próprio estão com saldo regular acima do mínimo.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {lowStockItems.map((prod) => (
                  <div
                    key={prod.id}
                    className="px-5 py-3.5 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 truncate">{prod.name}</p>
                      <p className="text-xs text-slate-500 font-mono">
                        {prod.internalCode} · Mín: {prod.minStock} {prod.unit}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      {!prod.stockInitialized ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          Não implantado
                        </span>
                      ) : (
                        <span
                          className={`text-xs font-mono font-semibold tabular-nums ${
                            prod.availableStock === 0 ? 'text-red-700' : 'text-amber-700'
                          }`}
                        >
                          Disp: {prod.availableStock} {prod.unit}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
      </div>
    </div>
  );
};
