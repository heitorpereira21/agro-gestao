import React, { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  Copy,
  FileText,
  Landmark,
  Plus,
  Search,
  Wallet,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  Input,
  Modal,
  Select,
  Textarea,
} from '../components/ui/Primitives';
import { useApp } from '../context/AppContext';
import {
  AGRO_REAL_EXPENSE_CATEGORIES,
  calculateBoletoCharges,
  computeFinanceSummary,
  FINANCIAL_METHOD_LABELS,
} from '../domain/financeRules';
import { LegacyBundleData } from '../domain/legacyImport';
import { hasPermission } from '../domain/permissions';
import {
  BankAccount,
  FinancialEntry,
  FinancialEntryStatus,
  FinancialEntryType,
  FinancialPaymentMethod,
  OrderStatus,
} from '../domain/types';
import {
  centsToDecimalInput,
  cn,
  formatBpsPercent,
  formatCurrency,
  parseCurrencyToCents,
} from '../lib/utils';
import { generateManagerialReportPdf } from '../services/exportService';
import {
  commitLegacyFinanceAndCompanyBaseline,
  saveBankAccountRecord,
  saveFinancialEntryRecord,
  updateFinancialEntryStatus,
} from '../services/firestoreService';

type FinanceTab = 'resumo' | 'lancamentos' | 'boleto' | 'comissoes';

const ENTRY_TYPE_LABELS: Record<FinancialEntryType, string> = {
  RECEITA_REALIZADA: 'Receita Realizada',
  RECEITA_PREVISTA: 'A Receber Futuro',
  DESPESA: 'Despesa / A Pagar',
  ATRASADO: 'Título Atrasado',
};

const ENTRY_STATUS_LABELS: Record<FinancialEntryStatus, string> = {
  PENDENTE: 'Pendente',
  PAGO: 'Pago / Liquidado',
  ATRASADO: 'Em Atraso',
  CANCELADO: 'Cancelado',
};

