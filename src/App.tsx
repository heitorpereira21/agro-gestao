/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Toaster, toast } from 'sonner';
import { LoginView } from './components/auth/LoginView';
import { AppShell } from './components/layout/AppShell';
import { OnboardingTour } from './components/onboarding/OnboardingTour';
import { BrandLogo } from './components/ui/BrandLogo';
import { Button } from './components/ui/Primitives';
import { AppProvider, useApp } from './context/AppContext';
import { canAccessSection } from './domain/permissions';
import { AppSection, Order, Product } from './domain/types';
import { centsToDecimalInput } from './lib/utils';
import { AdminGovernanceView } from './views/AdminGovernanceView';
import { CatalogAndProductsView } from './views/CatalogAndProductsView';
import { ClientsAndSuppliersView } from './views/ClientsAndSuppliersView';
import { DashboardView } from './views/DashboardView';
import { FinanceView } from './views/FinanceView';
import { NewOrderMobileView, OrderCartLine } from './views/NewOrderMobileView';
import { OrdersAndBillingView } from './views/OrdersAndBillingView';
import { ReportsAndImportView } from './views/ReportsAndImportView';
import { StockControlView } from './views/StockControlView';
import { WhatsAppStockReviewView } from './views/WhatsAppStockReviewView';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let readable = error.message || 'Ocorreu uma falha inesperada na aplicação.';
    try {
      const parsed = JSON.parse(error.message) as { error?: string; path?: string };
      if (parsed && parsed.error) {
        readable = `Operação bloqueada pelas regras de segurança (${parsed.path ?? 'dados'}): ${parsed.error}`;
      }
    } catch {
      // Keep plain error message
    }
    return { hasError: true, message: readable };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F6F8FB] flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-xl border border-[#DCE4EE] bg-white p-6 space-y-4 shadow-xs">
            <div className="pb-3 border-b border-[#DCE4EE]">
              <BrandLogo variant="default" size="sm" />
            </div>
            <h1 className="text-lg font-bold text-slate-900 font-display">
              Proteção Operacional Acionada
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">{this.state.message}</p>
            <Button
              type="button"
              onClick={() => this.setState({ hasError: false, message: '' })}
            >
              Retornar ao Sistema
            </Button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const WorkspaceRouter: React.FC = () => {
  const { authReady, firebaseUser, session, authError, dataError, signOut, orderItems } = useApp();

  const [activeSection, setActiveSection] = useState<AppSection>('dashboard');
  const [selectedClientId, setSelectedClientId] = useState<string>('');
  const [cart, setCart] = useState<OrderCartLine[]>([]);
  const [editingDraftOrder, setEditingDraftOrder] = useState<Order | null>(null);
  const [tourReplayRequestId, setTourReplayRequestId] = useState<number>(0);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F6F8FB] flex flex-col items-center justify-center gap-5 p-6">
        <BrandLogo variant="framed" size="lg" />
        <div className="flex items-center gap-3">
          <div className="w-5 h-5 rounded-full border-2 border-[#C8DAEE] border-t-[#103E70] animate-spin" />
          <p className="text-sm font-medium text-slate-700">
            Inicializando Agro Real Gestão...
          </p>
        </div>
      </div>
    );
  }

  if (!firebaseUser) {
    return <LoginView />;
  }

  if (!session) {
    return (
      <div className="min-h-screen bg-[#F6F8FB] flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-xl border border-[#DCE4EE] bg-white p-6 space-y-4 shadow-xs">
          <div className="pb-3 border-b border-[#DCE4EE]">
            <BrandLogo variant="default" size="sm" />
          </div>
          <h1 className="text-lg font-bold text-slate-900 font-display">
            Falha ao inicializar sessão
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            {authError ||
              'Não foi possível carregar os dados da conta autenticada no momento.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => window.location.reload()}>
              Tentar novamente
            </Button>
            <Button type="button" variant="outline" onClick={() => void signOut()}>
              Sair da conta Google
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const effectiveSection: AppSection = canAccessSection(session.activeRole, activeSection)
    ? activeSection
    : 'dashboard';

  const handleAddToOrderCart = (product: Product, qty = 1) => {
    setCart((prev) => {
      const idx = prev.findIndex((i) => i.productId === product.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], quantity: next[idx].quantity + qty };
        return next;
      }
      return [...prev, { productId: product.id, quantity: qty, discountInput: '0,00' }];
    });
    toast.success(`"${product.name}" adicionado ao pedido atual.`);
  };

  const handleStartOrderForClient = (clientId: string) => {
    setEditingDraftOrder(null);
    setSelectedClientId(clientId);
    setActiveSection('novo-pedido');
  };

  const handleEditDraftOrder = (order: Order) => {
    const draftLines = orderItems
      .filter((item) => item.orderId === order.id)
      .map((item) => ({
        productId: item.productId,
        quantity: item.quantity,
        discountInput: centsToDecimalInput(item.discountCents),
      }));
    setSelectedClientId(order.clientId);
    setCart(draftLines);
    setEditingDraftOrder(order);
    setActiveSection('novo-pedido');
  };

  const handleCancelEditDraft = () => {
    setEditingDraftOrder(null);
    setCart([]);
  };

  const handleRestartTour = () => {
    setTourReplayRequestId((prev) => prev + 1);
  };

  const totalCartUnits = cart.reduce((acc, item) => acc + item.quantity, 0);

  return (
    <>
      <AppShell
        activeSection={effectiveSection}
        onNavigate={setActiveSection}
        cartCount={totalCartUnits}
        onRestartTour={handleRestartTour}
      >
        {dataError && (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 space-y-1">
            <p>{dataError}</p>
            {dataError.includes('Cota diária') && (
              <p>
                <a
                  href="https://console.firebase.google.com/project/gen-lang-client-0578324249/firestore/databases/ai-studio-agrorealgesto-636cd5e5-9b3f-4d65-bfe6-9444642ec454/data?openUpgradeDialog=true"
                  target="_blank"
                  rel="noreferrer"
                  className="underline font-semibold text-red-900"
                >
                  Abrir Console do Firestore (Upgrade / Uso)
                </a>
              </p>
            )}
          </div>
        )}

        {effectiveSection === 'dashboard' && (
          <DashboardView onNavigate={setActiveSection} />
        )}

        {effectiveSection === 'catalogo' && (
          <CatalogAndProductsView
            mode="catalog"
            onAddToOrderCart={handleAddToOrderCart}
          />
        )}

        {effectiveSection === 'produtos' && (
          <CatalogAndProductsView
            mode="admin-products"
            onAddToOrderCart={handleAddToOrderCart}
          />
        )}

        {effectiveSection === 'novo-pedido' && (
          <NewOrderMobileView
            selectedClientId={selectedClientId}
            onSelectClientId={setSelectedClientId}
            cart={cart}
            onUpdateCart={setCart}
            onOrderCreated={setActiveSection}
            editingOrder={editingDraftOrder}
            onCancelEditDraft={handleCancelEditDraft}
          />
        )}

        {effectiveSection === 'pedidos' && (
          <OrdersAndBillingView
            mode="orders"
            onNavigate={setActiveSection}
            onEditDraftOrder={handleEditDraftOrder}
          />
        )}

        {effectiveSection === 'faturamento' && (
          <OrdersAndBillingView
            mode="billing-queue"
            onNavigate={setActiveSection}
            onEditDraftOrder={handleEditDraftOrder}
          />
        )}

        {effectiveSection === 'financeiro' && <FinanceView />}

        {effectiveSection === 'estoque' && <StockControlView />}

        {effectiveSection === 'solicitacoes-whatsapp' && <WhatsAppStockReviewView />}

        {effectiveSection === 'clientes' && (
          <ClientsAndSuppliersView
            mode="clients"
            onStartOrderForClient={handleStartOrderForClient}
          />
        )}

        {effectiveSection === 'fornecedores' && (
          <ClientsAndSuppliersView mode="suppliers" />
        )}

        {effectiveSection === 'relatorios' && (
          <ReportsAndImportView mode="reports" />
        )}

        {effectiveSection === 'importacao' && (
          <ReportsAndImportView mode="import" />
        )}

        {effectiveSection === 'usuarios' && <AdminGovernanceView mode="users" />}

        {effectiveSection === 'auditoria' && (
          <AdminGovernanceView mode="audit" />
        )}

        {effectiveSection === 'configuracoes' && (
          <AdminGovernanceView mode="settings" />
        )}
      </AppShell>

      <OnboardingTour
        activeSection={effectiveSection}
        onNavigate={setActiveSection}
        replayRequestId={tourReplayRequestId}
      />
    </>
  );
};

export default function App() {
  return (
    <AppErrorBoundary>
      <AppProvider>
        <WorkspaceRouter />
        <Toaster position="top-right" richColors closeButton />
      </AppProvider>
    </AppErrorBoundary>
  );
}
