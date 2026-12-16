import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  Lock,
  MessageCircle,
  Mic,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  Input,
  Modal,
  Select,
  TableSkeleton,
  Textarea,
} from '../components/ui/Primitives';
import { useApp } from '../context/AppContext';
import { hasPermission } from '../domain/permissions';
import {
  CLASSIFICATION_LABELS,
  OperationalClassification,
  Product,
  ROLE_LABELS,
  UserRole,
} from '../domain/types';
import { cn, formatBrazilianPhone, formatDateTimeBR } from '../lib/utils';
import { generateManagerialReportPdf } from '../services/exportService';
import {
  fetchWhatsAppAudits,
  fetchWhatsAppRequests,
  submitWhatsAppReviewDecision,
  syncWhatsAppReferenceData,
  WhatsAppOperationType,
  WhatsAppRequestStatus,
  WhatsAppServerAuditEntry,
  WhatsAppStockRequestRecord,
} from '../services/whatsappReviewClient';

interface CorrectionDraft {
  productId: string;
  operation: WhatsAppOperationType;
  quantityInput: string;
  warehouseOrigin: string;
  warehouseDestination: string;
  referenceDoc: string;
  reviewNotes: string;
}

interface OrderItemDraft {
  productId: string;
  quantityInput: string;
}

interface OrderDraft {
  clientId: string;
  items: OrderItemDraft[];
}

function resolveIntent(req: WhatsAppStockRequestRecord): 'PEDIDO' | 'MOVIMENTACAO_ESTOQUE' | 'CONSULTA' | 'INDEFINIDA' {
  return req.intent ?? req.extractedData.intent ?? 'MOVIMENTACAO_ESTOQUE';
}

/**
 * Regra de negócio (opção B, acordada com o cliente): a proposta é um pedido
 * comercial quando a intenção é PEDIDO, a operação é VENDA, ou há cliente e
 * preço identificados. Deve ser idêntica à regra do backend
 * (StockRequestReviewService.isOrderProposal).
 */
function isOrderProposal(req: WhatsAppStockRequestRecord): boolean {
  return (
    resolveIntent(req) === 'PEDIDO' ||
    req.extractedData.operation === 'VENDA' ||
    (Boolean(req.extractedData.customerQuery) &&
      typeof req.extractedData.unitPriceCents === 'number')
  );
}

function buildInitialOrderDraft(req: WhatsAppStockRequestRecord): OrderDraft {
  const sourceItems = req.extractedData.validatedItems ?? [];
  const items =
    sourceItems.length > 0
      ? sourceItems.map((item) => ({
          productId: item.matchedProduct?.id ?? '',
          quantityInput:
            item.quantity !== null && item.quantity > 0 ? String(item.quantity) : '',
        }))
      : req.extractedData.matchedProduct && req.extractedData.quantity
        ? [
            {
              productId: req.extractedData.matchedProduct.id,
              quantityInput: String(req.extractedData.quantity),
            },
          ]
        : [{ productId: '', quantityInput: '' }];
  return { clientId: '', items };
}

const OPERATION_LABELS: Record<WhatsAppOperationType, string> = {
  ENTRADA: 'Entrada no Estoque',
  SAIDA: 'Saída de Estoque',
  VENDA: 'Venda (gera pedido)',
  DEVOLUCAO: 'Devolução',
  TRANSFERENCIA: 'Transferência entre Depósitos',
  AJUSTE: 'Ajuste de Inventário',
  NECESSIDADE_COMPRA: 'Necessidade de Compra (Sem Movimentação)',
  INDEFINIDA: 'Operação Indefinida (Selecione manualmente)',
};

function buildInitialDraft(req: WhatsAppStockRequestRecord): CorrectionDraft {
  const ambiguousProduct =
    !req.extractedData.matchedProduct || req.extractedData.candidateProducts.length > 1;
  return {
    productId: ambiguousProduct ? '' : req.extractedData.matchedProduct?.id ?? '',
    operation: req.extractedData.operation || req.operation || 'INDEFINIDA',
    quantityInput:
      typeof req.extractedData.quantity === 'number' && req.extractedData.quantity >= 0
        ? String(req.extractedData.quantity)
        : '',
    warehouseOrigin: 'Depósito Matriz BR-040',
    warehouseDestination:
      req.extractedData.operation === 'TRANSFERENCIA'
        ? 'Depósito Técnico Secundário'
        : 'Depósito Matriz BR-040',
    referenceDoc: `WA-${req.messageId.slice(0, 28)}`,
    reviewNotes: req.extractedData.notes || '',
  };
}

function getAuditEventLabel(eventType: string): string {
  const labels: Record<string, string> = {
    WEBHOOK_AUTH_REJECTED: 'Webhook sem autenticação rejeitado',
    SENDER_UNAUTHORIZED: 'Remetente não autorizado bloqueado',
    DUPLICATE_MESSAGE_IGNORED: 'Mensagem duplicada ignorada',
    AUDIO_VALIDATION_FAILED: 'Validação de mídia de áudio falhou',
    STOCK_REQUEST_CREATED: 'Solicitação pendente criada por áudio',
    STOCK_REQUEST_APPROVED: 'Solicitação aprovada pelo administrador',
    STOCK_REQUEST_REJECTED: 'Solicitação rejeitada pelo administrador',
    STOCK_REQUEST_APPROVAL_FAILED: 'Aprovação não efetivada (mantida pendente)',
    ADMIN_PERMISSION_DENIED: 'Acesso administrativo não autorizado bloqueado',
    REFERENCE_SYNCED: 'Catálogo e equipe sincronizados',
  };
  return labels[eventType] ?? eventType;
}

