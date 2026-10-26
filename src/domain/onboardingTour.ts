import { canAccessSection, hasPermission } from './permissions';
import { ActingSession, AppSection, UserRole } from './types';

export const TOUR_WELCOME_COPY = {
  title: 'Bem-vindo ao Agro Real Gestão',
  description:
    'Conheça as principais ferramentas para organizar pedidos, acompanhar o estoque e gerenciar a operação comercial.',
  startLabel: 'Começar tour',
  dismissLabel: 'Agora não',
} as const;

export const TOUR_COMPLETION_COPY = {
  title: 'Tudo pronto!',
  description:
    'Agora você já conhece as principais áreas do Agro Real Gestão. Explore o sistema e encontre as informações de que precisa.',
  primaryLabel: 'Começar a usar',
} as const;

export type PopoverPlacement = 'bottom' | 'top' | 'right' | 'left' | 'docked-bottom' | 'docked-top' | 'center';

export interface TourStepDefinition {
  id: string;
  section: AppSection;
  title: string;
  description: string;
  /**
   * Ordered list of dedicated `[data-tour="..."]` selectors.
   * The tour highlights the first selector whose DOM element is mounted and visible.
   */
  targets: readonly string[];
  preferredPlacement: 'bottom' | 'top' | 'right' | 'left';
}

export interface ResolvedTourIdentity {
  userKey: string;
  ownerUid: string;
  staffId: string;
  role: UserRole;
  isDemo: boolean;
}

