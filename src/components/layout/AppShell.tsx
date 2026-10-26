import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  Boxes,
  ClipboardCheck,
  Compass,
  Database,
  FileSpreadsheet,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  PlusCircle,
  Settings,
  ShieldAlert,
  ShoppingBag,
  ShoppingCart,
  Truck,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useApp } from '../../context/AppContext';
import { canAccessSection } from '../../domain/permissions';
import {
  AppSection,
  OperationalClassification,
  OrderStatus,
  ROLE_LABELS,
  UserRole,
} from '../../domain/types';
import { cn } from '../../lib/utils';
import { purgeDemoEnvironment, seedDemoEnvironment } from '../../services/demoSeedService';
import { Button, ConfirmDialog, Modal } from '../ui/Primitives';

interface NavItem {
  id: AppSection;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  group: 'Operação Comercial' | 'Estoque & Faturamento' | 'Gestão & Governança';
}

const ALL_NAV_ITEMS: NavItem[] = [
  {
    id: 'dashboard',
    label: 'Painel Geral',
    shortLabel: 'Painel',
    icon: LayoutDashboard,
    group: 'Operação Comercial',
  },
  {
    id: 'novo-pedido',
    label: 'Novo Pedido',
    shortLabel: 'Pedir',
    icon: PlusCircle,
    group: 'Operação Comercial',
  },
  {
    id: 'pedidos',
    label: 'Pedidos',
    shortLabel: 'Pedidos',
    icon: ShoppingCart,
    group: 'Operação Comercial',
  },
  {
    id: 'catalogo',
    label: 'Catálogo Comercial',
    shortLabel: 'Catálogo',
    icon: ShoppingBag,
    group: 'Operação Comercial',
  },
  {
    id: 'clientes',
    label: 'Clientes',
    shortLabel: 'Clientes',
    icon: Users,
    group: 'Operação Comercial',
  },
  {
    id: 'faturamento',
    label: 'Fila de Faturamento',
    shortLabel: 'Faturar',
    icon: ClipboardCheck,
    group: 'Estoque & Faturamento',
  },
  {
    id: 'estoque',
    label: 'Controle de Estoque',
    shortLabel: 'Estoque',
    icon: Boxes,
    group: 'Estoque & Faturamento',
  },
  {
    id: 'produtos',
    label: 'Cadastro de Produtos',
    shortLabel: 'Produtos',
    icon: Package,
    group: 'Estoque & Faturamento',
  },
  {
    id: 'fornecedores',
    label: 'Fornecedores & Repres.',
    shortLabel: 'Fornecedores',
    icon: Truck,
    group: 'Estoque & Faturamento',
  },
  {
    id: 'relatorios',
    label: 'Relatórios Gerenciais',
    shortLabel: 'Relatórios',
    icon: BarChart3,
    group: 'Gestão & Governança',
  },
  {
    id: 'importacao',
    label: 'Importar & Exportar Excel',
    shortLabel: 'Planilhas',
    icon: FileSpreadsheet,
    group: 'Gestão & Governança',
  },
  {
    id: 'usuarios',
    label: 'Usuários & Vendedores',
    shortLabel: 'Equipe',
    icon: UserCheck,
    group: 'Gestão & Governança',
  },
  {
    id: 'auditoria',
    label: 'Auditoria de Segurança',
    shortLabel: 'Auditoria',
    icon: ShieldAlert,
    group: 'Gestão & Governança',
  },
  {
    id: 'configuracoes',
    label: 'Parâmetros & Implantação',
    shortLabel: 'Ajustes',
    icon: Settings,
    group: 'Gestão & Governança',
  },
];

