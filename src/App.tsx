/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Toaster, toast } from 'sonner';
import { LoginView } from './components/auth/LoginView';
import { AppShell } from './components/layout/AppShell';
import { OnboardingTour } from './components/onboarding/OnboardingTour';
import { Button } from './components/ui/Primitives';
import { AppProvider, useApp } from './context/AppContext';
import { canAccessSection } from './domain/permissions';
import { AppSection, Product } from './domain/types';
import { AdminGovernanceView } from './views/AdminGovernanceView';
import { CatalogAndProductsView } from './views/CatalogAndProductsView';
import { ClientsAndSuppliersView } from './views/ClientsAndSuppliersView';
import { DashboardView } from './views/DashboardView';
import { NewOrderMobileView, OrderCartLine } from './views/NewOrderMobileView';
import { OrdersAndBillingView } from './views/OrdersAndBillingView';
import { ReportsAndImportView } from './views/ReportsAndImportView';
import { StockControlView } from './views/StockControlView';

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
        <div className="min-h-screen bg-[#f8faf9] flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-xl border border-slate-200 bg-white p-6 space-y-4">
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
  const { authReady, session, dataError } = useApp();

  const [activeSection, setActiveSection] = useState<AppSection>('dashboard');
  const [selectedClientId, setSelectedClientId] = useState<string>('');
  const [cart, setCart] = useState<OrderCartLine[]>([]);
  const [tourReplayRequestId, setTourReplayRequestId] = useState<number>(0);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#f8faf9] flex flex-col items-center justify-center gap-3 p-6">
        <div className="w-8 h-8 rounded-full border-2 border-slate-300 border-t-[#14532d] animate-spin" />
        <p className="text-sm font-medium text-slate-700">
          Inicializando Agro Real Gestão...
        </p>
      </div>
    );
  }

  if (!session) {
    return <LoginView />;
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
    setSelectedClientId(clientId);
    setActiveSection('novo-pedido');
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
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
            {dataError}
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
          />
        )}

        {effectiveSection === 'pedidos' && (
          <OrdersAndBillingView mode="orders" onNavigate={setActiveSection} />
        )}

        {effectiveSection === 'faturamento' && (
          <OrdersAndBillingView
            mode="billing-queue"
            onNavigate={setActiveSection}
          />
        )}

        {effectiveSection === 'estoque' && <StockControlView />}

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