export interface BoundingRectLike {
  top: number;
  left: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

export interface ComputedPopoverLayout {
  top: number;
  left: number;
  width: number;
  placement: PopoverPlacement;
}

export interface ClampedSpotlightBox {
  top: number;
  left: number;
  width: number;
  height: number;
}

interface CandidateTourStep {
  id: string;
  resolveSection: (role: UserRole) => AppSection;
  title: string;
  description: string;
  targets: readonly string[];
  preferredPlacement: 'bottom' | 'top' | 'right' | 'left';
  isEligible: (role: UserRole) => boolean;
}

const CANDIDATE_TOUR_STEPS: readonly CandidateTourStep[] = [
  {
    id: 'dashboard',
    resolveSection: () => 'dashboard',
    title: 'Visão geral da operação',
    description:
      'Acompanhe os principais indicadores, os pedidos pendentes e os alertas importantes da Agro Real.',
    targets: ['[data-tour="dashboard"]'],
    preferredPlacement: 'bottom',
    isEligible: (role) => canAccessSection(role, 'dashboard'),
  },
  {
    id: 'products',
    resolveSection: (role) => (canAccessSection(role, 'produtos') ? 'produtos' : 'catalogo'),
    title: 'Catálogo de produtos',
    description:
      'Consulte produtos, categorias, marcas, preços e informações comerciais em um só lugar.',
    targets: [
      '[data-tour="nav-products"]',
      '[data-tour="mobile-nav-products"]',
      '[data-tour="products"]',
    ],
    preferredPlacement: 'right',
    isEligible: (role) =>
      (canAccessSection(role, 'produtos') || canAccessSection(role, 'catalogo')) &&
      hasPermission(role, 'VIEW_CATALOG') &&
      (hasPermission(role, 'MANAGE_PRODUCTS') ||
        hasPermission(role, 'CREATE_ORDER') ||
        hasPermission(role, 'MANAGE_STOCK')),
  },
  {
    id: 'stock',
    resolveSection: () => 'estoque',
    title: 'Controle de estoque',
    description:
      'Consulte saldos, acompanhe movimentações e identifique produtos que precisam de atenção.',
    targets: ['[data-tour="stock"]'],
    preferredPlacement: 'bottom',
    isEligible: (role) =>
      canAccessSection(role, 'estoque') && hasPermission(role, 'VIEW_STOCK'),
  },
  {
    id: 'stock-movements',
    resolveSection: () => 'estoque',
    title: 'Movimentações de estoque',
    description:
      'Registre entradas, saídas autorizadas, transferências e consulte o histórico completo de movimentações do estoque próprio.',
    targets: ['[data-tour="stock-movements"]', '[data-tour="stock"]'],
    preferredPlacement: 'bottom',
    isEligible: (role) =>
      canAccessSection(role, 'estoque') &&
      hasPermission(role, 'MANAGE_STOCK') &&
      !hasPermission(role, 'MANAGE_SETTINGS'),
  },
  {
    id: 'clients',
    resolveSection: () => 'clientes',
    title: 'Gestão de clientes',
    description:
      'Consulte os clientes cadastrados e visualize as informações comerciais disponíveis para sua função.',
    targets: ['[data-tour="clients"]'],
    preferredPlacement: 'bottom',
    isEligible: (role) =>
      canAccessSection(role, 'clientes') &&
      (hasPermission(role, 'CREATE_CLIENT') || hasPermission(role, 'MANAGE_ALL_CLIENTS')),
  },
  {
    id: 'new-order',
    resolveSection: () => 'novo-pedido',
    title: 'Criação de pedidos',
    description:
      'Selecione o cliente da sua carteira, adicione produtos do catálogo, valide condições comerciais e encaminhe o pedido.',
    targets: ['[data-tour="new-order"]'],
    preferredPlacement: 'bottom',
    isEligible: (role) =>
      canAccessSection(role, 'novo-pedido') &&
      hasPermission(role, 'CREATE_ORDER') &&
      !hasPermission(role, 'MANAGE_SETTINGS'),
  },
  {
    id: 'orders',
    resolveSection: () => 'pedidos',
    title: 'Pedidos comerciais',
    description:
      'Crie pedidos, adicione produtos, acompanhe os status e encaminhe as solicitações para processamento.',
    targets: ['[data-tour="orders"]'],
    preferredPlacement: 'bottom',
    isEligible: (role) =>
      canAccessSection(role, 'pedidos') &&
      (hasPermission(role, 'CREATE_ORDER') || hasPermission(role, 'APPROVE_ORDER')),
  },
  {
    id: 'billing',
    resolveSection: () => 'faturamento',
    title: 'Acompanhamento do faturamento',
    description:
      'Consulte pedidos pendentes de conferência, acompanhe o processamento e identifique possíveis pendências.',
    targets: ['[data-tour="billing"]'],
    preferredPlacement: 'bottom',
    isEligible: (role) =>
      canAccessSection(role, 'faturamento') && hasPermission(role, 'PROCESS_BILLING'),
  },
  {
    id: 'billing-processing',
    resolveSection: () => 'faturamento',
    title: 'Acompanhamento do processamento',
    description:
      'Valide descontos, registre documentos fiscais ou referências de parceria e atualize o status operacional de cada pedido.',
    targets: ['[data-tour="billing-processing"]', '[data-tour="billing"]'],
    preferredPlacement: 'top',
    isEligible: (role) =>
      canAccessSection(role, 'faturamento') &&
      hasPermission(role, 'PROCESS_BILLING') &&
      !hasPermission(role, 'MANAGE_SETTINGS'),
  },
  {
    id: 'reports',
    resolveSection: () => 'relatorios',
    title: 'Relatórios e indicadores',
    description:
      'Analise pedidos, movimentações de estoque e desempenho comercial usando os filtros disponíveis.',
    targets: ['[data-tour="reports"]'],
    preferredPlacement: 'bottom',
    isEligible: (role) =>
      canAccessSection(role, 'relatorios') &&
      hasPermission(role, 'VIEW_FINANCIAL_REPORTS') &&
      hasPermission(role, 'IMPORT_EXPORT_DATA'),
  },
];

/**
 * Builds the adaptive tour steps strictly from real RBAC section & action permissions.
 * Never returns a step whose target route is inaccessible to the user's active permissions.
 */
export function buildTourStepsForRole(role: UserRole): TourStepDefinition[] {
  return CANDIDATE_TOUR_STEPS.filter((candidate) => candidate.isEligible(role))
    .map((candidate) => {
      const section = candidate.resolveSection(role);
      return {
        id: candidate.id,
        section,
        title: candidate.title,
        description: candidate.description,
        targets: candidate.targets,
        preferredPlacement: candidate.preferredPlacement,
      };
    })
    .filter((step) => canAccessSection(role, step.section));
}

export function sanitizeTourKeySegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
}

