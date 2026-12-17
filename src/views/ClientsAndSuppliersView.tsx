import React, { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Download,
  Edit3,
  History,
  Phone,
  Plus,
  Search,
  Truck,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  Button,
  EmptyState,
  Input,
  Modal,
  OrderStatusIndicator,
  Select,
  Textarea,
} from '../components/ui/Primitives';
import { useApp } from '../context/AppContext';
import { hasPermission } from '../domain/permissions';
import {
  ClientFormValues,
  clientFormSchema,
  SupplierFormValues,
  supplierFormSchema,
} from '../domain/schemas';
import {
  Client,
  OrderStatus,
  Supplier,
  UserRole,
} from '../domain/types';
import {
  centsToDecimalInput,
  formatCurrency,
  formatDateTimeBR,
} from '../lib/utils';
import { exportClientsWorkbook } from '../services/exportService';
import {
  reassignClientsSeller,
  saveClientRecord,
  saveSupplierRecord,
} from '../services/firestoreService';

const RELATIONSHIP_LABELS: Record<Supplier['relationshipType'], string> = {
  REVENDEDOR_AUTORIZADO: 'Revendedor Autorizado (ex: DeLaval)',
  REPRESENTACAO_COMERCIAL: 'Representação Comercial (ex: CRV Lagoa)',
  FORNECEDOR_PADRAO: 'Fornecedor de Estoque Próprio',
  FATURAMENTO_DIRETO: 'Parceiro de Faturamento Direto / Terceiro',
};

interface ClientsAndSuppliersViewProps {
  mode: 'clients' | 'suppliers';
  onStartOrderForClient?: (clientId: string) => void;
}