export const WhatsAppStockReviewView: React.FC = () => {
  const {
    session,
    firebaseUser,
    signInWithGoogle,
    products,
    staffDirectory,
    visibleClients,
  } = useApp();

  const [requests, setRequests] = useState<WhatsAppStockRequestRecord[]>([]);
  const [audits, setAudits] = useState<WhatsAppServerAuditEntry[]>([]);
  const [drafts, setDrafts] = useState<Record<string, CorrectionDraft>>({});
  const [orderDrafts, setOrderDrafts] = useState<Record<string, OrderDraft>>({});
  const [activeTab, setActiveTab] = useState<WhatsAppRequestStatus | 'ALL' | 'AUDITS'>(
    'PENDENTE_APROVACAO'
  );
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submittingRequestId, setSubmittingRequestId] = useState<string | null>(null);

  const [confirmApproveReq, setConfirmApproveReq] =
    useState<WhatsAppStockRequestRecord | null>(null);
  const [rejectModalReq, setRejectModalReq] =
    useState<WhatsAppStockRequestRecord | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const isAdminSession = Boolean(
    session &&
      session.activeRole === UserRole.ADMINISTRADOR &&
      hasPermission(session.activeRole, 'APPROVE_WHATSAPP_STOCK_REQUESTS')
  );

  const activeProducts = useMemo(
    () =>
      products
        .filter((p) => p.active)
        .slice()
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
    [products]
  );

  const productById = useMemo(
    () => new Map<string, Product>(products.map((p) => [p.id, p])),
    [products]
  );

  const loadAll = useCallback(
    async (withSync: boolean) => {
      if (!firebaseUser || !isAdminSession) return;
      setLoading(true);
      setLoadError(null);
      try {
        const idToken = await firebaseUser.getIdToken();
        if (withSync) {
          setSyncing(true);
          await syncWhatsAppReferenceData(idToken, {
            staff: staffDirectory.map((s) => ({
              id: s.id,
              staffCode: s.staffCode,
              name: s.name,
              email: s.email,
              phone: s.phone,
              whatsappPhoneE164: s.whatsappPhoneE164 ?? '',
              whatsappEnabled: Boolean(s.whatsappEnabled),
              role: s.role,
              active: s.active,
            })),
            products: products.map((p) => ({
              id: p.id,
              internalCode: p.internalCode,
              sku: p.sku,
              name: p.name,
              category: p.category,
              brand: p.brand,
              unit: p.unit,
              operationalClassification: p.operationalClassification,
              availableStock: p.availableStock,
              physicalStock: p.physicalStock,
              active: p.active,
            })),
          });
        }

        const [fetchedRequests, fetchedAudits] = await Promise.all([
          fetchWhatsAppRequests(idToken),
          fetchWhatsAppAudits(idToken, 100),
        ]);

        setRequests(fetchedRequests);
        setAudits(fetchedAudits);
        setDrafts((prev) => {
          const next = { ...prev };
          for (const req of fetchedRequests) {
            if (!next[req.id] || req.status !== 'PENDENTE_APROVACAO') {
              next[req.id] = buildInitialDraft(req);
            }
          }
          return next;
        });
        setOrderDrafts((prev) => {
          const next = { ...prev };
          for (const req of fetchedRequests) {
            if (
              (!next[req.id] || req.status !== 'PENDENTE_APROVACAO') &&
              isOrderProposal(req)
            ) {
              next[req.id] = buildInitialOrderDraft(req);
            }
          }
          return next;
        });
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Não foi possível carregar as solicitações de áudio.';
        setLoadError(msg);
      } finally {
        setLoading(false);
        setSyncing(false);
      }
    },
    [firebaseUser, isAdminSession, products, staffDirectory]
  );

  useEffect(() => {
    if (firebaseUser && isAdminSession) {
      void loadAll(true);
    }
  }, [firebaseUser, isAdminSession]); // eslint-disable-line react-hooks/exhaustive-deps

  const updateDraft = (requestId: string, patch: Partial<CorrectionDraft>) => {
    setDrafts((prev) => {
      const current = prev[requestId];
      if (!current) return prev;
      return {
        ...prev,
        [requestId]: { ...current, ...patch },
      };
    });
  };

  const pendingCount = useMemo(
    () => requests.filter((r) => r.status === 'PENDENTE_APROVACAO').length,
    [requests]
  );
  const ambiguousPendingCount = useMemo(
    () =>
      requests.filter(
        (r) =>
          r.status === 'PENDENTE_APROVACAO' &&
          (r.validationStatus === 'NEEDS_DISAMBIGUATION' ||
            !r.extractedData.matchedProduct ||
            r.extractedData.candidateProducts.length > 1)
      ).length,
    [requests]
  );
  const approvedCount = useMemo(
    () => requests.filter((r) => r.status === 'APROVADA').length,
    [requests]
  );
  const rejectedCount = useMemo(
    () => requests.filter((r) => r.status === 'REJEITADA').length,
    [requests]
  );
  const clarificationCount = useMemo(
    () => requests.filter((r) => r.status === 'NEEDS_CLARIFICATION').length,
    [requests]
  );
  const failedCount = useMemo(
    () => requests.filter((r) => r.status === 'FAILED').length,
    [requests]
  );

  const visibleRequests = useMemo(() => {
    if (activeTab === 'ALL') return requests;
    if (activeTab === 'AUDITS') return [];
    return requests.filter((r) => r.status === activeTab);
  }, [requests, activeTab]);

  if (!isAdminSession) {
    return (
      <EmptyState
        title="Acesso restrito à Administração"
        description="Somente administradores autorizados podem revisar, corrigir, aprovar ou rejeitar solicitações de movimentação enviadas por áudio no WhatsApp."
      />
    );
  }

  if (!firebaseUser) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 font-display">
            Solicitações de Estoque via WhatsApp
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-1">
            Conferência administrativa obrigatória antes de efetivar qualquer movimentação no estoque real
          </p>
        </div>

        <div className="rounded-xl border border-[#DCE4EE] bg-white p-6 sm:p-8 max-w-2xl space-y-4 shadow-xs">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-lg bg-[#EFF4FA] border border-[#C8DAEE] flex items-center justify-center shrink-0">
              <Lock className="w-5 h-5 text-[#103E70]" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-slate-900 font-display">
                Autenticação do Administrador Necessária
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                O ambiente está em modo de demonstração aberta. Para consultar os áudios recebidos e
                gravar movimentações aprovadas no banco de dados com segurança e trilha de auditoria,
                entre com sua conta Google de Administrador verificada.
              </p>
            </div>
          </div>

          <div className="pt-2 flex flex-wrap items-center gap-3">
            <Button type="button" onClick={() => void signInWithGoogle()}>
              <ShieldCheck className="w-4 h-4" />
              Entrar com Google (Administrador)
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const getDraftValidationIssue = (
    req: WhatsAppStockRequestRecord,
    draft: CorrectionDraft
  ): string | null => {
    if (!draft.productId) {
      return 'Selecione manualmente um produto do catálogo antes de aprovar.';
    }
    const selectedProduct = productById.get(draft.productId);
    if (!selectedProduct) {
      return 'Produto selecionado não está carregado no catálogo ativo.';
    }
    if (!selectedProduct.active) {
      return `O produto "${selectedProduct.name}" está inativo.`;
    }
    if (draft.operation === 'INDEFINIDA') {
      return 'Selecione um tipo de operação válido antes de aprovar.';
    }
    const qty = Number(draft.quantityInput);
    if (draft.operation === 'AJUSTE') {
      if (draft.quantityInput.trim() === '' || !Number.isInteger(qty) || qty < 0) {
        return 'Informe um saldo físico inteiro maior ou igual a zero.';
      }
      if (qty < selectedProduct.reservedStock) {
        return `Saldo ajustado (${qty}) não pode ser menor que o reservado (${selectedProduct.reservedStock}).`;
      }
    } else {
      if (!Number.isInteger(qty) || qty < 1) {
        return 'Informe uma quantidade inteira positiva.';
      }
    }
    if (
      draft.operation !== 'NECESSIDADE_COMPRA' &&
      selectedProduct.operationalClassification !== OperationalClassification.ESTOQUE_PROPRIO
    ) {
      return `Produto de ${CLASSIFICATION_LABELS[selectedProduct.operationalClassification]} não altera estoque próprio (use Necessidade de Compra).`;
    }
    if (draft.operation === 'SAIDA') {
      if (!selectedProduct.stockInitialized) {
        return 'Estoque inicial do produto ainda não foi implantado.';
      }
      if (qty > selectedProduct.availableStock) {
        return `Saldo disponível insuficiente (${selectedProduct.availableStock} ${selectedProduct.unit}).`;
      }
    }
    if (draft.operation === 'TRANSFERENCIA') {
      if (!selectedProduct.stockInitialized) {
        return 'Estoque inicial do produto ainda não foi implantado.';
      }
      if (draft.warehouseOrigin === draft.warehouseDestination) {
        return 'Origem e destino da transferência devem ser diferentes.';
      }
      const isFromMain = draft.warehouseOrigin.includes('Matriz');
      if (isFromMain && qty > selectedProduct.availableStock) {
        return `Saldo disponível na Matriz insuficiente (${selectedProduct.availableStock} ${selectedProduct.unit}).`;
      }
      if (!isFromMain && qty > selectedProduct.secondaryWarehouseStock) {
        return `Saldo no depósito secundário insuficiente (${selectedProduct.secondaryWarehouseStock} ${selectedProduct.unit}).`;
      }
    }
    return null;
  };

  const updateOrderDraft = (requestId: string, updater: (current: OrderDraft) => OrderDraft) => {
    setOrderDrafts((prev) => {
      const current = prev[requestId] ?? { clientId: '', items: [] };
      return { ...prev, [requestId]: updater(current) };
    });
  };

  const getOrderDraftValidationIssue = (draft: OrderDraft): string | null => {
    if (!draft.clientId) {
      return 'Selecione o cliente do pedido antes de aprovar.';
    }
    if (draft.items.length === 0) {
      return 'Adicione ao menos um item ao pedido.';
    }
    for (const [index, item] of draft.items.entries()) {
      if (!item.productId) {
        return `Selecione o produto do item ${index + 1}.`;
      }
      const product = productById.get(item.productId);
      if (!product || !product.active) {
        return `O produto do item ${index + 1} está inativo ou não carregado.`;
      }
      const qty = Number(item.quantityInput);
      if (!Number.isInteger(qty) || qty < 1) {
        return `Informe uma quantidade inteira positiva no item ${index + 1}.`;
      }
    }
    return null;
  };

  const handleConfirmApproval = async () => {
    if (!confirmApproveReq || !firebaseUser) return;
    const req = confirmApproveReq;
    const isOrder = isOrderProposal(req);
    const draft = drafts[req.id] ?? buildInitialDraft(req);

    if (isOrder) {
      const orderDraft = orderDrafts[req.id] ?? buildInitialOrderDraft(req);
      const orderIssue = getOrderDraftValidationIssue(orderDraft);
      if (orderIssue) {
        toast.error(orderIssue);
        setConfirmApproveReq(null);
        return;
      }
      setSubmittingRequestId(req.id);
      try {
        const idToken = await firebaseUser.getIdToken();
        const response = await submitWhatsAppReviewDecision(idToken, req.id, {
          decision: 'APROVADA',
          reviewNotes:
            draft.reviewNotes.trim() || 'Aprovação administrativa de pedido via WhatsApp',
          correction: {
            clientId: orderDraft.clientId,
            items: orderDraft.items.map((item) => ({
              productId: item.productId,
              quantity: Number(item.quantityInput),
            })),
          },
        });
        toast.success(
          `Pedido ${response.orderNumber ?? ''} registrado e aprovado. Nenhuma baixa de estoque foi executada.`
        );
        setConfirmApproveReq(null);
        await loadAll(false);
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : 'Erro ao aprovar o pedido.'
        );
        await loadAll(false);
      } finally {
        setSubmittingRequestId(null);
      }
      return;
    }

    const issue = getDraftValidationIssue(req, draft);
    if (issue) {
      toast.error(issue);
      setConfirmApproveReq(null);
      return;
    }

    const qtyNum = Number(draft.quantityInput);
    setSubmittingRequestId(req.id);
    try {
      const idToken = await firebaseUser.getIdToken();
      const response = await submitWhatsAppReviewDecision(idToken, req.id, {
        decision: 'APROVADA',
        reviewNotes: draft.reviewNotes.trim(),
        correction: {
          productId: draft.productId,
          operation: draft.operation,
          quantity: draft.operation === 'AJUSTE' ? undefined : qtyNum,
          adjustmentTargetPhysical: draft.operation === 'AJUSTE' ? qtyNum : undefined,
          warehouseOrigin: draft.warehouseOrigin,
          warehouseDestination: draft.warehouseDestination,
          referenceDoc: draft.referenceDoc.trim() || undefined,
        },
      });

      toast.success(
        response.stockMutated
          ? `Solicitação aprovada e estoque atualizado (Movimentação ${response.movementId}).`
          : `Necessidade de compra aprovada e registrada na auditoria (${response.auditId}).`
      );
      setConfirmApproveReq(null);
      await loadAll(false);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Erro ao aprovar solicitação de estoque.'
      );
      await loadAll(false);
    } finally {
      setSubmittingRequestId(null);
    }
  };

  const handleConfirmRejection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectModalReq || !firebaseUser) return;
    const reason = rejectReason.trim();
    if (reason.length < 3) {
      toast.error('Informe o motivo da rejeição (mínimo de 3 caracteres).');
      return;
    }

    setSubmittingRequestId(rejectModalReq.id);
    try {
      const idToken = await firebaseUser.getIdToken();
      const response = await submitWhatsAppReviewDecision(idToken, rejectModalReq.id, {
        decision: 'REJEITADA',
        reviewNotes: reason,
      });

      toast.success(
        `Solicitação rejeitada sem alterações no estoque (Auditoria ${response.auditId}).`
      );
      setRejectModalReq(null);
      setRejectReason('');
      await loadAll(false);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Erro ao rejeitar solicitação.'
      );
      await loadAll(false);
    } finally {
      setSubmittingRequestId(null);
    }
  };

  const confirmDraft = confirmApproveReq
    ? drafts[confirmApproveReq.id] ?? buildInitialDraft(confirmApproveReq)
    : null;
  const confirmProduct = confirmDraft?.productId
    ? productById.get(confirmDraft.productId)
    : undefined;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 font-display">
            Solicitações de Estoque via WhatsApp
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-1">
            Áudios transcritos de vendedores aguardando conferência e aprovação do administrador
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loading || syncing}
            onClick={() => void loadAll(true)}
          >
            <RefreshCw className={cn('w-4 h-4', (loading || syncing) && 'animate-spin')} />
            {syncing ? 'Sincronizando...' : 'Sincronizar e Atualizar'}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={requests.length === 0}
            onClick={() =>
              void generateManagerialReportPdf({
                title: 'Solicitações de Estoque via WhatsApp',
                periodLabel: 'Todas as solicitações carregadas',
                headers: ['Recebido em', 'Vendedor', 'Tipo', 'Status', 'Produto/Itens', 'Qtd', 'Decisão'],
                rows: requests.map((req) => [
                  formatDateTimeBR(req.receivedAtIso),
                  req.senderName,
                  isOrderProposal(req) ? 'Pedido' : req.extractedData.operation,
                  req.status,
                  req.extractedData.matchedProduct?.name ??
                    (req.extractedData.validatedItems?.length
                      ? `${req.extractedData.validatedItems.length} item(ns)`
                      : req.extractedData.productQuery || '—'),
                  req.extractedData.quantity ?? '—',
                  req.reviewedAtIso
                    ? `${req.status} por ${req.reviewedByEmail ?? 'admin'}`
                    : 'Aguardando',
                ]),
                chart: {
                  title: 'Propostas por status',
                  labels: ['Pendentes', 'Esclarecimento', 'Aprovadas', 'Rejeitadas', 'Falhas'],
                  values: [
                    requests.filter((r) => r.status === 'PENDENTE_APROVACAO').length,
                    requests.filter((r) => r.status === 'NEEDS_CLARIFICATION').length,
                    requests.filter((r) => r.status === 'APROVADA').length,
                    requests.filter((r) => r.status === 'REJEITADA').length,
                    requests.filter((r) => r.status === 'FAILED').length,
                  ],
                },
                summaryFooter: `Total: ${requests.length} solicitação(ões) · Pendentes: ${
                  requests.filter((r) => r.status === 'PENDENTE_APROVACAO').length
                } · Aprovadas: ${requests.filter((r) => r.status === 'APROVADA').length} · Rejeitadas: ${
                  requests.filter((r) => r.status === 'REJEITADA').length
                }`,
              })
            }
          >
            <Download className="w-4 h-4" />
            Exportar PDF
          </Button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="rounded-xl border border-[#DCE4EE] bg-white p-4 shadow-xs">
          <p className="text-xs font-medium text-slate-500">Pendentes de Revisão</p>
          <p className="text-2xl font-bold text-[#103E70] font-mono tabular-nums mt-1">
            {pendingCount}
          </p>
        </div>
        <div className="rounded-xl border border-[#DCE4EE] bg-white p-4 shadow-xs">
          <p className="text-xs font-medium text-slate-500">Exigem Correção Manual</p>
          <p className="text-2xl font-bold text-amber-700 font-mono tabular-nums mt-1">
            {ambiguousPendingCount}
          </p>
        </div>
        <div className="rounded-xl border border-[#DCE4EE] bg-white p-4 shadow-xs">
          <p className="text-xs font-medium text-slate-500">Aprovadas</p>
          <p className="text-2xl font-bold text-emerald-700 font-mono tabular-nums mt-1">
            {approvedCount}
          </p>
        </div>
        <div className="rounded-xl border border-[#DCE4EE] bg-white p-4 shadow-xs">
          <p className="text-xs font-medium text-slate-500">Rejeitadas (Sem Estoque)</p>
          <p className="text-2xl font-bold text-[#92141A] font-mono tabular-nums mt-1">
            {rejectedCount}
          </p>
        </div>
      </div>

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[#DCE4EE] pb-3">
        {(
          [
            { id: 'PENDENTE_APROVACAO', label: `Pendentes (${pendingCount})` },
            { id: 'NEEDS_CLARIFICATION', label: `Esclarecimento (${clarificationCount})` },
            { id: 'FAILED', label: `Falhas (${failedCount})` },
            { id: 'APROVADA', label: `Aprovadas (${approvedCount})` },
            { id: 'REJEITADA', label: `Rejeitadas (${rejectedCount})` },
            { id: 'ALL', label: `Todas (${requests.length})` },
            { id: 'AUDITS', label: `Auditoria (${audits.length})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={cn(
              'min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap',
              activeTab === tab.id
                ? 'bg-[#103E70] text-white shadow-xs'
                : 'bg-white border border-[#DCE4EE] text-slate-700 hover:bg-[#F0F4F9]'
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {loadError && (
        <div className="rounded-xl border border-[#F5C2C4] bg-[#FDF2F2] p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start gap-2.5 text-sm text-[#741015]">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{loadError}</span>
          </div>
          <Button type="button" size="sm" variant="outline" onClick={() => void loadAll(false)}>
            Tentar novamente
          </Button>
        </div>
      )}

      {loading && requests.length === 0 ? (
        <div className="rounded-xl border border-[#DCE4EE] bg-white p-5">
          <TableSkeleton rows={4} />
        </div>
      ) : activeTab === 'AUDITS' ? (
        <div className="rounded-xl border border-[#DCE4EE] bg-white overflow-hidden shadow-xs">
          {audits.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              Nenhum evento de auditoria de WhatsApp registrado até o momento.
            </div>
          ) : (
            <div className="divide-y divide-[#EFF4FA]">
              {audits.map((entry) => (
                <div
                  key={entry.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs hover:bg-[#F6F8FB]"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <ShieldAlert className="w-3.5 h-3.5 text-[#103E70] shrink-0" />
                      <span className="font-semibold text-slate-900">
                        {getAuditEventLabel(entry.eventType)}
                      </span>
                      {entry.actorEmail && (
                        <span className="font-mono text-slate-600">{entry.actorEmail}</span>
                      )}
                    </div>
                    <p className="text-slate-700">{entry.summary}</p>
                  </div>
                  <div className="text-slate-500 font-mono whitespace-nowrap shrink-0">
                    {formatDateTimeBR(entry.createdAtIso)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : visibleRequests.length === 0 ? (
        <EmptyState
          title="Nenhuma solicitação encontrada neste filtro"
          description={
            activeTab === 'PENDENTE_APROVACAO'
              ? 'Quando um vendedor enviar um áudio pelo WhatsApp relatando movimentação ou necessidade de compra, ela aparecerá aqui para revisão.'
              : 'Altere o filtro acima para visualizar outras solicitações ou o histórico de auditoria.'
          }
        />
      ) : (
        <div className="space-y-4">
          {visibleRequests.map((req) => {
            const draft = drafts[req.id] ?? buildInitialDraft(req);
            const selectedProduct = draft.productId
              ? productById.get(draft.productId)
              : undefined;
            const isOrder = isOrderProposal(req);
            const orderDraft = orderDrafts[req.id] ?? buildInitialOrderDraft(req);
            const requiresManualProductDisambiguation =
              !isOrder &&
              (!req.extractedData.matchedProduct ||
                req.extractedData.candidateProducts.length > 1);
            const validationIssue =
              req.status === 'PENDENTE_APROVACAO' || req.status === 'NEEDS_CLARIFICATION'
                ? isOrder
                  ? getOrderDraftValidationIssue(orderDraft)
                  : getDraftValidationIssue(req, draft)
                : null;
            const isBusy = submittingRequestId === req.id;
            const isTextMessage = req.channel === 'TEXT';
            const confidencePct = Math.round((req.extractedData.aiConfidence ?? 0) * 100);

            return (
              <div
                key={req.id}
                className="rounded-xl border border-[#DCE4EE] bg-white overflow-hidden shadow-xs"
              >
                {/* Request Header Strip */}
                <div className="px-5 py-3.5 bg-[#F0F4F9]/80 border-b border-[#DCE4EE] flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="w-8 h-8 rounded-lg bg-[#EFF4FA] border border-[#C8DAEE] text-[#103E70] flex items-center justify-center shrink-0">
                      {isTextMessage ? (
                        <MessageCircle className="w-4 h-4" />
                      ) : (
                        <Mic className="w-4 h-4" />
                      )}
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="font-semibold text-slate-900">
                          {req.senderName}
                        </span>
                        <span className="text-slate-400">·</span>
                        <span className="text-xs font-medium text-slate-600">
                          {ROLE_LABELS[req.senderRole] ?? req.senderRole}
                        </span>
                        <span className="text-slate-400">·</span>
                        {(req.senderPhoneE164 ||
                          (!req.wahaChatId ? req.senderPhone : '')) && (
                          <span className="text-xs font-mono text-slate-500">
                            {formatBrazilianPhone(
                              req.senderPhoneE164 ||
                                (!req.wahaChatId ? req.senderPhone : '')
                            )}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Recebido em {formatDateTimeBR(req.receivedAtIso)} · ID{' '}
                        <span className="font-mono">{req.id}</span>
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-4 text-xs">
                    <span className="font-mono text-slate-600 tabular-nums">
                      Confiança IA: <strong>{confidencePct}%</strong>
                    </span>

                    {isOrder && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-[#EFF4FA] border border-[#C8DAEE] px-2 py-0.5 font-semibold text-[#103E70] whitespace-nowrap">
                        Pedido comercial
                      </span>
                    )}

                    {req.status === 'PENDENTE_APROVACAO' ? (
                      <span className="inline-flex items-center gap-1.5 font-semibold text-amber-700 whitespace-nowrap">
                        <Clock className="w-3.5 h-3.5 shrink-0" />
                        Pendente de Aprovação
                      </span>
                    ) : req.status === 'NEEDS_CLARIFICATION' ? (
                      <span className="inline-flex items-center gap-1.5 font-semibold text-amber-800 whitespace-nowrap">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        Aguardando Esclarecimento
                      </span>
                    ) : req.status === 'FAILED' ? (
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[#92141A] whitespace-nowrap">
                        <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                        Falha no processamento
                      </span>
                    ) : req.status === 'APROVADA' ? (
                      <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 whitespace-nowrap">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        Aprovada
                      </span>
                    ) : req.status === 'REJEITADA' ? (
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[#92141A] whitespace-nowrap">
                        <XCircle className="w-3.5 h-3.5 shrink-0" />
                        Rejeitada
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 font-semibold text-slate-600 whitespace-nowrap">
                        <Clock className="w-3.5 h-3.5 shrink-0" />
                        {req.status}
                      </span>
                    )}
                  </div>
                </div>

                {/* Body */}
                <div className="p-5 space-y-5">
                  {/* Transcription + AI Extraction Summary */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                    <div className="lg:col-span-7 rounded-lg border border-[#DCE4EE] bg-[#F6F8FB] p-4 space-y-2">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        {isTextMessage ? 'Texto da mensagem' : 'Transcrição do Áudio'}
                      </p>
                      <p className="text-sm text-slate-900 leading-relaxed whitespace-pre-wrap">
                        “{req.transcription}”
                      </p>
                      {req.extractedData.customerQuery && (
                        <p className="text-xs text-slate-600 pt-1 border-t border-[#DCE4EE]">
                          <strong>Cliente mencionado:</strong>{' '}
                          {req.extractedData.customerQuery}
                        </p>
                      )}
                      {req.extractedData.notes && (
                        <p className="text-xs text-slate-600 pt-1 border-t border-[#DCE4EE]">
                          <strong>Observações extraídas:</strong> {req.extractedData.notes}
                        </p>
                      )}
                    </div>

                    <div className="lg:col-span-5 rounded-lg border border-slate-200 bg-white p-4 space-y-2 text-xs">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        Interpretação Inicial (Antes da Conferência)
                      </p>
                      <div className="flex justify-between gap-2 py-1 border-b border-slate-100">
                        <span className="text-slate-500">Operação detectada</span>
                        <span className="font-semibold text-slate-900">
                          {OPERATION_LABELS[req.extractedData.operation]}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2 py-1 border-b border-slate-100">
                        <span className="text-slate-500">Produto mencionado</span>
                        <span className="font-medium text-slate-900 text-right">
                          {req.extractedData.matchedProduct
                            ? `${req.extractedData.matchedProduct.name} (${req.extractedData.matchedProduct.internalCode})`
                            : req.extractedData.productQuery || 'Não identificado'}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2 py-1">
                        <span className="text-slate-500">Quantidade / Unidade</span>
                        <span className="font-mono font-semibold text-slate-900 tabular-nums">
                          {req.extractedData.quantity !== null
                            ? `${req.extractedData.quantity} ${req.extractedData.unit ?? ''}`
                            : 'Não informada'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Ambiguity & Disambiguation Warnings */}
                  {(req.ambiguities.length > 0 ||
                    (req.status === 'PENDENTE_APROVACAO' &&
                      requiresManualProductDisambiguation)) && (
                    <div className="rounded-lg border border-amber-300 bg-amber-50/70 p-4 space-y-2.5">
                      <div className="flex items-start gap-2 text-amber-900">
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                        <div className="space-y-1 text-xs">
                          <p className="font-semibold">
                            Avisos de Ambiguidade e Conferência Obrigatória
                          </p>
                          <ul className="list-disc pl-4 space-y-0.5">
                            {req.status === 'PENDENTE_APROVACAO' &&
                              requiresManualProductDisambiguation &&
                              !draft.productId && (
                                <li className="font-semibold text-red-800">
                                  Produto não identificado com segurança. Escolha manualmente um item do catálogo abaixo para liberar a aprovação.
                                </li>
                              )}
                            {req.ambiguities.map((warn, idx) => (
                              <li key={idx}>{warn}</li>
                            ))}
                          </ul>
                        </div>
                      </div>

                      {req.status === 'PENDENTE_APROVACAO' &&
                        req.extractedData.candidateProducts.length > 0 && (
                          <div className="pt-1 flex flex-wrap items-center gap-2">
                            <span className="text-xs font-medium text-amber-900">
                              Candidatos compatíveis:
                            </span>
                            {req.extractedData.candidateProducts.map((cand) => (
                              <button
                                key={cand.id}
                                type="button"
                                onClick={() =>
                                  updateDraft(req.id, { productId: cand.id })
                                }
                                className={cn(
                                  'min-h-[32px] px-2.5 py-1 rounded-md border text-xs font-medium cursor-pointer transition-colors',
                                  draft.productId === cand.id
                                    ? 'bg-[#103E70] text-white border-[#103E70]'
                                    : 'bg-white text-slate-800 border-amber-300 hover:bg-amber-100'
                                )}
                              >
                                [{cand.internalCode}] {cand.name}
                              </button>
                            ))}
                          </div>
                        )}
                    </div>
                  )}

                  {/* Editable Admin Review Controls (Pending / Clarification) */}
                  {isOrder &&
                  (req.status === 'PENDENTE_APROVACAO' ||
                    req.status === 'NEEDS_CLARIFICATION') ? (
                    <div className="rounded-lg border border-slate-200 p-4 space-y-4">
                      <p className="text-xs font-semibold text-slate-800">
                        Conferência do Pedido Comercial (a aprovação NÃO baixa estoque)
                      </p>

                      <div className="rounded-lg border border-[#C8DAEE] bg-[#EFF4FA]/60 p-3 text-xs text-[#103E70]">
                        A aprovação cria o pedido no sistema. A baixa do estoque acontece
                        somente no faturamento do pedido pela fila de faturamento.
                      </div>

                      <div className="space-y-1.5">
                        <label
                          htmlFor={`client-${req.id}`}
                          className="block text-xs font-medium text-slate-700"
                        >
                          Cliente do Pedido *
                        </label>
                        <Select
                          id={`client-${req.id}`}
                          value={orderDraft.clientId}
                          onChange={(e) =>
                            updateOrderDraft(req.id, (current) => ({
                              ...current,
                              clientId: e.target.value,
                            }))
                          }
                          disabled={isBusy}
                        >
                          <option value="">-- Selecione o cliente --</option>
                          {visibleClients
                            .filter((c) => c.active)
                            .slice()
                            .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
                            .map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name} ({c.code}) · {c.city}/{c.state}
                              </option>
                            ))}
                        </Select>
                        {req.extractedData.customerQuery && (
                          <p className="text-[11px] text-slate-500">
                            Cliente mencionado na mensagem: {req.extractedData.customerQuery}
                          </p>
                        )}
                      </div>

                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <p className="text-xs font-medium text-slate-700">Itens do Pedido *</p>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={isBusy}
                            onClick={() =>
                              updateOrderDraft(req.id, (current) => ({
                                ...current,
                                items: [
                                  ...current.items,
                                  { productId: '', quantityInput: '' },
                                ],
                              }))
                            }
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Adicionar item
                          </Button>
                        </div>

                        {orderDraft.items.map((item, itemIndex) => (
                          <div
                            key={itemIndex}
                            className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end rounded-md border border-slate-200 p-2"
                          >
                            <div className="sm:col-span-8 space-y-1">
                              <label className="block text-[11px] font-medium text-slate-600">
                                Produto do item {itemIndex + 1}
                              </label>
                              <Select
                                value={item.productId}
                                disabled={isBusy}
                                onChange={(e) =>
                                  updateOrderDraft(req.id, (current) => ({
                                    ...current,
                                    items: current.items.map((it, idx) =>
                                      idx === itemIndex
                                        ? { ...it, productId: e.target.value }
                                        : it
                                    ),
                                  }))
                                }
                              >
                                <option value="">-- Selecione o produto --</option>
                                {activeProducts.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    [{p.internalCode}] {p.name} ({p.unit})
                                  </option>
                                ))}
                              </Select>
                            </div>
                            <div className="sm:col-span-3 space-y-1">
                              <label className="block text-[11px] font-medium text-slate-600">
                                Quantidade
                              </label>
                              <Input
                                type="number"
                                min={1}
                                step={1}
                                value={item.quantityInput}
                                disabled={isBusy}
                                onChange={(e) =>
                                  updateOrderDraft(req.id, (current) => ({
                                    ...current,
                                    items: current.items.map((it, idx) =>
                                      idx === itemIndex
                                        ? { ...it, quantityInput: e.target.value }
                                        : it
                                    ),
                                  }))
                                }
                              />
                            </div>
                            <div className="sm:col-span-1 flex justify-end">
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={isBusy || orderDraft.items.length <= 1}
                                aria-label={`Remover item ${itemIndex + 1}`}
                                onClick={() =>
                                  updateOrderDraft(req.id, (current) => ({
                                    ...current,
                                    items: current.items.filter(
                                      (_it, idx) => idx !== itemIndex
                                    ),
                                  }))
                                }
                              >
                                <XCircle className="w-4 h-4 text-[#92141A]" />
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>

                      {req.extractedData.validatedItems &&
                        req.extractedData.validatedItems.length > 0 && (
                          <div className="text-[11px] text-slate-600 space-y-0.5">
                            <p className="font-semibold text-slate-700">
                              Itens interpretados pela IA (antes da correção):
                            </p>
                            {req.extractedData.validatedItems.map((item, idx) => (
                              <p key={idx}>
                                {idx + 1}. {item.productQuery || 'item sem nome'} ·{' '}
                                {item.matchedProduct
                                  ? `[${item.matchedProduct.internalCode}] ${item.matchedProduct.name}`
                                  : 'produto não identificado'}{' '}
                                · Qtd: {item.quantity ?? 'não informada'}
                                {item.unit ? ` ${item.unit}` : ''}
                              </p>
                            ))}
                          </div>
                        )}

                      <div className="space-y-1.5">
                        <label
                          htmlFor={`order-notes-${req.id}`}
                          className="block text-xs font-medium text-slate-700"
                        >
                          Observação da Aprovação
                        </label>
                        <Input
                          id={`order-notes-${req.id}`}
                          maxLength={500}
                          value={draft.reviewNotes}
                          onChange={(e) =>
                            updateDraft(req.id, { reviewNotes: e.target.value })
                          }
                          disabled={isBusy}
                        />
                      </div>

                      {validationIssue && (
                        <p className="text-xs font-medium text-[#92141A] flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span>{validationIssue}</span>
                        </p>
                      )}

                      <div className="pt-2 border-t border-[#DCE4EE] flex flex-wrap items-center justify-end gap-3">
                        <Button
                          type="button"
                          variant="outline"
                          disabled={isBusy}
                          onClick={() => {
                            setRejectReason('');
                            setRejectModalReq(req);
                          }}
                        >
                          <XCircle className="w-4 h-4 text-[#92141A]" />
                          Rejeitar
                        </Button>
                        <Button
                          type="button"
                          disabled={isBusy || Boolean(validationIssue)}
                          onClick={() => setConfirmApproveReq(req)}
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          {isBusy ? 'Processando...' : 'Aprovar e Registrar Pedido'}
                        </Button>
                      </div>
                    </div>
                  ) : req.status === 'PENDENTE_APROVACAO' ||
                    req.status === 'NEEDS_CLARIFICATION' ? (
                    <div className="rounded-lg border border-slate-200 p-4 space-y-4">
                      <p className="text-xs font-semibold text-slate-800">
                        Conferência e Correção Antes da Aprovação
                      </p>

                      <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                        <div className="md:col-span-6 space-y-1.5">
                          <label
                            htmlFor={`prod-${req.id}`}
                            className="block text-xs font-medium text-slate-700"
                          >
                            Produto Confirmado *
                          </label>
                          <Select
                            id={`prod-${req.id}`}
                            value={draft.productId}
                            onChange={(e) =>
                              updateDraft(req.id, { productId: e.target.value })
                            }
                            disabled={isBusy}
                          >
                            <option value="">
                              -- Selecione manualmente o produto --
                            </option>
                            {activeProducts.map((p) => (
                              <option key={p.id} value={p.id}>
                                [{p.internalCode}] {p.name} ({CLASSIFICATION_LABELS[p.operationalClassification]} · Disp: {p.availableStock} {p.unit})
                              </option>
                            ))}
                          </Select>
                          {selectedProduct && (
                            <p className="text-[11px] text-slate-500">
                              Saldo atual: Físico{' '}
                              <strong className="tabular-nums">
                                {selectedProduct.physicalStock}
                              </strong>{' '}
                              · Reservado{' '}
                              <strong className="tabular-nums">
                                {selectedProduct.reservedStock}
                              </strong>{' '}
                              · Disponível{' '}
                              <strong className="tabular-nums">
                                {selectedProduct.availableStock} {selectedProduct.unit}
                              </strong>
                            </p>
                          )}
                        </div>

                        <div className="md:col-span-4 space-y-1.5">
                          <label
                            htmlFor={`op-${req.id}`}
                            className="block text-xs font-medium text-slate-700"
                          >
                            Tipo de Operação *
                          </label>
                          <Select
                            id={`op-${req.id}`}
                            value={draft.operation}
                            onChange={(e) =>
                              updateDraft(req.id, {
                                operation: e.target.value as WhatsAppOperationType,
                              })
                            }
                            disabled={isBusy}
                          >
                            {draft.operation === 'INDEFINIDA' && (
                              <option value="INDEFINIDA">
                                -- Selecione a operação --
                              </option>
                            )}
                            <option value="ENTRADA">Entrada no Estoque</option>
                            <option value="SAIDA">Saída de Estoque</option>
                            <option value="TRANSFERENCIA">
                              Transferência entre Depósitos
                            </option>
                            <option value="AJUSTE">Ajuste de Inventário</option>
                            <option value="NECESSIDADE_COMPRA">
                              Necessidade de Compra (Sem Movimentação)
                            </option>
                          </Select>
                        </div>

                        <div className="md:col-span-2 space-y-1.5">
                          <label
                            htmlFor={`qty-${req.id}`}
                            className="block text-xs font-medium text-slate-700"
                          >
                            {draft.operation === 'AJUSTE'
                              ? 'Novo Saldo *'
                              : `Quantidade (${selectedProduct?.unit ?? req.extractedData.unit ?? 'UN'}) *`}
                          </label>
                          <Input
                            id={`qty-${req.id}`}
                            type="number"
                            min={draft.operation === 'AJUSTE' ? 0 : 1}
                            step={1}
                            value={draft.quantityInput}
                            onChange={(e) =>
                              updateDraft(req.id, { quantityInput: e.target.value })
                            }
                            disabled={isBusy}
                          />
                        </div>
                      </div>

                      {draft.operation === 'TRANSFERENCIA' && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div className="space-y-1.5">
                            <label className="block text-xs font-medium text-slate-700">
                              Depósito de Origem
                            </label>
                            <Select
                              value={draft.warehouseOrigin}
                              onChange={(e) =>
                                updateDraft(req.id, {
                                  warehouseOrigin: e.target.value,
                                })
                              }
                              disabled={isBusy}
                            >
                              <option value="Depósito Matriz BR-040">
                                Depósito Matriz BR-040
                              </option>
                              <option value="Depósito Técnico Secundário">
                                Depósito Técnico Secundário
                              </option>
                            </Select>
                          </div>
                          <div className="space-y-1.5">
                            <label className="block text-xs font-medium text-slate-700">
                              Depósito de Destino
                            </label>
                            <Select
                              value={draft.warehouseDestination}
                              onChange={(e) =>
                                updateDraft(req.id, {
                                  warehouseDestination: e.target.value,
                                })
                              }
                              disabled={isBusy}
                            >
                              <option value="Depósito Técnico Secundário">
                                Depósito Técnico Secundário
                              </option>
                              <option value="Depósito Matriz BR-040">
                                Depósito Matriz BR-040
                              </option>
                            </Select>
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                        <div className="md:col-span-4 space-y-1.5">
                          <label
                            htmlFor={`ref-${req.id}`}
                            className="block text-xs font-medium text-slate-700"
                          >
                            Documento de Referência
                          </label>
                          <Input
                            id={`ref-${req.id}`}
                            maxLength={80}
                            value={draft.referenceDoc}
                            onChange={(e) =>
                              updateDraft(req.id, { referenceDoc: e.target.value })
                            }
                            disabled={isBusy}
                          />
                        </div>
                        <div className="md:col-span-8 space-y-1.5">
                          <label
                            htmlFor={`notes-${req.id}`}
                            className="block text-xs font-medium text-slate-700"
                          >
                            Justificativa / Observação da Aprovação
                          </label>
                          <Input
                            id={`notes-${req.id}`}
                            maxLength={500}
                            placeholder="Complemente ou corrija a observação que ficará na trilha de auditoria"
                            value={draft.reviewNotes}
                            onChange={(e) =>
                              updateDraft(req.id, { reviewNotes: e.target.value })
                            }
                            disabled={isBusy}
                          />
                        </div>
                      </div>

                      {validationIssue && (
                        <p className="text-xs font-medium text-[#92141A] flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span>{validationIssue}</span>
                        </p>
                      )}

                      <div className="pt-2 border-t border-[#DCE4EE] flex flex-wrap items-center justify-end gap-3">
                        <Button
                          type="button"
                          variant="outline"
                          disabled={isBusy}
                          onClick={() => {
                            setRejectReason('');
                            setRejectModalReq(req);
                          }}
                        >
                          <XCircle className="w-4 h-4 text-[#92141A]" />
                          Rejeitar
                        </Button>
                        <Button
                          type="button"
                          disabled={isBusy || Boolean(validationIssue)}
                          onClick={() => setConfirmApproveReq(req)}
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          {isBusy
                            ? 'Processando...'
                            : draft.operation === 'NECESSIDADE_COMPRA'
                              ? 'Aprovar Necessidade de Compra'
                              : 'Aprovar e Gravar Movimentação'}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    /* Finalized decision audit card */
                    <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 text-xs space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">
                          Decisão Registrada por{' '}
                          {req.reviewedByName || req.reviewedByEmail || 'Administrador'}
                        </span>
                        <span className="font-mono text-slate-500">
                          {formatDateTimeBR(req.reviewedAtIso)}
                        </span>
                      </div>

                      {req.approvedValues && (
                        <p className="text-slate-700">
                          <strong>Aplicado:</strong>{' '}
                          {OPERATION_LABELS[req.approvedValues.operation]} ·{' '}
                          {req.approvedValues.quantity} {req.approvedValues.unit} de{' '}
                          <strong>{req.approvedValues.productName}</strong> (
                          {req.approvedValues.productCode})
                          {req.approvedValues.orderNumber && (
                            <>
                              {' '}
                              · Pedido <strong>{req.approvedValues.orderNumber}</strong> (
                              {req.approvedValues.itemCount ?? 1} item(ns))
                            </>
                          )}
                        </p>
                      )}

                      {req.reviewNotes && (
                        <p className="text-slate-700">
                          <strong>Parecer:</strong> {req.reviewNotes}
                        </p>
                      )}

                      <div className="flex flex-wrap gap-4 text-[11px] font-mono text-slate-500 pt-1">
                        {req.linkedMovementId && (
                          <span>Movimentação: {req.linkedMovementId}</span>
                        )}
                        {req.linkedAuditId && (
                          <span>Auditoria Firestore: {req.linkedAuditId}</span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Confirm Approval Dialog */}
      <ConfirmDialog
        open={Boolean(confirmApproveReq)}
        onClose={() => setConfirmApproveReq(null)}
        onConfirm={() => void handleConfirmApproval()}
        destructive={false}
        loading={Boolean(
          confirmApproveReq && submittingRequestId === confirmApproveReq.id
        )}
        title="Confirmar Aprovação Administrativa"
        confirmLabel="Confirmar Aprovação"
        description={
          confirmApproveReq && isOrderProposal(confirmApproveReq)
            ? (() => {
                const draft = orderDrafts[confirmApproveReq.id] ?? buildInitialOrderDraft(confirmApproveReq);
                const client = visibleClients.find((c) => c.id === draft.clientId);
                return `Registrar pedido de ${draft.items.length} item(ns) para "${client?.name ?? 'cliente selecionado'}"? O pedido será criado para faturamento e o estoque NÃO será baixado nesta etapa.`;
              })()
            : confirmApproveReq && confirmDraft && confirmProduct
              ? confirmDraft.operation === 'NECESSIDADE_COMPRA'
                ? `Aprovar solicitação de necessidade de compra de ${confirmDraft.quantityInput} ${confirmProduct.unit} para "${confirmProduct.name}"? O saldo físico não será alterado e o registro será gravado na auditoria.`
                : `Confirmar "${OPERATION_LABELS[confirmDraft.operation]}" de ${confirmDraft.quantityInput} ${confirmProduct.unit} para "${confirmProduct.name}"? O servidor validará novamente o saldo atual no banco de dados antes de efetivar a movimentação.`
              : ''
        }
      />

      {/* Reject Reason Modal */}
      <Modal
        open={Boolean(rejectModalReq)}
        onClose={() => {
          setRejectModalReq(null);
          setRejectReason('');
        }}
        title="Rejeitar Solicitação de Estoque"
        subtitle="Nenhuma alteração será feita no estoque. A decisão ficará registrada na auditoria."
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleConfirmRejection} className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="reject-reason-input"
              className="block text-xs font-medium text-slate-700"
            >
              Motivo da Rejeição *
            </label>
            <Textarea
              id="reject-reason-input"
              rows={3}
              required
              minLength={3}
              maxLength={500}
              placeholder="Ex: Áudio duplicado, produto errado ou solicitação cancelada pelo vendedor."
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setRejectModalReq(null);
                setRejectReason('');
              }}
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              variant="destructive"
              disabled={
                Boolean(
                  rejectModalReq && submittingRequestId === rejectModalReq.id
                ) || rejectReason.trim().length < 3
              }
            >
              {rejectModalReq && submittingRequestId === rejectModalReq.id
                ? 'Rejeitando...'
                : 'Confirmar Rejeição'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