/**
 * Resolves a deterministic, safe persistence key for the current authenticated/active user.
 * Returns null when authentication is not ready or no valid session identity exists.
 */
export function resolveTourIdentity(
  authReady: boolean,
  session: ActingSession | null,
  isOpenDemoSession: boolean
): ResolvedTourIdentity | null {
  if (!authReady || !session) return null;

  const cleanAuthUid = sanitizeTourKeySegment(session.authUid.trim());
  const cleanStaffId = sanitizeTourKeySegment(session.activeStaffId.trim());

  if (!cleanAuthUid || !cleanStaffId) {
    return null;
  }

  if (isOpenDemoSession) {
    const isDemoStaff = cleanStaffId.startsWith('demo_');
    return {
      userKey: `${isDemoStaff ? 'demo' : 'op'}_${cleanStaffId}`.slice(0, 128),
      ownerUid: cleanAuthUid,
      staffId: cleanStaffId,
      role: session.activeRole,
      isDemo: isDemoStaff,
    };
  }

  if (session.isSimulatingRole) {
    return {
      userKey: `sim_${cleanAuthUid}_${cleanStaffId}`.slice(0, 128),
      ownerUid: cleanAuthUid,
      staffId: cleanStaffId,
      role: session.activeRole,
      isDemo: cleanStaffId.startsWith('demo_'),
    };
  }

  return {
    userKey: `uid_${cleanAuthUid}`.slice(0, 128),
    ownerUid: cleanAuthUid,
    staffId: cleanStaffId,
    role: session.activeRole,
    isDemo: false,
  };
}

/**
 * Resolves the safe resumption step index when returning to an in-progress tour.
 * Returns `steps.length` when the saved step is `'completion'`.
 */
export function resolveResumedStepIndex(
  steps: readonly TourStepDefinition[],
  savedStepId: string,
  savedStepIndex: number
): number {
  if (steps.length === 0) return 0;
  if (savedStepId === 'completion') {
    return steps.length;
  }
  const byId = steps.findIndex((s) => s.id === savedStepId);
  if (byId >= 0) {
    return byId;
  }
  if (Number.isInteger(savedStepIndex) && savedStepIndex >= 0) {
    return Math.min(savedStepIndex, steps.length - 1);
  }
  return 0;
}

/**
 * Clamps a target element's bounding rectangle so the spotlight frame always stays
 * cleanly inside the visible viewport, even for tall dashboard/table containers.
 */
export function computeClampedSpotlightBox(
  targetRect: BoundingRectLike,
  viewport: ViewportSize,
  padding = 8
): ClampedSpotlightBox {
  const safeTopMargin = 8;
  const safeBottomMargin = viewport.width < 1024 ? 72 : 12;
  const safeSideMargin = 8;

  const rawLeft = targetRect.left - padding;
  const rawRight = targetRect.right + padding;
  const rawTop = targetRect.top - padding;
  const rawBottom = targetRect.bottom + padding;

  const left = Math.max(safeSideMargin, Math.min(rawLeft, viewport.width - safeSideMargin - 24));
  const right = Math.min(viewport.width - safeSideMargin, Math.max(left + 24, rawRight));
  const top = Math.max(safeTopMargin, Math.min(rawTop, viewport.height - safeBottomMargin - 24));
  const bottom = Math.min(viewport.height - safeBottomMargin, Math.max(top + 24, rawBottom));

  return {
    top: Math.round(top),
    left: Math.round(left),
    width: Math.round(Math.max(24, right - left)),
    height: Math.round(Math.max(24, bottom - top)),
  };
}

/**
 * Computes collision-free, viewport-bounded coordinates for the tour popover card
 * across mobile (<640px), tablet, and desktop viewports.
 */
