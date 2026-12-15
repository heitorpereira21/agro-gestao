import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Boxes,
  CheckCircle2,
  ClipboardCheck,
  PlusCircle,
  ShoppingCart,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BrandLogo } from '../components/ui/BrandLogo';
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
  ORDER_STATUS_LABELS,
  ROLE_LABELS,
  StockMovementType,
  UserRole,
} from '../domain/types';
import { formatCurrency, formatDateTimeBR, toValidDate } from '../lib/utils';
import {
  fetchWhatsAppDiagnostics,
  WhatsAppDiagnosticsSnapshot,
} from '../services/whatsappReviewClient';

/** Limite de documentos carregados em tempo real pelo AppContext para stock_movements. */
const STOCK_MOVEMENTS_LISTENER_LIMIT = 2000;

function deltaPercent(current: number, previous: number): number | null {
  if (!Number.isFinite(previous) || previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 100);
}

const DeltaBadge: React.FC<{ delta: number | null }> = ({ delta }) => {
  if (delta === null) return null;
  const positive = delta >= 0;
  return (
    <span
      className={`inline-flex items-center gap-1 text-[11px] font-semibold tabular-nums ${
        positive ? 'text-emerald-700' : 'text-[#92141A]'
      }`}
    >
      {positive ? '▲' : '▼'} {positive ? '+' : ''}
      {delta}% vs período anterior
    </span>
  );
};

interface DashboardViewProps {
  onNavigate: (section: AppSection) => void;
}

type PeriodPreset = 'ALL' | '7D' | '30D' | 'MONTH';

