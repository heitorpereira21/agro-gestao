import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { BRAND_LOGO_SRC, MEDIA_ASSETS } from '../../lib/mediaAssets';
import {
  OperationalClassification,
  OperationalSettings,
  Order,
  OrderStatus,
  BillingRoute,
  Product,
  UserRole,
} from '../types';

const mockUseApp = vi.fn();

vi.mock('../../context/AppContext', () => ({
  useApp: () => mockUseApp(),
}));

import { LoginView } from '../../components/auth/LoginView';
import { AppShell } from '../../components/layout/AppShell';
import { BrandLogo } from '../../components/ui/BrandLogo';
import { ProductThumbnail } from '../../components/ui/Primitives';
import { AdminGovernanceView } from '../../views/AdminGovernanceView';
import { CatalogAndProductsView } from '../../views/CatalogAndProductsView';
import { ClientsAndSuppliersView } from '../../views/ClientsAndSuppliersView';
import { DashboardView } from '../../views/DashboardView';
import { FinanceView } from '../../views/FinanceView';
import { NewOrderMobileView } from '../../views/NewOrderMobileView';
import { OrdersAndBillingView } from '../../views/OrdersAndBillingView';
import { ReportsAndImportView } from '../../views/ReportsAndImportView';
import { StockControlView } from '../../views/StockControlView';
import { WhatsAppStockReviewView } from '../../views/WhatsAppStockReviewView';

const DEFAULT_SETTINGS: OperationalSettings = {
  id: 'default',
  companyName: 'Agro Real',
  tradeRepresentationNotes: 'DeLaval / CRV Lagoa',
  phone: '(32) 3212-0000',
  address: 'BR-040 KM 794',
  allowNegativeStock: false,
  enableMultiWarehouse: true,
  requireFiscalDocForBilling: true,
  defaultMaxSellerDiscountBps: 1000,
  defaultPaymentTerms: ['À Vista PIX/Transferência', 'Boleto 30 dias'],
  updatedByName: 'Admin',
  authorizedEmails: ['hpff999@gmail.com'],
  createdByUid: 'uid_admin',
};

const SAMPLE_PRODUCT: Product = {
  id: 'prod_1',
  internalCode: 'DLV-001',
  sku: 'SKU-DLV-001',
  name: 'Teteira Silicone',
  description: 'Jogo 4x1',
  category: 'Ordenha',
  brand: 'DeLaval',
  unit: 'JG',
  barcode: '',
  imageUrl: '/src/assets/images/prod_milking_liner_1793033013793.jpg',
  salePriceCents: 38900,
  operationalClassification: OperationalClassification.ESTOQUE_PROPRIO,
  stockInitialized: true,
  physicalStock: 10,
  secondaryWarehouseStock: 0,
  reservedStock: 1,
  availableStock: 9,
  minStock: 2,
  supplierId: 'sup_1',
  supplierName: 'DeLaval',
  commercialInfo: '',
  internalNotes: '',
  maxDiscountBps: 1000,
  active: true,
  isDemo: false,
  authorizedEmails: ['hpff999@gmail.com'],
  createdByUid: 'uid_admin',
};

const SAMPLE_ORDER: Order = {
  id: 'ord_draft_1',
  orderNumber: 'PED-2026-0099',
  clientId: 'cli_1',
  clientName: 'Fazenda Santa Helena',
  clientDocument: '12.345.678/0001-90',
  clientCityState: 'Juiz de Fora/MG',
  sellerStaffId: 'stf_v1',
  sellerName: 'Vendedor Campo',
  sellerEmail: 'vendedor@agroreal.com',
  status: OrderStatus.RASCUNHO,
  billingRoute: BillingRoute.AGRO_REAL,
  itemCount: 1,
  subtotalCents: 38900,
  discountCents: 0,
  discountReason: '',
  totalCents: 38900,
  paymentTerms: 'Boleto 30 dias',
  notes: '',
  billingNotes: '',
  returnReason: 'Ajustar quantidade de teteiras',
  fiscalDocNumber: '',
  fiscalDocKey: '',
  externalPartnerRef: '',
  billedAtIso: '',
  billedByName: '',
  stockReserved: false,
  stockDeducted: false,
  hasOwnStockItems: true,
  hasOnDemandItems: false,
  hasRepresentationItems: false,
  hasThirdPartyItems: false,
  isDemo: false,
  authorizedEmails: ['hpff999@gmail.com'],
  createdByUid: 'uid_v1',
  createdAt: new Date('2026-03-10T10:00:00Z'),
};

