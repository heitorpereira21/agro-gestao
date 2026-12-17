import React, { useMemo, useState } from 'react';
import {
  Download,
  Edit3,
  Eye,
  FileText,
  PlusCircle,
  Search,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  Button,
  ClassificationText,
  EmptyState,
  Input,
  Modal,
  OrderStatusIndicator,
  Select,
  Textarea,
} from '../components/ui/Primitives';
import { useApp } from '../context/AppContext';
import { computePendingDeliveryQty } from '../domain/financeRules';
import {
  canAccessOrderRecord,
  canSellerEditOrderContents,
  getAllowedStatusTransitions,
  hasPermission,
} from '../domain/permissions';
import {
  AppSection,
  BILLING_ROUTE_LABELS,
  BillingRoute,
  ORDER_STATUS_LABELS,
  Order,
  OrderStatus,
} from '../domain/types';
import { formatCurrency, formatDateTimeBR } from '../lib/utils';
import { exportOrdersWorkbook, generateOrderPdf } from '../services/exportService';
import {
  registerOrderDeliveryTransaction,
  transitionOrderStatusTransaction,
} from '../services/firestoreService';

interface OrdersAndBillingViewProps {
  mode: 'orders' | 'billing-queue';
  onNavigate: (section: AppSection) => void;
  onEditDraftOrder?: (order: Order) => void;
}

