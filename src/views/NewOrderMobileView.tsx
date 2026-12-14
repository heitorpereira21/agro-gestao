import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Minus,
  Plus,
  Save,
  Search,
  Send,
  Trash2,
  UserPlus,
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
import { evaluateOrderDraft } from '../domain/businessRules';
import { hasPermission } from '../domain/permissions';
import {
  AppSection,
  BILLING_ROUTE_LABELS,
  OperationalClassification,
  Order,
  Product,
} from '../domain/types';
import {
  centsToDecimalInput,
  formatCurrency,
  parseCurrencyToCents,
} from '../lib/utils';
import {
  createOrderTransaction,
  saveClientRecord,
  updateDraftOrderTransaction,
} from '../services/firestoreService';

export interface OrderCartLine {
  productId: string;
  quantity: number;
  discountInput: string;
}

interface NewOrderMobileViewProps {
  selectedClientId: string;
  onSelectClientId: (clientId: string) => void;
  cart: OrderCartLine[];
  onUpdateCart: React.Dispatch<React.SetStateAction<OrderCartLine[]>>;
  onOrderCreated: (targetSection: AppSection) => void;
  editingOrder?: Order | null;
  onCancelEditDraft?: () => void;
}

export const NewOrderMobileView: React.FC<NewOrderMobileViewProps> = ({
  selectedClientId,
  onSelectClientId,
  cart,
  onUpdateCart,
  onOrderCreated,
  editingOrder = null,
  onCancelEditDraft,
}) => {
  const {
    session,
    products,
    visibleClients,
    orderItems,
    staffDirectory,
    settings,
  } = useApp();

  const [clientSearch, setClientSearch] = useState('');
  const [productSearch, setProductSearch] = useState('');
  const [classifFilter, setClassifFilter] = useState<string>('ALL');

  const [paymentTerms, setPaymentTerms] = useState('');
  const [headerDiscountInput, setHeaderDiscountInput] = useState('0,00');
  const [discountReason, setDiscountReason] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Quick new client modal for field sellers
  const [quickClientOpen, setQuickClientOpen] = useState(false);
  const [qcName, setQcName] = useState('');
  const [qcTradeName, setQcTradeName] = useState('');
  const [qcDocType, setQcDocType] = useState<'CNPJ' | 'CPF' | 'ISENTO'>('CNPJ');
  const [qcDocNumber, setQcDocNumber] = useState('');
  const [qcWhatsapp, setQcWhatsapp] = useState('');
  const [qcCity, setQcCity] = useState('Juiz de Fora');
  const [qcState, setQcState] = useState('MG');
  const [qcSaving, setQcSaving] = useState(false);

  const activeClients = useMemo(
    () => visibleClients.filter((c) => c.active),
    [visibleClients]
  );

  const selectedClient = useMemo(() => {
    if (editingOrder) {
      return (
        visibleClients.find((c) => c.id === editingOrder.clientId) ??
        activeClients.find((c) => c.id === selectedClientId) ??
        null
      );
    }
    return activeClients.find((c) => c.id === selectedClientId) ?? null;
  }, [editingOrder, visibleClients, activeClients, selectedClientId]);

  useEffect(() => {
    if (!editingOrder) return;
    const draftItems = orderItems.filter((it) => it.orderId === editingOrder.id);
    const itemsDiscountSum = draftItems.reduce((acc, it) => acc + it.discountCents, 0);
    const headerDiscountCents = Math.max(0, editingOrder.discountCents - itemsDiscountSum);
    setPaymentTerms(editingOrder.paymentTerms);
    setHeaderDiscountInput(centsToDecimalInput(headerDiscountCents));
    setDiscountReason(editingOrder.discountReason ?? '');
    setNotes(editingOrder.notes ?? '');
  }, [editingOrder?.id]);

  // Sync allowed payment terms whenever selected client changes
  useEffect(() => {
    if (editingOrder && paymentTerms) return;
    const terms =
      selectedClient && selectedClient.allowedPaymentTerms.length > 0
        ? selectedClient.allowedPaymentTerms
        : settings.defaultPaymentTerms;
    if (terms.length > 0 && !terms.includes(paymentTerms)) {
      setPaymentTerms(terms[0]);
    }
  }, [editingOrder, selectedClient, settings.defaultPaymentTerms, paymentTerms]);

  const filteredClients = useMemo(() => {
    const q = clientSearch.trim().toLowerCase();
    if (!q) return activeClients.slice(0, 30);
    return activeClients.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.tradeName.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q) ||
        c.city.toLowerCase().includes(q) ||
        c.documentNumber.toLowerCase().includes(q)
    );
  }, [activeClients, clientSearch]);

  const catalogProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    return products
      .filter((p) => {
        if (!p.active) return false;
        if (classifFilter !== 'ALL' && p.operationalClassification !== classifFilter) {
          return false;
        }
        if (!q) return true;
        return (
          p.name.toLowerCase().includes(q) ||
          p.internalCode.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          p.brand.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q)
        );
      })
      .slice(0, 24);
  }, [products, productSearch, classifFilter]);

  const cartProductsResolved = useMemo(() => {
    const map = new Map(products.map((p) => [p.id, p]));
    return cart
      .map((line) => {
        const product = map.get(line.productId);
        if (!product) return null;
        return {
          ...line,
          product,
          discountCents: parseCurrencyToCents(line.discountInput),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }, [cart, products]);

  // Real-time business rule evaluation
  const evaluationState = useMemo(() => {
    if (!session || cartProductsResolved.length === 0) {
      return { summary: null, error: null as string | null };
    }
    try {
      const effectiveMaxDiscountBps =
        typeof session.maxDiscountBps === 'number' && Number.isFinite(session.maxDiscountBps)
          ? session.maxDiscountBps
          : settings.defaultMaxSellerDiscountBps;

      const summary = evaluateOrderDraft({
        items: cartProductsResolved.map((l) => ({
          product: l.product,
          quantity: l.quantity,
          discountCents: l.discountCents,
        })),
        headerDiscountCents: parseCurrencyToCents(headerDiscountInput),
        actorRole: session.activeRole,
        actorMaxDiscountBps: effectiveMaxDiscountBps,
        submitAsDraft: false,
        allowNegativeStock: settings.allowNegativeStock,
      });
      return { summary, error: null };
    } catch (err) {
      return {
        summary: null,
        error: err instanceof Error ? err.message : 'Verifique quantidades e descontos.',
      };
    }
  }, [cartProductsResolved, headerDiscountInput, session, settings]);

  if (!session) return null;

  const addOrIncrementProduct = (prod: Product) => {
    onUpdateCart((prev) => {
      const idx = prev.findIndex((l) => l.productId === prod.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], quantity: next[idx].quantity + 1 };
        return next;
      }
      return [...prev, { productId: prod.id, quantity: 1, discountInput: '0,00' }];
    });
  };

  const updateLineQty = (productId: string, delta: number) => {
    onUpdateCart((prev) =>
      prev
        .map((l) =>
          l.productId === productId ? { ...l, quantity: Math.max(0, l.quantity + delta) } : l
        )
        .filter((l) => l.quantity > 0)
    );
  };

  const setExactQty = (productId: string, rawQty: string) => {
    const parsed = parseInt(rawQty, 10);
    if (Number.isNaN(parsed) || parsed < 1) return;
    onUpdateCart((prev) =>
      prev.map((l) => (l.productId === productId ? { ...l, quantity: parsed } : l))
    );
  };

  const updateLineDiscount = (productId: string, val: string) => {
    onUpdateCart((prev) =>
      prev.map((l) => (l.productId === productId ? { ...l, discountInput: val } : l))
    );
  };

  const removeLine = (productId: string) => {
    onUpdateCart((prev) => prev.filter((l) => l.productId !== productId));
  };

  const handleQuickCreateClient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (qcName.trim().length < 2 || qcCity.trim().length < 2) {
      toast.error('Preencha o nome/razão social e o município do cliente.');
      return;
    }
    setQcSaving(true);
    try {
      const newId = await saveClientRecord({
        session,
        rawValues: {
          code: `CLI-${String(visibleClients.length + 101)}`,
          name: qcName,
          tradeName: qcTradeName,
          documentType: qcDocType,
          documentNumber: qcDocNumber,
          stateRegistration: '',
          contactName: '',
          phone: qcWhatsapp,
          whatsapp: qcWhatsapp,
          email: '',
          address: '',
          city: qcCity,
          state: qcState.toUpperCase(),
          commercialInfo: 'Cadastro rápido durante emissão de pedido',
          allowedPaymentTermsText: settings.defaultPaymentTerms.join('; '),
          creditLimitInput: '0,00',
          notes: '',
          sellerStaffId: session.activeStaffId,
          active: true,
        },
        staffDirectory,
      });
      onSelectClientId(newId);
      setQuickClientOpen(false);
      setQcName('');
      setQcTradeName('');
      setQcDocNumber('');
      setQcWhatsapp('');
      toast.success('Cliente cadastrado e selecionado no pedido.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao cadastrar cliente.');
    } finally {
      setQcSaving(false);
    }
  };

  const handleSubmitOrder = async (asDraft: boolean) => {
    if (!selectedClient) {
      toast.error('Selecione o cliente antes de concluir o pedido.');
      return;
    }
    if (cartProductsResolved.length === 0) {
      toast.error('Adicione pelo menos um item ao pedido.');
      return;
    }

    setSubmitting(true);
    try {
      const rawInput = {
        clientId: selectedClient.id,
        paymentTerms: paymentTerms || 'À Vista PIX/Transferência',
        discountCents: parseCurrencyToCents(headerDiscountInput),
        discountReason,
        notes,
        submitAsDraft: asDraft,
        items: cartProductsResolved.map((l) => ({
          productId: l.product.id,
          quantity: l.quantity,
          discountCents: l.discountCents,
        })),
      };

      if (editingOrder) {
        const result = await updateDraftOrderTransaction({
          session,
          orderId: editingOrder.id,
          rawInput,
          existingOrderItems: orderItems,
          staffDirectory,
          settings,
        });

        onUpdateCart([]);
        setHeaderDiscountInput('0,00');
        setDiscountReason('');
        setNotes('');
        onCancelEditDraft?.();

        toast.success(
          asDraft
            ? `Rascunho ${result.orderNumber} atualizado com sucesso.`
            : `Pedido ${result.orderNumber} corrigido e reenviado!`
        );
        onOrderCreated('pedidos');
      } else {
        const result = await createOrderTransaction({
          session,
          rawInput,
          staffDirectory,
          settings,
        });

        onUpdateCart([]);
        setHeaderDiscountInput('0,00');
        setDiscountReason('');
        setNotes('');

        toast.success(
          asDraft
            ? `Rascunho ${result.orderNumber} salvo com sucesso.`
            : `Pedido ${result.orderNumber} enviado! Estoque próprio reservado com segurança.`
        );
        onOrderCreated('pedidos');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível registrar o pedido.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!hasPermission(session.activeRole, 'CREATE_ORDER')) {
    return (
      <EmptyState
        showBrandMark
        title="Perfil sem permissão para emissão de pedidos"
        description="Apenas Vendedores e Administradores podem registrar novos pedidos comerciais."
      />
    );
  }

  const baseAllowedTerms =
    selectedClient && selectedClient.allowedPaymentTerms.length > 0
      ? selectedClient.allowedPaymentTerms
      : settings.defaultPaymentTerms;
  const allowedTerms =
    editingOrder?.paymentTerms && !baseAllowedTerms.includes(editingOrder.paymentTerms)
      ? [editingOrder.paymentTerms, ...baseAllowedTerms]
      : baseAllowedTerms;

  return (
    <div data-tour="new-order" className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Emissão Rápida Otimizada para Campo · Vendedor: {session.activeName} (Alçada desc.{' '}
            {(session.maxDiscountBps / 100).toFixed(1)}%)
          </p>
          <h1 className="text-2xl font-bold text-slate-900 font-display mt-1">
            {editingOrder
              ? `Editando Rascunho ${editingOrder.orderNumber}`
              : 'Novo Pedido Comercial'}
          </h1>
        </div>
        {editingOrder && onCancelEditDraft && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setHeaderDiscountInput('0,00');
              setDiscountReason('');
              setNotes('');
              onCancelEditDraft();
              onOrderCreated('pedidos');
            }}
          >
            Cancelar Edição
          </Button>
        )}
      </div>

      {editingOrder && (
        <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
          <p>
            <strong>Modo de edição do pedido {editingOrder.orderNumber}:</strong> ajuste os itens,
            quantidades, descontos ou condições de pagamento e clique em{' '}
            <strong>Reenviar Pedido</strong> para retornar à conferência.
          </p>
          {editingOrder.returnReason && (
            <p>
              <strong>Motivo da devolução:</strong> {editingOrder.returnReason}
            </p>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Step 1 Client + Step 2 Product Picker */}
        <div className="lg:col-span-7 space-y-6">
          {/* Step 1: Client Selection */}
          <section className="rounded-xl border border-[#DCE4EE] bg-white p-4 sm:p-5 shadow-xs space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-900 font-display">
                1. Cliente / Propriedade Rural
              </h2>
              {!editingOrder && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setQuickClientOpen(true)}
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  Cadastro Rápido
                </Button>
              )}
            </div>

            {selectedClient ? (
              <div className="p-3.5 rounded-lg bg-[#EFF4FA]/75 border border-[#C8DAEE] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    {selectedClient.name}
                    {selectedClient.tradeName ? ` (${selectedClient.tradeName})` : ''}
                  </p>
                  <p className="text-xs text-slate-600 mt-0.5">
                    {selectedClient.code} · {selectedClient.documentType}:{' '}
                    {selectedClient.documentNumber || 'Isento'} · {selectedClient.city}/
                    {selectedClient.state}
                  </p>
                </div>
                {!editingOrder && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => onSelectClientId('')}
                  >
                    Trocar Cliente
                  </Button>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <Input
                    value={clientSearch}
                    onChange={(e) => setClientSearch(e.target.value)}
                    placeholder="Toque para buscar cliente por fazenda, nome, CPF/CNPJ ou cidade..."
                    className="pl-10"
                  />
                </div>

                {filteredClients.length === 0 ? (
                  <p className="text-xs text-slate-500 py-3 text-center">
                    Nenhum cliente encontrado. Utilize o botão Cadastro Rápido acima.
                  </p>
                ) : (
                  <div className="max-h-52 overflow-y-auto divide-y divide-[#EFF4FA] border border-[#DCE4EE] rounded-lg">
                    {filteredClients.map((cli) => (
                      <button
                        key={cli.id}
                        type="button"
                        onClick={() => onSelectClientId(cli.id)}
                        className="w-full min-h-[48px] px-3.5 py-2.5 text-left hover:bg-[#F6F8FB] flex items-center justify-between gap-3 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900 truncate">
                            {cli.name}
                          </p>
                          <p className="text-xs text-slate-500 truncate">
                            {cli.tradeName ? `${cli.tradeName} · ` : ''}
                            {cli.city}/{cli.state}
                          </p>
                        </div>
                        <span className="text-xs font-semibold text-[#103E70] shrink-0">
                          Selecionar
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Step 2: Fast Mobile Product Picker */}
          <section className="rounded-xl border border-[#DCE4EE] bg-white p-4 sm:p-5 shadow-xs space-y-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 font-display">
                2. Adicionar Produtos ao Pedido
              </h2>
              <p className="text-xs text-slate-500">
                Toque em Adicionar para incluir itens de Estoque Próprio, Encomenda ou Representação
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <div className="sm:col-span-8 relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <Input
                  value={productSearch}
                  onChange={(e) => setProductSearch(e.target.value)}
                  placeholder="Código, produto, linha DeLaval ou CRV Lagoa..."
                  className="pl-10"
                />
              </div>
              <div className="sm:col-span-4">
                <Select
                  value={classifFilter}
                  onChange={(e) => setClassifFilter(e.target.value)}
                >
                  <option value="ALL">Todas classificações</option>
                  <option value={OperationalClassification.ESTOQUE_PROPRIO}>Estoque Próprio</option>
                  <option value={OperationalClassification.SOB_ENCOMENDA}>Sob Encomenda</option>
                  <option value={OperationalClassification.REPRESENTACAO}>Representação</option>
                  <option value={OperationalClassification.TERCEIRO}>Terceiro</option>
                </Select>
              </div>
            </div>

            {catalogProducts.length === 0 ? (
              <p className="text-sm text-slate-500 py-8 text-center">
                Nenhum produto ativo localizado para este filtro.
              </p>
            ) : (
              <div className="divide-y divide-[#EFF4FA] max-h-[420px] overflow-y-auto border border-[#DCE4EE] rounded-lg">
                {catalogProducts.map((prod) => {
                  const inCart = cart.find((l) => l.productId === prod.id);
                  const blockedOwnStock =
                    prod.operationalClassification ===
                      OperationalClassification.ESTOQUE_PROPRIO &&
                    !settings.allowNegativeStock &&
                    (!prod.stockInitialized || prod.availableStock <= 0);

                  return (
                    <div
                      key={prod.id}
                      className="p-3.5 flex items-center justify-between gap-3 hover:bg-[#F6F8FB]"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs text-slate-500 font-mono truncate">
                          {prod.internalCode} · {prod.brand}
                        </p>
                        <p className="text-sm font-medium text-slate-900 leading-snug">
                          {prod.name}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 mt-1">
                          <ClassificationText value={prod.operationalClassification} />
                          {prod.operationalClassification ===
                            OperationalClassification.ESTOQUE_PROPRIO && (
                            <span
                              className={`text-xs font-mono tabular-nums ${
                                blockedOwnStock
                                  ? 'text-[#92141A] font-semibold'
                                  : 'text-slate-600'
                              }`}
                            >
                              · Disp: {prod.stockInitialized ? prod.availableStock : 0}{' '}
                              {prod.unit}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="text-right shrink-0 flex flex-col items-end gap-1.5">
                        <span className="text-sm font-bold font-mono text-slate-900 tabular-nums">
                          {formatCurrency(prod.salePriceCents)}
                        </span>

                        {inCart ? (
                          <div className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white p-0.5">
                            <button
                              type="button"
                              onClick={() => updateLineQty(prod.id, -1)}
                              aria-label="Diminuir quantidade"
                              className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-md hover:bg-[#F0F4F9] cursor-pointer"
                            >
                              <Minus className="w-4 h-4" />
                            </button>
                            <span className="px-2 font-mono text-sm font-semibold tabular-nums">
                              {inCart.quantity}
                            </span>
                            <button
                              type="button"
                              onClick={() => updateLineQty(prod.id, 1)}
                              aria-label="Aumentar quantidade"
                              className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-md hover:bg-[#F0F4F9] cursor-pointer"
                            >
                              <Plus className="w-4 h-4" />
                            </button>
                          </div>
                        ) : (
                          <Button
                            type="button"
                            size="sm"
                            disabled={blockedOwnStock}
                            onClick={() => addOrIncrementProduct(prod)}
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Adicionar
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Right Column: Step 3 Order Review, Commercial Conditions & Submission */}
        <div className="lg:col-span-5 rounded-xl border border-[#DCE4EE] border-t-2 border-t-[#103E70] bg-white p-4 sm:p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-[#DCE4EE] pb-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900 font-display">
                3. Conferência e Envio
              </h2>
              <p className="text-xs text-slate-500">
                {cartProductsResolved.length} item(ns) no pedido atual
              </p>
            </div>
            {cartProductsResolved.length > 0 && (
              <button
                type="button"
                onClick={() => onUpdateCart([])}
                className="text-xs font-medium text-[#92141A] hover:underline cursor-pointer"
              >
                Limpar itens
              </button>
            )}
          </div>

          {cartProductsResolved.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center border border-dashed border-[#DCE4EE] rounded-lg">
              Adicione produtos na lista ao lado para calcular valores, reservas e rota de faturamento.
            </p>
          ) : (
            <div className="divide-y divide-[#EFF4FA] max-h-80 overflow-y-auto pr-1">
              {cartProductsResolved.map((item) => {
                const lineGross = item.product.salePriceCents * item.quantity;
                const lineNet = Math.max(0, lineGross - item.discountCents);
                return (
                  <div key={item.product.id} className="py-3 first:pt-0 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900">
                          {item.product.name}
                        </p>
                        <ClassificationText value={item.product.operationalClassification} />
                      </div>
                      <button
                        type="button"
                        onClick={() => removeLine(item.product.id)}
                        aria-label={`Remover ${item.product.name}`}
                        className="p-1.5 text-slate-400 hover:text-[#92141A] cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="grid grid-cols-12 gap-2 items-center">
                      <div className="col-span-5">
                        <label className="block text-[11px] text-slate-500 mb-0.5">
                          Qtd ({item.product.unit})
                        </label>
                        <Input
                          type="number"
                          min={1}
                          value={item.quantity}
                          onChange={(e) => setExactQty(item.product.id, e.target.value)}
                          className="font-mono"
                        />
                      </div>
                      <div className="col-span-4">
                        <label className="block text-[11px] text-slate-500 mb-0.5">
                          Desc. Item (R$)
                        </label>
                        <Input
                          value={item.discountInput}
                          onChange={(e) => updateLineDiscount(item.product.id, e.target.value)}
                          className="font-mono"
                        />
                      </div>
                      <div className="col-span-3 text-right">
                        <p className="text-[11px] text-slate-500">Subtotal</p>
                        <p className="text-xs font-bold font-mono text-slate-900 tabular-nums mt-1">
                          {formatCurrency(lineNet)}
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Commercial Conditions */}
          <div className="space-y-3 pt-3 border-t border-[#DCE4EE]">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Condição de Pagamento Autorizada *
              </label>
              <Select
                value={paymentTerms}
                onChange={(e) => setPaymentTerms(e.target.value)}
              >
                {allowedTerms.map((term) => (
                  <option key={term} value={term}>
                    {term}
                  </option>
                ))}
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Desconto Geral (R$)
                </label>
                <Input
                  value={headerDiscountInput}
                  onChange={(e) => setHeaderDiscountInput(e.target.value)}
                  className="font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Motivo do Desconto
                </label>
                <Input
                  value={discountReason}
                  onChange={(e) => setDiscountReason(e.target.value)}
                  placeholder="Ex: Negociação pacote"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Observações de Entrega / Faturamento
              </label>
              <Textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Instruções logísticas, transportadora ou referência do pedido na representada..."
              />
            </div>
          </div>

          {/* Calculated Summary & Validation Box */}
          {evaluationState.error && (
            <div className="p-3 rounded-lg bg-[#FDF2F2] border border-[#F5C2C4] flex items-start gap-2 text-xs text-[#741015]">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#92141A]" />
              <span>{evaluationState.error}</span>
            </div>
          )}

          {evaluationState.summary && (
            <div className="p-4 rounded-xl bg-[#F6F8FB] border border-[#DCE4EE] space-y-2 text-sm">
              <div className="flex items-center justify-between text-xs text-slate-600">
                <span>Rota Operacional:</span>
                <span className="font-semibold text-slate-900">
                  {BILLING_ROUTE_LABELS[evaluationState.summary.billingRoute]}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs text-slate-600">
                <span>Subtotal Bruto:</span>
                <span className="font-mono tabular-nums">
                  {formatCurrency(evaluationState.summary.subtotalCents)}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs text-slate-600">
                <span>Descontos Aplicados:</span>
                <span className="font-mono tabular-nums text-amber-800">
                  - {formatCurrency(evaluationState.summary.totalDiscountCents)}
                </span>
              </div>
              <div className="flex items-center justify-between pt-2 border-t border-[#DCE4EE]">
                <span className="font-semibold text-slate-900">Total Líquido do Pedido</span>
                <span className="text-lg font-bold font-mono text-[#103E70] tabular-nums">
                  {formatCurrency(evaluationState.summary.totalCents)}
                </span>
              </div>
              {evaluationState.summary.requiresStockReservation && (
                <p className="text-[11px] text-[#103E70] font-medium flex items-center gap-1 pt-1">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  Itens de Estoque Próprio terão reserva automática no envio.
                </p>
              )}
            </div>
          )}

          {/* Action Buttons */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
            <Button
              type="button"
              variant="outline"
              disabled={submitting || cartProductsResolved.length === 0 || !selectedClient}
              onClick={() => handleSubmitOrder(true)}
            >
              <Save className="w-4 h-4" />
              {editingOrder ? 'Atualizar Rascunho' : 'Salvar Rascunho'}
            </Button>
            <Button
              type="button"
              disabled={
                submitting ||
                cartProductsResolved.length === 0 ||
                !selectedClient ||
                Boolean(evaluationState.error)
              }
              onClick={() => handleSubmitOrder(false)}
            >
              <Send className="w-4 h-4" />
              {submitting
                ? 'Processando...'
                : editingOrder
                  ? 'Reenviar Pedido'
                  : 'Enviar Pedido'}
            </Button>
          </div>
        </div>
      </div>

      {/* Quick Client Modal */}
      <Modal
        open={quickClientOpen}
        onClose={() => setQuickClientOpen(false)}
        title="Cadastro Rápido de Cliente"
        subtitle="Cadastre o produtor ou fazenda sem sair da tela de pedido"
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleQuickCreateClient} className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Nome ou Razão Social *
            </label>
            <Input
              value={qcName}
              onChange={(e) => setQcName(e.target.value)}
              placeholder="Ex: José Roberto Andrade / Agropecuária"
              required
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Nome da Fazenda / Propriedade
            </label>
            <Input
              value={qcTradeName}
              onChange={(e) => setQcTradeName(e.target.value)}
              placeholder="Ex: Sítio Recanto Verde"
            />
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Documento</label>
              <Select
                value={qcDocType}
                onChange={(e) => setQcDocType(e.target.value as 'CNPJ' | 'CPF' | 'ISENTO')}
              >
                <option value="CNPJ">CNPJ</option>
                <option value="CPF">CPF</option>
                <option value="ISENTO">Isento</option>
              </Select>
            </div>
            <div className="col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Número</label>
              <Input
                value={qcDocNumber}
                onChange={(e) => setQcDocNumber(e.target.value)}
                placeholder="000.000.000-00"
              />
            </div>
          </div>
          <div className="grid grid-cols-12 gap-2.5">
            <div className="col-span-5">
              <label className="block text-xs font-medium text-slate-700 mb-1">WhatsApp</label>
              <Input
                value={qcWhatsapp}
                onChange={(e) => setQcWhatsapp(e.target.value)}
                placeholder="(32) 99999-0000"
              />
            </div>
            <div className="col-span-5">
              <label className="block text-xs font-medium text-slate-700 mb-1">Município *</label>
              <Input
                value={qcCity}
                onChange={(e) => setQcCity(e.target.value)}
                required
              />
            </div>
            <div className="col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">UF *</label>
              <Input
                maxLength={2}
                value={qcState}
                onChange={(e) => setQcState(e.target.value)}
                required
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <Button type="button" variant="outline" onClick={() => setQuickClientOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={qcSaving}>
              {qcSaving ? 'Salvando...' : 'Salvar e Selecionar'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