export const DashboardView: React.FC<DashboardViewProps> = ({ onNavigate }) => {
  const {
    session,
    dataLoading,
    products,
    visibleOrders,
    orderItems,
    visibleClients,
    stockMovements,
    firebaseUser,
  } = useApp();

  const [period, setPeriod] = useState<PeriodPreset>('ALL');
  const [waDiagnostics, setWaDiagnostics] = useState<WhatsAppDiagnosticsSnapshot | null>(
    null
  );
  const [waDiagnosticsError, setWaDiagnosticsError] = useState<string | null>(null);
  const [waDiagnosticsLoading, setWaDiagnosticsLoading] = useState(false);

  useEffect(() => {
    if (!firebaseUser) return;
    let active = true;
    setWaDiagnosticsLoading(true);
    void (async () => {
      try {
        const idToken = await firebaseUser.getIdToken();
        const snapshot = await fetchWhatsAppDiagnostics(idToken);
        if (active) {
          setWaDiagnostics(snapshot);
          setWaDiagnosticsError(null);
        }
      } catch (err) {
        if (active) {
          setWaDiagnosticsError(
            err instanceof Error
              ? err.message
              : 'Diagnóstico do WhatsApp indisponível.'
          );
        }
      } finally {
        if (active) setWaDiagnosticsLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [firebaseUser]);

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
        startDate,
        endDate: null,
      }).slice(0, 6),
    [visibleOrders, scopedOrderItems, startDate]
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

  // A-5: comparativo com o período anterior de mesma duração (só quando há período).
  const previousMetrics = useMemo(() => {
    if (!startDate) return null;
    const now = Date.now();
    const spanMs = Math.max(1, now - startDate.getTime());
    const previousStart = new Date(startDate.getTime() - spanMs);
    const previousEnd = startDate;
    const previousOrders = visibleOrders.filter((o) => {
      const d = toValidDate(o.createdAt);
      return Boolean(d) && d! >= previousStart && d! < previousEnd;
    });
    return computeDashboardMetrics({
      orders: previousOrders,
      products,
      startDate: null,
      endDate: null,
    });
  }, [startDate, visibleOrders, products]);

  // A-1: evolução de entradas/saídas de estoque por mês.
  const stockMovementSeries = useMemo(() => {
    const buckets = new Map<
      string,
      { periodo: string; entradas: number; saidas: number; ajustes: number; sortKey: string }
    >();

    for (const movement of stockMovements) {
      const date = toValidDate(movement.createdAt);
      if (!date) continue;
      if (startDate && date < startDate) continue;

      const sortKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      const periodo = date
        .toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' })
        .replace('.', '');

      const bucket =
        buckets.get(sortKey) ??
        { periodo, entradas: 0, saidas: 0, ajustes: 0, sortKey };

      if (
        movement.movementType === StockMovementType.ENTRADA_RECEBIMENTO ||
        movement.movementType === StockMovementType.ESTOQUE_INICIAL
      ) {
        bucket.entradas += movement.quantity;
      } else if (
        movement.movementType === StockMovementType.SAIDA_AUTORIZADA ||
        movement.movementType === StockMovementType.SAIDA_FATURAMENTO
      ) {
        bucket.saidas += movement.quantity;
      } else {
        bucket.ajustes += movement.quantity;
      }
      buckets.set(sortKey, bucket);
    }

    return Array.from(buckets.values())
      .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
      .slice(-12);
  }, [stockMovements, startDate]);

  const stockMovementsTruncated =
    stockMovements.length >= STOCK_MOVEMENTS_LISTENER_LIMIT;

  // A-3: distribuição do saldo físico de estoque próprio por categoria.
  const categoryStockData = useMemo(() => {
    const byCategory = new Map<string, number>();
    for (const product of products) {
      if (!product.active) continue;
      if (product.operationalClassification !== OperationalClassification.ESTOQUE_PROPRIO) {
        continue;
      }
      const category = product.category?.trim() || 'Sem categoria';
      byCategory.set(category, (byCategory.get(category) ?? 0) + product.physicalStock);
    }
    return Array.from(byCategory.entries())
      .map(([categoria, saldo]) => ({ categoria, saldo }))
      .filter((entry) => entry.saldo > 0)
      .sort((a, b) => b.saldo - a.saldo)
      .slice(0, 8);
  }, [products]);

  // A-4: pedidos por status (inclui pendentes, aprovados, faturados e recusados).
  const orderStatusData = useMemo(() => {
    const byStatus = new Map<string, number>();
    for (const order of visibleOrders) {
      const label = ORDER_STATUS_LABELS[order.status] ?? order.status;
      byStatus.set(label, (byStatus.get(label) ?? 0) + 1);
    }
    return Array.from(byStatus.entries())
      .map(([status, quantidade]) => ({ status, quantidade }))
      .sort((a, b) => b.quantidade - a.quantidade);
  }, [visibleOrders]);

  if (!session) return null;

  const isDatabaseEmpty =
    products.length === 0 && visibleOrders.length === 0 && visibleClients.length === 0;

  const totalRealizedRevenueCents =
    metrics.billedOrdersValueCents + metrics.concludedSalesValueCents;

  return (
    <div className="space-y-6">
      {/* Executive Brand Header & Period Filter */}
      <div className="rounded-xl border border-[#DCE4EE] bg-white px-5 py-4 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4 min-w-0">
          <div className="shrink-0">
            <BrandLogo variant="default" size="sm" />
          </div>
          <div className="hidden sm:block w-px h-9 bg-[#DCE4EE] shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-xs font-medium text-slate-500">
              {ROLE_LABELS[session.activeRole]} · Operação Comercial & Estoque Integrado
            </p>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 font-display mt-0.5 truncate">
              Painel Executivo Agro Real
            </h1>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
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

      {/* Empty Database Production Setup Card */}
      {!dataLoading && isDatabaseEmpty && (
        <div className="rounded-xl border border-[#C8DAEE] bg-[#EFF4FA]/50 p-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <h2 className="text-base font-semibold text-slate-900 font-display">
              Ambiente de produção pronto para operação comercial
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Cadastre a equipe comercial e operacional, importe suas planilhas atuais de produtos e
              clientes ou inicie o cadastro diretamente nos módulos abaixo.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canAccessSection(session.activeRole, 'usuarios') && (
              <Button
                type="button"
                variant="outline"
                onClick={() => onNavigate('usuarios')}
              >
                Cadastrar Equipe
              </Button>
            )}
            {canAccessSection(session.activeRole, 'importacao') && (
              <Button
                type="button"
                variant="outline"
                onClick={() => onNavigate('importacao')}
              >
                Importar Planilhas Excel
              </Button>
            )}
            {canAccessSection(session.activeRole, 'produtos') && (
              <Button type="button" onClick={() => onNavigate('produtos')}>
                Cadastrar Produtos
              </Button>
            )}
          </div>
        </div>
      )}

      {/* 4 Disciplined KPI Cards — Strict Separation of Registered Orders vs Billed/Concluded Sales */}
      <div data-tour="dashboard" className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl border border-[#DCE4EE] bg-white p-5 space-y-2 shadow-xs">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Pedidos Registrados (Ativos)</span>
            <ShoppingCart className="w-4 h-4 text-[#103E70]/70" />
          </div>
          <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums">
            {formatCurrency(metrics.registeredOrdersValueCents)}
          </p>
          <p className="text-xs text-slate-500 tabular-nums">
            {metrics.totalOrdersCount} pedido(s) no período · {metrics.awaitingProcessingCount} em análise/disp.
          </p>
          {previousMetrics && (
            <DeltaBadge
              delta={deltaPercent(
                metrics.registeredOrdersValueCents,
                previousMetrics.registeredOrdersValueCents
              )}
            />
          )}
        </div>

        <div className="rounded-xl border border-[#DCE4EE] bg-white p-5 space-y-2 shadow-xs">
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

        <div className="rounded-xl border border-[#C8DAEE] border-t-2 border-t-[#103E70] bg-white p-5 space-y-2 shadow-xs">
          <div className="flex items-center justify-between text-xs font-medium text-slate-600">
            <span>Vendas Faturadas / Concluídas</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-700" />
          </div>
          <p className="text-2xl font-bold text-[#103E70] font-mono tabular-nums">
            {formatCurrency(totalRealizedRevenueCents)}
          </p>
          <p className="text-xs text-slate-500 tabular-nums">
            Concluídas: {formatCurrency(metrics.concludedSalesValueCents)} ({metrics.concludedSalesCount}) · Faturadas: {metrics.billedOrdersCount}
          </p>
          {previousMetrics && (
            <DeltaBadge
              delta={deltaPercent(
                totalRealizedRevenueCents,
                previousMetrics.billedOrdersValueCents +
                  previousMetrics.concludedSalesValueCents
              )}
            />
          )}
        </div>

        <div
          className={`rounded-xl border bg-white p-5 space-y-2 shadow-xs ${
            metrics.belowMinStockCount + metrics.zeroAvailableStockCount > 0
              ? 'border-[#DCE4EE] border-t-2 border-t-[#92141A]'
              : 'border-[#DCE4EE]'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Alertas de Estoque Próprio</span>
            <Boxes
              className={`w-4 h-4 ${
                metrics.belowMinStockCount + metrics.zeroAvailableStockCount > 0
                  ? 'text-[#92141A]'
                  : 'text-slate-500'
              }`}
            />
          </div>
          <p
            className={`text-2xl font-bold font-mono tabular-nums ${
              metrics.belowMinStockCount + metrics.zeroAvailableStockCount > 0
                ? 'text-[#92141A]'
                : 'text-slate-900'
            }`}
          >
            {metrics.belowMinStockCount + metrics.zeroAvailableStockCount}
          </p>
          <p className="text-xs text-slate-500 tabular-nums">
            {metrics.belowMinStockCount} abaixo do mínimo · {metrics.zeroAvailableStockCount} zerado/não inic.
          </p>
        </div>
      </div>

      {/* A-6/A-7: WhatsApp stock proposals (admin only) */}
      {session.activeRole === UserRole.ADMINISTRADOR && (
        <div className="rounded-xl border border-[#DCE4EE] bg-white p-5 space-y-4 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900 font-display">
                Solicitações de Estoque via WhatsApp
              </h2>
              <p className="text-xs text-slate-500">
                Fila de propostas dos vendedores aguardando decisão administrativa
              </p>
            </div>
            <span
              className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                waDiagnostics?.apiAvailable
                  ? 'border-[#C8DAEE] bg-[#EFF4FA] text-[#103E70]'
                  : 'border-amber-300 bg-amber-50 text-amber-800'
              }`}
            >
              WAHA: {waDiagnostics?.sessionStatus ?? (waDiagnosticsLoading ? 'consultando…' : 'indisponível')}
            </span>
          </div>

          {waDiagnosticsError ? (
            <p className="text-xs text-amber-700">
              {waDiagnosticsError} — o restante do painel continua funcionando normalmente.
            </p>
          ) : !waDiagnostics ? (
            <p className="text-sm text-slate-500">
              {waDiagnosticsLoading ? 'Carregando indicadores do WhatsApp…' : 'Sem dados de WhatsApp.'}
            </p>
          ) : (
            <>
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                {[
                  { label: 'Pendentes', value: waDiagnostics.metrics.pending, tone: 'text-amber-700' },
                  { label: 'Esclarecimento', value: waDiagnostics.metrics.needsClarification, tone: 'text-amber-800' },
                  { label: 'Aprovadas', value: waDiagnostics.metrics.approved, tone: 'text-emerald-700' },
                  { label: 'Rejeitadas', value: waDiagnostics.metrics.rejected, tone: 'text-[#92141A]' },
                  { label: 'Falhas', value: waDiagnostics.metrics.failed, tone: 'text-slate-600' },
                ].map((kpi) => (
                  <div key={kpi.label} className="rounded-lg border border-[#EFF4FA] bg-[#F6F8FB] px-3 py-2">
                    <p className="text-[11px] font-medium text-slate-500">{kpi.label}</p>
                    <p className={`text-xl font-bold font-mono tabular-nums ${kpi.tone}`}>
                      {kpi.value}
                    </p>
                  </div>
                ))}
              </div>

              {(waDiagnostics.metrics.bySeller?.length ?? 0) > 0 && (
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={waDiagnostics.metrics.bySeller}
                      margin={{ top: 8, right: 16, left: 8, bottom: 8 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#DCE4EE" vertical={false} />
                      <XAxis
                        dataKey="sellerName"
                        tick={{ fontSize: 11, fill: '#475569' }}
                        axisLine={{ stroke: '#CBD5E1' }}
                        interval={0}
                      />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#475569' }} axisLine={false} />
                      <Tooltip
                        contentStyle={{ borderRadius: '8px', borderColor: '#C8DAEE', fontSize: '12px' }}
                      />
                      <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                      <Bar dataKey="pending" name="Pendentes" stackId="wa" fill="#B45309" />
                      <Bar dataKey="approved" name="Aprovadas" stackId="wa" fill="#103E70" />
                      <Bar dataKey="rejected" name="Rejeitadas" stackId="wa" fill="#92141A" />
                      <Bar dataKey="failed" name="Falhas" stackId="wa" fill="#94A3B8" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Charts Row (Hidden for Pure Stockist if no commercial orders, shown for Admin/Seller/Billing) */}
      {session.activeRole !== UserRole.ESTOQUISTA && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Seller Performance Chart */}
          <div className="lg:col-span-7 rounded-xl border border-[#DCE4EE] bg-white p-5 space-y-4 shadow-xs">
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
              <div className="h-64 flex items-center justify-center text-sm text-slate-500 border border-dashed border-[#DCE4EE] rounded-lg">
                Sem pedidos registrados no período selecionado para gerar gráfico comparativo.
              </div>
            ) : (
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={sellerChartData}
                    margin={{ top: 10, right: 16, left: 8, bottom: 8 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#DCE4EE" vertical={false} />
                    <XAxis
                      dataKey="vendedor"
                      tick={{ fontSize: 12, fill: '#475569' }}
                      axisLine={{ stroke: '#CBD5E1' }}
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
                        borderColor: '#C8DAEE',
                        fontSize: '12px',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                    <Bar
                      dataKey="pedidosRegistrados"
                      name="Pedidos Registrados"
                      fill="#94A3B8"
                      radius={[4, 4, 0, 0]}
                    />
                    <Bar
                      dataKey="faturadoConcluido"
                      name="Faturado / Concluído"
                      fill="#103E70"
                      radius={[4, 4, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Top Products Table / Summary */}
          <div className="lg:col-span-5 rounded-xl border border-[#DCE4EE] bg-white p-5 flex flex-col justify-between space-y-4 shadow-xs">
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
                    className="text-xs font-semibold text-[#103E70] hover:text-[#92141A] hover:underline inline-flex items-center gap-1 cursor-pointer"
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

      {/* Stock & Order Analytics: movement evolution, pending statuses, category distribution */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 rounded-xl border border-[#DCE4EE] bg-white p-5 space-y-4 shadow-xs">
          <div>
            <h2 className="text-base font-semibold text-slate-900 font-display">
              Entradas e Saídas de Estoque por Período
            </h2>
            <p className="text-xs text-slate-500">
              Volume físico movimentado mês a mês a partir do livro de movimentações
            </p>
          </div>

          {stockMovementSeries.length === 0 ? (
            <div className="h-64 flex items-center justify-center text-sm text-slate-500 border border-dashed border-[#DCE4EE] rounded-lg">
              Nenhuma movimentação de estoque no período selecionado.
            </div>
          ) : (
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={stockMovementSeries}
                  margin={{ top: 10, right: 16, left: 8, bottom: 8 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#DCE4EE" vertical={false} />
                  <XAxis
                    dataKey="periodo"
                    tick={{ fontSize: 12, fill: '#475569' }}
                    axisLine={{ stroke: '#CBD5E1' }}
                  />
                  <YAxis tick={{ fontSize: 11, fill: '#475569' }} axisLine={false} />
                  <Tooltip
                    contentStyle={{
                      borderRadius: '8px',
                      borderColor: '#C8DAEE',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                  <Line
                    type="monotone"
                    dataKey="entradas"
                    name="Entradas"
                    stroke="#103E70"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                  />
                  <Line
                    type="monotone"
                    dataKey="saidas"
                    name="Saídas"
                    stroke="#92141A"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                  />
                  <Line
                    type="monotone"
                    dataKey="ajustes"
                    name="Ajustes/Transferências"
                    stroke="#94A3B8"
                    strokeWidth={1.5}
                    strokeDasharray="4 3"
                    dot={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}

          {stockMovementsTruncated && (
            <p className="text-[11px] text-amber-700">
              Aviso: os gráficos usam até {STOCK_MOVEMENTS_LISTENER_LIMIT} movimentações
              carregadas em tempo real; períodos muito antigos podem estar incompletos.
            </p>
          )}
        </div>

        <div className="lg:col-span-5 rounded-xl border border-[#DCE4EE] bg-white p-5 space-y-4 shadow-xs">
          <div>
            <h2 className="text-base font-semibold text-slate-900 font-display">
              Pedidos por Status
            </h2>
            <p className="text-xs text-slate-500">
              Situação da carteira comercial no período
            </p>
          </div>

          {orderStatusData.length === 0 ? (
            <div className="h-64 flex items-center justify-center text-sm text-slate-500 border border-dashed border-[#DCE4EE] rounded-lg">
              Nenhum pedido registrado no período.
            </div>
          ) : (
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={orderStatusData}
                  layout="vertical"
                  margin={{ top: 8, right: 24, left: 8, bottom: 8 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#DCE4EE" horizontal={false} />
                  <XAxis
                    type="number"
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: '#475569' }}
                    axisLine={false}
                  />
                  <YAxis
                    type="category"
                    dataKey="status"
                    width={120}
                    tick={{ fontSize: 11, fill: '#475569' }}
                    axisLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      borderRadius: '8px',
                      borderColor: '#C8DAEE',
                      fontSize: '12px',
                    }}
                  />
                  <Bar
                    dataKey="quantidade"
                    name="Pedidos"
                    fill="#103E70"
                    radius={[0, 4, 4, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {categoryStockData.length > 0 && (
        <div className="rounded-xl border border-[#DCE4EE] bg-white p-5 space-y-4 shadow-xs">
          <div>
            <h2 className="text-base font-semibold text-slate-900 font-display">
              Saldo de Estoque Próprio por Categoria
            </h2>
            <p className="text-xs text-slate-500">
              Top categorias por saldo físico somado dos produtos ativos
            </p>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={categoryStockData}
                margin={{ top: 8, right: 16, left: 8, bottom: 8 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#DCE4EE" vertical={false} />
                <XAxis
                  dataKey="categoria"
                  tick={{ fontSize: 11, fill: '#475569' }}
                  axisLine={{ stroke: '#CBD5E1' }}
                  interval={0}
                  angle={-15}
                  textAnchor="end"
                  height={48}
                />
                <YAxis tick={{ fontSize: 11, fill: '#475569' }} axisLine={false} />
                <Tooltip
                  contentStyle={{
                    borderRadius: '8px',
                    borderColor: '#C8DAEE',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="saldo" name="Saldo físico" fill="#103E70" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Operational Tables: Recent Orders & Critical Stock Alerts */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {canAccessSection(session.activeRole, 'pedidos') ||
        canAccessSection(session.activeRole, 'faturamento') ? (
          <div className="xl:col-span-8 rounded-xl border border-[#DCE4EE] bg-white overflow-hidden shadow-xs">
            <div className="px-5 py-4 border-b border-[#DCE4EE] flex items-center justify-between gap-3">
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
                  showBrandMark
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
                    <tr className="border-b border-[#DCE4EE] bg-[#F0F4F9] text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4">Pedido / Data</th>
                      <th className="py-3 px-4">Cliente / Vendedor</th>
                      <th className="py-3 px-4">Fluxo</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Total Líquido</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFF4FA] text-sm">
                    {recentOrders.map((ord) => (
                      <tr key={ord.id} className="hover:bg-[#F6F8FB]">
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
          } rounded-xl border border-[#DCE4EE] bg-white overflow-hidden flex flex-col justify-between shadow-xs`}
        >
          <div>
            <div className="px-5 py-4 border-b border-[#DCE4EE] flex items-center justify-between gap-2">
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
              <div className="divide-y divide-[#EFF4FA]">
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
                            prod.availableStock === 0 ? 'text-[#92141A]' : 'text-amber-700'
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
