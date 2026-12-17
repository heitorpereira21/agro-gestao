import React, { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  AlertTriangle,
  ArrowLeftRight,
  ClipboardList,
  Download,
  Plus,
  Search,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  Button,
  ClassificationText,
  EmptyState,
  Input,
  Modal,
  Select,
  Textarea,
} from '../components/ui/Primitives';
import { useApp } from '../context/AppContext';
import { filterMovements } from '../domain/businessRules';
import { hasPermission } from '../domain/permissions';
import {
  StockMovementFormValues,
  stockMovementFormSchema,
} from '../domain/schemas';
import {
  MOVEMENT_TYPE_LABELS,
  OperationalClassification,
  Product,
  StockMovementType,
} from '../domain/types';
import { formatDateTimeBR } from '../lib/utils';
import {
  exportMovementsWorkbook,
  exportProductsWorkbook,
} from '../services/exportService';
import { executeStockMovementTransaction } from '../services/firestoreService';

export const StockControlView: React.FC = () => {
  const {
    session,
    products,
    stockMovements,
    staffDirectory,
    settings,
  } = useApp();

  const [activeTab, setActiveTab] = useState<'balances' | 'movements' | 'alerts'>('balances');
  const [search, setSearch] = useState('');
  const [movProductFilter, setMovProductFilter] = useState('');
  const [movCategoryFilter, setMovCategoryFilter] = useState('');
  const [movTypeFilter, setMovTypeFilter] = useState('');
  const [startDateStr, setStartDateStr] = useState('');
  const [endDateStr, setEndDateStr] = useState('');

  const [movementModalOpen, setMovementModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const ownStockProducts = useMemo(
    () =>
      products.filter(
        (p) => p.operationalClassification === OperationalClassification.ESTOQUE_PROPRIO
      ),
    [products]
  );

  const uninitializedProducts = useMemo(
    () => ownStockProducts.filter((p) => p.active && !p.stockInitialized),
    [ownStockProducts]
  );

  const alertProducts = useMemo(
    () =>
      ownStockProducts.filter(
        (p) =>
          p.active &&
          (!p.stockInitialized || p.availableStock < p.minStock || p.availableStock === 0)
      ),
    [ownStockProducts]
  );

  const filteredBalances = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.internalCode.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
      );
    });
  }, [products, search]);

  const categories = useMemo(
    () => Array.from(new Set(products.map((p) => p.category).filter(Boolean))).sort(),
    [products]
  );

  const filteredMovements = useMemo(
    () =>
      filterMovements(stockMovements, {
        productId: movProductFilter || undefined,
        category: movCategoryFilter || undefined,
        movementType: movTypeFilter || undefined,
        startDate: startDateStr ? new Date(`${startDateStr}T00:00:00`) : null,
        endDate: endDateStr ? new Date(`${endDateStr}T23:59:59`) : null,
      }),
    [stockMovements, movProductFilter, movCategoryFilter, movTypeFilter, startDateStr, endDateStr]
  );

  const form = useForm<StockMovementFormValues>({
    resolver: zodResolver(stockMovementFormSchema) as never,
    defaultValues: {
      productId: '',
      movementType: StockMovementType.ENTRADA_RECEBIMENTO,
      quantity: 1,
      adjustmentTargetPhysical: 0,
      warehouseOrigin: 'Depósito Matriz BR-040',
      warehouseDestination: 'Depósito Matriz BR-040',
      referenceDoc: '',
      justification: '',
    },
  });

  const watchedMovementType = form.watch('movementType');
  const watchedProductId = form.watch('productId');

  if (!session) return null;

  const canManageStock = hasPermission(session.activeRole, 'MANAGE_STOCK');
  const selectedProduct = ownStockProducts.find((p) => p.id === watchedProductId);

  const openMovementDialog = (
    presetProduct?: Product,
    presetType: StockMovementFormValues['movementType'] = StockMovementType.ENTRADA_RECEBIMENTO
  ) => {
    const targetProd = presetProduct ?? ownStockProducts[0];
    const isInitialStock = targetProd && !targetProd.stockInitialized;
    form.reset({
      productId: targetProd?.id ?? '',
      movementType: isInitialStock ? StockMovementType.ESTOQUE_INICIAL : presetType,
      quantity: isInitialStock ? 0 : 1,
      adjustmentTargetPhysical: targetProd?.physicalStock ?? 0,
      warehouseOrigin:
        presetType === StockMovementType.TRANSFERENCIA_DEPOSITO
          ? 'Depósito Matriz BR-040'
          : 'Depósito Matriz BR-040',
      warehouseDestination:
        presetType === StockMovementType.TRANSFERENCIA_DEPOSITO
          ? 'Depósito Técnico Secundário'
          : 'Depósito Matriz BR-040',
      referenceDoc: '',
      justification: '',
    });
    setMovementModalOpen(true);
  };

  const onSubmitMovement = async (values: StockMovementFormValues) => {
    setSubmitting(true);
    try {
      await executeStockMovementTransaction({
        session,
        rawValues: values,
        staffDirectory,
      });
      toast.success('Movimentação de estoque gravada com transação atômica e auditoria.');
      setMovementModalOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Falha na operação de estoque.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div data-tour="stock" className="space-y-6">
      <div data-tour="stock-movements" className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Módulo de Estoque · Reservas, Saldos e Razão Rastreável
          </p>
          <h1 className="text-2xl font-bold text-slate-900 font-display mt-1">
            Controle de Estoque e Movimentações
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              activeTab === 'movements'
                ? void exportMovementsWorkbook(filteredMovements, 'xlsx')
                : void exportProductsWorkbook(filteredBalances, 'xlsx')
            }
          >
            <Download className="w-4 h-4" />
            Exportar Excel
          </Button>

          {canManageStock && (
            <Button
              type="button"
              onClick={() => openMovementDialog()}
              disabled={ownStockProducts.length === 0}
            >
              <Plus className="w-4 h-4" />
              Registrar Movimentação
            </Button>
          )}
        </div>
      </div>

      {/* Initial Inventory Implementation Callout (Section 6 mandatory rule) */}
      {uninitializedProducts.length > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50/80 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-amber-950 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
              Implantação de Inventário Inicial Pendente ({uninitializedProducts.length} produto(s))
            </h2>
            <p className="text-xs text-amber-900/90 mt-1">
              O sistema não inventa saldos iniciais. Registre abaixo a contagem física conferida no
              depósito BR-040 ou utilize a importação de planilha de estoque inicial.
            </p>
          </div>
          {canManageStock && (
            <Button
              type="button"
              size="sm"
              onClick={() =>
                openMovementDialog(uninitializedProducts[0], StockMovementType.ESTOQUE_INICIAL)
              }
            >
              Implantar Saldo Inicial
            </Button>
          )}
        </div>
      )}

      {/* Segmented View Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#E4EEF8]/80 rounded-lg border border-[#DCE4EE]">
          <button
            type="button"
            onClick={() => setActiveTab('balances')}
            className={`px-3.5 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              activeTab === 'balances'
                ? 'bg-white text-[#103E70] shadow-xs font-semibold'
                : 'text-slate-600 hover:text-[#103E70]'
            }`}
          >
            Posição Atual ({products.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('movements')}
            className={`px-3.5 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              activeTab === 'movements'
                ? 'bg-white text-[#103E70] shadow-xs font-semibold'
                : 'text-slate-600 hover:text-[#103E70]'
            }`}
          >
            Histórico de Movimentações ({stockMovements.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('alerts')}
            className={`px-3.5 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              activeTab === 'alerts'
                ? 'bg-white text-[#103E70] shadow-xs font-semibold'
                : 'text-slate-600 hover:text-[#103E70]'
            }`}
          >
            Alertas de Estoque Baixo ({alertProducts.length})
          </button>
        </div>
      </div>
      </div>

      {/* TAB 1: Current Balances */}
      {activeTab === 'balances' && (
        <div className="space-y-4">
          <div className="max-w-md relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filtrar saldos por código, produto ou categoria..."
              className="pl-10"
            />
          </div>

          {filteredBalances.length === 0 ? (
            <EmptyState
              showBrandMark
              title="Nenhum item para exibir"
              description="Cadastre produtos no catálogo para acompanhar saldos e reservas."
            />
          ) : (
            <div className="rounded-xl border border-[#DCE4EE] bg-white overflow-hidden shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#DCE4EE] bg-[#F0F4F9] text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4">Código / Produto</th>
                      <th className="py-3 px-4">Classificação</th>
                      <th className="py-3 px-4 text-right">Físico Matriz</th>
                      {settings.enableMultiWarehouse && (
                        <th className="py-3 px-4 text-right">Dep. Secundário</th>
                      )}
                      <th className="py-3 px-4 text-right">Reservado</th>
                      <th className="py-3 px-4 text-right">Saldo Disponível</th>
                      <th className="py-3 px-4 text-right">Mínimo</th>
                      {canManageStock && <th className="py-3 px-4 text-right">Operação</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFF4FA] text-sm">
                    {filteredBalances.map((p) => {
                      const isOwn =
                        p.operationalClassification === OperationalClassification.ESTOQUE_PROPRIO;
                      return (
                        <tr key={p.id} className="hover:bg-[#F6F8FB]">
                          <td className="py-3 px-4">
                            <p className="font-medium text-slate-900">{p.name}</p>
                            <p className="text-xs text-slate-500">
                              <span className="font-mono">{p.internalCode}</span> · {p.category} ·{' '}
                              {p.unit}
                            </p>
                          </td>
                          <td className="py-3 px-4">
                            <ClassificationText value={p.operationalClassification} />
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums">
                            {!isOwn ? '—' : !p.stockInitialized ? 'Pendente' : p.physicalStock}
                          </td>
                          {settings.enableMultiWarehouse && (
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600">
                              {!isOwn ? '—' : p.secondaryWarehouseStock}
                            </td>
                          )}
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-800">
                            {!isOwn ? '—' : p.reservedStock}
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-bold tabular-nums">
                            {!isOwn ? (
                              <span className="text-xs font-normal text-slate-500">
                                Fluxo externo
                              </span>
                            ) : !p.stockInitialized ? (
                              <span className="text-xs font-semibold text-amber-700">
                                Não implantado
                              </span>
                            ) : (
                              <span
                                className={
                                  p.availableStock === 0
                                    ? 'text-[#92141A]'
                                    : p.availableStock < p.minStock
                                      ? 'text-amber-700'
                                      : 'text-emerald-700'
                                }
                              >
                                {p.availableStock} {p.unit}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-xs text-slate-500 tabular-nums">
                            {isOwn ? p.minStock : '—'}
                          </td>
                          {canManageStock && (
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              {isOwn ? (
                                <div className="inline-flex items-center gap-1.5">
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() =>
                                      openMovementDialog(
                                        p,
                                        !p.stockInitialized
                                          ? StockMovementType.ESTOQUE_INICIAL
                                          : StockMovementType.ENTRADA_RECEBIMENTO
                                      )
                                    }
                                  >
                                    {!p.stockInitialized ? 'Implantar' : 'Movimentar'}
                                  </Button>
                                  {p.stockInitialized && settings.enableMultiWarehouse && (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="ghost"
                                      title="Transferir entre depósitos"
                                      onClick={() =>
                                        openMovementDialog(
                                          p,
                                          StockMovementType.TRANSFERENCIA_DEPOSITO
                                        )
                                      }
                                    >
                                      <ArrowLeftRight className="w-3.5 h-3.5" />
                                    </Button>
                                  )}
                                </div>
                              ) : (
                                <span className="text-xs text-slate-400">Sem estoque físico</span>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Persistent Movement History */}
      {activeTab === 'movements' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#DCE4EE] bg-white p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 shadow-xs">
            <Select
              value={movProductFilter}
              onChange={(e) => setMovProductFilter(e.target.value)}
            >
              <option value="">Todos os Produtos</option>
              {ownStockProducts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.internalCode} — {p.name}
                </option>
              ))}
            </Select>

            <Select
              value={movCategoryFilter}
              onChange={(e) => setMovCategoryFilter(e.target.value)}
            >
              <option value="">Todas as Categorias</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>

            <Select value={movTypeFilter} onChange={(e) => setMovTypeFilter(e.target.value)}>
              <option value="">Todos os Tipos</option>
              {Object.values(StockMovementType).map((t) => (
                <option key={t} value={t}>
                  {MOVEMENT_TYPE_LABELS[t]}
                </option>
              ))}
            </Select>

            <Input
              type="date"
              value={startDateStr}
              onChange={(e) => setStartDateStr(e.target.value)}
              aria-label="Data inicial"
            />
            <Input
              type="date"
              value={endDateStr}
              onChange={(e) => setEndDateStr(e.target.value)}
              aria-label="Data final"
            />
          </div>

          {filteredMovements.length === 0 ? (
            <EmptyState
              title="Nenhuma movimentação encontrada"
              description="Altere os filtros de período/tipo ou registre uma operação de estoque."
            />
          ) : (
            <div className="rounded-xl border border-[#DCE4EE] bg-white overflow-hidden shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#DCE4EE] bg-[#F0F4F9] text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4">Data / Hora</th>
                      <th className="py-3 px-4">Produto</th>
                      <th className="py-3 px-4">Operação</th>
                      <th className="py-3 px-4 text-right">Qtd</th>
                      <th className="py-3 px-4 text-right">Físico (Ant → Res)</th>
                      <th className="py-3 px-4 text-right">Disp. Resultante</th>
                      <th className="py-3 px-4">Ref / Responsável / Justificativa</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFF4FA] text-sm">
                    {filteredMovements.map((m) => (
                      <tr key={m.id} className="hover:bg-[#F6F8FB]">
                        <td className="py-3 px-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                          {formatDateTimeBR(m.createdAt)}
                        </td>
                        <td className="py-3 px-4">
                          <p className="font-medium text-slate-900">{m.productName}</p>
                          <p className="text-xs font-mono text-slate-500">{m.productCode}</p>
                        </td>
                        <td className="py-3 px-4 text-xs font-semibold text-slate-800 whitespace-nowrap">
                          {MOVEMENT_TYPE_LABELS[m.movementType]}
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums whitespace-nowrap">
                          {m.quantity} {m.unit}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                          {m.previousPhysical} → {m.resultingPhysical}
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-bold text-[#103E70] tabular-nums whitespace-nowrap">
                          {m.resultingAvailable} {m.unit}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 max-w-xs">
                          <p className="font-medium text-slate-800">
                            {m.actorName}
                            {m.orderNumber ? ` · Pedido ${m.orderNumber}` : ''}
                            {m.referenceDoc ? ` · Doc: ${m.referenceDoc}` : ''}
                          </p>
                          <p className="text-slate-500 truncate" title={m.justification}>
                            {m.justification}
                          </p>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Low Stock Alerts */}
      {activeTab === 'alerts' && (
        <div>
          {alertProducts.length === 0 ? (
            <EmptyState
              title="Sem alertas de reposição"
              description="Todos os produtos de estoque próprio estão inicializados e com saldo disponível igual ou superior ao estoque mínimo."
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {alertProducts.map((p) => (
                <div
                  key={p.id}
                  className="rounded-xl border border-[#DCE4EE] border-l-4 border-l-[#92141A] bg-white p-5 flex items-start justify-between gap-4 shadow-xs"
                >
                  <div>
                    <p className="text-xs font-mono text-slate-500">
                      {p.internalCode} · {p.supplierName || p.brand}
                    </p>
                    <h3 className="text-sm font-semibold text-slate-900 mt-1">{p.name}</h3>
                    <p className="text-xs text-slate-600 mt-2">
                      Físico: <strong className="font-mono">{p.physicalStock}</strong> · Reservado:{' '}
                      <strong className="font-mono">{p.reservedStock}</strong> · Disponível:{' '}
                      <strong className="font-mono text-[#92141A]">{p.availableStock}</strong> (Mínimo:{' '}
                      <strong className="font-mono">{p.minStock}</strong> {p.unit})
                    </p>
                  </div>
                  {canManageStock && (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() =>
                        openMovementDialog(
                          p,
                          !p.stockInitialized
                            ? StockMovementType.ESTOQUE_INICIAL
                            : StockMovementType.ENTRADA_RECEBIMENTO
                        )
                      }
                    >
                      <ClipboardList className="w-3.5 h-3.5" />
                      {!p.stockInitialized ? 'Implantar' : 'Dar Entrada'}
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Stock Movement Modal */}
      <Modal
        open={movementModalOpen}
        onClose={() => setMovementModalOpen(false)}
        title="Registrar Operação de Estoque"
        subtitle="Toda movimentação é transacional, atualiza o saldo disponível e gera histórico imutável"
        maxWidthClass="max-w-xl"
      >
        <form onSubmit={form.handleSubmit(onSubmitMovement)} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Produto (Estoque Próprio) *
            </label>
            <Select {...form.register('productId')}>
              <option value="">Selecione o produto...</option>
              {ownStockProducts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.internalCode} — {p.name} (Disp: {p.availableStock} {p.unit})
                </option>
              ))}
            </Select>
          </div>

          {selectedProduct && (
            <div className="rounded-lg bg-[#EFF4FA] border border-[#C8DAEE] px-3.5 py-2.5 text-xs text-slate-700 flex flex-wrap items-center gap-x-4 gap-y-1">
              <span>
                Físico Matriz: <strong className="font-mono">{selectedProduct.physicalStock}</strong>
              </span>
              <span>
                Reservado: <strong className="font-mono">{selectedProduct.reservedStock}</strong>
              </span>
              <span>
                Disponível:{' '}
                <strong className="font-mono text-[#103E70]">
                  {selectedProduct.availableStock} {selectedProduct.unit}
                </strong>
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Tipo de Operação *
              </label>
              <Select {...form.register('movementType')}>
                <option value={StockMovementType.ESTOQUE_INICIAL}>
                  Implantação de Estoque Inicial
                </option>
                <option value={StockMovementType.ENTRADA_RECEBIMENTO}>
                  Entrada por Recebimento (NF)
                </option>
                <option value={StockMovementType.SAIDA_AUTORIZADA}>
                  Saída Operacional Autorizada
                </option>
                {settings.enableMultiWarehouse && (
                  <option value={StockMovementType.TRANSFERENCIA_DEPOSITO}>
                    Transferência entre Depósitos
                  </option>
                )}
                <option value={StockMovementType.AJUSTE_INVENTARIO}>
                  Ajuste de Inventário Físico
                </option>
              </Select>
            </div>

            {watchedMovementType === StockMovementType.AJUSTE_INVENTARIO ? (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Novo Saldo Físico Conferido *
                </label>
                <Input
                  type="number"
                  min={0}
                  {...form.register('adjustmentTargetPhysical')}
                />
              </div>
            ) : (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Quantidade ({selectedProduct?.unit ?? 'UN'}) *
                </label>
                <Input
                  type="number"
                  min={watchedMovementType === StockMovementType.ESTOQUE_INICIAL ? 0 : 1}
                  {...form.register('quantity')}
                />
              </div>
            )}
          </div>

          {watchedMovementType === StockMovementType.TRANSFERENCIA_DEPOSITO && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Depósito de Origem
                </label>
                <Select {...form.register('warehouseOrigin')}>
                  <option value="Depósito Matriz BR-040">Depósito Matriz BR-040</option>
                  <option value="Depósito Técnico Secundário">Depósito Técnico Secundário</option>
                </Select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Depósito de Destino
                </label>
                <Select {...form.register('warehouseDestination')}>
                  <option value="Depósito Técnico Secundário">Depósito Técnico Secundário</option>
                  <option value="Depósito Matriz BR-040">Depósito Matriz BR-040</option>
                </Select>
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Documento de Referência (NF de Entrada, Contagem, Requisição)
            </label>
            <Input
              {...form.register('referenceDoc')}
              placeholder="Ex: NF-45890 / Contagem Galpão 01"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Justificativa Obrigatória *
            </label>
            <Textarea
              rows={2}
              {...form.register('justification')}
              placeholder="Descreva o motivo operacional da movimentação para auditoria..."
            />
            {form.formState.errors.justification && (
              <p className="text-xs text-red-600 mt-1">
                {form.formState.errors.justification.message}
              </p>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
            <Button
              type="button"
              variant="outline"
              onClick={() => setMovementModalOpen(false)}
            >
              Cancelar
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Gravando no Razão...' : 'Confirmar Movimentação'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