interface AppShellProps {
  activeSection: AppSection;
  onNavigate: (section: AppSection) => void;
  cartCount: number;
  onRestartTour?: () => void;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  activeSection,
  onNavigate,
  cartCount,
  onRestartTour,
  children,
}) => {
  const {
    session,
    isRealAdmin,
    isOpenDemoSession,
    simulatedIdentity,
    setSimulatedIdentity,
    staffDirectory,
    products,
    visibleOrders,
    signInWithGoogle,
    signOut,
  } = useApp();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);
  const [confirmPurgeOpen, setConfirmPurgeOpen] = useState(false);

  if (!session) return null;

  const allowedNavItems = useMemo(
    () => ALL_NAV_ITEMS.filter((item) => canAccessSection(session.activeRole, item.id)),
    [session.activeRole]
  );

  // Mobile bottom navigation tabs (4 primary destinations + Menu trigger)
  const mobilePrimaryTabs = useMemo(() => {
    if (session.activeRole === UserRole.VENDEDOR) {
      return allowedNavItems.filter((i) =>
        ['dashboard', 'catalogo', 'novo-pedido', 'pedidos'].includes(i.id)
      );
    }
    if (session.activeRole === UserRole.ESTOQUISTA) {
      return allowedNavItems.filter((i) =>
        ['dashboard', 'estoque', 'catalogo', 'relatorios'].includes(i.id)
      );
    }
    if (session.activeRole === UserRole.FATURAMENTO) {
      return allowedNavItems.filter((i) =>
        ['dashboard', 'faturamento', 'pedidos', 'relatorios'].includes(i.id)
      );
    }
    return allowedNavItems.filter((i) =>
      ['dashboard', 'novo-pedido', 'faturamento', 'estoque'].includes(i.id)
    );
  }, [allowedNavItems, session.activeRole]);

  // Real operational notifications calculated from database records
  const operationalAlerts = useMemo(() => {
    const list: Array<{ id: string; title: string; detail: string; target: AppSection }> = [];

    const lowStock = products.filter(
      (p) =>
        p.active &&
        p.operationalClassification === OperationalClassification.ESTOQUE_PROPRIO &&
        p.stockInitialized &&
        p.availableStock < p.minStock
    );
    if (lowStock.length > 0 && canAccessSection(session.activeRole, 'estoque')) {
      list.push({
        id: 'low-stock',
        title: `${lowStock.length} produto(s) abaixo do estoque mínimo`,
        detail: lowStock
          .slice(0, 2)
          .map((p) => `${p.name} (${p.availableStock} ${p.unit})`)
          .join(' · '),
        target: 'estoque',
      });
    }

    const uninitializedOwnStock = products.filter(
      (p) =>
        p.active &&
        p.operationalClassification === OperationalClassification.ESTOQUE_PROPRIO &&
        !p.stockInitialized
    );
    if (uninitializedOwnStock.length > 0 && canAccessSection(session.activeRole, 'estoque')) {
      list.push({
        id: 'uninit-stock',
        title: `${uninitializedOwnStock.length} produto(s) aguardando estoque inicial`,
        detail: 'Realize a conferência física ou importe a planilha de saldo inicial.',
        target: 'estoque',
      });
    }

    const pendingBilling = visibleOrders.filter(
      (o) =>
        o.status === OrderStatus.AGUARDANDO_FATURAMENTO || o.status === OrderStatus.ENVIADO
    );
    if (pendingBilling.length > 0 && canAccessSection(session.activeRole, 'faturamento')) {
      list.push({
        id: 'pending-billing',
        title: `${pendingBilling.length} pedido(s) na fila de conferência/faturamento`,
        detail: 'Aguardando conferência comercial ou emissão de documento fiscal.',
        target: 'faturamento',
      });
    }

    const returnedDrafts = visibleOrders.filter(
      (o) => o.status === OrderStatus.RASCUNHO && Boolean(o.returnReason)
    );
    if (returnedDrafts.length > 0) {
      list.push({
        id: 'returned-orders',
        title: `${returnedDrafts.length} pedido(s) devolvido(s) para correção`,
        detail: 'Verifique a observação da equipe de faturamento.',
        target: 'pedidos',
      });
    }

    return list;
  }, [products, visibleOrders, session.activeRole]);

  const hasDemoRecords = useMemo(
    () =>
      products.some((p) => p.isDemo) ||
      visibleOrders.some((o) => o.isDemo) ||
      staffDirectory.some((s) => s.isDemo),
    [products, visibleOrders, staffDirectory]
  );

  const currentNavMeta =
    ALL_NAV_ITEMS.find((i) => i.id === activeSection) ?? ALL_NAV_ITEMS[0];

  const handleSeedDemo = async () => {
    setDemoLoading(true);
    try {
      const summary = await seedDemoEnvironment(session);
      if (summary.totalInserted > 0) {
        toast.success(
          `Demonstração comercial carregada: ${summary.totalInserted} registros gravados no banco (${summary.totalSkippedExisting} existentes preservados).`
        );
      } else {
        toast.info(
          `Base [DEMONSTRAÇÃO] já está íntegra no banco (${summary.totalSkippedExisting} registros verificados sem duplicação).`
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao carregar dados de demonstração.');
    } finally {
      setDemoLoading(false);
    }
  };

  const handlePurgeDemo = async () => {
    setDemoLoading(true);
    try {
      const removed = await purgeDemoEnvironment();
      setSimulatedIdentity(null);
      setConfirmPurgeOpen(false);
      toast.success(`${removed} registros de demonstração ([DEMONSTRAÇÃO]) removidos.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao remover dados de demonstração.');
    } finally {
      setDemoLoading(false);
    }
  };

  const handleRoleSwitch = (value: string) => {
    if (value === 'REAL_ADMIN') {
      setSimulatedIdentity(null);
      return;
    }

    const staff = staffDirectory.find((s) => s.id === value);
    if (staff) {
      setSimulatedIdentity({
        role: staff.role,
        name: staff.name,
        email: staff.email,
        staffId: staff.id,
        maxDiscountBps: staff.maxDiscountBps,
      });
      if (!canAccessSection(staff.role, activeSection)) {
        onNavigate('dashboard');
      }
      return;
    }

    // Generic role fallback if staff directory is empty
    const roleEnum = value as UserRole;
    setSimulatedIdentity({
      role: roleEnum,
      name: `Perfil ${ROLE_LABELS[roleEnum]} (Teste)`,
      email: session.authEmail,
      staffId: session.authUid,
      maxDiscountBps: roleEnum === UserRole.VENDEDOR ? 800 : 0,
    });
    if (!canAccessSection(roleEnum, activeSection)) {
      onNavigate('dashboard');
    }
  };

  const groups = ['Operação Comercial', 'Estoque & Faturamento', 'Gestão & Governança'] as const;

  return (
    <div className="min-h-screen bg-[#f8faf9] flex flex-col lg:flex-row">
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={cn(
          'hidden lg:flex flex-col shrink-0 bg-[#0d331c] text-slate-100 border-r border-[#14532d] transition-[width] duration-150',
          sidebarCollapsed ? 'w-[72px]' : 'w-[264px]'
        )}
      >
        <div className="h-16 flex items-center justify-between px-4 border-b border-white/10 shrink-0">
          {!sidebarCollapsed && (
            <button
              type="button"
              onClick={() => onNavigate('dashboard')}
              className="text-base font-bold tracking-tight text-white font-display whitespace-nowrap truncate cursor-pointer"
            >
              Agro Real Gestão
            </button>
          )}
          <button
            type="button"
            onClick={() => setSidebarCollapsed((v) => !v)}
            aria-label={sidebarCollapsed ? 'Expandir menu lateral' : 'Recolher menu lateral'}
            className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg text-emerald-100/80 hover:bg-white/10 hover:text-white cursor-pointer mx-auto lg:mx-0"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="w-4 h-4" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto py-4 px-2.5 space-y-5">
          {groups.map((grp) => {
            const items = allowedNavItems.filter((i) => i.group === grp);
            if (items.length === 0) return null;
            return (
              <div key={grp}>
                {!sidebarCollapsed && (
                  <p className="px-2.5 mb-1.5 text-[11px] font-medium text-emerald-200/60">
                    {grp}
                  </p>
                )}
                <div className="space-y-1">
                  {items.map((item) => {
                    const Icon = item.icon;
                    const active = activeSection === item.id;
                    const primaryProductsNavId: AppSection = canAccessSection(
                      session.activeRole,
                      'produtos'
                    )
                      ? 'produtos'
                      : 'catalogo';
                    const tourAttr =
                      item.id === primaryProductsNavId ? 'nav-products' : `nav-${item.id}`;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-tour={tourAttr}
                        title={sidebarCollapsed ? item.label : undefined}
                        onClick={() => onNavigate(item.id)}
                        className={cn(
                          'w-full min-h-[40px] flex items-center gap-3 px-2.5 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer whitespace-nowrap',
                          active
                            ? 'bg-white text-[#0d331c] font-semibold'
                            : 'text-emerald-50/85 hover:bg-white/10 hover:text-white',
                          sidebarCollapsed && 'justify-center px-0'
                        )}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        {!sidebarCollapsed && (
                          <span className="truncate flex-1 text-left">{item.label}</span>
                        )}
                        {!sidebarCollapsed && item.id === 'novo-pedido' && cartCount > 0 && (
                          <span className="font-mono text-xs font-semibold tabular-nums">
                            ({cartCount})
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        {!sidebarCollapsed && (
          <div className="p-4 border-t border-white/10 text-[11px] text-emerald-100/70 space-y-0.5">
            <p className="font-medium text-white truncate">{session.activeName}</p>
            <p className="truncate">
              {ROLE_LABELS[session.activeRole]} · BR-040 KM 794
            </p>
          </div>
        )}
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 pb-20 lg:pb-0">
        {/* Top Bar Contract: Zone 1 Breadcrumb/Brand — Zone 2 Context — Zone 3 Actions */}
        <header className="sticky top-0 z-30 h-14 lg:h-16 bg-white/95 backdrop-blur-xs border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              aria-label="Abrir navegação completa"
              className="lg:hidden min-h-[44px] min-w-[44px] -ml-2 inline-flex items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="font-semibold text-slate-900 font-display whitespace-nowrap lg:text-slate-500 lg:font-medium">
                Agro Real
              </span>
              <span className="text-slate-300" aria-hidden="true">
                /
              </span>
              <span className="font-semibold text-slate-900 truncate">
                {currentNavMeta.label}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onRestartTour && (
              <button
                type="button"
                data-tour="tour-replay-trigger"
                onClick={onRestartTour}
                aria-label="Refazer tour guiado"
                title="Refazer tour guiado"
                className="hidden sm:inline-flex min-h-[38px] px-3 items-center gap-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#166534] cursor-pointer whitespace-nowrap"
              >
                <Compass className="w-4 h-4 text-[#14532d]" />
                <span className="hidden md:inline">Refazer tour</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setNotificationsOpen(true)}
              aria-label="Alertas operacionais"
              className="relative min-h-[44px] sm:min-h-[38px] px-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <Bell className="w-4 h-4 text-slate-600" />
              <span className="hidden sm:inline">Alertas</span>
              <span className="font-mono tabular-nums font-semibold text-slate-900">
                ({operationalAlerts.length})
              </span>
            </button>

            <button
              type="button"
              onClick={() => setProfileOpen(true)}
              className="min-h-[44px] sm:min-h-[38px] px-3 inline-flex items-center gap-2 rounded-lg bg-[#14532d] text-white text-xs font-medium hover:bg-[#166534] cursor-pointer whitespace-nowrap"
            >
              <span className="max-w-[120px] sm:max-w-[160px] truncate">{session.activeName}</span>
              <span aria-hidden="true" className="opacity-60">
                ·
              </span>
              <span className="hidden sm:inline">{ROLE_LABELS[session.activeRole]}</span>
            </button>
          </div>
        </header>

        {/* Admin Workspace Toolbar (Below Header — Role Simulator & Demo/Deployment Controls) */}
        {isRealAdmin && (
          <div className="bg-slate-100/90 border-b border-slate-200 px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="font-medium text-slate-700">Visão de Perfil:</span>
              <select
                aria-label="Selecionar perfil operacional para visualização e teste"
                value={
                  !simulatedIdentity ||
                  (isOpenDemoSession && simulatedIdentity.staffId === 'demo_stf_admin1')
                    ? 'REAL_ADMIN'
                    : staffDirectory.some((s) => s.id === simulatedIdentity.staffId)
                      ? simulatedIdentity.staffId
                      : simulatedIdentity.role
                }
                onChange={(e) => handleRoleSwitch(e.target.value)}
                className="min-h-[34px] rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-900 focus:border-[#14532d] focus:outline-none"
              >
                <option value="REAL_ADMIN">
                  {isOpenDemoSession
                    ? 'Administrador — Henrique Almeida [DEMONSTRAÇÃO] (ADM-01)'
                    : 'Administrador Completo (Minha Conta)'}
                </option>
                {staffDirectory.filter(
                  (s) => s.active && (!isOpenDemoSession || s.id !== 'demo_stf_admin1')
                ).length > 0 ? (
                  <optgroup label="Equipe e Vendedores Cadastrados">
                    {staffDirectory
                      .filter(
                        (s) => s.active && (!isOpenDemoSession || s.id !== 'demo_stf_admin1')
                      )
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {ROLE_LABELS[s.role]} — {s.name} ({s.staffCode})
                        </option>
                      ))}
                  </optgroup>
                ) : (
                  <optgroup label="Perfis Padrão">
                    <option value={UserRole.VENDEDOR}>Simular Perfil Vendedor</option>
                    <option value={UserRole.ESTOQUISTA}>Simular Perfil Estoquista</option>
                    <option value={UserRole.FATURAMENTO}>Simular Perfil Faturamento</option>
                  </optgroup>
                )}
              </select>
              {session.isSimulatingRole && (
                <button
                  type="button"
                  onClick={() => setSimulatedIdentity(null)}
                  className="text-xs font-semibold text-[#14532d] hover:underline cursor-pointer"
                >
                  Voltar ao Administrador
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              {!hasDemoRecords ? (
                <button
                  type="button"
                  disabled={demoLoading}
                  onClick={handleSeedDemo}
                  className="min-h-[32px] inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
                >
                  <Database className="w-3.5 h-3.5 text-[#14532d]" />
                  {demoLoading
                    ? 'Sincronizando demonstração...'
                    : 'Carregar Dados de Demonstração [DEMONSTRAÇÃO]'}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={demoLoading}
                  onClick={() => setConfirmPurgeOpen(true)}
                  className="min-h-[32px] inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100 cursor-pointer disabled:opacity-50"
                >
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Modo Demonstração Ativo ([DEMONSTRAÇÃO]) · Limpar para Implantação Real
                </button>
              )}
            </div>
          </div>
        )}

        {/* Main Viewport */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>

        {/* Quiet Institutional Footer */}
        <footer className="hidden lg:flex items-center justify-between px-8 py-4 border-t border-slate-200 text-xs text-slate-500 bg-white">
          <span>
            Agro Real Comércio e Representação Agropecuária · BR-040, KM 794, Juiz de Fora — MG
          </span>
          <span>Revendedor Autorizado DELAVAL · Representante Comercial CRV LAGOA · (32) 99955-8451</span>
        </footer>
      </div>

      {/* Mobile Bottom Tab Bar (Thumb-Zone Ergonomics, <= 15% sticky height) */}
      <nav
        aria-label="Navegação móvel rápida"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-16 bg-white/95 backdrop-blur-md border-t border-slate-200 grid grid-cols-5 items-center px-1"
      >
        {mobilePrimaryTabs.slice(0, 4).map((item) => {
          const Icon = item.icon;
          const active = activeSection === item.id;
          const isMobileProductsItem = item.id === 'catalogo' || item.id === 'produtos';
          return (
            <button
              key={item.id}
              type="button"
              data-tour={isMobileProductsItem ? 'mobile-nav-products' : `mobile-nav-${item.id}`}
              onClick={() => onNavigate(item.id)}
              className={cn(
                'min-h-[48px] flex flex-col items-center justify-center rounded-lg transition-colors cursor-pointer',
                active ? 'text-[#14532d] font-semibold' : 'text-slate-500 hover:text-slate-900'
              )}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[10px] mt-0.5 tracking-tight whitespace-nowrap">
                {item.shortLabel}
                {item.id === 'novo-pedido' && cartCount > 0 ? ` (${cartCount})` : ''}
              </span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setMobileDrawerOpen(true)}
          className="min-h-[48px] flex flex-col items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 cursor-pointer"
        >
          <Menu className="w-5 h-5" />
          <span className="text-[10px] mt-0.5 tracking-tight">Módulos</span>
        </button>
      </nav>

      {/* Mobile Slide-Over Navigation Drawer */}
      {mobileDrawerOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={() => setMobileDrawerOpen(false)}
          />
          <div className="relative z-10 w-[280px] max-w-[85vw] bg-[#0d331c] text-white flex flex-col h-full shadow-2xl">
            <div className="h-14 px-4 flex items-center justify-between border-b border-white/10">
              <span className="font-bold font-display text-base">Agro Real Gestão</span>
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(false)}
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-white/80"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-1">
              {allowedNavItems.map((item) => {
                const Icon = item.icon;
                const active = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onNavigate(item.id);
                      setMobileDrawerOpen(false);
                    }}
                    className={cn(
                      'w-full min-h-[44px] flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-left',
                      active
                        ? 'bg-white text-[#0d331c] font-semibold'
                        : 'text-emerald-50/90 hover:bg-white/10'
                    )}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
            {onRestartTour && (
              <div className="p-3 border-t border-white/10">
                <button
                  type="button"
                  onClick={() => {
                    setMobileDrawerOpen(false);
                    onRestartTour();
                  }}
                  className="w-full min-h-[44px] flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-white/20 text-sm font-medium text-emerald-50 hover:bg-white/10 cursor-pointer"
                >
                  <Compass className="w-4 h-4" />
                  <span>Refazer tour</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Operational Notifications Modal */}
      <Modal
        open={notificationsOpen}
        onClose={() => setNotificationsOpen(false)}
        title="Alertas Operacionais em Tempo Real"
        subtitle="Pendências calculadas diretamente a partir do estoque e da fila comercial"
        maxWidthClass="max-w-lg"
      >
        {operationalAlerts.length === 0 ? (
          <p className="text-sm text-slate-600 py-6 text-center">
            Nenhuma pendência crítica de estoque ou faturamento no momento.
          </p>
        ) : (
          <div className="divide-y divide-slate-200">
            {operationalAlerts.map((alert) => (
              <div key={alert.id} className="py-3.5 first:pt-0 last:pb-0 flex items-start justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold text-slate-900">{alert.title}</p>
                  <p className="text-xs text-slate-600 mt-0.5">{alert.detail}</p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    onNavigate(alert.target);
                    setNotificationsOpen(false);
                  }}
                >
                  Verificar
                </Button>
              </div>
            ))}
          </div>
        )}
      </Modal>

      {/* User Profile & Sign Out Modal */}
      <Modal
        open={profileOpen}
        onClose={() => setProfileOpen(false)}
        title="Perfil e Sessão Ativa"
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4 text-sm">
          <div className="space-y-1">
            <p className="text-xs text-slate-500">Operador em uso</p>
            <p className="font-semibold text-slate-900">{session.activeName}</p>
            <p className="text-xs text-slate-600">
              Função: <strong>{ROLE_LABELS[session.activeRole]}</strong> · E-mail:{' '}
              <span className="font-mono">{session.activeEmail}</span>
            </p>
          </div>
          <div className="pt-3 border-t border-slate-200 text-xs text-slate-600 space-y-1">
            <p>Unidade: Agro Real Comércio e Representação Agropecuária</p>
            <p>Localização: Rodovia BR-040, KM 794, Juiz de Fora — MG</p>
            <p>Alçada máxima de desconto: {(session.maxDiscountBps / 100).toFixed(1)}%</p>
            {isOpenDemoSession && (
              <p className="text-emerald-800 font-medium pt-1">
                Acesso direto para demonstração ativo (login obrigatório temporariamente desativado).
              </p>
            )}
          </div>
          {onRestartTour && (
            <div className="pt-3 border-t border-slate-200 flex items-center justify-between gap-3">
              <div className="text-xs text-slate-600">
                <p className="font-medium text-slate-900">Guia interativo do sistema</p>
                <p>Reveja as funcionalidades liberadas para o seu perfil.</p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setProfileOpen(false);
                  onRestartTour();
                }}
              >
                <Compass className="w-4 h-4 text-[#14532d]" />
                Refazer tour
              </Button>
            </div>
          )}
          <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <Button type="button" variant="outline" onClick={() => setProfileOpen(false)}>
              Fechar
            </Button>
            {isOpenDemoSession ? (
              <div className="flex items-center gap-2">
                {session.isSimulatingRole && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setSimulatedIdentity(null);
                      setProfileOpen(false);
                    }}
                  >
                    Voltar ao Administrador
                  </Button>
                )}
                <Button
                  type="button"
                  onClick={async () => {
                    try {
                      await signInWithGoogle();
                      setProfileOpen(false);
                    } catch (err) {
                      toast.error(
                        err instanceof Error ? err.message : 'Não foi possível autenticar com Google.'
                      );
                    }
                  }}
                >
                  Vincular Conta Google (Opcional)
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                variant="destructive"
                onClick={async () => {
                  setProfileOpen(false);
                  await signOut();
                }}
              >
                <LogOut className="w-4 h-4" />
                Encerrar Sessão
              </Button>
            )}
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={confirmPurgeOpen}
        onClose={() => setConfirmPurgeOpen(false)}
        onConfirm={handlePurgeDemo}
        loading={demoLoading}
        title="Limpar Ambiente de Demonstração ([DEMONSTRAÇÃO])"
        description="Esta ação removerá apenas os registros fictícios marcados como [DEMONSTRAÇÃO] (usuários demo, produtos demo, clientes demo, movimentações demo e pedidos demo), preservando integralmente todos os cadastros reais da Agro Real. Deseja prosseguir?"
        confirmLabel="Remover Dados [DEMONSTRAÇÃO]"
      />
    </div>
  );
};