export const OrdersAndBillingView: React.FC<OrdersAndBillingViewProps> = ({
  mode,
  onNavigate,
  onEditDraftOrder,
}) => {
  const {
    session,
    visibleOrders,
    orderItems,
    orderHistory,
    orderDeliveries,
    staffDirectory,
    settings,
  } = useApp();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>(
    mode === 'billing-queue' ? 'QUEUE_ACTIVE' : 'ALL'
  );
  const [routeFilter, setRouteFilter] = useState<string>('ALL');

  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [targetStatus, setTargetStatus] = useState<OrderStatus | ''>('');
  const [fiscalDocNumber, setFiscalDocNumber] = useState('');
  const [fiscalDocKey, setFiscalDocKey] = useState('');
  const [externalPartnerRef, setExternalPartnerRef] = useState('');
  const [billingNotes, setBillingNotes] = useState('');
  const [justification, setJustification] = useState('');
  const [processing, setProcessing] = useState(false);

  // Post-NF-e Partial Delivery state (INSERVICE model)
  const [deliveryItemId, setDeliveryItemId] = useState('');
  const [deliveryQty, setDeliveryQty] = useState('1');
  const [deliveryDateIso, setDeliveryDateIso] = useState(() => new Date().toISOString().slice(0, 10));
  const [deliveryReceiver, setDeliveryReceiver] = useState('');
  const [deliveryNotes, setDeliveryNotes] = useState('');
  const [savingDelivery, setSavingDelivery] = useState(false);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return visibleOrders.filter((ord) => {
      if (mode === 'billing-queue' && statusFilter === 'QUEUE_ACTIVE') {
        const inQueue = [
          OrderStatus.ENVIADO,
          OrderStatus.EM_ANALISE,
          OrderStatus.AGUARDANDO_DISPONIBILIDADE,
          OrderStatus.AGUARDANDO_FATURAMENTO,
          OrderStatus.FATURADO,
        ].includes(ord.status);
        if (!inQueue) return false;
      } else if (statusFilter !== 'ALL' && statusFilter !== 'QUEUE_ACTIVE') {
        if (ord.status !== statusFilter) return false;
      }

      if (routeFilter !== 'ALL' && ord.billingRoute !== routeFilter) return false;

      if (!q) return true;
      return (
        ord.orderNumber.toLowerCase().includes(q) ||
        ord.clientName.toLowerCase().includes(q) ||
        ord.sellerName.toLowerCase().includes(q) ||
        ord.fiscalDocNumber.toLowerCase().includes(q) ||
        ord.externalPartnerRef.toLowerCase().includes(q)
      );
    });
  }, [visibleOrders, mode, statusFilter, routeFilter, search]);

  const activeOrderLive = useMemo(() => {
    if (!selectedOrder) return null;
    return visibleOrders.find((o) => o.id === selectedOrder.id) ?? selectedOrder;
  }, [selectedOrder, visibleOrders]);

  const selectedItems = useMemo(() => {
    if (!activeOrderLive) return [];
    return orderItems.filter((i) => i.orderId === activeOrderLive.id);
  }, [activeOrderLive, orderItems]);

  const selectedHistory = useMemo(() => {
    if (!activeOrderLive) return [];
    return orderHistory.filter((h) => h.orderId === activeOrderLive.id);
  }, [activeOrderLive, orderHistory]);

  const allowedTransitions = useMemo(() => {
    if (!session || !activeOrderLive) return [];
    return getAllowedStatusTransitions(session.activeRole, activeOrderLive.status);
  }, [activeOrderLive, session]);

  if (!session) return null;

  const openOrderModal = (ord: Order) => {
    setSelectedOrder(ord);
    const transitions = getAllowedStatusTransitions(session.activeRole, ord.status);
    setTargetStatus(transitions[0] ?? '');
    setFiscalDocNumber(ord.fiscalDocNumber);
    setFiscalDocKey(ord.fiscalDocKey);
    setExternalPartnerRef(ord.externalPartnerRef);
    setBillingNotes(ord.billingNotes);
    setJustification('');
    const firstPending = orderItems.find(
      (i) => i.orderId === ord.id && computePendingDeliveryQty(i) > 0
    );
    setDeliveryItemId(firstPending?.id ?? '');
    setDeliveryQty('1');
    setDeliveryReceiver(ord.clientName);
    setDeliveryNotes('');
  };

  const handleProcessTransition = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrderLive || !targetStatus) return;

    setProcessing(true);
    try {
      await transitionOrderStatusTransaction({
        session,
        rawInput: {
          orderId: activeOrderLive.id,
          targetStatus,
          fiscalDocNumber,
          fiscalDocKey,
          externalPartnerRef,
          billedAtIso:
            targetStatus === OrderStatus.FATURADO || targetStatus === OrderStatus.CONCLUIDO
              ? new Date().toISOString()
              : activeOrderLive.billedAtIso,
          billingNotes,
          justification:
            justification.trim() ||
            `Atualização operacional para ${ORDER_STATUS_LABELS[targetStatus]}`,
        },
        orderItems,
        staffDirectory,
        settings,
      });

      toast.success(
        `Pedido ${activeOrderLive.orderNumber} atualizado para "${ORDER_STATUS_LABELS[targetStatus]}".`
      );
      setJustification('');
      setSelectedOrder(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao processar transição do pedido.');
    } finally {
      setProcessing(false);
    }
  };

  const requiresFiscalFields =
    targetStatus === OrderStatus.FATURADO ||
    targetStatus === OrderStatus.CONCLUIDO ||
    mode === 'billing-queue';

  const selectedDeliveries = activeOrderLive
    ? orderDeliveries.filter((d) => d.orderId === activeOrderLive.id)
    : [];

  const handleRegisterPartialDelivery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrderLive || !deliveryItemId) return;
    setSavingDelivery(true);
    try {
      await registerOrderDeliveryTransaction({
        session,
        staffDirectory,
        rawValues: {
          orderId: activeOrderLive.id,
          orderItemId: deliveryItemId,
          quantityDelivered: Number(deliveryQty),
          deliveredAtIso: deliveryDateIso,
          carrierOrReceiver: deliveryReceiver,
          notes: deliveryNotes,
        },
      });
      toast.success('Entrega parcial pós-NF-e registrada no pedido.');
      setDeliveryQty('1');
      setDeliveryNotes('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao registrar entrega parcial.');
    } finally {
      setSavingDelivery(false);
    }
  };

  return (
    <div
      data-tour={mode === 'billing-queue' ? 'billing' : 'orders'}
      className="space-y-6"
    >
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">
            {mode === 'billing-queue'
              ? 'Conferência Comercial, Registro de Documento Fiscal & Baixa de Estoque'
              : 'Rastreamento de Pedidos, Reservas e Histórico Comercial'}
          </p>
          <h1 className="text-2xl font-bold text-slate-900 font-display mt-1">
            {mode === 'billing-queue'
              ? 'Fila de Faturamento & Conferência'
              : 'Gestão de Pedidos Comerciais'}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void exportOrdersWorkbook(filteredOrders, 'xlsx')}
          >
            <Download className="w-4 h-4" />
            Exportar Excel
          </Button>
          {hasPermission(session.activeRole, 'CREATE_ORDER') && mode === 'orders' && (
            <Button type="button" onClick={() => onNavigate('novo-pedido')}>
              <PlusCircle className="w-4 h-4" />
              Novo Pedido
            </Button>
          )}
        </div>
      </div>

      {/* Note about fiscal integration architecture (Section 9) */}
      {mode === 'billing-queue' && (
        <div className="rounded-xl border border-[#C8DAEE] bg-[#EFF4FA]/60 px-4 py-3 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2">
          <span>
            <strong className="text-[#103E70]">Regra de Faturamento:</strong> A confirmação de status{' '}
            <strong>Faturado</strong> realiza a baixa definitiva dos itens de Estoque Próprio.
            Itens de Representação Comercial (ex: CRV Lagoa) e Terceiros exigem o protocolo de
            encaminhamento sem afetar o estoque físico da Agro Real.
          </span>
        </div>
      )}

      {/* Search & Filter Bar + Queue Processing Workspace */}
      <div
        data-tour={mode === 'billing-queue' ? 'billing-processing' : undefined}
        className="space-y-6"
      >
      <div className="rounded-xl border border-[#DCE4EE] bg-white p-4 shadow-xs grid grid-cols-1 md:grid-cols-12 gap-3">
        <div className="md:col-span-5 relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar nº pedido, cliente, vendedor, NF ou protocolo..."
            className="pl-10"
          />
        </div>

        <div className="md:col-span-4">
          <Select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filtrar por status do pedido"
          >
            {mode === 'billing-queue' && (
              <option value="QUEUE_ACTIVE">Fila Ativa de Conferência e Faturamento</option>
            )}
            <option value="ALL">Todos os Status</option>
            {Object.values(OrderStatus).map((st) => (
              <option key={st} value={st}>
                {ORDER_STATUS_LABELS[st]}
              </option>
            ))}
          </Select>
        </div>

        <div className="md:col-span-3">
          <Select
            value={routeFilter}
            onChange={(e) => setRouteFilter(e.target.value)}
            aria-label="Filtrar por fluxo de faturamento"
          >
            <option value="ALL">Todos os Fluxos</option>
            {Object.values(BillingRoute).map((rt) => (
              <option key={rt} value={rt}>
                {BILLING_ROUTE_LABELS[rt]}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {/* Orders Table */}
      {filteredOrders.length === 0 ? (
        <EmptyState
          showBrandMark
          title="Nenhum pedido encontrado para este filtro"
          description={
            mode === 'billing-queue'
              ? 'Não há pedidos pendentes na fila de faturamento no momento.'
              : 'Emita um novo pedido comercial ou ajuste os filtros de consulta.'
          }
          actionLabel={
            hasPermission(session.activeRole, 'CREATE_ORDER') ? 'Emitir Novo Pedido' : undefined
          }
          onAction={
            hasPermission(session.activeRole, 'CREATE_ORDER')
              ? () => onNavigate('novo-pedido')
              : undefined
          }
        />
      ) : (
        <div className="rounded-xl border border-[#DCE4EE] bg-white shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#DCE4EE] bg-[#F0F4F9] text-xs font-semibold text-slate-700">
                  <th className="py-3 px-4">Nº Pedido / Data</th>
                  <th className="py-3 px-4">Cliente / Localidade</th>
                  <th className="py-3 px-4">Vendedor / Pagamento</th>
                  <th className="py-3 px-4">Fluxo / Doc. Fiscal</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Total Líquido</th>
                  <th className="py-3 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFF4FA] text-sm">
                {filteredOrders.map((ord) => (
                  <tr key={ord.id} className="hover:bg-[#F6F8FB]">
                    <td className="py-3 px-4 whitespace-nowrap">
                      <p className="font-mono text-xs font-semibold text-slate-900">
                        {ord.orderNumber}
                      </p>
                      <p className="text-xs text-slate-500">{formatDateTimeBR(ord.createdAt)}</p>
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-medium text-slate-900">{ord.clientName}</p>
                      <p className="text-xs text-slate-500">
                        {ord.clientCityState}
                        {ord.returnReason ? ` · Obs: ${ord.returnReason}` : ''}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      <p className="font-medium text-slate-800">{ord.sellerName}</p>
                      <p className="text-slate-500">{ord.paymentTerms}</p>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      <p className="font-medium text-slate-800">
                        {BILLING_ROUTE_LABELS[ord.billingRoute]}
                      </p>
                      <p className="font-mono text-slate-500">
                        {ord.fiscalDocNumber
                          ? `NF: ${ord.fiscalDocNumber}`
                          : ord.externalPartnerRef
                            ? `Prot: ${ord.externalPartnerRef}`
                            : 'Doc. pendente'}
                      </p>
                    </td>
                    <td className="py-3 px-4">
                      <OrderStatusIndicator status={ord.status} />
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                      {formatCurrency(ord.totalCents)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {onEditDraftOrder &&
                          canSellerEditOrderContents(session.activeRole, ord.status) &&
                          canAccessOrderRecord(
                            session.activeRole,
                            session.activeEmail,
                            session.activeStaffId,
                            ord
                          ) && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => onEditDraftOrder(ord)}
                              title="Editar itens e condições deste rascunho"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              {ord.returnReason ? 'Corrigir' : 'Editar'}
                            </Button>
                          )}
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            void generateOrderPdf(
                              ord,
                              orderItems.filter((i) => i.orderId === ord.id)
                            )
                          }
                          title="Baixar espelho PDF"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          PDF
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => openOrderModal(ord)}
                        >
                          <Eye className="w-3.5 h-3.5" />
                          {mode === 'billing-queue' ? 'Processar' : 'Detalhes'}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      </div>

      {/* Order Inspection, Billing & History Modal */}
      <Modal
        open={Boolean(activeOrderLive)}
        onClose={() => setSelectedOrder(null)}
        title={
          activeOrderLive
            ? `Pedido ${activeOrderLive.orderNumber} — ${activeOrderLive.clientName}`
            : 'Detalhes do Pedido'
        }
        subtitle={
          activeOrderLive
            ? `Vendedor: ${activeOrderLive.sellerName} · Emitido em ${formatDateTimeBR(
                activeOrderLive.createdAt
              )}`
            : undefined
        }
        maxWidthClass="max-w-4xl"
      >
        {activeOrderLive && (
          <div className="space-y-6">
            {/* Summary Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 p-4 rounded-xl bg-[#F6F8FB] border border-[#DCE4EE] text-xs">
              <div>
                <p className="text-slate-500">Status Atual</p>
                <div className="mt-1">
                  <OrderStatusIndicator status={activeOrderLive.status} />
                </div>
              </div>
              <div>
                <p className="text-slate-500">Fluxo de Faturamento</p>
                <p className="font-semibold text-slate-900 mt-1">
                  {BILLING_ROUTE_LABELS[activeOrderLive.billingRoute]}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Condição Comercial</p>
                <p className="font-semibold text-slate-900 mt-1">
                  {activeOrderLive.paymentTerms}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Total Confirmado</p>
                <p className="text-base font-bold font-mono text-[#103E70] tabular-nums mt-0.5">
                  {formatCurrency(activeOrderLive.totalCents)}
                </p>
              </div>
            </div>

            {activeOrderLive.returnReason && (
              <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-900">
                <div>
                  <strong>Motivo de devolução / cancelamento registrado:</strong>{' '}
                  {activeOrderLive.returnReason}
                </div>
                {onEditDraftOrder &&
                  canSellerEditOrderContents(session.activeRole, activeOrderLive.status) &&
                  canAccessOrderRecord(
                    session.activeRole,
                    session.activeEmail,
                    session.activeStaffId,
                    activeOrderLive
                  ) && (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => {
                        const target = activeOrderLive;
                        setSelectedOrder(null);
                        onEditDraftOrder(target);
                      }}
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      Corrigir Pedido
                    </Button>
                  )}
              </div>
            )}

            {!activeOrderLive.returnReason &&
              onEditDraftOrder &&
              canSellerEditOrderContents(session.activeRole, activeOrderLive.status) &&
              canAccessOrderRecord(
                session.activeRole,
                session.activeEmail,
                session.activeStaffId,
                activeOrderLive
              ) && (
                <div className="p-3.5 rounded-lg bg-[#EFF4FA]/60 border border-[#C8DAEE] flex items-center justify-between gap-3 text-xs text-slate-700">
                  <span>Este pedido está em Rascunho e pode ser editado antes do envio.</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const target = activeOrderLive;
                      setSelectedOrder(null);
                      onEditDraftOrder(target);
                    }}
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    Editar Rascunho
                  </Button>
                </div>
              )}

            {/* Preserved Historical Order Items */}
            <div>
              <h3 className="text-sm font-semibold text-slate-900 mb-2">
                Itens Confirmados no Pedido ({selectedItems.length})
              </h3>
              <div className="rounded-lg border border-[#DCE4EE] overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#F0F4F9] border-b border-[#DCE4EE] font-semibold text-slate-700">
                      <th className="py-2.5 px-3">Código</th>
                      <th className="py-2.5 px-3">Produto</th>
                      <th className="py-2.5 px-3">Classificação</th>
                      <th className="py-2.5 px-3 text-right">Qtd</th>
                      <th className="py-2.5 px-3 text-right">Unitário</th>
                      <th className="py-2.5 px-3 text-right">Desc.</th>
                      <th className="py-2.5 px-3 text-right">Subtotal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFF4FA]">
                    {selectedItems.map((it) => (
                      <tr key={it.id}>
                        <td className="py-2.5 px-3 font-mono font-medium">{it.productCode}</td>
                        <td className="py-2.5 px-3 font-medium text-slate-900">
                          {it.productName}
                          {it.reservedQty > 0 && (
                            <span className="block text-[11px] text-emerald-700 font-normal">
                              Reserva ativa: {it.reservedQty} {it.unit}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          <ClassificationText value={it.operationalClassification} />
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {it.quantity} {it.unit}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {formatCurrency(it.unitPriceCents)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {formatCurrency(it.discountCents)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-900 tabular-nums">
                          {formatCurrency(it.lineTotalCents)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Controlled Workflow & Billing Form */}
            {allowedTransitions.length > 0 && (
              <form
                onSubmit={handleProcessTransition}
                className="p-4 rounded-xl border border-[#DCE4EE] bg-[#F6F8FB] space-y-4"
              >
                <h3 className="text-sm font-semibold text-slate-900 font-display">
                  Processar Fluxo Operacional / Faturamento
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Próxima Etapa / Status *
                    </label>
                    <Select
                      value={targetStatus}
                      onChange={(e) => setTargetStatus(e.target.value as OrderStatus)}
                    >
                      {allowedTransitions.map((st) => (
                        <option key={st} value={st}>
                          {ORDER_STATUS_LABELS[st]}
                        </option>
                      ))}
                    </Select>
                  </div>

                  {requiresFiscalFields && (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Nº Documento Fiscal (NF-e Agro Real)
                      </label>
                      <Input
                        value={fiscalDocNumber}
                        onChange={(e) => setFiscalDocNumber(e.target.value)}
                        placeholder="Ex: NF-0004821"
                        className="font-mono"
                      />
                    </div>
                  )}
                </div>

                {requiresFiscalFields && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Protocolo Representada / Terceiro (ex: CRV Lagoa)
                      </label>
                      <Input
                        value={externalPartnerRef}
                        onChange={(e) => setExternalPartnerRef(e.target.value)}
                        placeholder="Ex: CRV-PED-90412"
                        className="font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Chave de Acesso NF-e (Opcional — Integração Fiscal)
                      </label>
                      <Input
                        value={fiscalDocKey}
                        onChange={(e) => setFiscalDocKey(e.target.value)}
                        placeholder="44 dígitos"
                        className="font-mono"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Justificativa / Parecer da Conferência *
                  </label>
                  <Textarea
                    rows={2}
                    value={justification}
                    onChange={(e) => setJustification(e.target.value)}
                    placeholder={
                      targetStatus === OrderStatus.RASCUNHO ||
                      targetStatus === OrderStatus.RECUSADO ||
                      targetStatus === OrderStatus.CANCELADO
                        ? 'Obrigatório explicar o motivo da devolução para correção, recusa ou cancelamento...'
                        : 'Observação do processamento comercial ou conferência fiscal...'
                    }
                    required={
                      targetStatus === OrderStatus.RASCUNHO ||
                      targetStatus === OrderStatus.RECUSADO ||
                      targetStatus === OrderStatus.CANCELADO
                    }
                  />
                </div>

                <div className="flex items-center justify-end gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void generateOrderPdf(activeOrderLive, selectedItems)}
                  >
                    <FileText className="w-4 h-4" />
                    Baixar PDF
                  </Button>
                  <Button type="submit" disabled={processing || !targetStatus}>
                    {processing ? 'Registrando...' : 'Confirmar Atualização'}
                  </Button>
                </div>
              </form>
            )}

            {/* Post-NF-e Partial Deliveries (INSERVICE model) */}
            {(activeOrderLive.status === OrderStatus.FATURADO ||
              activeOrderLive.status === OrderStatus.CONCLUIDO) && (
              <div className="p-4 rounded-xl border border-[#DCE4EE] bg-white space-y-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 font-display">
                    Entregas Parciais pós-NF-e (Controle Modelo Inservice)
                  </h3>
                  <p className="text-xs text-slate-500">
                    Baixe entregas fracionadas realizadas após o faturamento sem perder o saldo a entregar
                  </p>
                </div>

                <div className="rounded-lg border border-[#DCE4EE] overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#F0F4F9] border-b border-[#DCE4EE] font-semibold text-slate-700">
                        <th className="py-2 px-3">Produto</th>
                        <th className="py-2 px-3 text-right">Faturado</th>
                        <th className="py-2 px-3 text-right">Já Entregue</th>
                        <th className="py-2 px-3 text-right">Saldo a Entregar</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFF4FA]">
                      {selectedItems.map((it) => {
                        const delivered = it.deliveredQuantity ?? 0;
                        const pending = computePendingDeliveryQty(it);
                        return (
                          <tr key={it.id}>
                            <td className="py-2 px-3 font-medium text-slate-900">
                              {it.productCode} · {it.productName}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums">
                              {it.quantity} {it.unit}
                            </td>
                            <td className="py-2 px-3 text-right font-mono text-emerald-700 tabular-nums">
                              {delivered} {it.unit}
                            </td>
                            <td className="py-2 px-3 text-right font-mono font-semibold text-amber-800 tabular-nums">
                              {pending} {it.unit}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {selectedItems.some((i) => computePendingDeliveryQty(i) > 0) && (
                  <form
                    onSubmit={handleRegisterPartialDelivery}
                    className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end bg-[#F6F8FB] p-3 rounded-lg border border-[#DCE4EE]"
                  >
                    <div className="sm:col-span-4">
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Item Entregue
                      </label>
                      <Select
                        value={deliveryItemId}
                        onChange={(e) => setDeliveryItemId(e.target.value)}
                      >
                        <option value="">Selecione...</option>
                        {selectedItems
                          .filter((i) => computePendingDeliveryQty(i) > 0)
                          .map((i) => (
                            <option key={i.id} value={i.id}>
                              {i.productName} (Saldo: {computePendingDeliveryQty(i)})
                            </option>
                          ))}
                      </Select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Qtd
                      </label>
                      <Input
                        type="number"
                        min={1}
                        value={deliveryQty}
                        onChange={(e) => setDeliveryQty(e.target.value)}
                        className="font-mono"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Data
                      </label>
                      <Input
                        type="date"
                        value={deliveryDateIso}
                        onChange={(e) => setDeliveryDateIso(e.target.value)}
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Recebedor
                      </label>
                      <Input
                        value={deliveryReceiver}
                        onChange={(e) => setDeliveryReceiver(e.target.value)}
                        placeholder="Motorista/Fazenda"
                        required
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <Button
                        type="submit"
                        size="sm"
                        className="w-full"
                        disabled={savingDelivery || !deliveryItemId}
                      >
                        {savingDelivery ? 'Salvando...' : 'Registrar Entrega'}
                      </Button>
                    </div>
                  </form>
                )}

                {selectedDeliveries.length > 0 && (
                  <div className="divide-y divide-[#EFF4FA] border border-[#DCE4EE] rounded-lg px-3 max-h-36 overflow-y-auto text-xs">
                    {selectedDeliveries.map((d) => (
                      <div key={d.id} className="py-2 flex items-center justify-between gap-2">
                        <span>
                          <strong>{d.deliveredAtIso}</strong> · {d.quantityDelivered}x {d.productName} (
                          {d.carrierOrReceiver})
                        </span>
                        <span className="text-slate-500">{d.actorName}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Immutable Order Timeline */}
            <div>
              <h3 className="text-sm font-semibold text-slate-900 mb-2">
                Histórico de Alterações do Pedido
              </h3>
              <div className="divide-y divide-[#EFF4FA] border border-[#DCE4EE] rounded-lg max-h-48 overflow-y-auto px-4">
                {selectedHistory.map((h) => (
                  <div key={h.id} className="py-2.5 text-xs flex items-start justify-between gap-4">
                    <div>
                      <p className="font-semibold text-slate-900">{h.actionLabel}</p>
                      <p className="text-slate-600">{h.justification}</p>
                    </div>
                    <div className="text-right text-slate-500 shrink-0">
                      <p className="font-medium text-slate-700">{h.actorName}</p>
                      <p>{formatDateTimeBR(h.createdAt)}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
