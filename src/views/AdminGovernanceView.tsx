import React, { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Download,
  Edit3,
  Plus,
  Search,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  Input,
  Modal,
  Select,
} from '../components/ui/Primitives';
import { useApp } from '../context/AppContext';
import { hasPermission } from '../domain/permissions';
import {
  SettingsFormValues,
  settingsFormSchema,
  StaffFormValues,
  staffFormSchema,
} from '../domain/schemas';
import {
  AuditModule,
  ROLE_LABELS,
  StaffMember,
  UserRole,
} from '../domain/types';
import { centsToDecimalInput, formatDateTimeBR } from '../lib/utils';
import {
  exportClientsWorkbook,
  exportMovementsWorkbook,
  exportOrdersWorkbook,
  exportProductsWorkbook,
  exportRowsToExcel,
} from '../services/exportService';
import {
  purgeDemoEnvironment,
  seedDemoEnvironment,
} from '../services/demoSeedService';
import {
  saveOperationalSettingsRecord,
  saveStaffMemberRecord,
} from '../services/firestoreService';

interface AdminGovernanceViewProps {
  mode: 'users' | 'audit' | 'settings';
}

export const AdminGovernanceView: React.FC<AdminGovernanceViewProps> = ({ mode }) => {
  const {
    session,
    setSimulatedIdentity,
    staffDirectory,
    auditLogs,
    settings,
    products,
    visibleClients,
    visibleOrders,
    stockMovements,
  } = useApp();

  const [staffModalOpen, setStaffModalOpen] = useState(false);
  const [editingStaff, setEditingStaff] = useState(null as StaffMember | null);
  const [saving, setSaving] = useState(false);
  const [maintenanceLoading, setMaintenanceLoading] = useState(false);
  const [confirmPurgeOpen, setConfirmPurgeOpen] = useState(false);

  const [auditSearch, setAuditSearch] = useState('');
  const [auditModuleFilter, setAuditModuleFilter] = useState<string>('ALL');

  const staffForm = useForm<StaffFormValues>({
    resolver: zodResolver(staffFormSchema) as never,
    defaultValues: {
      staffCode: 'VEND-01',
      name: '',
      email: '',
      phone: '',
      role: UserRole.VENDEDOR,
      region: 'Juiz de Fora e Zona da Mata',
      maxDiscountPercent: 8,
      active: true,
    },
  });

  const settingsForm = useForm<SettingsFormValues>({
    resolver: zodResolver(settingsFormSchema) as never,
    defaultValues: {
      companyName: settings.companyName,
      legalName: settings.legalName ?? '',
      cnpj: settings.cnpj ?? '',
      stateRegistration: settings.stateRegistration ?? '',
      email: settings.email ?? '',
      cep: settings.cep ?? '',
      tradeRepresentationNotes: settings.tradeRepresentationNotes,
      phone: settings.phone,
      address: settings.address,
      allowNegativeStock: settings.allowNegativeStock,
      enableMultiWarehouse: settings.enableMultiWarehouse,
      requireFiscalDocForBilling: settings.requireFiscalDocForBilling,
      defaultMaxSellerDiscountPercent: Number(
        (settings.defaultMaxSellerDiscountBps / 100).toFixed(1)
      ),
      defaultPaymentTermsText: settings.defaultPaymentTerms.join('; '),
      annualSalesGoalInput: centsToDecimalInput(settings.annualSalesGoalCents ?? 0),
      monthlySalesGoalInput: centsToDecimalInput(settings.monthlySalesGoalCents ?? 0),
      quarterlySalesGoalInput: centsToDecimalInput(settings.quarterlySalesGoalCents ?? 0),
    },
  });

  useEffect(() => {
    settingsForm.reset({
      companyName: settings.companyName,
      legalName: settings.legalName ?? '',
      cnpj: settings.cnpj ?? '',
      stateRegistration: settings.stateRegistration ?? '',
      email: settings.email ?? '',
      cep: settings.cep ?? '',
      tradeRepresentationNotes: settings.tradeRepresentationNotes,
      phone: settings.phone,
      address: settings.address,
      allowNegativeStock: settings.allowNegativeStock,
      enableMultiWarehouse: settings.enableMultiWarehouse,
      requireFiscalDocForBilling: settings.requireFiscalDocForBilling,
      defaultMaxSellerDiscountPercent: Number(
        (settings.defaultMaxSellerDiscountBps / 100).toFixed(1)
      ),
      defaultPaymentTermsText: settings.defaultPaymentTerms.join('; '),
      annualSalesGoalInput: centsToDecimalInput(settings.annualSalesGoalCents ?? 0),
      monthlySalesGoalInput: centsToDecimalInput(settings.monthlySalesGoalCents ?? 0),
      quarterlySalesGoalInput: centsToDecimalInput(settings.quarterlySalesGoalCents ?? 0),
    });
  }, [settings, settingsForm]);

  const filteredLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditLogs.filter((log) => {
      if (auditModuleFilter !== 'ALL' && log.module !== auditModuleFilter) return false;
      if (!q) return true;
      return (
        log.summary.toLowerCase().includes(q) ||
        log.action.toLowerCase().includes(q) ||
        log.actorName.toLowerCase().includes(q) ||
        log.actorEmail.toLowerCase().includes(q) ||
        log.changeDetails.toLowerCase().includes(q)
      );
    });
  }, [auditLogs, auditSearch, auditModuleFilter]);

  if (!session) return null;

  if (!hasPermission(session.activeRole, 'MANAGE_USERS')) {
    return (
      <EmptyState
        showBrandMark
        title="Módulo exclusivo do Administrador"
        description="A governança de usuários, auditoria de segurança e parâmetros operacionais requer perfil de Administrador."
      />
    );
  }

  // =========================================================================
  // 1. Users, 4 Sellers & Permissions Management (Section 4)
  // =========================================================================
  if (mode === 'users') {
    const activeSellersCount = staffDirectory.filter(
      (s) => s.active && s.role === UserRole.VENDEDOR
    ).length;

    const openNewStaffModal = () => {
      setEditingStaff(null);
      const nextSellerIdx =
        staffDirectory.filter((s) => s.role === UserRole.VENDEDOR).length + 1;
      staffForm.reset({
        staffCode: `VEND-0${nextSellerIdx}`,
        name: '',
        email: '',
        phone: '',
        role: UserRole.VENDEDOR,
        region: 'Juiz de Fora e Região — MG',
        maxDiscountPercent: Number((settings.defaultMaxSellerDiscountBps / 100).toFixed(1)),
        active: true,
        whatsappPhoneE164: '',
        whatsappEnabled: false,
      });
      setStaffModalOpen(true);
    };

    const openEditStaffModal = (member: StaffMember) => {
      setEditingStaff(member);
      staffForm.reset({
        staffCode: member.staffCode,
        name: member.name,
        email: member.email,
        phone: member.phone,
        role: member.role,
        region: member.region,
        maxDiscountPercent: Number((member.maxDiscountBps / 100).toFixed(1)),
        active: member.active,
        whatsappPhoneE164: member.whatsappPhoneE164 ?? '',
        whatsappEnabled: Boolean(member.whatsappEnabled),
      });
      setStaffModalOpen(true);
    };

    const onSubmitStaff = async (values: StaffFormValues) => {
      setSaving(true);
      try {
        await saveStaffMemberRecord({
          session,
          rawValues: values,
          existingStaff: editingStaff,
          staffDirectory,
        });
        toast.success(
          editingStaff
            ? 'Permissões e cadastro do colaborador atualizados.'
            : 'Colaborador cadastrado e liberado para seleção de operador ativo.'
        );
        setStaffModalOpen(false);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Erro ao salvar colaborador.');
      } finally {
        setSaving(false);
      }
    };

    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-slate-500">
              Controle de Acesso Baseado em Funções (RBAC) · {activeSellersCount} vendedor(es) ativo(s)
            </p>
            <h1 className="text-2xl font-bold text-slate-900 font-display mt-1">
              Usuários, Vendedores & Permissões
            </h1>
          </div>

          <Button type="button" onClick={openNewStaffModal}>
            <Plus className="w-4 h-4" />
            Cadastrar Vendedor / Operador
          </Button>
        </div>

        {/* Role Capability Matrix Summary */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
          <div className="rounded-xl border border-[#DCE4EE] border-t-2 border-t-[#103E70] bg-white p-4 shadow-xs space-y-1">
            <p className="font-semibold text-[#103E70]">Administrador</p>
            <p className="text-slate-600">
              Gestão completa de cadastros, custos de aquisição restritos, equipe, estoque, aprovação e auditoria.
            </p>
          </div>
          <div className="rounded-xl border border-[#DCE4EE] border-t-2 border-t-[#103E70] bg-white p-4 shadow-xs space-y-1">
            <p className="font-semibold text-[#103E70]">Vendedor (Equipe Comercial)</p>
            <p className="text-slate-600">
              Consulta ao catálogo sem custos, carteira própria de clientes, emissão móvel de pedidos e acompanhamento.
            </p>
          </div>
          <div className="rounded-xl border border-[#DCE4EE] border-t-2 border-t-[#103E70] bg-white p-4 shadow-xs space-y-1">
            <p className="font-semibold text-[#103E70]">Estoquista</p>
            <p className="text-slate-600">
              Implantação de saldo inicial, entradas, saídas autorizadas, transferências, inventários e alertas.
            </p>
          </div>
          <div className="rounded-xl border border-[#DCE4EE] border-t-2 border-t-[#103E70] bg-white p-4 shadow-xs space-y-1">
            <p className="font-semibold text-[#103E70]">Faturamento</p>
            <p className="text-slate-600">
              Conferência comercial da fila, registro de NF-e ou protocolo da representada, baixa e devolução.
            </p>
          </div>
        </div>

        {staffDirectory.length === 0 ? (
          <EmptyState
            showBrandMark
            title="Nenhum vendedor ou operador cadastrado ainda"
            description="Cadastre os quatro vendedores da Agro Real, o estoquista e o responsável pelo faturamento sem alterar código."
            actionLabel="Cadastrar Primeiro Vendedor"
            onAction={openNewStaffModal}
          />
        ) : (
          <div className="rounded-xl border border-[#DCE4EE] bg-white shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#DCE4EE] bg-[#F0F4F9] text-xs font-semibold text-slate-700">
                    <th className="py-3 px-4">Código</th>
                    <th className="py-3 px-4">Nome / E-mail Corporativo</th>
                    <th className="py-3 px-4">Perfil (RBAC)</th>
                    <th className="py-3 px-4">Região / Alçada Desconto</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFF4FA] text-sm">
                  {staffDirectory.map((member) => (
                    <tr key={member.id} className="hover:bg-[#F6F8FB]">
                      <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                        {member.staffCode}
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-900">{member.name}</p>
                        <p className="text-xs font-mono text-slate-500">{member.email}</p>
                      </td>
                      <td className="py-3 px-4 text-xs font-semibold text-[#103E70]">
                        <span className="inline-flex items-center gap-1.5">
                          <UserCheck className="w-3.5 h-3.5" />
                          {ROLE_LABELS[member.role]}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">
                        <p>{member.region || 'Geral'}</p>
                        {member.role === UserRole.VENDEDOR && (
                          <p className="font-mono text-slate-500">
                            Alçada máx: {(member.maxDiscountBps / 100).toFixed(1)}%
                          </p>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs font-medium">
                        {member.active ? (
                          <span className="text-emerald-700">Ativo</span>
                        ) : (
                          <span className="text-[#92141A]">Bloqueado</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => openEditStaffModal(member)}
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          Editar
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <Modal
          open={staffModalOpen}
          onClose={() => setStaffModalOpen(false)}
          title={
            editingStaff
              ? 'Editar Colaborador e Permissões'
              : 'Novo Vendedor / Operador'
          }
          subtitle="Cadastre o colaborador para vincular carteira comercial, permissões e alçada de desconto"
          maxWidthClass="max-w-xl"
        >
          <form onSubmit={staffForm.handleSubmit(onSubmitStaff)} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Código Funcional *
                </label>
                <Input {...staffForm.register('staffCode')} placeholder="VEND-01" />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Perfil de Acesso *
                </label>
                <Select {...staffForm.register('role')}>
                  <option value={UserRole.VENDEDOR}>Vendedor Comercial</option>
                  <option value={UserRole.ESTOQUISTA}>Estoquista</option>
                  <option value={UserRole.FATURAMENTO}>Analista de Faturamento</option>
                  <option value={UserRole.ADMINISTRADOR}>Administrador</option>
                </Select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Nome Completo *
              </label>
              <Input {...staffForm.register('name')} placeholder="Ex: Marcos Vinícius Ferreira" />
              {staffForm.formState.errors.name && (
                <p className="text-xs text-red-600 mt-1">
                  {staffForm.formState.errors.name.message}
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  E-mail Corporativo / Contato *
                </label>
                <Input
                  type="email"
                  {...staffForm.register('email')}
                  placeholder="vendedor@agroreal.com.br"
                />
                {staffForm.formState.errors.email && (
                  <p className="text-xs text-red-600 mt-1">
                    {staffForm.formState.errors.email.message}
                  </p>
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Telefone / WhatsApp
                </label>
                <Input {...staffForm.register('phone')} placeholder="(32) 99900-0000" />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  WhatsApp (E.164) *
                </label>
                <Input
                  {...staffForm.register('whatsappPhoneE164')}
                  placeholder="+55 32 99900-0000"
                />
                <p className="text-[10px] text-slate-500 mt-1">
                  Número internacional com código do país, ex: +5532999000000. Somente números cadastrados podem enviar solicitações de estoque.
                </p>
                {staffForm.formState.errors.whatsappPhoneE164 && (
                  <p className="text-xs text-red-600 mt-1">
                    {staffForm.formState.errors.whatsappPhoneE164.message}
                  </p>
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Habilitar WhatsApp
                </label>
                <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    {...staffForm.register('whatsappEnabled')}
                    className="rounded border-slate-300 text-[#103E70] focus:ring-[#103E70]"
                  />
                  Permitir solicitações de estoque por WhatsApp
                </label>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Rota / Região de Atuação
                </label>
                <Input
                  {...staffForm.register('region')}
                  placeholder="Juiz de Fora / Sul de Minas"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Alçada Máx. Desconto (%)
                </label>
                <Input
                  type="number"
                  min={0}
                  max={50}
                  step="0.5"
                  {...staffForm.register('maxDiscountPercent')}
                />
              </div>
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-[#DCE4EE]">
              <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  {...staffForm.register('active')}
                  className="rounded border-slate-300 text-[#103E70] focus:ring-[#103E70]"
                />
                Acesso ativo ao sistema
              </label>

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setStaffModalOpen(false)}
                >
                  Cancelar
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving ? 'Salvando...' : 'Salvar Colaborador'}
                </Button>
              </div>
            </div>
          </form>
        </Modal>
      </div>
    );
  }

  // =========================================================================
  // 2. Immutable Security Audit Trail (Section 12)
  // =========================================================================
  if (mode === 'audit') {
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-slate-500">
              Trilha Imutável de Operações Críticas (Protegida contra Edição e Exclusão)
            </p>
            <h1 className="text-2xl font-bold text-slate-900 font-display mt-1">
              Auditoria de Segurança & Conformidade
            </h1>
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={filteredLogs.length === 0}
            onClick={() =>
              exportRowsToExcel(
                'Auditoria',
                'trilha_auditoria_agro_real',
                filteredLogs.map((l) => ({
                  Data_Hora: formatDateTimeBR(l.createdAt),
                  Modulo: l.module,
                  Acao: l.action,
                  Operador: l.actorName,
                  Email: l.actorEmail,
                  Perfil: l.actorRole,
                  Resumo: l.summary,
                  Detalhes: l.changeDetails,
                }))
              )
            }
          >
            <Download className="w-4 h-4" />
            Exportar Auditoria (.xlsx)
          </Button>
        </div>

        <div className="rounded-xl border border-[#DCE4EE] bg-white p-4 shadow-xs grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-8 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <Input
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              placeholder="Pesquisar por operador, produto, pedido, preço ou justificativa..."
              className="pl-10"
            />
          </div>
          <div className="md:col-span-4">
            <Select
              value={auditModuleFilter}
              onChange={(e) => setAuditModuleFilter(e.target.value)}
            >
              <option value="ALL">Todos os Módulos</option>
              {Object.values(AuditModule).map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </Select>
          </div>
        </div>

        {filteredLogs.length === 0 ? (
          <EmptyState
            showBrandMark
            title="Nenhum evento de auditoria localizado"
            description="Todas as criações, alterações de preço, movimentações de estoque, pedidos e faturamentos são gravados aqui."
          />
        ) : (
          <div className="rounded-xl border border-[#DCE4EE] bg-white shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#DCE4EE] bg-[#F0F4F9] font-semibold text-slate-700">
                    <th className="py-3 px-4">Data / Hora</th>
                    <th className="py-3 px-4">Módulo / Ação</th>
                    <th className="py-3 px-4">Operador</th>
                    <th className="py-3 px-4">Descrição e Detalhes da Operação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFF4FA]">
                  {filteredLogs.slice(0, 120).map((log) => (
                    <tr key={log.id} className="hover:bg-[#F6F8FB]">
                      <td className="py-3 px-4 font-mono text-slate-600 whitespace-nowrap">
                        {formatDateTimeBR(log.createdAt)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <p className="font-semibold text-slate-900">{log.module}</p>
                        <p className="font-mono text-slate-500">{log.action}</p>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <p className="font-medium text-slate-900">{log.actorName}</p>
                        <p className="text-slate-500">
                          {log.actorRole} · {log.actorEmail}
                        </p>
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-900">{log.summary}</p>
                        <p className="text-slate-500 mt-0.5">{log.changeDetails}</p>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // 3. Operational Settings, Backup & Real Deployment Guide (Sections 13 & 16)
  // =========================================================================
  const onSubmitSettings = async (values: SettingsFormValues) => {
    setSaving(true);
    try {
      await saveOperationalSettingsRecord({
        session,
        rawValues: values,
        staffDirectory,
      });
      toast.success('Parâmetros operacionais atualizados com sucesso.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao atualizar parâmetros.');
    } finally {
      setSaving(false);
    }
  };

  const hasDemoRecords =
    products.some((p) => p.isDemo) ||
    visibleOrders.some((o) => o.isDemo) ||
    staffDirectory.some((s) => s.isDemo);

  const handleFullBackupExport = async () => {
    await exportProductsWorkbook(products, 'xlsx');
    await exportClientsWorkbook(visibleClients);
    await exportOrdersWorkbook(visibleOrders, 'xlsx');
    await exportMovementsWorkbook(stockMovements, 'xlsx');
    toast.success('Pacote de planilhas de contingência e backup exportado.');
  };

  const handleLoadBaseData = async () => {
    setMaintenanceLoading(true);
    try {
      const summary = await seedDemoEnvironment(session);
      if (summary.totalInserted === 0) {
        toast.success('Todos os cadastros base já estão íntegros e sincronizados no banco.');
      } else {
        toast.success(
          `Base operacional sincronizada (${summary.totalInserted} registro(s) restaurado(s)).`
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao sincronizar cadastros base.');
    } finally {
      setMaintenanceLoading(false);
    }
  };

  const handlePurgeTrainingData = async () => {
    setMaintenanceLoading(true);
    try {
      const removed = await purgeDemoEnvironment();
      setSimulatedIdentity(null);
      setConfirmPurgeOpen(false);
      toast.success(`Registros de teste removidos (${removed} documento(s)).`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao limpar dados de teste.');
    } finally {
      setMaintenanceLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium text-slate-500">
          Regras Operacionais, Contingência e Roteiro de Implantação Real
        </p>
        <h1 className="text-2xl font-bold text-slate-900 font-display mt-1">
          Parâmetros & Implantação Agro Real
        </h1>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={settingsForm.handleSubmit(onSubmitSettings)}
          className="lg:col-span-7 rounded-xl border border-[#DCE4EE] bg-white p-5 shadow-xs space-y-4"
        >
          <h2 className="text-base font-semibold text-slate-900 font-display">
            Parâmetros Corporativos e Regras de Controle
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Nome Fantasia / Empresa
              </label>
              <Input {...settingsForm.register('companyName')} />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Razão Social (Ficha Cadastral)
              </label>
              <Input {...settingsForm.register('legalName')} />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">CNPJ</label>
              <Input {...settingsForm.register('cnpj')} className="font-mono" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Inscrição Estadual
              </label>
              <Input {...settingsForm.register('stateRegistration')} className="font-mono" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Telefone Comercial
              </label>
              <Input {...settingsForm.register('phone')} />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                E-mail Corporativo
              </label>
              <Input {...settingsForm.register('email')} />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">CEP</label>
              <Input {...settingsForm.register('cep')} className="font-mono" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Meta Anual de Faturamento (R$)
              </label>
              <Input {...settingsForm.register('annualSalesGoalInput')} className="font-mono" />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Meta Mensal (R$)
              </label>
              <Input {...settingsForm.register('monthlySalesGoalInput')} className="font-mono" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Meta Trimestral (R$)
              </label>
              <Input {...settingsForm.register('quarterlySalesGoalInput')} className="font-mono" />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Atuação Comercial / Representações
            </label>
            <Input {...settingsForm.register('tradeRepresentationNotes')} />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Endereço Operacional
            </label>
            <Input {...settingsForm.register('address')} />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Alçada Padrão de Desconto Vendedor (%)
              </label>
              <Input
                type="number"
                step="0.5"
                min={0}
                max={50}
                {...settingsForm.register('defaultMaxSellerDiscountPercent')}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Condições de Pagamento Padrão (separe por ;)
              </label>
              <Input {...settingsForm.register('defaultPaymentTermsText')} />
            </div>
          </div>

          <div className="space-y-2.5 p-4 rounded-lg bg-[#F6F8FB] border border-[#DCE4EE] text-sm">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                {...settingsForm.register('requireFiscalDocForBilling')}
                className="mt-1 rounded border-slate-300 text-[#103E70] focus:ring-[#103E70]"
              />
              <span>
                <strong className="text-slate-900 block text-xs">
                  Exigir nº de documento fiscal ou protocolo de encaminhamento no faturamento
                </strong>
                <span className="text-xs text-slate-500">
                  Impede concluir pedidos sem NF-e (Agro Real) ou protocolo da representada (ex: CRV Lagoa).
                </span>
              </span>
            </label>

            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                {...settingsForm.register('enableMultiWarehouse')}
                className="mt-1 rounded border-slate-300 text-[#103E70] focus:ring-[#103E70]"
              />
              <span>
                <strong className="text-slate-900 block text-xs">
                  Habilitar múltiplos depósitos / unidades de armazenamento
                </strong>
                <span className="text-xs text-slate-500">
                  Permite transferências entre o Depósito Matriz BR-040 e unidades auxiliares.
                </span>
              </span>
            </label>

            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                {...settingsForm.register('allowNegativeStock')}
                className="mt-1 rounded border-slate-300 text-[#103E70] focus:ring-[#103E70]"
              />
              <span>
                <strong className="text-slate-900 block text-xs">
                  Permitir venda sem saldo físico imediato em Estoque Próprio (Desativado por padrão)
                </strong>
                <span className="text-xs text-slate-500">
                  Recomendado manter desmarcado para bloquear qualquer venda acima do disponível.
                </span>
              </span>
            </label>
          </div>

          <div className="flex justify-end pt-2">
            <Button type="submit" disabled={saving}>
              {saving ? 'Salvando...' : 'Salvar Parâmetros'}
            </Button>
          </div>
        </form>

        {/* Deployment Checklist & Contingency Backup */}
        <div className="lg:col-span-5 space-y-4">
          <div className="rounded-xl border border-[#DCE4EE] bg-white p-5 shadow-xs space-y-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-[#103E70]" />
              <h2 className="text-base font-semibold text-slate-900 font-display">
                Backup & Exportação de Contingência
              </h2>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Além da replicação automática em nuvem do banco Firestore e das rotinas gerenciadas
              via Google Cloud (`gcloud firestore export`), você pode extrair a qualquer instante
              cópias completas em Excel de produtos, saldos, clientes, pedidos e movimentações.
            </p>
            <Button type="button" variant="outline" onClick={handleFullBackupExport}>
              <Download className="w-4 h-4" />
              Exportar Cópias de Contingência (.xlsx)
            </Button>
          </div>

          <div className="rounded-xl border border-[#DCE4EE] bg-white p-5 shadow-xs space-y-3 text-xs text-slate-600">
            <h2 className="text-base font-semibold text-slate-900 font-display">
              Roteiro Operacional em Produção (BR-040 KM 794)
            </h2>
            <ol className="list-decimal pl-4 space-y-2 leading-relaxed">
              <li>
                Acesse <strong>Usuários & Vendedores</strong> para gerenciar a equipe comercial,
                estoquista e faturamento liberados na seleção rápida de operador ativo.
              </li>
              <li>
                Mantenha atualizados os fornecedores e representadas (DeLaval, CRV Lagoa e parceiros)
                e a base oficial de <strong>Produtos</strong> e <strong>Clientes</strong>.
              </li>
              <li>
                Registre entradas de nota, saídas autorizadas, transferências e inventários em{' '}
                <strong>Controle de Estoque</strong> para manter o saldo disponível auditável.
              </li>
              <li>
                Acompanhe os pedidos dos vendedores, conferência fiscal e baixas de estoque próprio
                pela <strong>Fila de Faturamento</strong> e extraia relatórios gerenciais em Excel/PDF.
              </li>
            </ol>
          </div>

          <div className="rounded-xl border border-[#DCE4EE] bg-white p-5 shadow-xs space-y-3 text-xs text-slate-600">
            <h2 className="text-sm font-semibold text-slate-900 font-display">
              Integridade da Base Operacional (Cloud Firestore)
            </h2>
            <p className="font-mono text-slate-700 tabular-nums">
              {staffDirectory.length} operadores · {products.length} produtos ·{' '}
              {visibleClients.length} clientes · {visibleOrders.length} pedidos
            </p>
            <p className="leading-relaxed">
              {hasDemoRecords
                ? 'Foram identificados registros marcados como teste na base. Você pode removê-los preservando todos os registros operacionais.'
                : 'Base ativa em modo de produção direto (sem exigência de login). A verificação abaixo é idempotente e apenas restaura cadastros iniciais ausentes, sem sobrescrever nem duplicar dados.'}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={maintenanceLoading}
                onClick={handleLoadBaseData}
              >
                {maintenanceLoading ? 'Sincronizando...' : 'Verificar Cadastros Base'}
              </Button>
              {hasDemoRecords && (
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  disabled={maintenanceLoading}
                  onClick={() => setConfirmPurgeOpen(true)}
                >
                  {maintenanceLoading ? 'Limpando...' : 'Remover Registros de Teste'}
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmPurgeOpen}
        onClose={() => setConfirmPurgeOpen(false)}
        onConfirm={handlePurgeTrainingData}
        loading={maintenanceLoading}
        title="Remover Registros de Treinamento"
        description="Esta ação remove exclusivamente os registros fictícios de treinamento, preservando integralmente todos os produtos, clientes, estoques e pedidos reais da Agro Real."
        confirmLabel="Confirmar Limpeza"
      />
    </div>
  );
};