export const FinanceView: React.FC = () => {
  const {
    session,
    financialEntries,
    bankAccounts,
    orders,
    staffDirectory,
  } = useApp();

  const [activeTab, setActiveTab] = useState<FinanceTab>('resumo');
  const [legacyBundle, setLegacyBundle] = useState<LegacyBundleData | null>(null);
  const [bundleLoading, setBundleLoading] = useState(false);

  // Baseline import confirmation
  const [confirmBaselineOpen, setConfirmBaselineOpen] = useState(false);
  const [importingBaseline, setImportingBaseline] = useState(false);

  // Financial entries filter & modal
  const [searchTerm, setSearchTerm] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [entryModalOpen, setEntryModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<FinancialEntry | null>(null);
  const [savingEntry, setSavingEntry] = useState(false);

  const [entryType, setEntryType] = useState<FinancialEntryType>('DESPESA');
  const [category, setCategory] = useState<string>('FORNECEDOR');
  const [description, setDescription] = useState('');
  const [counterpartyName, setCounterpartyName] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<FinancialPaymentMethod>('BOLETO');
  const [amountInput, setAmountInput] = useState('');
  const [budgetInput, setBudgetInput] = useState('0,00');
  const [dueDateIso, setDueDateIso] = useState(() => new Date().toISOString().slice(0, 10));
  const [paidDateIso, setPaidDateIso] = useState('');
  const [entryStatus, setEntryStatus] = useState<FinancialEntryStatus>('PENDENTE');
  const [bankAccountId, setBankAccountId] = useState('');
  const [referenceDoc, setReferenceDoc] = useState('');
  const [entryNotes, setEntryNotes] = useState('');

  // Bank account modal
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<BankAccount | null>(null);
  const [accName, setAccName] = useState('');
  const [accBankName, setAccBankName] = useState('Banco Agro Real');
  const [accNumber, setAccNumber] = useState('');
  const [accBalanceInput, setAccBalanceInput] = useState('0,00');
  const [accRefDate, setAccRefDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [savingAccount, setSavingAccount] = useState(false);

  // Boleto Interest Calculator state (CALCULO_DE_JUROS_DE_BOLETO.pdf)
  const [boletoAmountInput, setBoletoAmountInput] = useState('236,20');
  const [boletoDueDate, setBoletoDueDate] = useState('2026-08-01');
  const [boletoCalcDate, setBoletoCalcDate] = useState('2026-10-05');
  const [boletoMultaPercent, setBoletoMultaPercent] = useState('2,00');
  const [boletoMoraPercent, setBoletoMoraPercent] = useState('2,00');

  useEffect(() => {
    let active = true;
    setBundleLoading(true);
    fetch('/data/legacy_bundle.json')
      .then((res) => (res.ok ? (res.json() as Promise<LegacyBundleData>) : null))
      .then((data) => {
        if (active && data) setLegacyBundle(data);
      })
      .catch(() => {
        // Optional legacy reference pack
      })
      .finally(() => {
        if (active) setBundleLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const summary = useMemo(
    () => computeFinanceSummary(bankAccounts, financialEntries),
    [bankAccounts, financialEntries]
  );

  const filteredEntries = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return financialEntries.filter((e) => {
      if (typeFilter !== 'ALL' && e.entryType !== typeFilter) return false;
      if (statusFilter !== 'ALL' && e.status !== statusFilter) return false;
      if (!q) return true;
      return (
        e.description.toLowerCase().includes(q) ||
        e.category.toLowerCase().includes(q) ||
        e.counterpartyName.toLowerCase().includes(q) ||
        e.referenceDoc.toLowerCase().includes(q)
      );
    });
  }, [financialEntries, searchTerm, typeFilter, statusFilter]);

  const boletoCalculation = useMemo(() => {
    const parsePctToBps = (txt: string) => {
      const normalized = Number(String(txt).replace(',', '.').replace(/[^0-9.]/g, ''));
      return Number.isFinite(normalized) && normalized >= 0 ? Math.round(normalized * 100) : 0;
    };
    return calculateBoletoCharges({
      valorBoletoCents: parseCurrencyToCents(boletoAmountInput),
      dataVencimentoIso: boletoDueDate,
      dataCalculoIso: boletoCalcDate,
      multaBps: parsePctToBps(boletoMultaPercent),
      moraMesBps: parsePctToBps(boletoMoraPercent),
    });
  }, [boletoAmountInput, boletoDueDate, boletoCalcDate, boletoMultaPercent, boletoMoraPercent]);

  const sellerLiveCommissions = useMemo(() => {
    const map = new Map<
      string,
      {
        sellerName: string;
        ordersCount: number;
        billedCents: number;
        commissionRateBps: number;
      }
    >();

    for (const o of orders) {
      if (o.status !== OrderStatus.FATURADO && o.status !== OrderStatus.CONCLUIDO) continue;
      const cur = map.get(o.sellerName) ?? {
        sellerName: o.sellerName,
        ordersCount: 0,
        billedCents: 0,
        commissionRateBps:
          o.sellerName.toLowerCase().includes('léo') || o.sellerName.toLowerCase().includes('leo')
            ? 200
            : 300,
      };
      cur.ordersCount += 1;
      cur.billedCents += o.totalCents;
      map.set(o.sellerName, cur);
    }

    return Array.from(map.values()).map((item) => ({
      ...item,
      estimatedCommissionCents: Math.round((item.billedCents * item.commissionRateBps) / 10000),
    }));
  }, [orders]);

  const dailyProjectionChartData = useMemo(() => {
    if (!legacyBundle) return [];
    return legacyBundle.contas2025.dailyProjection.slice(0, 90).map((d) => ({
      dateBr: d.dateBr.slice(0, 5),
      saldo: Number((d.projectedBalanceCents / 100).toFixed(2)),
      entradas: Number((d.inflowCents / 100).toFixed(2)),
      saidas: Number((d.outflowCents / 100).toFixed(2)),
    }));
  }, [legacyBundle]);

  if (!session) return null;

  if (!hasPermission(session.activeRole, 'MANAGE_FINANCE') && !hasPermission(session.activeRole, 'PROCESS_BILLING')) {
    return (
      <EmptyState
        showBrandMark
        title="Acesso restrito ao Financeiro & Faturamento"
        description="Este módulo é exclusivo para a Administração e equipe de Faturamento."
      />
    );
  }

  const canMutateFinance = hasPermission(session.activeRole, 'MANAGE_FINANCE');

  const openNewEntryModal = () => {
    setEditingEntry(null);
    setEntryType('DESPESA');
    setCategory('FORNECEDOR');
    setDescription('');
    setCounterpartyName('');
    setPaymentMethod('BOLETO');
    setAmountInput('');
    setBudgetInput('0,00');
    setDueDateIso(new Date().toISOString().slice(0, 10));
    setPaidDateIso('');
    setEntryStatus('PENDENTE');
    setBankAccountId(bankAccounts[0]?.id ?? '');
    setReferenceDoc('');
    setEntryNotes('');
    setEntryModalOpen(true);
  };

  const openEditEntryModal = (entry: FinancialEntry) => {
    setEditingEntry(entry);
    setEntryType(entry.entryType);
    setCategory(entry.category);
    setDescription(entry.description);
    setCounterpartyName(entry.counterpartyName);
    setPaymentMethod(entry.paymentMethod);
    setAmountInput(centsToDecimalInput(entry.amountCents));
    setBudgetInput(centsToDecimalInput(entry.budgetCents));
    setDueDateIso(entry.dueDateIso || new Date().toISOString().slice(0, 10));
    setPaidDateIso(entry.paidDateIso || '');
    setEntryStatus(entry.status);
    setBankAccountId(entry.bankAccountId || '');
    setReferenceDoc(entry.referenceDoc || '');
    setEntryNotes(entry.notes || '');
    setEntryModalOpen(true);
  };

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingEntry(true);
    try {
      await saveFinancialEntryRecord({
        session,
        existingEntry: editingEntry,
        staffDirectory,
        rawValues: {
          entryType,
          category,
          description,
          counterpartyName,
          paymentMethod,
          amountInput,
          budgetInput,
          dueDateIso,
          paidDateIso,
          status: entryStatus,
          responsibleName: session.activeName,
          bankAccountId,
          referenceDoc,
          notes: entryNotes,
        },
      });
      toast.success(
        editingEntry ? 'Lançamento financeiro atualizado.' : 'Lançamento financeiro registrado.'
      );
      setEntryModalOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao salvar lançamento.');
    } finally {
      setSavingEntry(false);
    }
  };

  const handleQuickEntryStatus = async (entry: FinancialEntry, newStatus: FinancialEntryStatus) => {
    try {
      await updateFinancialEntryStatus({ session, entry, newStatus });
      toast.success(`Lançamento marcado como ${ENTRY_STATUS_LABELS[newStatus]}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao atualizar status.');
    }
  };

  const openNewAccountModal = () => {
    setEditingAccount(null);
    setAccName('');
    setAccBankName('Banco Agro Real');
    setAccNumber('');
    setAccBalanceInput('0,00');
    setAccRefDate(new Date().toISOString().slice(0, 10));
    setAccountModalOpen(true);
  };

  const openEditAccountModal = (acc: BankAccount) => {
    setEditingAccount(acc);
    setAccName(acc.name);
    setAccBankName(acc.bankName);
    setAccNumber(acc.accountNumber);
    setAccBalanceInput(centsToDecimalInput(acc.balanceCents));
    setAccRefDate(acc.referenceDateIso || new Date().toISOString().slice(0, 10));
    setAccountModalOpen(true);
  };

  const handleSaveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAccount(true);
    try {
      await saveBankAccountRecord({
        session,
        existingAccount: editingAccount,
        staffDirectory,
        rawValues: {
          name: accName,
          bankName: accBankName,
          accountNumber: accNumber,
          balanceInput: accBalanceInput,
          referenceDateIso: accRefDate,
          active: true,
        },
      });
      toast.success(editingAccount ? 'Conta bancária atualizada.' : 'Conta bancária cadastrada.');
      setAccountModalOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao salvar conta bancária.');
    } finally {
      setSavingAccount(false);
    }
  };

  const handleImportBaseline = async () => {
    if (!legacyBundle) return;
    setImportingBaseline(true);
    try {
      const result = await commitLegacyFinanceAndCompanyBaseline({
        session,
        bundle: legacyBundle,
        staffDirectory,
      });
      toast.success(
        `Baseline financeiro sincronizado (${result.accountsCreated} contas, ${result.entriesCreated} lançamentos, ${result.suppliersCreated} fornecedores).`
      );
      setConfirmBaselineOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao importar baseline financeiro.');
    } finally {
      setImportingBaseline(false);
    }
  };

  const handleCopyBoletoSummary = async () => {
    const text = [
      `Agro Real — Cálculo de Atualização de Boleto`,
      `Valor Original: ${formatCurrency(boletoCalculation.valorOriginalCents)}`,
      `Vencimento: ${boletoDueDate} | Cálculo: ${boletoCalcDate} (${boletoCalculation.diasAtraso} dias de atraso)`,
      `Multa (${boletoMultaPercent}%): ${formatCurrency(boletoCalculation.multaCents)} -> Com multa: ${formatCurrency(boletoCalculation.valorComMultaCents)}`,
      `Juros Mora (${boletoMoraPercent}% a.m.): ${formatCurrency(boletoCalculation.moraCents)}`,
      `TOTAL ATUALIZADO: ${formatCurrency(boletoCalculation.totalAtualizadoCents)}`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Memória de cálculo copiada para a área de transferência.');
    } catch {
      toast.error('Não foi possível copiar automaticamente.');
    }
  };

  const hasLiveAccounts = bankAccounts.length > 0;
  const displayBankBalance = hasLiveAccounts
    ? summary.totalBankBalanceCents
    : legacyBundle?.contas2025.summaryTotals.totalBalanceCents ?? 0;
  const displayOverdue =
    financialEntries.length > 0
      ? summary.overdueReceivableCents
      : legacyBundle?.contas2025.summaryTotals.overdueReceivableCents ?? 0;
  const displayFutureRec =
    financialEntries.length > 0
      ? summary.futureReceivableCents
      : legacyBundle?.contas2025.summaryTotals.futureReceivableCents ?? 0;
  const displayFuturePay =
    financialEntries.length > 0
      ? summary.futurePayableCents
      : legacyBundle?.contas2025.summaryTotals.futurePayableCents ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Tesouraria Agro Real (CONTAS 2025), Boletos em Atraso e Políticas de Comissão
          </p>
          <h1 className="text-2xl font-bold text-slate-900 font-display mt-1">
            Financeiro, Caixa & Boletos
          </h1>
        </div>

        {canMutateFinance && (
          <div className="flex flex-wrap items-center gap-2">
            {legacyBundle && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setConfirmBaselineOpen(true)}
              >
                <Landmark className="w-4 h-4 text-[#103E70]" />
                Importar Baseline Financeiro (CONTAS 2025)
              </Button>
            )}
            <Button type="button" size="sm" onClick={openNewEntryModal}>
              <Plus className="w-4 h-4" />
              Novo Lançamento
            </Button>
          </div>
        )}
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-[#DCE4EE] pb-3">
        {(
          [
            { id: 'resumo', label: 'Resumo & Projeção de Caixa', icon: Wallet },
            { id: 'lancamentos', label: 'Contas a Pagar e Receber', icon: Landmark },
            { id: 'boleto', label: 'Calculadora de Juros de Boleto', icon: Calculator },
            { id: 'comissoes', label: 'Comissões & Serviços Técnicos', icon: CheckCircle2 },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                'inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer',
                active
                  ? 'bg-[#103E70] text-white shadow-xs'
                  : 'bg-white border border-[#DCE4EE] text-slate-700 hover:bg-[#F0F4F9]'
              )}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: Resumo & Projeção */}
      {activeTab === 'resumo' && (
        <div className="space-y-6">
          {!hasLiveAccounts && legacyBundle && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-amber-900 space-y-0.5">
                <p className="font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  Exibindo valores de referência de CONTAS 2025 (prévia em leitura)
                </p>
                <p>
                  Os saldos e projeções abaixo ainda não foram gravados no Firestore. Use o botão
                  &ldquo;Importar Baseline Financeiro&rdquo; quando desejar sincronizar a carteira real.
                </p>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl border border-[#DCE4EE] border-t-2 border-t-[#103E70] bg-white p-4 shadow-xs">
              <p className="text-xs font-medium text-slate-500">
                Saldo Conta 1 + Conta 2 {hasLiveAccounts ? '(Firestore)' : '(Ref. 30/11/2026)'}
              </p>
              <p className="text-xl font-bold font-mono text-slate-900 tabular-nums mt-1">
                {formatCurrency(displayBankBalance)}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                {hasLiveAccounts
                  ? `${bankAccounts.filter((a) => a.active).length} conta(s) ativa(s)`
                  : (legacyBundle?.contas2025.bankAccounts ?? [])
                      .map((a) => `${a.name} ${formatCurrency(a.balanceCents)}`)
                      .join(' · ') || 'Sem contas cadastradas'}
              </p>
            </div>

            <div className="rounded-xl border border-[#DCE4EE] bg-white p-4 shadow-xs">
              <p className="text-xs font-medium text-slate-500">Carteira Atrasada (Boletos)</p>
              <p className="text-xl font-bold font-mono text-[#92141A] tabular-nums mt-1">
                {formatCurrency(displayOverdue)}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                Prioridade de cobrança e recálculo de multa/mora
              </p>
            </div>

            <div className="rounded-xl border border-[#DCE4EE] bg-white p-4 shadow-xs">
              <p className="text-xs font-medium text-slate-500">A Receber Futuro</p>
              <p className="text-xl font-bold font-mono text-[#103E70] tabular-nums mt-1">
                {formatCurrency(displayFutureRec)}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                Títulos previstos Dez/2026 – Mai/2027
              </p>
            </div>

            <div className="rounded-xl border border-[#DCE4EE] bg-white p-4 shadow-xs">
              <p className="text-xs font-medium text-slate-500">A Pagar Futuros</p>
              <p className="text-xl font-bold font-mono text-amber-800 tabular-nums mt-1">
                {formatCurrency(displayFuturePay)}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                Compromissos com fornecedores e despesas fixas
              </p>
            </div>
          </div>

          {/* Projeção Diária de Caixa (CONTAS 2025) */}
          <div className="rounded-xl border border-[#DCE4EE] bg-white p-5 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-900 font-display">
                  Projeção Diária de Saldo de Caixa (CONTAS 2025 — Próximos 90 dias)
                </h2>
                <p className="text-xs text-slate-500">
                  {bundleLoading
                    ? 'Carregando série diária extraída de CONTAS 2025...'
                    : legacyBundle
                    ? `${legacyBundle.contas2025.dailyProjection.length} dias mapeados (01/12/2026 até 20/05/2027)`
                    : 'Série de referência indisponível no pacote local.'}
                </p>
              </div>
              {legacyBundle && (
                <div className="text-xs font-mono text-slate-700 tabular-nums">
                  Outubro: Entradas {formatCurrency(legacyBundle.contas2025.summaryTotals.octoberInflowCents)} ·
                  Saídas {formatCurrency(legacyBundle.contas2025.summaryTotals.octoberOutflowCents)}
                </div>
              )}
            </div>

            {dailyProjectionChartData.length > 0 && (
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={dailyProjectionChartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#DCE4EE" />
                    <XAxis dataKey="dateBr" tick={{ fontSize: 11, fill: '#475569' }} />
                    <YAxis
                      tick={{ fontSize: 11, fill: '#475569' }}
                      tickFormatter={(v) => `R$ ${Math.round(Number(v) / 1000)}k`}
                    />
                    <Tooltip
                      formatter={(val) =>
                        new Intl.NumberFormat('pt-BR', {
                          style: 'currency',
                          currency: 'BRL',
                        }).format(Number(val ?? 0))
                      }
                    />
                    <Area
                      type="monotone"
                      dataKey="saldo"
                      name="Saldo Projetado"
                      stroke="#103E70"
                      fill="#DBEAFE"
                      strokeWidth={2}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Realizado vs Orçado por Forma de Pagamento + Despesas por Categoria */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 rounded-xl border border-[#DCE4EE] bg-white shadow-xs overflow-hidden">
              <div className="px-5 py-4 border-b border-[#DCE4EE]">
                <h2 className="text-base font-semibold text-slate-900 font-display">
                  Receitas por Forma de Pagamento (Orçado vs. Realizado)
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#F0F4F9] border-b border-[#DCE4EE] font-semibold text-slate-700">
                      <th className="py-2.5 px-4">Forma / Canal</th>
                      <th className="py-2.5 px-4 text-right">Orçado (Ref.)</th>
                      <th className="py-2.5 px-4 text-right">Realizado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFF4FA]">
                    {(financialEntries.length > 0
                      ? summary.revenuesByMethod
                      : (legacyBundle?.contas2025.revenuesByMethod ?? []).map((r) => ({
                          method: r.method as FinancialPaymentMethod,
                          label: r.method,
                          budgetCents: r.budgetCents,
                          realizedCents: r.realizedCents,
                        }))
                    ).map((row) => (
                      <tr key={row.label} className="hover:bg-[#F6F8FB]">
                        <td className="py-2.5 px-4 font-medium text-slate-900">{row.label}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                          {formatCurrency(row.budgetCents)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums text-[#103E70]">
                          {formatCurrency(row.realizedCents)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="lg:col-span-5 rounded-xl border border-[#DCE4EE] bg-white shadow-xs overflow-hidden">
              <div className="px-5 py-4 border-b border-[#DCE4EE]">
                <h2 className="text-base font-semibold text-slate-900 font-display">
                  Classificação Oficial de Despesas (18 Categorias)
                </h2>
              </div>
              <div className="p-4 max-h-80 overflow-y-auto">
                {summary.expensesByCategory.length > 0 ? (
                  <div className="divide-y divide-[#EFF4FA] text-xs">
                    {summary.expensesByCategory.map((c) => (
                      <div key={c.category} className="py-2 flex items-center justify-between">
                        <span className="font-medium text-slate-800">{c.category}</span>
                        <span className="font-mono font-semibold text-slate-900 tabular-nums">
                          {formatCurrency(c.totalCents)} ({c.count})
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-1.5 text-xs text-slate-700">
                    {AGRO_REAL_EXPENSE_CATEGORIES.map((cat) => (
                      <div key={cat} className="px-2.5 py-1.5 rounded bg-[#F6F8FB] border border-[#DCE4EE]">
                        {cat}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Contas a Pagar e Receber + Contas Bancárias */}
      {activeTab === 'lancamentos' && (
        <div className="space-y-6">
          {/* Bank Accounts Row */}
          <div className="rounded-xl border border-[#DCE4EE] bg-white p-5 shadow-xs space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900 font-display">
                Contas Bancárias Cadastradas ({bankAccounts.length})
              </h2>
              {canMutateFinance && (
                <Button type="button" variant="outline" size="sm" onClick={openNewAccountModal}>
                  <Plus className="w-3.5 h-3.5" />
                  Nova Conta Bancária
                </Button>
              )}
            </div>
            {bankAccounts.length === 0 ? (
              <p className="text-xs text-slate-500">
                Nenhuma conta bancária gravada ainda no Firestore. Cadastre manualmente ou importe o
                baseline de CONTAS 2025.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {bankAccounts.map((acc) => (
                  <div
                    key={acc.id}
                    className="rounded-lg border border-[#DCE4EE] bg-[#F6F8FB]/60 p-3.5 flex items-center justify-between gap-3"
                  >
                    <div>
                      <p className="text-sm font-semibold text-slate-900">{acc.name}</p>
                      <p className="text-xs text-slate-500">
                        {acc.bankName} · Ref. {acc.referenceDateIso}
                      </p>
                      <p className="text-base font-bold font-mono text-[#103E70] tabular-nums mt-1">
                        {formatCurrency(acc.balanceCents)}
                      </p>
                    </div>
                    {canMutateFinance && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => openEditAccountModal(acc)}
                      >
                        Ajustar
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Entries Filters */}
          <div className="rounded-xl border border-[#DCE4EE] bg-white p-4 shadow-xs grid grid-cols-1 md:grid-cols-12 gap-3">
            <div className="md:col-span-6 relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
              <Input
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar descrição, categoria, fornecedor ou documento..."
                className="pl-9"
              />
            </div>
            <div className="md:col-span-3">
              <Select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
                <option value="ALL">Todos os tipos</option>
                <option value="RECEITA_REALIZADA">Receita Realizada</option>
                <option value="RECEITA_PREVISTA">A Receber Futuro</option>
                <option value="DESPESA">Despesa / A Pagar</option>
                <option value="ATRASADO">Título Atrasado</option>
              </Select>
            </div>
            <div className="md:col-span-3">
              <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="ALL">Todos os status</option>
                <option value="PENDENTE">Pendente</option>
                <option value="PAGO">Pago / Liquidado</option>
                <option value="ATRASADO">Em Atraso</option>
                <option value="CANCELADO">Cancelado</option>
              </Select>
            </div>
          </div>

          {filteredEntries.length === 0 ? (
            <EmptyState
              showBrandMark
              title="Nenhum lançamento financeiro listado"
              description="Cadastre receitas, despesas ou títulos futuros manualmente, ou importe os totais de referência de CONTAS 2025."
              actionLabel={canMutateFinance ? 'Registrar Lançamento' : undefined}
              onAction={canMutateFinance ? openNewEntryModal : undefined}
            />
          ) : (
            <div className="rounded-xl border border-[#DCE4EE] bg-white shadow-xs overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#F0F4F9] border-b border-[#DCE4EE] font-semibold text-slate-700">
                      <th className="py-3 px-4">Venc./Ref.</th>
                      <th className="py-3 px-4">Tipo / Categoria</th>
                      <th className="py-3 px-4">Descrição & Contraparte</th>
                      <th className="py-3 px-4">Forma</th>
                      <th className="py-3 px-4 text-right">Valor</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFF4FA]">
                    {filteredEntries.map((entry) => (
                      <tr key={entry.id} className="hover:bg-[#F6F8FB]">
                        <td className="py-3 px-4 font-mono whitespace-nowrap">
                          {entry.dueDateIso}
                        </td>
                        <td className="py-3 px-4">
                          <span className="font-semibold text-slate-900 block">
                            {entry.category}
                          </span>
                          <span className="text-slate-500">
                            {ENTRY_TYPE_LABELS[entry.entryType]}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          <span className="font-medium text-slate-900 block">
                            {entry.description}
                          </span>
                          <span className="text-slate-500">
                            {entry.counterpartyName || '—'}
                            {entry.referenceDoc ? ` · Doc: ${entry.referenceDoc}` : ''}
                          </span>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          {FINANCIAL_METHOD_LABELS[entry.paymentMethod] ?? entry.paymentMethod}
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums whitespace-nowrap">
                          {formatCurrency(entry.amountCents)}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap font-semibold">
                          <span
                            className={cn(
                              entry.status === 'PAGO' && 'text-emerald-700',
                              entry.status === 'ATRASADO' && 'text-[#92141A]',
                              entry.status === 'PENDENTE' && 'text-amber-800',
                              entry.status === 'CANCELADO' && 'text-slate-400'
                            )}
                          >
                            {ENTRY_STATUS_LABELS[entry.status]}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {canMutateFinance && (
                            <div className="inline-flex items-center gap-1.5">
                              {entry.status !== 'PAGO' && entry.status !== 'CANCELADO' && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => handleQuickEntryStatus(entry, 'PAGO')}
                                >
                                  Liquidar
                                </Button>
                              )}
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => openEditEntryModal(entry)}
                              >
                                Editar
                              </Button>
                            </div>
                          )}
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

      {/* TAB 3: Calculadora de Juros de Boleto (CALCULO_DE_JUROS_DE_BOLETO.pdf) */}
      {activeTab === 'boleto' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-6 rounded-xl border border-[#DCE4EE] bg-white p-5 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-900 font-display">
                  Cálculo Oficial de Multa e Mora de Boleto
                </h2>
                <p className="text-xs text-slate-500">
                  Regra reproduzida fielmente da planilha CALCULO DE JUROS DE BOLETO
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setBoletoAmountInput('236,20');
                  setBoletoDueDate('2026-08-01');
                  setBoletoCalcDate('2026-10-05');
                  setBoletoMultaPercent('2,00');
                  setBoletoMoraPercent('2,00');
                }}
              >
                Carregar Caso Referência PDF (R$ 236,20 · 65d)
              </Button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Valor Original (R$)
                </label>
                <Input
                  value={boletoAmountInput}
                  onChange={(e) => setBoletoAmountInput(e.target.value)}
                  className="font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Data de Vencimento
                </label>
                <Input
                  type="date"
                  value={boletoDueDate}
                  onChange={(e) => setBoletoDueDate(e.target.value)}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Data do Pagamento / Cálculo
                </label>
                <Input
                  type="date"
                  value={boletoCalcDate}
                  onChange={(e) => setBoletoCalcDate(e.target.value)}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Multa (%) — padrão 2,00%
                </label>
                <Input
                  value={boletoMultaPercent}
                  onChange={(e) => setBoletoMultaPercent(e.target.value)}
                  className="font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Juros de Mora (% ao mês) — padrão 2,00%
                </label>
                <Input
                  value={boletoMoraPercent}
                  onChange={(e) => setBoletoMoraPercent(e.target.value)}
                  className="font-mono"
                />
              </div>
            </div>

            <div className="rounded-lg bg-[#F6F8FB] border border-[#DCE4EE] p-3.5 text-xs text-slate-600 leading-relaxed">
              <strong>Fórmula validada:</strong> Quando há atraso (&gt; 0 dias), aplica-se{' '}
              <code>Multa = Valor Original × Multa%</code> e{' '}
              <code>Juros Mora = Valor Original × (Mora% a.m. ÷ 30) × Dias de Atraso</code>, somando
              ambos ao valor principal.
            </div>
          </div>

          <div className="lg:col-span-6 rounded-xl border border-[#DCE4EE] border-t-2 border-t-[#103E70] bg-white p-5 shadow-xs space-y-4">
            <h2 className="text-base font-semibold text-slate-900 font-display">
              Demonstrativo de Atualização para Cobrança
            </h2>

            <div className="divide-y divide-[#EFF4FA] text-sm">
              <div className="py-2.5 flex justify-between">
                <span className="text-slate-600">Dias de Atraso Apurados</span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  {boletoCalculation.diasAtraso} dia(s)
                </span>
              </div>
              <div className="py-2.5 flex justify-between">
                <span className="text-slate-600">Valor Original do Boleto</span>
                <span className="font-mono text-slate-900 tabular-nums">
                  {formatCurrency(boletoCalculation.valorOriginalCents)}
                </span>
              </div>
              <div className="py-2.5 flex justify-between">
                <span className="text-slate-600">Multa ({boletoMultaPercent}%)</span>
                <span className="font-mono text-amber-800 tabular-nums">
                  + {formatCurrency(boletoCalculation.multaCents)}
                </span>
              </div>
              <div className="py-2.5 flex justify-between">
                <span className="text-slate-600">Valor com Multa</span>
                <span className="font-mono font-medium text-slate-900 tabular-nums">
                  {formatCurrency(boletoCalculation.valorComMultaCents)}
                </span>
              </div>
              <div className="py-2.5 flex justify-between">
                <span className="text-slate-600">
                  Juros de Mora ({boletoMoraPercent}% a.m. proporcional)
                </span>
                <span className="font-mono text-amber-800 tabular-nums">
                  + {formatCurrency(boletoCalculation.moraCents)}
                </span>
              </div>
              <div className="pt-3 flex justify-between items-baseline">
                <span className="font-semibold text-slate-900">Total Atualizado a Receber</span>
                <span className="text-2xl font-bold font-mono text-[#103E70] tabular-nums">
                  {formatCurrency(boletoCalculation.totalAtualizadoCents)}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" onClick={handleCopyBoletoSummary}>
                <Copy className="w-4 h-4" />
                Copiar Demonstrativo
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() =>
                  void generateManagerialReportPdf({
                    title: 'Demonstrativo de Atualização de Boleto em Atraso',
                    periodLabel: `Vencimento ${boletoDueDate} -> Cálculo ${boletoCalcDate}`,
                    headers: ['Descrição', 'Referência', 'Valor'],
                    rows: [
                      ['Valor Original', boletoDueDate, formatCurrency(boletoCalculation.valorOriginalCents)],
                      ['Dias em Atraso', `${boletoCalculation.diasAtraso} dia(s)`, '—'],
                      ['Multa Contratual', `${boletoMultaPercent}%`, formatCurrency(boletoCalculation.multaCents)],
                      ['Valor com Multa', 'Subtotal', formatCurrency(boletoCalculation.valorComMultaCents)],
                      ['Juros de Mora', `${boletoMoraPercent}% a.m.`, formatCurrency(boletoCalculation.moraCents)],
                      ['Total Atualizado', boletoCalcDate, formatCurrency(boletoCalculation.totalAtualizadoCents)],
                    ],
                    summaryFooter: `Acréscimo total apurado: ${formatCurrency(
                      boletoCalculation.acrescimoTotalCents
                    )} · Total a receber: ${formatCurrency(boletoCalculation.totalAtualizadoCents)}`,
                  })
                }
              >
                <FileText className="w-4 h-4" />
                Gerar PDF para Cliente
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: Comissões & Serviços Técnicos (Sem Dados Pessoais) */}
      {activeTab === 'comissoes' && (
        <div className="space-y-6">
          <div className="rounded-xl border border-[#DCE4EE] bg-white shadow-xs overflow-hidden">
            <div className="px-5 py-4 border-b border-[#DCE4EE]">
              <h2 className="text-base font-semibold text-slate-900 font-display">
                Regras Comerciais de Comissão & Prestação de Serviços (Sem Dados Pessoais)
              </h2>
              <p className="text-xs text-slate-500">
                Percentuais comerciais operacionais da equipe sem exposição de CPF, telefone pessoal ou salário fixo
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#F0F4F9] border-b border-[#DCE4EE] font-semibold text-slate-700">
                    <th className="py-3 px-4">Código</th>
                    <th className="py-3 px-4">Colaborador</th>
                    <th className="py-3 px-4">Função Comercial</th>
                    <th className="py-3 px-4 text-right">Comissão Vendas</th>
                    <th className="py-3 px-4 text-right">Serviço Técnico</th>
                    <th className="py-3 px-4">Regra Aplicada</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFF4FA]">
                  {(legacyBundle?.commissionPoliciesNonPii ?? []).map((p) => (
                    <tr key={p.code} className="hover:bg-[#F6F8FB]">
                      <td className="py-3 px-4 font-mono font-medium">{p.code}</td>
                      <td className="py-3 px-4 font-semibold text-slate-900">{p.name}</td>
                      <td className="py-3 px-4 text-slate-700">{p.role}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {formatBpsPercent(p.commissionRateBps)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {p.technicalServiceRateBps > 0
                          ? formatBpsPercent(p.technicalServiceRateBps)
                          : '—'}
                      </td>
                      <td className="py-3 px-4 text-slate-600">{p.notes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-xl border border-[#DCE4EE] bg-white shadow-xs overflow-hidden">
              <div className="px-5 py-4 border-b border-[#DCE4EE]">
                <h3 className="text-sm font-semibold text-slate-900 font-display">
                  Apuração de Comissão — Pedidos Faturados no Sistema
                </h3>
              </div>
              {sellerLiveCommissions.length === 0 ? (
                <div className="p-6 text-xs text-slate-500">
                  Nenhum pedido faturado ou concluído no período ainda.
                </div>
              ) : (
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#F0F4F9] border-b border-[#DCE4EE] font-semibold text-slate-700">
                      <th className="py-2.5 px-4">Vendedor</th>
                      <th className="py-2.5 px-4 text-right">Pedidos</th>
                      <th className="py-2.5 px-4 text-right">Faturado</th>
                      <th className="py-2.5 px-4 text-right">Comissão Est.</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFF4FA]">
                    {sellerLiveCommissions.map((s) => (
                      <tr key={s.sellerName} className="hover:bg-[#F6F8FB]">
                        <td className="py-2.5 px-4 font-medium text-slate-900">{s.sellerName}</td>
                        <td className="py-2.5 px-4 text-right font-mono">{s.ordersCount}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                          {formatCurrency(s.billedCents)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-semibold text-[#103E70] tabular-nums">
                          {formatCurrency(s.estimatedCommissionCents)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="rounded-xl border border-[#DCE4EE] bg-white shadow-xs overflow-hidden">
              <div className="px-5 py-4 border-b border-[#DCE4EE]">
                <h3 className="text-sm font-semibold text-slate-900 font-display">
                  Referência Histórica de Outubro (2025.pdf)
                </h3>
              </div>
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#F0F4F9] border-b border-[#DCE4EE] font-semibold text-slate-700">
                    <th className="py-2.5 px-4">Vendedor</th>
                    <th className="py-2.5 px-4 text-right">Faturamento Outubro</th>
                    <th className="py-2.5 px-4 text-right">Comissão</th>
                    <th className="py-2.5 px-4 text-right">Descontos</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFF4FA]">
                  {(legacyBundle?.gestao2025.sellers ?? []).map((s) => (
                    <tr key={s.sellerName} className="hover:bg-[#F6F8FB]">
                      <td className="py-2.5 px-4 font-medium text-slate-900">{s.sellerName}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {formatCurrency(s.octoberCents)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono font-semibold text-[#103E70] tabular-nums">
                        {formatCurrency(s.commissionCents)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-slate-600 tabular-nums">
                        {formatCurrency(s.discountsCents)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Novo / Editar Lançamento Financeiro */}
      <Modal
        open={entryModalOpen}
        onClose={() => setEntryModalOpen(false)}
        title={editingEntry ? 'Editar Lançamento Financeiro' : 'Novo Lançamento Financeiro'}
        subtitle="Controle de contas a pagar, receber e despesas operacionais"
      >
        <form onSubmit={handleSaveEntry} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Tipo *</label>
              <Select
                value={entryType}
                onChange={(e) => setEntryType(e.target.value as FinancialEntryType)}
              >
                <option value="DESPESA">Despesa / A Pagar</option>
                <option value="RECEITA_PREVISTA">A Receber Futuro</option>
                <option value="RECEITA_REALIZADA">Receita Realizada</option>
                <option value="ATRASADO">Título Atrasado</option>
              </Select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Categoria Financeira *
              </label>
              <Select value={category} onChange={(e) => setCategory(e.target.value)}>
                {AGRO_REAL_EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
                <option value="VENDAS OUTUBRO">VENDAS / RECEBIMENTOS</option>
                <option value="CARTEIRA ATRASADA">CARTEIRA ATRASADA</option>
              </Select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Descrição *</label>
            <Input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ex: Boleto reposição peças DeLaval NF 4820"
              required
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Fornecedor / Cliente
              </label>
              <Input
                value={counterpartyName}
                onChange={(e) => setCounterpartyName(e.target.value)}
                placeholder="Nome da contraparte"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Forma de Pagamento
              </label>
              <Select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as FinancialPaymentMethod)}
              >
                {(Object.keys(FINANCIAL_METHOD_LABELS) as FinancialPaymentMethod[]).map((m) => (
                  <option key={m} value={m}>
                    {FINANCIAL_METHOD_LABELS[m]}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Valor (R$) *</label>
              <Input
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder="0,00"
                className="font-mono"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Vencimento / Ref. *
              </label>
              <Input
                type="date"
                value={dueDateIso}
                onChange={(e) => setDueDateIso(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Status *</label>
              <Select
                value={entryStatus}
                onChange={(e) => setEntryStatus(e.target.value as FinancialEntryStatus)}
              >
                <option value="PENDENTE">Pendente</option>
                <option value="PAGO">Pago / Liquidado</option>
                <option value="ATRASADO">Em Atraso</option>
                <option value="CANCELADO">Cancelado</option>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Conta Bancária Vinculada
              </label>
              <Select value={bankAccountId} onChange={(e) => setBankAccountId(e.target.value)}>
                <option value="">Sem conta vinculada</option>
                {bankAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Documento / NF / Boleto
              </label>
              <Input
                value={referenceDoc}
                onChange={(e) => setReferenceDoc(e.target.value)}
                placeholder="Ex: BOL-88412"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Observações</label>
            <Textarea
              rows={2}
              value={entryNotes}
              onChange={(e) => setEntryNotes(e.target.value)}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setEntryModalOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={savingEntry}>
              {savingEntry ? 'Salvando...' : 'Salvar Lançamento'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal: Conta Bancária */}
      <Modal
        open={accountModalOpen}
        onClose={() => setAccountModalOpen(false)}
        title={editingAccount ? 'Ajustar Conta Bancária' : 'Nova Conta Bancária'}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleSaveAccount} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Nome da Conta *</label>
            <Input
              value={accName}
              onChange={(e) => setAccName(e.target.value)}
              placeholder="Ex: Conta 1 (Principal)"
              required
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Banco</label>
              <Input value={accBankName} onChange={(e) => setAccBankName(e.target.value)} />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Identificação</label>
              <Input value={accNumber} onChange={(e) => setAccNumber(e.target.value)} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Saldo Atual (R$) *</label>
              <Input
                value={accBalanceInput}
                onChange={(e) => setAccBalanceInput(e.target.value)}
                className="font-mono"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Data Ref. *</label>
              <Input
                type="date"
                value={accRefDate}
                onChange={(e) => setAccRefDate(e.target.value)}
                required
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setAccountModalOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={savingAccount}>
              {savingAccount ? 'Salvando...' : 'Salvar Conta'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Confirmação explícita de importação do baseline financeiro */}
      <ConfirmDialog
        open={confirmBaselineOpen}
        onClose={() => setConfirmBaselineOpen(false)}
        onConfirm={handleImportBaseline}
        loading={importingBaseline}
        destructive={false}
        title="Confirmar Importação do Baseline Financeiro e Cadastral"
        description="Esta ação grava no Firestore (de forma idempotente, sem duplicar registros existentes) os dados cadastrais oficiais da ficha Agro Real (CNPJ/IE/metas), os 19 fornecedores identificados, as duas contas bancárias e os saldos consolidados de CONTAS 2025."
        confirmLabel="Confirmar Gravação"
      />
    </div>
  );
};