function makeContextValue(withSession: boolean) {
  return {
    authReady: true,
    session: withSession
      ? {
          authUid: 'uid_admin',
          authEmail: 'hpff999@gmail.com',
          authDisplayName: 'Admin Agro Real',
          isRealAdmin: true,
          activeRole: UserRole.ADMINISTRADOR,
          activeName: 'Admin Agro Real',
          activeEmail: 'hpff999@gmail.com',
          activeStaffId: 'stf_admin',
          maxDiscountBps: 0,
        }
      : null,
    isRealAdmin: true,
    simulatedIdentity: null,
    setSimulatedIdentity: vi.fn(),
    signInWithGoogle: vi.fn(),
    signOut: vi.fn(),
    authError: null,
    authCooldownSeconds: 0,
    dataError: null,
    dataLoading: false,
    staffDirectory: [],
    products: [SAMPLE_PRODUCT],
    inactiveProductsLoaded: true,
    loadingInactiveProducts: false,
    ensureInactiveProductsLoaded: vi.fn(async () => []),
    productCostsMap: new Map(),
    ensureProductCostsLoaded: vi.fn(async () => {}),
    suppliers: [],
    visibleClients: [
      {
        id: 'cli_1',
        code: 'CLI-01',
        name: 'Fazenda Santa Helena',
        tradeName: '',
        documentType: 'CNPJ' as const,
        documentNumber: '12.345.678/0001-90',
        stateRegistration: '',
        contactName: '',
        phone: '',
        whatsapp: '',
        email: '',
        address: '',
        city: 'Juiz de Fora',
        state: 'MG',
        commercialInfo: '',
        allowedPaymentTerms: ['Boleto 30 dias'],
        creditLimitCents: 0,
        notes: '',
        sellerStaffId: 'stf_v1',
        sellerName: 'Vendedor Campo',
        sellerEmail: 'vendedor@agroreal.com',
        active: true,
        isDemo: false,
        authorizedEmails: ['hpff999@gmail.com'],
        createdByUid: 'uid_admin',
      },
    ],
    orders: [SAMPLE_ORDER],
    visibleOrders: [SAMPLE_ORDER],
    orderItems: [],
    orderHistory: [],
    orderDeliveries: [],
    stockMovements: [],
    financialEntries: [],
    bankAccounts: [],
    salesTargets: [],
    auditLogs: [],
    settings: DEFAULT_SETTINGS,
  };
}

