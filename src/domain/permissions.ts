import { AppSection, Client, Order, OrderStatus, UserRole } from './types';

export type PermissionAction =
  | 'MANAGE_USERS'
  | 'MANAGE_SETTINGS'
  | 'VIEW_AUDIT_LOGS'
  | 'MANAGE_PRODUCTS'
  | 'VIEW_COST_PRICE'
  | 'VIEW_CATALOG'
  | 'MANAGE_SUPPLIERS'
  | 'MANAGE_ALL_CLIENTS'
  | 'CREATE_CLIENT'
  | 'CREATE_ORDER'
  | 'APPROVE_ORDER'
  | 'PROCESS_BILLING'
  | 'MANAGE_STOCK'
  | 'APPROVE_WHATSAPP_STOCK_REQUESTS'
  | 'VIEW_STOCK'
  | 'IMPORT_EXPORT_DATA'
  | 'MANAGE_FINANCE'
  | 'VIEW_FINANCIAL_REPORTS'
  | 'VIEW_OPERATIONAL_REPORTS';

const ROLE_PERMISSIONS: Record<UserRole, ReadonlySet<PermissionAction>> = {
  [UserRole.ADMINISTRADOR]: new Set<PermissionAction>([
    'MANAGE_USERS',
    'MANAGE_SETTINGS',
    'VIEW_AUDIT_LOGS',
    'MANAGE_PRODUCTS',
    'VIEW_COST_PRICE',
    'VIEW_CATALOG',
    'MANAGE_SUPPLIERS',
    'MANAGE_ALL_CLIENTS',
    'CREATE_CLIENT',
    'CREATE_ORDER',
    'APPROVE_ORDER',
    'PROCESS_BILLING',
    'MANAGE_STOCK',
    'APPROVE_WHATSAPP_STOCK_REQUESTS',
    'VIEW_STOCK',
    'IMPORT_EXPORT_DATA',
    'MANAGE_FINANCE',
    'VIEW_FINANCIAL_REPORTS',
    'VIEW_OPERATIONAL_REPORTS',
  ]),
  [UserRole.VENDEDOR]: new Set<PermissionAction>([
    'VIEW_CATALOG',
    'CREATE_CLIENT',
    'CREATE_ORDER',
  ]),
  [UserRole.ESTOQUISTA]: new Set<PermissionAction>([
    'VIEW_CATALOG',
    'MANAGE_STOCK',
    'VIEW_STOCK',
    'VIEW_OPERATIONAL_REPORTS',
  ]),
  [UserRole.FATURAMENTO]: new Set<PermissionAction>([
    'VIEW_CATALOG',
    'VIEW_STOCK',
    'PROCESS_BILLING',
    'APPROVE_ORDER',
    'VIEW_FINANCIAL_REPORTS',
    'VIEW_OPERATIONAL_REPORTS',
  ]),
};

const ROLE_SECTIONS: Record<UserRole, ReadonlySet<AppSection>> = {
  [UserRole.ADMINISTRADOR]: new Set<AppSection>([
    'dashboard',
    'catalogo',
    'novo-pedido',
    'pedidos',
    'faturamento',
    'financeiro',
    'estoque',
    'solicitacoes-whatsapp',
    'clientes',
    'produtos',
    'fornecedores',
    'relatorios',
    'importacao',
    'usuarios',
    'auditoria',
    'configuracoes',
  ]),
  [UserRole.VENDEDOR]: new Set<AppSection>([
    'dashboard',
    'catalogo',
    'novo-pedido',
    'pedidos',
    'clientes',
  ]),
  [UserRole.ESTOQUISTA]: new Set<AppSection>([
    'dashboard',
    'estoque',
    'catalogo',
    'relatorios',
  ]),
  [UserRole.FATURAMENTO]: new Set<AppSection>([
    'dashboard',
    'faturamento',
    'financeiro',
    'pedidos',
    'clientes',
    'catalogo',
    'relatorios',
  ]),
};

export class AuthorizationError extends Error {
  public readonly code = 'FORBIDDEN';
  constructor(message: string) {
    super(message);
    this.name = 'AuthorizationError';
  }
}

export function hasPermission(role: UserRole, action: PermissionAction): boolean {
  return ROLE_PERMISSIONS[role]?.has(action) ?? false;
}

export function assertPermission(role: UserRole, action: PermissionAction, contextLabel?: string): void {
  if (!hasPermission(role, action)) {
    throw new AuthorizationError(
      `Acesso negado: o perfil ${role} não possui permissão para ${contextLabel ?? action}.`
    );
  }
}

export function canAccessSection(role: UserRole, section: AppSection): boolean {
  return ROLE_SECTIONS[role]?.has(section) ?? false;
}

export function canViewCostPrice(role: UserRole): boolean {
  return hasPermission(role, 'VIEW_COST_PRICE');
}