export function computeFloatingCardPlacement(params: {
  spotlight: ClampedSpotlightBox | null;
  cardHeight: number;
  viewport: ViewportSize;
  preferredPlacement: 'bottom' | 'top' | 'right' | 'left';
}): ComputedPopoverLayout {
  const { spotlight, cardHeight, viewport, preferredPlacement } = params;
  const margin = 16;
  const gap = 14;
  const safeCardHeight = Math.max(180, cardHeight || 228);

  // Mobile layout (< 640px): dock cleanly at top or above mobile bottom nav bar
  if (viewport.width < 640) {
    const mobileBottomNavHeight = 68;
    const width = Math.max(260, viewport.width - 24);
    const left = 12;

    if (!spotlight) {
      const centeredTop = Math.max(
        margin,
        Math.round((viewport.height - mobileBottomNavHeight - safeCardHeight) / 2)
      );
      return { top: centeredTop, left, width, placement: 'center' };
    }

    const spotlightCenterY = spotlight.top + spotlight.height / 2;
    const dockAtBottomTop = Math.max(
      margin,
      viewport.height - mobileBottomNavHeight - safeCardHeight - 10
    );

    if (spotlightCenterY <= viewport.height * 0.48) {
      return {
        top: Math.round(dockAtBottomTop),
        left,
        width,
        placement: 'docked-bottom',
      };
    }

    return {
      top: 68,
      left,
      width,
      placement: 'docked-top',
    };
  }

  const cardWidth = Math.min(384, viewport.width - margin * 2);
  const bottomReserve = viewport.width < 1024 ? 76 : margin;
  const maxTop = Math.max(margin, viewport.height - bottomReserve - safeCardHeight);
  const maxLeft = Math.max(margin, viewport.width - margin - cardWidth);

  if (!spotlight) {
    return {
      top: Math.round(Math.max(margin, Math.min(maxTop, (viewport.height - safeCardHeight) / 2))),
      left: Math.round(Math.max(margin, Math.min(maxLeft, (viewport.width - cardWidth) / 2))),
      width: cardWidth,
      placement: 'center',
    };
  }

  const spaceBelow = viewport.height - bottomReserve - (spotlight.top + spotlight.height + gap);
  const spaceAbove = spotlight.top - gap - margin;
  const spaceRight = viewport.width - margin - (spotlight.left + spotlight.width + gap);
  const spaceLeft = spotlight.left - gap - margin;

  const order: Array<'bottom' | 'top' | 'right' | 'left'> = [
    preferredPlacement,
    'bottom',
    'right',
    'top',
    'left',
  ];

  for (const candidate of order) {
    if (candidate === 'right' && spaceRight >= cardWidth) {
      const top = Math.max(margin, Math.min(maxTop, spotlight.top));
      const left = Math.min(maxLeft, spotlight.left + spotlight.width + gap);
      return { top: Math.round(top), left: Math.round(left), width: cardWidth, placement: 'right' };
    }
    if (candidate === 'left' && spaceLeft >= cardWidth) {
      const top = Math.max(margin, Math.min(maxTop, spotlight.top));
      const left = Math.max(margin, spotlight.left - cardWidth - gap);
      return { top: Math.round(top), left: Math.round(left), width: cardWidth, placement: 'left' };
    }
    if (candidate === 'bottom' && spaceBelow >= safeCardHeight) {
      const top = Math.min(maxTop, spotlight.top + spotlight.height + gap);
      const left = Math.max(margin, Math.min(maxLeft, spotlight.left));
      return { top: Math.round(top), left: Math.round(left), width: cardWidth, placement: 'bottom' };
    }
    if (candidate === 'top' && spaceAbove >= safeCardHeight) {
      const top = Math.max(margin, spotlight.top - safeCardHeight - gap);
      const left = Math.max(margin, Math.min(maxLeft, spotlight.left));
      return { top: Math.round(top), left: Math.round(left), width: cardWidth, placement: 'top' };
    }
  }

  // Large container fallback (e.g., full-section spotlight): anchor cleanly at bottom-right
  return {
    top: Math.round(maxTop),
    left: Math.round(maxLeft),
    width: cardWidth,
    placement: 'docked-bottom',
  };
}