describe('Regressão Bug #2 — Ordem de hooks React e renderização das views', () => {
  it('não possui chamadas de hooks React após retornos antecipados nas views e AppShell', () => {
    const viewFiles = [
      'src/components/layout/AppShell.tsx',
      'src/views/AdminGovernanceView.tsx',
      'src/views/CatalogAndProductsView.tsx',
      'src/views/StockControlView.tsx',
      'src/views/DashboardView.tsx',
      'src/views/OrdersAndBillingView.tsx',
      'src/views/NewOrderMobileView.tsx',
      'src/views/ClientsAndSuppliersView.tsx',
    ];

    const hookRegex = /\b(useState|useEffect|useMemo|useCallback|useRef|useForm)\s*\(/g;

    for (const rel of viewFiles) {
      const content = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf-8');
      const earlySessionReturnIdx = content.indexOf('if (!session) return null;');
      expect(earlySessionReturnIdx).toBeGreaterThan(-1);

      const afterEarlyReturn = content.slice(earlySessionReturnIdx);
      const hooksAfterReturn = afterEarlyReturn.match(hookRegex) ?? [];
      expect(hooksAfterReturn).toEqual([]);
    }
  });

  it('renderiza ProductThumbnail com caminho legado resolvido e sem falhar sem imagem', () => {
    const withLegacy = renderToStaticMarkup(
      React.createElement(ProductThumbnail, {
        src: '/src/assets/images/prod_milking_liner_1793033013793.jpg',
        alt: 'Teteira',
      })
    );
    expect(withLegacy).toContain(`src="${MEDIA_ASSETS.prodMilkingLiner}"`);

    const withoutImg = renderToStaticMarkup(
      React.createElement(ProductThumbnail, { src: '', alt: 'Sem imagem' })
    );
    expect(withoutImg).toContain('<svg');
  });

  it('renderiza todas as views e modos sem violação de hooks quando session === null e session !== null', () => {
    mockUseApp.mockReturnValue(makeContextValue(false));
    expect(
      renderToStaticMarkup(
        React.createElement(AppShell, {
          activeSection: 'dashboard',
          onNavigate: vi.fn(),
          cartCount: 0,
          children: React.createElement('div', null, 'child'),
        })
      )
    ).toBe('');
    expect(renderToStaticMarkup(React.createElement(DashboardView, { onNavigate: vi.fn() }))).toBe('');
    expect(
      renderToStaticMarkup(
        React.createElement(CatalogAndProductsView, {
          mode: 'catalog',
          onAddToOrderCart: vi.fn(),
        })
      )
    ).toBe('');
    expect(renderToStaticMarkup(React.createElement(StockControlView))).toBe('');
    expect(
      renderToStaticMarkup(React.createElement(AdminGovernanceView, { mode: 'audit' }))
    ).toBe('');
    expect(
      renderToStaticMarkup(React.createElement(ClientsAndSuppliersView, { mode: 'clients' }))
    ).toBe('');
    expect(
      renderToStaticMarkup(
        React.createElement(OrdersAndBillingView, { mode: 'orders', onNavigate: vi.fn() })
      )
    ).toBe('');
    expect(
      renderToStaticMarkup(
        React.createElement(NewOrderMobileView, {
          selectedClientId: 'cli_1',
          onSelectClientId: vi.fn(),
          cart: [],
          onUpdateCart: vi.fn(),
          onOrderCreated: vi.fn(),
        })
      )
    ).toBe('');

    mockUseApp.mockReturnValue(makeContextValue(true));
    expect(
      renderToStaticMarkup(
        React.createElement(AppShell, {
          activeSection: 'dashboard',
          onNavigate: vi.fn(),
          cartCount: 0,
          children: React.createElement('div', null, 'ok'),
        })
      )
    ).toContain('Agro Real');

    expect(
      renderToStaticMarkup(React.createElement(AdminGovernanceView, { mode: 'users' }))
    ).toContain('Usuários');
    expect(
      renderToStaticMarkup(React.createElement(AdminGovernanceView, { mode: 'audit' }))
    ).toContain('Auditoria');
    expect(
      renderToStaticMarkup(React.createElement(AdminGovernanceView, { mode: 'settings' }))
    ).toContain('Parâmetros');

    expect(
      renderToStaticMarkup(
        React.createElement(CatalogAndProductsView, {
          mode: 'catalog',
          onAddToOrderCart: vi.fn(),
        })
      )
    ).toContain('Teteira Silicone');

    expect(renderToStaticMarkup(React.createElement(StockControlView))).toContain(
      'Controle de Estoque'
    );
    expect(
      renderToStaticMarkup(React.createElement(DashboardView, { onNavigate: vi.fn() }))
    ).toContain('Painel Executivo Agro Real');
    expect(
      renderToStaticMarkup(React.createElement(ClientsAndSuppliersView, { mode: 'clients' }))
    ).toContain('Fazenda Santa Helena');

    const ordersHtml = renderToStaticMarkup(
      React.createElement(OrdersAndBillingView, {
        mode: 'orders',
        onNavigate: vi.fn(),
        onEditDraftOrder: vi.fn(),
      })
    );
    expect(ordersHtml).toContain('PED-2026-0099');
    expect(ordersHtml).toContain('Corrigir');

    const newOrderEditHtml = renderToStaticMarkup(
      React.createElement(NewOrderMobileView, {
        selectedClientId: 'cli_1',
        onSelectClientId: vi.fn(),
        cart: [{ productId: 'prod_1', quantity: 1, discountInput: '0,00' }],
        onUpdateCart: vi.fn(),
        onOrderCreated: vi.fn(),
        editingOrder: SAMPLE_ORDER,
        onCancelEditDraft: vi.fn(),
      })
    );
    expect(newOrderEditHtml).toContain('Editando Rascunho PED-2026-0099');
    expect(newOrderEditHtml).toContain('Reenviar Pedido');

    expect(renderToStaticMarkup(React.createElement(FinanceView))).toContain(
      'Financeiro, Caixa &amp; Boletos'
    );
    expect(
      renderToStaticMarkup(React.createElement(ReportsAndImportView, { mode: 'import' }))
    ).toContain('Importação Segura');
    expect(
      renderToStaticMarkup(React.createElement(ReportsAndImportView, { mode: 'reports' }))
    ).toContain('Relatórios Gerenciais');
    expect(renderToStaticMarkup(React.createElement(WhatsAppStockReviewView))).toContain(
      'Solicitações de Estoque via WhatsApp'
    );
  });

  it('renderiza a logo oficial Agro Real em todas as variantes e na tela de login sem distorção', () => {
    const logoFilePath = path.resolve(process.cwd(), 'public', BRAND_LOGO_SRC.replace(/^\//, ''));
    expect(fs.existsSync(logoFilePath)).toBe(true);

    const defaultLogoHtml = renderToStaticMarkup(
      React.createElement(BrandLogo, { variant: 'default', size: 'md' })
    );
    const framedLogoHtml = renderToStaticMarkup(
      React.createElement(BrandLogo, { variant: 'framed', size: 'lg' })
    );
    const compactLogoHtml = renderToStaticMarkup(
      React.createElement(BrandLogo, { variant: 'compact', size: 'xs' })
    );

    expect(defaultLogoHtml).toContain(`src="${BRAND_LOGO_SRC}"`);
    expect(defaultLogoHtml).toContain('object-contain');
    expect(framedLogoHtml).toContain('bg-white');
    expect(compactLogoHtml).toContain(`src="${BRAND_LOGO_SRC}"`);
    expect(framedLogoHtml).not.toContain('invert');

    mockUseApp.mockReturnValue(makeContextValue(false));
    const loginHtml = renderToStaticMarkup(React.createElement(LoginView));
    expect(loginHtml).toContain(`src="${BRAND_LOGO_SRC}"`);
    expect(loginHtml).toContain('Agro Real');
  });
});