export function canAccessClientRecord(
  role: UserRole,
  actorEmail: string,
  actorStaffId: string,
  client: Pick<Client, 'sellerEmail' | 'sellerStaffId'>
): boolean {
  if (role === UserRole.ADMINISTRADOR || role === UserRole.FATURAMENTO) {
    return true;
  }
  if (role === UserRole.VENDEDOR) {
    return (
      (Boolean(actorEmail) && client.sellerEmail.toLowerCase() === actorEmail.toLowerCase()) ||
      (Boolean(actorStaffId) && client.sellerStaffId === actorStaffId)
    );
  }
  return false;
}

export function canAccessOrderRecord(
  role: UserRole,
  actorEmail: string,
  actorStaffId: string,
  order: Pick<Order, 'sellerEmail' | 'sellerStaffId'>
): boolean {
  if (role === UserRole.ADMINISTRADOR || role === UserRole.FATURAMENTO || role === UserRole.ESTOQUISTA) {
    return true;
  }
  if (role === UserRole.VENDEDOR) {
    return (
      (Boolean(actorEmail) && order.sellerEmail.toLowerCase() === actorEmail.toLowerCase()) ||
      (Boolean(actorStaffId) && order.sellerStaffId === actorStaffId)
    );
  }
  return false;
}

export function canSellerEditOrderContents(role: UserRole, status: OrderStatus): boolean {
  if (role === UserRole.ADMINISTRADOR) {
    return status === OrderStatus.RASCUNHO;
  }
  if (role === UserRole.VENDEDOR) {
    return status === OrderStatus.RASCUNHO;
  }
  return false;
}

/**
 * Returns valid target statuses from a given current status for a specific user role.
 * Enforces controlled commercial & billing workflow transitions.
 */
export function getAllowedStatusTransitions(
  role: UserRole,
  currentStatus: OrderStatus
): OrderStatus[] {
  // Terminal states are locked for non-admins; even admins preserve historical records rather than reopening arbitrarily
  if (
    currentStatus === OrderStatus.CONCLUIDO ||
    currentStatus === OrderStatus.CANCELADO ||
    currentStatus === OrderStatus.RECUSADO
  ) {
    return [];
  }

  switch (currentStatus) {
    case OrderStatus.RASCUNHO:
      if (role === UserRole.VENDEDOR || role === UserRole.ADMINISTRADOR) {
        return [OrderStatus.ENVIADO, OrderStatus.CANCELADO];
      }
      return [];

    case OrderStatus.ENVIADO:
      if (role === UserRole.VENDEDOR) {
        // Seller can only request cancellation before approval/billing; cannot mark approved/billed
        return [OrderStatus.CANCELADO];
      }
      if (role === UserRole.FATURAMENTO || role === UserRole.ADMINISTRADOR) {
        return [
          OrderStatus.EM_ANALISE,
          OrderStatus.AGUARDANDO_DISPONIBILIDADE,
          OrderStatus.AGUARDANDO_FATURAMENTO,
          OrderStatus.RASCUNHO, // Devolver para correção do vendedor
          OrderStatus.RECUSADO,
          OrderStatus.CANCELADO,
        ];
      }
      if (role === UserRole.ESTOQUISTA) {
        return [OrderStatus.AGUARDANDO_DISPONIBILIDADE, OrderStatus.AGUARDANDO_FATURAMENTO];
      }
      return [];

    case OrderStatus.EM_ANALISE:
      if (role === UserRole.FATURAMENTO || role === UserRole.ADMINISTRADOR) {
        return [
          OrderStatus.AGUARDANDO_DISPONIBILIDADE,
          OrderStatus.AGUARDANDO_FATURAMENTO,
          OrderStatus.RASCUNHO, // Devolver para correção
          OrderStatus.RECUSADO,
          OrderStatus.CANCELADO,
        ];
      }
      return [];

    case OrderStatus.AGUARDANDO_DISPONIBILIDADE:
      if (role === UserRole.ESTOQUISTA) {
        return [OrderStatus.AGUARDANDO_FATURAMENTO];
      }
      if (role === UserRole.FATURAMENTO || role === UserRole.ADMINISTRADOR) {
        return [
          OrderStatus.AGUARDANDO_FATURAMENTO,
          OrderStatus.RASCUNHO,
          OrderStatus.CANCELADO,
        ];
      }
      return [];

    case OrderStatus.AGUARDANDO_FATURAMENTO:
      if (role === UserRole.FATURAMENTO || role === UserRole.ADMINISTRADOR) {
        return [
          OrderStatus.FATURADO,
          OrderStatus.EM_ANALISE, // Retornar para revisão comercial
          OrderStatus.RASCUNHO,   // Devolver para correção do vendedor
          OrderStatus.CANCELADO,
        ];
      }
      return [];

    case OrderStatus.FATURADO:
      if (role === UserRole.FATURAMENTO || role === UserRole.ADMINISTRADOR) {
        return [OrderStatus.CONCLUIDO, OrderStatus.CANCELADO];
      }
      return [];

    default:
      return [];
  }
}