export const ClientsAndSuppliersView: React.FC<ClientsAndSuppliersViewProps> = ({
  mode,
  onStartOrderForClient,
}) => {
  const {
    session,
    visibleClients,
    visibleOrders,
    suppliers,
    staffDirectory,
    settings,
  } = useApp();

  const [search, setSearch] = useState('');
  const [sellerFilter, setSellerFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'ALL'>('ACTIVE');

  const [clientModalOpen, setClientModalOpen] = useState(false);
  const [editingClient, setEditingClient] = useState<Client | null>(null);
  const [historyClient, setHistoryClient] = useState<Client | null>(null);
  const [reassignOpen, setReassignOpen] = useState(false);
  const [reassignFrom, setReassignFrom] = useState('');
  const [reassignTo, setReassignTo] = useState('');
  const [reassigning, setReassigning] = useState(false);

  const [supplierModalOpen, setSupplierModalOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);

  const [saving, setSaving] = useState(false);

  const sellersList = useMemo(
    () =>
      staffDirectory.filter(
        (s) => s.active && (s.role === UserRole.VENDEDOR || s.role === UserRole.ADMINISTRADOR)
      ),
    [staffDirectory]
  );

  // Vendedores efetivamente presentes na carteira (inclui "sem vendedor"),
  // usados na correção em lote de atribuição.
  const currentSellerOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const client of visibleClients) {
      const email = (client.sellerEmail ?? '').trim().toLowerCase();
      if (!map.has(email)) {
        map.set(email, client.sellerName || (email ? email : 'Sem vendedor'));
      }
    }
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'));
  }, [visibleClients]);

  const reassignTargetCount = useMemo(
    () =>
      visibleClients.filter(
        (c) =>
          (c.sellerEmail ?? '').trim().toLowerCase() ===
          reassignFrom.trim().toLowerCase()
      ).length,
    [visibleClients, reassignFrom]
  );

  // =========================================================================
  // Client Form
  // =========================================================================
  const clientForm = useForm<ClientFormValues>({
    resolver: zodResolver(clientFormSchema) as never,
    defaultValues: {
      code: '',
      name: '',
      tradeName: '',
      documentType: 'CNPJ',
      documentNumber: '',
      stateRegistration: '',
      contactName: '',
      phone: '',
      whatsapp: '',
      email: '',
      address: '',
      city: 'Juiz de Fora',
      state: 'MG',
      commercialInfo: '',
      allowedPaymentTermsText: settings.defaultPaymentTerms.join('; '),
      creditLimitInput: '0,00',
      notes: '',
      sellerStaffId: session?.activeStaffId ?? '',
      active: true,
    },
  });

  // =========================================================================
  // Supplier Form
  // =========================================================================
  const supplierForm = useForm<SupplierFormValues>({
    resolver: zodResolver(supplierFormSchema) as never,
    defaultValues: {
      code: '',
      name: '',
      tradeName: '',
      cnpj: '',
      relationshipType: 'FORNECEDOR_PADRAO',
      contactName: '',
      phone: '',
      email: '',
      city: '',
      state: 'MG',
      notes: '',
      active: true,
    },
  });

  const filteredClients = useMemo(() => {
    const q = search.trim().toLowerCase();
    return visibleClients.filter((c) => {
      if (statusFilter === 'ACTIVE' && !c.active) return false;
      if (sellerFilter !== 'ALL' && c.sellerStaffId !== sellerFilter) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.tradeName.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q) ||
        c.documentNumber.toLowerCase().includes(q) ||
        c.city.toLowerCase().includes(q) ||
        c.sellerName.toLowerCase().includes(q)
      );
    });
  }, [visibleClients, search, sellerFilter, statusFilter]);

  const filteredSuppliers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return suppliers.filter((s) => {
      if (statusFilter === 'ACTIVE' && !s.active) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.tradeName.toLowerCase().includes(q) ||
        s.code.toLowerCase().includes(q) ||
        s.cnpj.toLowerCase().includes(q)
      );
    });
  }, [suppliers, search, statusFilter]);

  const clientOrdersHistory = useMemo(() => {
    if (!historyClient) return [];
    return visibleOrders.filter((o) => o.clientId === historyClient.id);
  }, [historyClient, visibleOrders]);

  if (!session) return null;

  const isAdmin = session.activeRole === UserRole.ADMINISTRADOR;
  const canCreateClient = hasPermission(session.activeRole, 'CREATE_CLIENT');
  const canManageSuppliers = hasPermission(session.activeRole, 'MANAGE_SUPPLIERS');

  const openNewClientModal = () => {
    setEditingClient(null);
    const defaultSellerId =
      session.activeRole === UserRole.VENDEDOR
        ? session.activeStaffId
        : sellersList[0]?.id ?? session.activeStaffId;
    clientForm.reset({
      code: `CLI-${String(visibleClients.length + 101)}`,
      name: '',
      tradeName: '',
      documentType: 'CNPJ',
      documentNumber: '',
      stateRegistration: '',
      contactName: '',
      phone: '',
      whatsapp: '',
      email: '',
      address: '',
      city: 'Juiz de Fora',
      state: 'MG',
      commercialInfo: '',
      allowedPaymentTermsText: settings.defaultPaymentTerms.join('; '),
      creditLimitInput: '25000,00',
      notes: '',
      sellerStaffId: defaultSellerId,
      active: true,
    });
    setClientModalOpen(true);
  };

  const openEditClientModal = (client: Client) => {
    setEditingClient(client);
    clientForm.reset({
      code: client.code,
      name: client.name,
      tradeName: client.tradeName,
      documentType: client.documentType,
      documentNumber: client.documentNumber,
      stateRegistration: client.stateRegistration,
      contactName: client.contactName,
      phone: client.phone,
      whatsapp: client.whatsapp,
      email: client.email,
      address: client.address,
      city: client.city,
      state: client.state,
      commercialInfo: client.commercialInfo,
      allowedPaymentTermsText: client.allowedPaymentTerms.join('; '),
      creditLimitInput: centsToDecimalInput(client.creditLimitCents),
      notes: client.notes,
      sellerStaffId: client.sellerStaffId,
      active: client.active,
    });
    setClientModalOpen(true);
  };

  const onSubmitClient = async (values: ClientFormValues) => {
    setSaving(true);
    try {
      await saveClientRecord({
        session,
        rawValues: values,
        existingClient: editingClient,
        staffDirectory,
      });
      toast.success(
        editingClient ? 'Cadastro do cliente atualizado.' : 'Cliente cadastrado com sucesso.'
      );
      setClientModalOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao salvar cliente.');
    } finally {
      setSaving(false);
    }
  };

  const openReassignModal = () => {
    setReassignFrom((session.activeEmail ?? '').toLowerCase());
    setReassignTo('');
    setReassignOpen(true);
  };

  const handleReassignSeller = async () => {
    if (!session) return;
    setReassigning(true);
    try {
      const target = staffDirectory.find((s) => s.id === reassignTo);
      const count = await reassignClientsSeller({
        session,
        clients: visibleClients,
        fromSellerEmail: reassignFrom,
        toSeller: target
          ? { staffId: target.id, name: target.name, email: target.email }
          : null,
      });
      toast.success(
        count > 0
          ? `Vendedor reatribuído em ${count} cliente(s).`
          : 'Nenhum cliente encontrado para o vendedor selecionado.'
      );
      setReassignOpen(false);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Erro ao reatribuir vendedor dos clientes.'
      );
    } finally {
      setReassigning(false);
    }
  };

  const openNewSupplierModal = () => {
    setEditingSupplier(null);
    supplierForm.reset({
      code: `FOR-${String(suppliers.length + 10)}`,
      name: '',
      tradeName: '',
      cnpj: '',
      relationshipType: 'FORNECEDOR_PADRAO',
      contactName: '',
      phone: '',
      email: '',
      city: 'Juiz de Fora',
      state: 'MG',
      notes: '',
      active: true,
    });
    setSupplierModalOpen(true);
  };

  const openEditSupplierModal = (sup: Supplier) => {
    setEditingSupplier(sup);
    supplierForm.reset({
      code: sup.code,
      name: sup.name,
      tradeName: sup.tradeName,
      cnpj: sup.cnpj,
      relationshipType: sup.relationshipType,
      contactName: sup.contactName,
      phone: sup.phone,
      email: sup.email,
      city: sup.city,
      state: sup.state,
      notes: sup.notes,
      active: sup.active,
    });
    setSupplierModalOpen(true);
  };

  const onSubmitSupplier = async (values: SupplierFormValues) => {
    setSaving(true);
    try {
      await saveSupplierRecord({
        session,
        rawValues: values,
        existingId: editingSupplier?.id,
        staffDirectory,
      });
      toast.success(
        editingSupplier
          ? 'Fornecedor/Representada atualizado.'
          : 'Fornecedor/Representada cadastrado.'
      );
      setSupplierModalOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao salvar fornecedor.');
    } finally {
      setSaving(false);
    }
  };

  // =========================================================================
  // Render Suppliers Mode
  // =========================================================================
  if (mode === 'suppliers') {
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-slate-500">
              Parceiros Comerciais, Fabricantes & Representadas
            </p>
            <h1 className="text-2xl font-bold text-slate-900 font-display mt-1">
              Fornecedores & Representações
            </h1>
          </div>

          {canManageSuppliers && (
            <Button type="button" onClick={openNewSupplierModal}>
              <Plus className="w-4 h-4" />
              Novo Fornecedor / Representada
            </Button>
          )}
        </div>

        <div className="rounded-xl border border-[#DCE4EE] bg-white p-4 flex flex-col sm:flex-row items-center gap-3 shadow-xs">
          <div className="relative flex-1 w-full">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar fornecedor ou representada por razão social, fantasia, código ou CNPJ..."
              className="pl-10"
            />
          </div>
          <div className="w-full sm:w-48">
            <Select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'ACTIVE' | 'ALL')}
            >
              <option value="ACTIVE">Somente ativos</option>
              <option value="ALL">Ativos e inativos</option>
            </Select>
          </div>
        </div>

        {filteredSuppliers.length === 0 ? (
          <EmptyState
            showBrandMark
            title="Nenhum fornecedor ou representada cadastrado"
            description="Cadastre fabricantes (ex: DeLaval), representadas comerciais (ex: CRV Lagoa) e fornecedores parceiros."
            actionLabel={canManageSuppliers ? 'Cadastrar Fornecedor' : undefined}
            onAction={canManageSuppliers ? openNewSupplierModal : undefined}
          />
        ) : (
          <div className="rounded-xl border border-[#DCE4EE] bg-white overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#DCE4EE] bg-[#F0F4F9] text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Código</th>
                    <th className="py-3 px-4">Razão Social / Fantasia</th>
                    <th className="py-3 px-4">Vínculo Operacional</th>
                    <th className="py-3 px-4">Contato / Localidade</th>
                    <th className="py-3 px-4 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFF4FA] text-sm">
                  {filteredSuppliers.map((sup) => (
                    <tr key={sup.id} className="hover:bg-[#F6F8FB]">
                      <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                        {sup.code}
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-900">
                          {sup.name}
                          {!sup.active ? ' (Inativo)' : ''}
                        </p>
                        <p className="text-xs text-slate-500">
                          {sup.tradeName || '—'} · CNPJ: {sup.cnpj || 'Não informado'}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-xs font-medium text-slate-700">
                        <span className="inline-flex items-center gap-1.5">
                          <Truck className="w-3.5 h-3.5 text-[#103E70]" />
                          {RELATIONSHIP_LABELS[sup.relationshipType]}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">
                        <p>{sup.contactName || 'Comercial'} · {sup.phone || '—'}</p>
                        <p className="text-slate-500">
                          {sup.city ? `${sup.city}/${sup.state}` : '—'}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {canManageSuppliers && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => openEditSupplierModal(sup)}
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            Editar
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <Modal
          open={supplierModalOpen}
          onClose={() => setSupplierModalOpen(false)}
          title={editingSupplier ? 'Editar Fornecedor / Representada' : 'Novo Fornecedor / Representada'}
          maxWidthClass="max-w-2xl"
        >
          <form onSubmit={supplierForm.handleSubmit(onSubmitSupplier)} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Código *</label>
                <Input {...supplierForm.register('code')} placeholder="FOR-01" />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Vínculo com a Agro Real *
                </label>
                <Select {...supplierForm.register('relationshipType')}>
                  <option value="REVENDEDOR_AUTORIZADO">Revendedor Autorizado (ex: DeLaval)</option>
                  <option value="REPRESENTACAO_COMERCIAL">Representação Comercial (ex: CRV Lagoa)</option>
                  <option value="FORNECEDOR_PADRAO">Fornecedor de Estoque Próprio</option>
                  <option value="FATURAMENTO_DIRETO">Faturamento Direto por Terceiro</option>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Razão Social *
                </label>
                <Input {...supplierForm.register('name')} placeholder="Ex: DeLaval Ltda" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Nome Fantasia / Marca
                </label>
                <Input {...supplierForm.register('tradeName')} placeholder="Ex: DeLaval" />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">CNPJ</label>
                <Input {...supplierForm.register('cnpj')} placeholder="00.000.000/0001-00" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Telefone</label>
                <Input {...supplierForm.register('phone')} placeholder="(00) 0000-0000" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Contato</label>
                <Input {...supplierForm.register('contactName')} placeholder="Consultor / Mesa" />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">E-mail</label>
                <Input {...supplierForm.register('email')} placeholder="pedidos@parceiro.com.br" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Município</label>
                <Input {...supplierForm.register('city')} />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">UF</label>
                <Input maxLength={2} {...supplierForm.register('state')} />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Observações Comerciais e Fiscais
              </label>
              <Textarea rows={2} {...supplierForm.register('notes')} />
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-[#DCE4EE]">
              <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  {...supplierForm.register('active')}
                  className="rounded border-slate-300 text-[#103E70] focus:ring-[#103E70]"
                />
                Parceiro ativo
              </label>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setSupplierModalOpen(false)}
                >
                  Cancelar
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving ? 'Salvando...' : 'Salvar Registro'}
                </Button>
              </div>
            </div>
          </form>
        </Modal>
      </div>
    );
  }

  // =========================================================================
  // Render Clients Mode (Section 7)
  // =========================================================================
  return (
    <div data-tour="clients" className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Carteira Comercial, Fazendas, Produtores Rurais & Laticínios
          </p>
          <h1 className="text-2xl font-bold text-slate-900 font-display mt-1">
            Gestão de Clientes
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && (
            <Button type="button" variant="outline" size="sm" onClick={openReassignModal}>
              <Users className="w-4 h-4" />
              Reatribuir Vendedor
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void exportClientsWorkbook(filteredClients)}
          >
            <Download className="w-4 h-4" />
            Exportar Excel
          </Button>
          {canCreateClient && (
            <Button type="button" onClick={openNewClientModal}>
              <Plus className="w-4 h-4" />
              Novo Cliente
            </Button>
          )}
        </div>
      </div>

      {/* Filter Bar */}
      <div className="rounded-xl border border-[#DCE4EE] bg-white p-4 grid grid-cols-1 md:grid-cols-12 gap-3 shadow-xs">
        <div className="md:col-span-6 relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por produtor, fazenda, código, CPF/CNPJ ou município..."
            className="pl-10"
          />
        </div>

        {isAdmin && (
          <div className="md:col-span-4">
            <Select
              value={sellerFilter}
              onChange={(e) => setSellerFilter(e.target.value)}
              aria-label="Filtrar por vendedor responsável"
            >
              <option value="ALL">Todos os Vendedores</option>
              {sellersList.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.staffCode})
                </option>
              ))}
            </Select>
          </div>
        )}

        <div className={isAdmin ? 'md:col-span-2' : 'md:col-span-6'}>
          <Select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ACTIVE' | 'ALL')}
          >
            <option value="ACTIVE">Clientes ativos</option>
            <option value="ALL">Ativos e inativos</option>
          </Select>
        </div>
      </div>

      {filteredClients.length === 0 ? (
        <EmptyState
          showBrandMark
          title="Nenhum cliente encontrado na carteira"
          description="Cadastre fazendas, produtores rurais e empresas agropecuárias com vínculo ao vendedor responsável."
          actionLabel={canCreateClient ? 'Cadastrar Cliente' : undefined}
          onAction={canCreateClient ? openNewClientModal : undefined}
        />
      ) : (
        <div className="rounded-xl border border-[#DCE4EE] bg-white overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#DCE4EE] bg-[#F0F4F9] text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Código / Doc.</th>
                  <th className="py-3 px-4">Cliente / Propriedade</th>
                  <th className="py-3 px-4">Localidade / Contato</th>
                  <th className="py-3 px-4">Vendedor Responsável</th>
                  <th className="py-3 px-4 text-right">Limite de Crédito</th>
                  <th className="py-3 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFF4FA] text-sm">
                {filteredClients.map((cli) => (
                  <tr key={cli.id} className="hover:bg-[#F6F8FB]">
                    <td className="py-3 px-4 font-mono text-xs whitespace-nowrap">
                      <p className="font-semibold text-slate-900">{cli.code}</p>
                      <p className="text-slate-500">
                        {cli.documentType}: {cli.documentNumber || 'Isento'}
                      </p>
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-medium text-slate-900">
                        {cli.name}
                        {!cli.active ? ' (Inativo)' : ''}
                      </p>
                      <p className="text-xs text-slate-500">
                        {cli.tradeName ? `${cli.tradeName} · ` : ''}
                        Condições: {cli.allowedPaymentTerms.slice(0, 2).join(', ')}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      <p className="font-medium text-slate-800">
                        {cli.city}/{cli.state}
                      </p>
                      <p className="inline-flex items-center gap-1 text-slate-500">
                        <Phone className="w-3 h-3" />
                        {cli.whatsapp || cli.phone || 'Sem telefone'}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700">
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <Users className="w-3.5 h-3.5 text-slate-400" />
                        {cli.sellerName}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                      {formatCurrency(cli.creditLimitCents)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setHistoryClient(cli)}
                        >
                          <History className="w-3.5 h-3.5" />
                          Histórico
                        </Button>
                        {canCreateClient && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => openEditClientModal(cli)}
                          >
                            Editar
                          </Button>
                        )}
                        {onStartOrderForClient &&
                          hasPermission(session.activeRole, 'CREATE_ORDER') &&
                          cli.active && (
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => onStartOrderForClient(cli.id)}
                            >
                              Pedir
                            </Button>
                          )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Client Create / Edit Modal */}
      <Modal
        open={clientModalOpen}
        onClose={() => setClientModalOpen(false)}
        title={editingClient ? 'Editar Cadastro de Cliente' : 'Novo Cliente / Propriedade Rural'}
        subtitle="Dados protegidos e vinculados à carteira comercial autorizada"
        maxWidthClass="max-w-3xl"
      >
        <form onSubmit={clientForm.handleSubmit(onSubmitClient)} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Código *</label>
              <Input
                {...clientForm.register('code')}
                disabled={Boolean(editingClient && !isAdmin)}
                placeholder="CLI-101"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Tipo Doc. *</label>
              <Select
                {...clientForm.register('documentType')}
                disabled={Boolean(editingClient && !isAdmin)}
              >
                <option value="CNPJ">CNPJ</option>
                <option value="CPF">CPF (Produtor Rural)</option>
                <option value="ISENTO">Isento / Outros</option>
              </Select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">CPF / CNPJ</label>
              <Input
                {...clientForm.register('documentNumber')}
                disabled={Boolean(editingClient && !isAdmin)}
                placeholder="00.000.000/0001-00"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Inscrição Estadual / PR
              </label>
              <Input
                {...clientForm.register('stateRegistration')}
                disabled={Boolean(editingClient && !isAdmin)}
                placeholder="Opcional"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Nome ou Razão Social *
              </label>
              <Input
                {...clientForm.register('name')}
                disabled={Boolean(editingClient && !isAdmin)}
                placeholder="Ex: Agropecuária Vale do Leite Ltda"
              />
              {clientForm.formState.errors.name && (
                <p className="text-xs text-red-600 mt-1">
                  {clientForm.formState.errors.name.message}
                </p>
              )}
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Nome da Fazenda / Fantasia
              </label>
              <Input
                {...clientForm.register('tradeName')}
                disabled={Boolean(editingClient && !isAdmin)}
                placeholder="Ex: Fazenda Santa Helena"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Pessoa de Contato
              </label>
              <Input {...clientForm.register('contactName')} placeholder="Gerente / Proprietário" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Telefone</label>
              <Input {...clientForm.register('phone')} placeholder="(32) 3215-0000" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">WhatsApp</label>
              <Input {...clientForm.register('whatsapp')} placeholder="(32) 99900-0000" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">E-mail Fiscal</label>
              <Input {...clientForm.register('email')} placeholder="nfe@fazenda.com.br" />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-6">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Endereço / Rodovia / Estrada Rural
              </label>
              <Input {...clientForm.register('address')} placeholder="Estrada Vicinal KM 12" />
            </div>
            <div className="sm:col-span-4">
              <label className="block text-xs font-medium text-slate-700 mb-1">Município *</label>
              <Input {...clientForm.register('city')} placeholder="Juiz de Fora" />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">UF *</label>
              <Input maxLength={2} {...clientForm.register('state')} placeholder="MG" />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200">
            <div>
              <label className="block text-xs font-semibold text-slate-800 mb-1">
                Vendedor Responsável *
              </label>
              <Select
                {...clientForm.register('sellerStaffId')}
                disabled={!isAdmin}
              >
                <option value={session.activeStaffId}>{session.activeName}</option>
                {sellersList
                  .filter((s) => s.id !== session.activeStaffId)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.staffCode})
                    </option>
                  ))}
              </Select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-800 mb-1">
                Limite de Crédito (R$)
              </label>
              <Input
                {...clientForm.register('creditLimitInput')}
                disabled={!isAdmin}
                placeholder="25000,00"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-800 mb-1">
                Condições Permitidas (separe por ;) *
              </label>
              <Input
                {...clientForm.register('allowedPaymentTermsText')}
                disabled={Boolean(editingClient && !isAdmin)}
                placeholder="À Vista PIX; Boleto 30 dias"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Informações Comerciais
              </label>
              <Input
                {...clientForm.register('commercialInfo')}
                disabled={Boolean(editingClient && !isAdmin)}
                placeholder="Rota de entrega, inscrição produtor rural..."
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Observações</label>
              <Input {...clientForm.register('notes')} placeholder="Referências de acesso à propriedade" />
            </div>
          </div>

          <div className="flex items-center justify-between pt-3 border-t border-[#DCE4EE]">
            <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                {...clientForm.register('active')}
                disabled={!isAdmin}
                className="rounded border-slate-300 text-[#103E70] focus:ring-[#103E70]"
              />
              Cliente ativo para emissão de pedidos
            </label>
            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" onClick={() => setClientModalOpen(false)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? 'Salvando...' : editingClient ? 'Atualizar Cliente' : 'Cadastrar Cliente'}
              </Button>
            </div>
          </div>
        </form>
      </Modal>

      {/* Reatribuição em lote do vendedor responsável */}
      <Modal
        open={reassignOpen}
        onClose={() => setReassignOpen(false)}
        title="Reatribuir Vendedor dos Clientes"
        subtitle="Corrige a atribuição em lote (ex.: clientes importados para o vendedor errado)."
        maxWidthClass="max-w-lg"
      >
        <div className="space-y-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700">
              Vendedor atual (a substituir)
            </label>
            <Select value={reassignFrom} onChange={(e) => setReassignFrom(e.target.value)}>
              {currentSellerOptions.map(([email, label]) => (
                <option key={email || 'SEM'} value={email}>
                  {label}
                  {email ? ` (${email})` : ''}
                </option>
              ))}
            </Select>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700">
              Novo vendedor
            </label>
            <Select value={reassignTo} onChange={(e) => setReassignTo(e.target.value)}>
              <option value="">Sem vendedor (limpar atribuição)</option>
              {sellersList.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.staffCode}) · {s.email}
                </option>
              ))}
            </Select>
          </div>

          <div className="rounded-lg border border-[#C8DAEE] bg-[#EFF4FA]/60 p-3 text-xs text-[#103E70]">
            {reassignTargetCount} cliente(s) serão atualizados. A operação grava em
            lotes e fica registrada na auditoria.
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#DCE4EE]">
            <Button type="button" variant="outline" onClick={() => setReassignOpen(false)}>
              Cancelar
            </Button>
            <Button
              type="button"
              disabled={reassigning || reassignTargetCount === 0}
              onClick={() => void handleReassignSeller()}
            >
              {reassigning ? 'Reatribuindo...' : 'Confirmar Reatribuição'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Client Order History Modal */}
      <Modal
        open={Boolean(historyClient)}
        onClose={() => setHistoryClient(null)}
        title={`Histórico Comercial — ${historyClient?.name ?? ''}`}
        subtitle={`${historyClient?.city ?? ''}/${historyClient?.state ?? ''} · Vendedor: ${historyClient?.sellerName ?? ''}`}
        maxWidthClass="max-w-2xl"
      >
        {clientOrdersHistory.length === 0 ? (
          <p className="text-sm text-slate-500 py-8 text-center">
            Nenhum pedido registrado para este cliente até o momento.
          </p>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 p-3.5 rounded-lg bg-[#F6F8FB] border border-[#DCE4EE] text-xs">
              <div>
                <p className="text-slate-500">Total de Pedidos</p>
                <p className="text-base font-bold font-mono text-slate-900 mt-0.5 tabular-nums">
                  {clientOrdersHistory.length}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Faturado / Concluído</p>
                <p className="text-base font-bold font-mono text-[#103E70] mt-0.5 tabular-nums">
                  {formatCurrency(
                    clientOrdersHistory
                      .filter(
                        (o) =>
                          o.status === OrderStatus.FATURADO ||
                          o.status === OrderStatus.CONCLUIDO
                      )
                      .reduce((acc, o) => acc + o.totalCents, 0)
                  )}
                </p>
              </div>
            </div>

            <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
              {clientOrdersHistory.map((ord) => (
                <div
                  key={ord.id}
                  className="py-3 flex items-center justify-between gap-3 text-sm"
                >
                  <div>
                    <p className="font-mono text-xs font-semibold text-slate-900">
                      {ord.orderNumber}
                    </p>
                    <p className="text-xs text-slate-500">
                      {formatDateTimeBR(ord.createdAt)} · {ord.paymentTerms}
                    </p>
                  </div>
                  <div className="flex items-center gap-4">
                    <OrderStatusIndicator status={ord.status} />
                    <span className="font-mono font-semibold text-slate-900 tabular-nums">
                      {formatCurrency(ord.totalCents)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
