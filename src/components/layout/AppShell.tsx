import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  Bell,
  Boxes,
  ClipboardCheck,
  Compass,
  FileSpreadsheet,
  LayoutDashboard,
  LogOut,
  Menu,
  Mic,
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
  Wallet,
  X,
} from 'lucide-react';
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
import { BrandLogo } from '../ui/BrandLogo';
import { Button, Modal } from '../ui/Primitives';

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
    id: 'financeiro',
    label: 'Financeiro & Boletos',
    shortLabel: 'Financeiro',
    icon: Wallet,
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
    id: 'solicitacoes-whatsapp',
    label: 'Áudios WhatsApp',
    shortLabel: 'Áudios',
    icon: Mic,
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
    simulatedIdentity,
    setSimulatedIdentity,
    staffDirectory,
    products,
    visibleOrders,
    settings,
    signOut,
  } = useApp();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  const activeRole = session?.activeRole;

  const allowedNavItems = useMemo(
    () => (activeRole ? ALL_NAV_ITEMS.filter((item) => canAccessSection(activeRole, item.id)) : []),
    [activeRole]
  );

  // Mobile bottom navigation tabs (4 primary destinations + Menu trigger)
  const mobilePrimaryTabs = useMemo(() => {
    if (!activeRole) return [];
    if (activeRole === UserRole.VENDEDOR) {
      return allowedNavItems.filter((i) =>
        ['dashboard', 'catalogo', 'novo-pedido', 'pedidos'].includes(i.id)
      );
    }
    if (activeRole === UserRole.ESTOQUISTA) {
      return allowedNavItems.filter((i) =>
        ['dashboard', 'estoque', 'catalogo', 'relatorios'].includes(i.id)
      );
    }
    if (activeRole === UserRole.FATURAMENTO) {
      return allowedNavItems.filter((i) =>
        ['dashboard', 'faturamento', 'pedidos', 'relatorios'].includes(i.id)
      );
    }
    return allowedNavItems.filter((i) =>
      ['dashboard', 'novo-pedido', 'faturamento', 'estoque'].includes(i.id)
    );
  }, [allowedNavItems, activeRole]);

  // Real operational notifications calculated from database records
  const operationalAlerts = useMemo(() => {
    if (!activeRole) return [];
    const list: Array<{ id: string; title: string; detail: string; target: AppSection }> = [];

    const lowStock = products.filter(
      (p) =>
        p.active &&
        p.operationalClassification === OperationalClassification.ESTOQUE_PROPRIO &&
        p.stockInitialized &&
        p.availableStock < p.minStock
    );
    if (lowStock.length > 0 && canAccessSection(activeRole, 'estoque')) {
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
    if (uninitializedOwnStock.length > 0 && canAccessSection(activeRole, 'estoque')) {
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
    if (pendingBilling.length > 0 && canAccessSection(activeRole, 'faturamento')) {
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
  }, [products, visibleOrders, activeRole]);

  const primaryAdminStaff = useMemo(
    () =>
      staffDirectory.find(
        (s) => s.active && !s.isDemo && s.role === UserRole.ADMINISTRADOR
      ),
    [staffDirectory]
  );

  const selectableStaff = useMemo(
    () =>
      staffDirectory.filter(
        (s) => s.active && (!primaryAdminStaff || s.id !== primaryAdminStaff.id)
      ),
    [staffDirectory, primaryAdminStaff]
  );

  const activeOperatorSelectValue = useMemo(() => {
    if (!simulatedIdentity) return 'REAL_ADMIN';
    if (primaryAdminStaff && simulatedIdentity.staffId === primaryAdminStaff.id) {
      return 'REAL_ADMIN';
    }
    if (staffDirectory.some((s) => s.id === simulatedIdentity.staffId)) {
      return simulatedIdentity.staffId;
    }
    return simulatedIdentity.role;
  }, [simulatedIdentity, primaryAdminStaff, staffDirectory]);

  if (!session) return null;

  const currentNavMeta =
    ALL_NAV_ITEMS.find((i) => i.id === activeSection) ?? ALL_NAV_ITEMS[0];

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

    const roleEnum = value as UserRole;
    setSimulatedIdentity({
      role: roleEnum,
      name: `Operador — ${ROLE_LABELS[roleEnum]}`,
      email: `${roleEnum.toLowerCase()}@agroreal.com.br`,
      staffId: `perfil_${roleEnum.toLowerCase()}`,
      maxDiscountBps:
        roleEnum === UserRole.VENDEDOR ? settings.defaultMaxSellerDiscountBps : 0,
    });
    if (!canAccessSection(roleEnum, activeSection)) {
      onNavigate('dashboard');
    }
  };

  const groups = ['Operação Comercial', 'Estoque & Faturamento', 'Gestão & Governança'] as const;

  return (
    <div className="min-h-screen bg-[#F6F8FB] flex flex-col lg:flex-row">
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={cn(
          'hidden lg:flex flex-col shrink-0 bg-[#0A223D] text-slate-100 border-r border-[#163B63] transition-[width] duration-150',
          sidebarCollapsed ? 'w-[76px]' : 'w-[268px]'
        )}
      >
        <div
          className={cn(
            'border-b border-white/10 shrink-0 flex items-center',
            sidebarCollapsed ? 'flex-col gap-2 py-3 px-2' : 'h-16 justify-between px-3.5'
          )}
        >
          <button
            type="button"
            onClick={() => onNavigate('dashboard')}
            aria-label="Ir para o Painel Geral Agro Real"
            className="inline-flex items-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white rounded-lg"
          >
            {sidebarCollapsed ? (
              <BrandLogo variant="compact" size="xs" imgClassName="max-w-[46px] h-auto" />
            ) : (
              <BrandLogo variant="framed" size="sm" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setSidebarCollapsed((v) => !v)}
            aria-label={sidebarCollapsed ? 'Expandir menu lateral' : 'Recolher menu lateral'}
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-sky-100/80 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white cursor-pointer"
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
                  <p className="px-2.5 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-sky-200/60">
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
                          'w-full min-h-[40px] flex items-center gap-3 px-2.5 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white',
                          active
                            ? 'bg-white text-[#0A223D] font-semibold shadow-xs'
                            : 'text-slate-200/90 hover:bg-[#103E70]/85 hover:text-white',
                          sidebarCollapsed && 'justify-center px-0'
                        )}
                      >
                        <Icon
                          className={cn(
                            'w-4 h-4 shrink-0',
                            active ? 'text-[#92141A]' : 'text-sky-200/80'
                          )}
                        />
                        {!sidebarCollapsed && (
                          <span className="truncate flex-1 text-left">{item.label}</span>
                        )}
                        {!sidebarCollapsed && item.id === 'novo-pedido' && cartCount > 0 && (
                          <span
                            className={cn(
                              'font-mono text-xs font-semibold tabular-nums',
                              active ? 'text-[#92141A]' : 'text-sky-200'
                            )}
                          >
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
          <div className="p-4 border-t border-white/10 text-[11px] text-sky-100/75 space-y-0.5 bg-[#071A30]/50">
            <p className="font-medium text-white truncate">{session.activeName}</p>
            <p className="truncate">
              {ROLE_LABELS[session.activeRole]} · BR-040 KM 794
            </p>
            <button
              type="button"
              onClick={() => void signOut()}
              className="mt-2 inline-flex items-center gap-1.5 text-[11px] font-semibold text-sky-200 hover:text-white hover:underline cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sair da conta
            </button>
          </div>
        )}
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 pb-20 lg:pb-0">
        {/* Top Bar Contract: Zone 1 Breadcrumb/Brand — Zone 2 Context — Zone 3 Actions */}
        <header className="sticky top-0 z-30 h-14 lg:h-16 bg-white/95 backdrop-blur-xs border-b border-[#DCE4EE] px-4 sm:px-6 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              aria-label="Abrir navegação completa"
              className="lg:hidden min-h-[44px] min-w-[44px] -ml-2 inline-flex items-center justify-center rounded-lg text-slate-700 hover:bg-[#F0F4F9] hover:text-[#103E70] cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2.5 text-sm min-w-0">
              <button
                type="button"
                onClick={() => onNavigate('dashboard')}
                className="lg:hidden inline-flex items-center shrink-0 cursor-pointer"
                aria-label="Agro Real — Painel Geral"
              >
                <BrandLogo variant="default" size="xs" />
              </button>
              <span className="hidden lg:inline font-medium text-[#103E70] font-display whitespace-nowrap">
                Agro Real
              </span>
              <span className="hidden sm:inline text-slate-300" aria-hidden="true">
                /
              </span>
              <span className="font-semibold text-slate-900 truncate font-display">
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
                className="hidden sm:inline-flex min-h-[38px] px-3 items-center gap-1.5 rounded-lg border border-[#DCE4EE] bg-white text-xs font-medium text-slate-700 hover:bg-[#F0F4F9] hover:text-[#103E70] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#103E70] cursor-pointer whitespace-nowrap"
              >
                <Compass className="w-4 h-4 text-[#103E70]" />
                <span className="hidden md:inline">Refazer tour</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setNotificationsOpen(true)}
              aria-label="Alertas operacionais"
              className="relative min-h-[44px] sm:min-h-[38px] px-3 inline-flex items-center gap-1.5 rounded-lg border border-[#DCE4EE] bg-white text-xs font-medium text-slate-700 hover:bg-[#F0F4F9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#103E70] cursor-pointer whitespace-nowrap"
            >
              <Bell
                className={cn(
                  'w-4 h-4',
                  operationalAlerts.length > 0 ? 'text-[#92141A]' : 'text-slate-600'
                )}
              />
              <span className="hidden sm:inline">Alertas</span>
              <span
                className={cn(
                  'font-mono tabular-nums font-semibold',
                  operationalAlerts.length > 0 ? 'text-[#92141A]' : 'text-slate-900'
                )}
              >
                ({operationalAlerts.length})
              </span>
            </button>

            <button
              type="button"
              onClick={() => setProfileOpen(true)}
              className="min-h-[44px] sm:min-h-[38px] px-3 inline-flex items-center gap-2 rounded-lg bg-[#103E70] text-white text-xs font-medium hover:bg-[#0B2D52] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#103E70] cursor-pointer whitespace-nowrap"
            >
              <span className="max-w-[120px] sm:max-w-[160px] truncate">{session.activeName}</span>
              <span aria-hidden="true" className="opacity-60">
                ·
              </span>
              <span className="hidden sm:inline">{ROLE_LABELS[session.activeRole]}</span>
            </button>
          </div>
        </header>

        {/* Operator Selector Bar (Direct Production Mode without Login) */}
        {isRealAdmin && (
          <div className="bg-[#F0F4F9] border-b border-[#DCE4EE] px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="font-medium text-slate-700">Operador ativo:</span>
              <select
                aria-label="Selecionar operador ativo no sistema"
                value={activeOperatorSelectValue}
                onChange={(e) => handleRoleSwitch(e.target.value)}
                className="min-h-[34px] rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-medium text-slate-900 focus:border-[#103E70] focus:outline-none focus:ring-2 focus:ring-[#103E70]/20"
              >
                <option value="REAL_ADMIN">
                  {primaryAdminStaff
                    ? `Administrador — ${primaryAdminStaff.name} (${primaryAdminStaff.staffCode})`
                    : 'Administração Geral — Agro Real'}
                </option>
                {selectableStaff.length > 0 && (
                  <optgroup label="Equipe e Vendedores Cadastrados">
                    {selectableStaff.map((s) => (
                      <option key={s.id} value={s.id}>
                        {ROLE_LABELS[s.role]} — {s.name} ({s.staffCode})
                      </option>
                    ))}
                  </optgroup>
                )}
                <optgroup label="Perfis Operacionais">
                  <option value={UserRole.VENDEDOR}>Perfil Vendedor Comercial</option>
                  <option value={UserRole.ESTOQUISTA}>Perfil Estoquista</option>
                  <option value={UserRole.FATURAMENTO}>Perfil Faturamento</option>
                </optgroup>
              </select>
              {session.isSimulatingRole && (
                <button
                  type="button"
                  onClick={() => setSimulatedIdentity(null)}
                  className="text-xs font-semibold text-[#103E70] hover:text-[#92141A] hover:underline cursor-pointer"
                >
                  Voltar à Administração Geral
                </button>
              )}
            </div>

            <span className="hidden md:inline text-slate-500">
              Unidade Matriz · Rodovia BR-040, KM 794 — Juiz de Fora/MG
            </span>
          </div>
        )}

        {/* Main Viewport */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>

        {/* Quiet Institutional Footer */}
        <footer className="hidden lg:flex items-center justify-between px-8 py-4 border-t border-[#DCE4EE] text-xs text-slate-500 bg-white">
          <span>
            Agro Real Comércio e Representação Agropecuária · BR-040, KM 794, Juiz de Fora — MG
          </span>
          <span>Revendedor Autorizado DELAVAL · Representante Comercial CRV LAGOA · (32) 99955-8451</span>
        </footer>
      </div>

      {/* Mobile Bottom Tab Bar (Thumb-Zone Ergonomics) */}
      <nav
        aria-label="Navegação móvel rápida"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-16 bg-white/95 backdrop-blur-md border-t border-[#DCE4EE] grid grid-cols-5 items-center px-1"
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
                'relative min-h-[48px] flex flex-col items-center justify-center rounded-lg transition-colors cursor-pointer',
                active ? 'text-[#103E70] font-semibold' : 'text-slate-500 hover:text-slate-900'
              )}
            >
              {active && (
                <span
                  className="absolute top-0.5 left-1/2 -translate-x-1/2 w-6 h-0.5 rounded-full bg-[#92141A]"
                  aria-hidden="true"
                />
              )}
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
            className="fixed inset-0 bg-[#0A223D]/55"
            onClick={() => setMobileDrawerOpen(false)}
          />
          <div className="relative z-10 w-[280px] max-w-[85vw] bg-[#0A223D] text-white flex flex-col h-full shadow-2xl border-r border-[#163B63]">
            <div className="h-16 px-4 flex items-center justify-between border-b border-white/10">
              <BrandLogo variant="framed" size="xs" />
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(false)}
                aria-label="Fechar menu"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-white/80 hover:text-white cursor-pointer"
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
                      'w-full min-h-[44px] flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-left cursor-pointer',
                      active
                        ? 'bg-white text-[#0A223D] font-semibold'
                        : 'text-slate-200/90 hover:bg-[#103E70]'
                    )}
                  >
                    <Icon
                      className={cn(
                        'w-4 h-4 shrink-0',
                        active ? 'text-[#92141A]' : 'text-sky-200/80'
                      )}
                    />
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
                  className="w-full min-h-[44px] flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-white/20 text-sm font-medium text-sky-100 hover:bg-white/10 cursor-pointer"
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
          <div className="divide-y divide-[#DCE4EE]">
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

      {/* Active Operator Profile Modal */}
      <Modal
        open={profileOpen}
        onClose={() => setProfileOpen(false)}
        title="Perfil e Operador Ativo"
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4 text-sm">
          <div className="space-y-1">
            <p className="text-xs text-slate-500">Operador em uso</p>
            <p className="font-semibold text-slate-900">{session.activeName}</p>
            <p className="text-xs text-slate-600">
              Função: <strong>{ROLE_LABELS[session.activeRole]}</strong> · Contato:{' '}
              <span className="font-mono">{session.activeEmail}</span>
            </p>
          </div>

          {isRealAdmin && (
            <div className="pt-3 border-t border-[#DCE4EE] space-y-1.5">
              <label className="block text-xs font-medium text-slate-700">
                Alternar operador ativo
              </label>
              <select
                aria-label="Alternar operador ativo"
                value={activeOperatorSelectValue}
                onChange={(e) => handleRoleSwitch(e.target.value)}
                className="w-full min-h-[38px] rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-slate-900 focus:border-[#103E70] focus:outline-none focus:ring-2 focus:ring-[#103E70]/20"
              >
                <option value="REAL_ADMIN">
                  {primaryAdminStaff
                    ? `Administrador — ${primaryAdminStaff.name} (${primaryAdminStaff.staffCode})`
                    : 'Administração Geral — Agro Real'}
                </option>
                {selectableStaff.length > 0 && (
                  <optgroup label="Equipe e Vendedores Cadastrados">
                    {selectableStaff.map((s) => (
                      <option key={s.id} value={s.id}>
                        {ROLE_LABELS[s.role]} — {s.name} ({s.staffCode})
                      </option>
                    ))}
                  </optgroup>
                )}
                <optgroup label="Perfis Operacionais">
                  <option value={UserRole.VENDEDOR}>Perfil Vendedor Comercial</option>
                  <option value={UserRole.ESTOQUISTA}>Perfil Estoquista</option>
                  <option value={UserRole.FATURAMENTO}>Perfil Faturamento</option>
                </optgroup>
              </select>
            </div>
          )}

          <div className="pt-3 border-t border-[#DCE4EE] text-xs text-slate-600 space-y-1">
            <p>Unidade: {settings.companyName}</p>
            <p>Localização: {settings.address}</p>
            <p>Alçada máxima de desconto: {(session.maxDiscountBps / 100).toFixed(1)}%</p>
          </div>

          {onRestartTour && (
            <div className="pt-3 border-t border-[#DCE4EE] flex items-center justify-between gap-3">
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
                <Compass className="w-4 h-4 text-[#103E70]" />
                Refazer tour
              </Button>
            </div>
          )}

          <div className="pt-4 border-t border-[#DCE4EE] flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {session.isSimulatingRole && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setSimulatedIdentity(null);
                    setProfileOpen(false);
                  }}
                >
                  Voltar à Administração Geral
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setProfileOpen(false);
                  void signOut();
                }}
              >
                <LogOut className="w-4 h-4 text-[#92141A]" />
                Sair da conta
              </Button>
            </div>
            <Button type="button" onClick={() => setProfileOpen(false)}>
              Fechar
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
