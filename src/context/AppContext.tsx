import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import { canAccessClientRecord, canAccessOrderRecord } from '../domain/permissions';
import {
  ActingSession,
  AuditLog,
  BankAccount,
  Client,
  FinancialEntry,
  OperationalSettings,
  Order,
  OrderDelivery,
  OrderHistoryEntry,
  OrderItem,
  Product,
  ProductCost,
  SalesTarget,
  StaffMember,
  StockMovement,
  Supplier,
  UserProfile,
  UserRole,
} from '../domain/types';
import { auth, db, googleAuthProvider, OperationType } from '../lib/firebase';
import { toValidDate } from '../lib/utils';
import { DEMO_WORKSPACE_UID } from '../services/demoSeedService';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  ensureAuthenticatedUserProfile,
} from '../services/firestoreService';

export interface SimulatedIdentity {
  role: UserRole;
  name: string;
  email: string;
  staffId: string;
  maxDiscountBps: number;
}

interface AppContextValue {
  authReady: boolean;
  firebaseUser: FirebaseUser | null;
  userProfile: UserProfile | null;
  isRealAdmin: boolean;
  isOpenDemoSession: boolean;
  session: ActingSession | null;
  simulatedIdentity: SimulatedIdentity | null;
  setSimulatedIdentity: (identity: SimulatedIdentity | null) => void;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  authError: string | null;
  authCooldownSeconds: number;
  dataLoading: boolean;
  dataError: string | null;
  products: Product[];
  inactiveProductsLoaded: boolean;
  loadingInactiveProducts: boolean;
  ensureInactiveProductsLoaded: () => Promise<Product[]>;
  productCostsMap: Map<string, ProductCost>;
  ensureProductCostsLoaded: (productIds: string[], forceRefresh?: boolean) => Promise<void>;
  clients: Client[];
  visibleClients: Client[];
  orders: Order[];
  visibleOrders: Order[];
  orderItems: OrderItem[];
  orderHistory: OrderHistoryEntry[];
  orderDeliveries: OrderDelivery[];
  stockMovements: StockMovement[];
  financialEntries: FinancialEntry[];
  bankAccounts: BankAccount[];
  salesTargets: SalesTarget[];
  suppliers: Supplier[];
  staffDirectory: StaffMember[];
  auditLogs: AuditLog[];
  settings: OperationalSettings;
}

const DEFAULT_SETTINGS: OperationalSettings = {
  id: 'global',
  companyName: 'Agro Real Comércio e Representação Agropecuária',
  legalName: 'Z.I.M REPRESENTAÇÃO COMERCIAL LTDA',
  cnpj: '23.553.651/0001-04',
  stateRegistration: '0045981560045',
  email: 'agroreal23@gmail.com',
  cep: '36033-005',
  tradeRepresentationNotes:
    'Segmentos: Comércio e representação agropecuária · Revendedor autorizado DELAVAL · Representante comercial CRV LAGOA',
  phone: '(32) 99955-8451',
  address: 'ROD BR-040, 0 - KM 794 - SALVATERRA - Juiz de Fora/MG',
  allowNegativeStock: false,
  enableMultiWarehouse: true,
  requireFiscalDocForBilling: true,
  defaultMaxSellerDiscountBps: 800,
  defaultPaymentTerms: [
    'À Vista PIX/Transferência',
    'Boleto 15 dias',
    'Boleto 30 dias',
    'Boleto 30/60 dias',
    'Faturamento Direto Representada',
    'Faturamento Direto Fornecedor',
  ],
  annualSalesGoalCents: 329500000,
  monthlySalesGoalCents: 27458333,
  quarterlySalesGoalCents: 82375000,
  updatedByName: 'Sistema',
  authorizedEmails: [BOOTSTRAPPED_ADMIN_EMAIL],
  createdByUid: DEMO_WORKSPACE_UID,
};

const AppContext = createContext<AppContextValue | undefined>(undefined);

function sortByCreatedAtDesc<T extends { createdAt?: unknown }>(list: T[]): T[] {
  return [...list].sort((a, b) => {
    const da = toValidDate(a.createdAt)?.getTime() ?? 0;
    const dbTime = toValidDate(b.createdAt)?.getTime() ?? 0;
    return dbTime - da;
  });
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [isRealAdmin, setIsRealAdmin] = useState(true);
  const [simulatedIdentity, setSimulatedIdentity] = useState<SimulatedIdentity | null>(null);

  const [authError, setAuthError] = useState<string | null>(null);
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [cooldownUntil, setCooldownUntil] = useState<number>(0);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());

  const [dataLoading, setDataLoading] = useState(true);
  const [dataError, setDataError] = useState<string | null>(null);

  const [activeProducts, setActiveProducts] = useState<Product[]>([]);
  const [inactiveProducts, setInactiveProducts] = useState<Product[]>([]);
  const [inactiveProductsLoaded, setInactiveProductsLoaded] = useState(false);
  const [loadingInactiveProducts, setLoadingInactiveProducts] = useState(false);
  const [productCosts, setProductCosts] = useState<ProductCost[]>([]);
  const requestedCostIdsRef = useRef<Set<string>>(new Set());
  const [clients, setClients] = useState<Client[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [orderItems, setOrderItems] = useState<OrderItem[]>([]);
  const [orderHistory, setOrderHistory] = useState<OrderHistoryEntry[]>([]);
  const [orderDeliveries, setOrderDeliveries] = useState<OrderDelivery[]>([]);
  const [stockMovements, setStockMovements] = useState<StockMovement[]>([]);
  const [financialEntries, setFinancialEntries] = useState<FinancialEntry[]>([]);
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [salesTargets, setSalesTargets] = useState<SalesTarget[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [staffDirectory, setStaffDirectory] = useState<StaffMember[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [settings, setSettings] = useState<OperationalSettings>(DEFAULT_SETTINGS);

  const isOpenDemoSession = !firebaseUser;

  // Cooldown ticker for authentication rate limiting
  useEffect(() => {
    if (cooldownUntil <= Date.now()) return;
    const timer = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [cooldownUntil]);

  const authCooldownSeconds = Math.max(0, Math.ceil((cooldownUntil - nowTick) / 1000));

  // Track Firebase Auth session (optional while login gate is disabled for demonstration)
  useEffect(() => {
    let isMounted = true;
    let resolvedOnce = false;
    const authSafetyTimer = window.setTimeout(() => {
      if (isMounted && !resolvedOnce) {
        setAuthReady(true);
      }
    }, 4500);

    const unsub = onAuthStateChanged(auth, async (user) => {
      if (!isMounted) return;
      resolvedOnce = true;
      window.clearTimeout(authSafetyTimer);
      setFirebaseUser(user);
      requestedCostIdsRef.current.clear();
      setProductCosts([]);
      setInactiveProducts([]);
      setInactiveProductsLoaded(false);

      if (!user) {
        setUserProfile(null);
        // In temporary open demonstration mode (no login), allow full profile switching
        setIsRealAdmin(true);
        setAuthReady(true);
        return;
      }

      const email = (user.email ?? '').trim().toLowerCase();
      const isBootstrapped = email === BOOTSTRAPPED_ADMIN_EMAIL;

      try {
        const synced = await Promise.race([
          ensureAuthenticatedUserProfile({
            uid: user.uid,
            email: user.email ?? '',
            displayName: user.displayName ?? '',
          }),
          new Promise<never>((_, reject) =>
            window.setTimeout(() => reject(new Error('SYNC_TIMEOUT')), 5000)
          ),
        ]);
        if (!isMounted) return;
        setUserProfile(synced.profile);
        setIsRealAdmin(synced.isAdminUser);
        setAuthError(null);
      } catch (err) {
        if (!isMounted) return;
        console.error('Erro ao sincronizar perfil:', err);
        const msg = err instanceof Error ? err.message : String(err);
        const isQuota =
          msg.includes('resource-exhausted') ||
          msg.includes('Quota exceeded') ||
          msg.includes('RESOURCE_EXHAUSTED');

        // Fallback profile so the workspace renders cleanly instead of hanging on spinner
        setUserProfile({
          id: user.uid,
          uid: user.uid,
          displayName: user.displayName || email.split('@')[0] || 'Usuário Agro Real',
          role: isBootstrapped ? UserRole.ADMINISTRADOR : UserRole.VENDEDOR,
          sellerCode: isBootstrapped ? 'ADM-01' : 'VEND-LOCAL',
          region: 'Juiz de Fora — MG',
          commissionRateBps: isBootstrapped ? 0 : 300,
          maxDiscountBps: isBootstrapped ? 5000 : 800,
          active: true,
          isDemo: false,
          createdByUid: user.uid,
        });
        setIsRealAdmin(isBootstrapped);
        setAuthError(null);
        if (isQuota) {
          setDataError(
            'Cota diária gratuita de leituras do Firestore atingida. Os dados voltam automaticamente após a reinicialização diária (meia-noite Horário do Pacífico) ou ao atualizar o plano no Firebase Console.'
          );
        } else {
          setDataError(
            'Não foi possível sincronizar o perfil no Firestore no momento. Operando em modo de contingência.'
          );
        }
      } finally {
        if (isMounted) {
          setAuthReady(true);
        }
      }
    });
    return () => {
      isMounted = false;
      window.clearTimeout(authSafetyTimer);
      unsub();
    };
  }, []);

  // Real-time Firestore subscriptions (works both in Open Demo Mode and Authenticated Mode)
  useEffect(() => {
    if (!authReady) return;
    // If a Google user is signing in, wait until userProfile finishes syncing
    if (firebaseUser && !userProfile) return;

    let active = true;
    setDataLoading(true);
    setDataError(null);

    const isDemoGuest = !firebaseUser;
    const effectiveAuthEmail = isDemoGuest
      ? BOOTSTRAPPED_ADMIN_EMAIL
      : (firebaseUser.email ?? '').toLowerCase();
    const isBootstrappedReal = !isDemoGuest && effectiveAuthEmail === BOOTSTRAPPED_ADMIN_EMAIL;

    const reportListenerError = (path: string) => (err: unknown) => {
      if (!active) return;
      const errObj = {
        error: err instanceof Error ? err.message : String(err),
        code: typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '',
        operationType: OperationType.LIST,
        path,
        userId: firebaseUser?.uid ?? DEMO_WORKSPACE_UID,
      };
      console.error('Firestore Error: ', JSON.stringify(errObj));

      const isQuotaError =
        errObj.code === 'resource-exhausted' ||
        errObj.error.includes('Quota exceeded') ||
        errObj.error.includes('RESOURCE_EXHAUSTED');

      if (isQuotaError) {
        setDataError(
          'Cota diária gratuita de leituras do Firestore atingida. Os dados voltam automaticamente após a reinicialização diária (meia-noite Horário do Pacífico) ou ao atualizar o plano no Firebase Console.'
        );
      } else if (errObj.code === 'permission-denied') {
        setDataError((prev) =>
          prev && prev.includes('Cota diária')
            ? prev
            : `Falha na leitura em tempo real (${path}). Verifique suas permissões.`
        );
      } else {
        setDataError((prev) =>
          prev && prev.includes('Cota diária')
            ? prev
            : `Falha na leitura em tempo real (${path}). Verifique sua conexão e tente novamente.`
        );
      }
      setDataLoading(false);
    };

    const loadingSafetyTimer = window.setTimeout(() => {
      if (active) {
        setDataLoading(false);
      }
    }, 5000);

    const unsubscribers: Array<() => void> = [
      () => window.clearTimeout(loadingSafetyTimer),
    ];

    // 1. Active Products only in real-time (~1.2k docs instead of 11.5k to preserve read quota)
    const productsQuery = isBootstrappedReal
      ? query(collection(db, 'products'), where('active', '==', true), limit(2500))
      : query(
          collection(db, 'products'),
          where('authorizedEmails', 'array-contains', effectiveAuthEmail),
          where('active', '==', true),
          limit(2500)
        );
    unsubscribers.push(
      onSnapshot(
        productsQuery,
        (snap) => {
          setActiveProducts(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<Product, 'id'>) }))
              .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
          );
          setDataLoading(false);
        },
        reportListenerError('products')
      )
    );

    // 2. Suppliers
    const suppliersQuery = isBootstrappedReal
      ? query(collection(db, 'suppliers'), limit(200))
      : query(
          collection(db, 'suppliers'),
          where('authorizedEmails', 'array-contains', effectiveAuthEmail),
          limit(200)
        );
    unsubscribers.push(
      onSnapshot(
        suppliersQuery,
        (snap) => {
          setSuppliers(
            snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Supplier, 'id'>) }))
          );
        },
        reportListenerError('suppliers')
      )
    );

    // 3. Staff Directory (bounded)
    const staffQuery = isBootstrappedReal
      ? query(collection(db, 'staff_directory'), limit(200))
      : query(
          collection(db, 'staff_directory'),
          where('authorizedEmails', 'array-contains', effectiveAuthEmail),
          limit(200)
        );
    unsubscribers.push(
      onSnapshot(
        staffQuery,
        (snap) => {
          if (!active) return;
          setStaffDirectory(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<StaffMember, 'id'>) }))
              .sort((a, b) => a.staffCode.localeCompare(b.staffCode))
          );
        },
        reportListenerError('staff_directory')
      )
    );

    // 4. Clients (bounded)
    const clientsQuery = isBootstrappedReal
      ? query(collection(db, 'clients'), limit(2500))
      : !isDemoGuest && userProfile?.role === UserRole.VENDEDOR
        ? query(
            collection(db, 'clients'),
            where('sellerEmail', '==', effectiveAuthEmail),
            limit(2500)
          )
        : query(
            collection(db, 'clients'),
            where('authorizedEmails', 'array-contains', effectiveAuthEmail),
            limit(2500)
          );
    unsubscribers.push(
      onSnapshot(
        clientsQuery,
        (snap) => {
          if (!active) return;
          setClients(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<Client, 'id'>) }))
              .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
          );
        },
        reportListenerError('clients')
      )
    );

    // 5. Orders (bounded)
    const ordersQuery = isBootstrappedReal
      ? query(collection(db, 'orders'), limit(1500))
      : !isDemoGuest && userProfile?.role === UserRole.VENDEDOR
        ? query(
            collection(db, 'orders'),
            where('sellerEmail', '==', effectiveAuthEmail),
            limit(1500)
          )
        : query(
            collection(db, 'orders'),
            where('authorizedEmails', 'array-contains', effectiveAuthEmail),
            limit(1500)
          );
    unsubscribers.push(
      onSnapshot(
        ordersQuery,
        (snap) => {
          if (!active) return;
          setOrders(
            sortByCreatedAtDesc(
              snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Order, 'id'>) }))
            )
          );
        },
        reportListenerError('orders')
      )
    );

    // 6. Order Items (bounded)
    const itemsQuery = isBootstrappedReal
      ? query(collection(db, 'order_items'), limit(6000))
      : query(
          collection(db, 'order_items'),
          where('authorizedEmails', 'array-contains', effectiveAuthEmail),
          limit(6000)
        );
    unsubscribers.push(
      onSnapshot(
        itemsQuery,
        (snap) => {
          if (!active) return;
          setOrderItems(
            snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<OrderItem, 'id'>) }))
          );
        },
        reportListenerError('order_items')
      )
    );

    // 7. Order History (bounded)
    const historyQuery = isBootstrappedReal
      ? query(collection(db, 'order_history'), limit(3000))
      : query(
          collection(db, 'order_history'),
          where('authorizedEmails', 'array-contains', effectiveAuthEmail),
          limit(3000)
        );
    unsubscribers.push(
      onSnapshot(
        historyQuery,
        (snap) => {
          if (!active) return;
          setOrderHistory(
            sortByCreatedAtDesc(
              snap.docs.map((d) => ({
                id: d.id,
                ...(d.data() as Omit<OrderHistoryEntry, 'id'>),
              }))
            )
          );
        },
        reportListenerError('order_history')
      )
    );

    // 8. Stock Movements (bounded to save daily quota)
    const movementsQuery = isBootstrappedReal
      ? query(collection(db, 'stock_movements'), limit(2000))
      : query(
          collection(db, 'stock_movements'),
          where('authorizedEmails', 'array-contains', effectiveAuthEmail),
          limit(2000)
        );
    unsubscribers.push(
      onSnapshot(
        movementsQuery,
        (snap) => {
          setStockMovements(
            sortByCreatedAtDesc(
              snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StockMovement, 'id'>) }))
            )
          );
        },
        reportListenerError('stock_movements')
      )
    );

    // 9. Settings
    const settingsQuery = isBootstrappedReal
      ? query(collection(db, 'settings'), limit(10))
      : query(
          collection(db, 'settings'),
          where('authorizedEmails', 'array-contains', effectiveAuthEmail),
          limit(10)
        );
    unsubscribers.push(
      onSnapshot(
        settingsQuery,
        (snap) => {
          const globalDoc = snap.docs.find((d) => d.id === 'global') ?? snap.docs[0];
          if (globalDoc) {
            setSettings({
              id: globalDoc.id,
              ...(globalDoc.data() as Omit<OperationalSettings, 'id'>),
            });
          }
        },
        reportListenerError('settings')
      )
    );

    // 10. Restricted Admin-Only Collections (Audit Logs bounded; Product Costs lazy-loaded on demand)
    if (isBootstrappedReal || isDemoGuest) {
      const auditsQuery = isBootstrappedReal
        ? query(collection(db, 'audit_logs'), limit(500))
        : query(
            collection(db, 'audit_logs'),
            where('authorizedEmails', 'array-contains', BOOTSTRAPPED_ADMIN_EMAIL),
            limit(500)
          );

      unsubscribers.push(
        onSnapshot(
          auditsQuery,
          (snap) => {
            if (!active) return;
            setAuditLogs(
              sortByCreatedAtDesc(
                snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLog, 'id'>) }))
              )
            );
          },
          reportListenerError('audit_logs')
        )
      );
    } else {
      setAuditLogs([]);
    }

    // 11. Partial Post-NF-e Order Deliveries (bounded)
    const deliveriesQuery = isBootstrappedReal
      ? query(collection(db, 'order_deliveries'), limit(2000))
      : query(
          collection(db, 'order_deliveries'),
          where('authorizedEmails', 'array-contains', effectiveAuthEmail),
          limit(2000)
        );
    unsubscribers.push(
      onSnapshot(
        deliveriesQuery,
        (snap) => {
          if (!active) return;
          setOrderDeliveries(
            sortByCreatedAtDesc(
              snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<OrderDelivery, 'id'>) }))
            )
          );
        },
        reportListenerError('order_deliveries')
      )
    );

    // 12. Financial Entries, Bank Accounts & Sales Targets (Admin, Billing & Open Workspace)
    const canListenFinance =
      isBootstrappedReal ||
      isDemoGuest ||
      userProfile?.role === UserRole.ADMINISTRADOR ||
      userProfile?.role === UserRole.FATURAMENTO;

    if (canListenFinance) {
      const finQuery = isBootstrappedReal
        ? query(collection(db, 'financial_entries'), limit(2500))
        : query(
            collection(db, 'financial_entries'),
            where('authorizedEmails', 'array-contains', effectiveAuthEmail),
            limit(2500)
          );
      unsubscribers.push(
        onSnapshot(
          finQuery,
          (snap) => {
            if (!active) return;
            setFinancialEntries(
              snap.docs
                .map((d) => ({ id: d.id, ...(d.data() as Omit<FinancialEntry, 'id'>) }))
                .sort((a, b) => a.dueDateIso.localeCompare(b.dueDateIso))
            );
          },
          reportListenerError('financial_entries')
        )
      );

      const bankQuery = isBootstrappedReal
        ? query(collection(db, 'bank_accounts'), limit(100))
        : query(
            collection(db, 'bank_accounts'),
            where('authorizedEmails', 'array-contains', effectiveAuthEmail),
            limit(100)
          );
      unsubscribers.push(
        onSnapshot(
          bankQuery,
          (snap) => {
            if (!active) return;
            setBankAccounts(
              snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<BankAccount, 'id'>) }))
            );
          },
          reportListenerError('bank_accounts')
        )
      );

      const targetsQuery = isBootstrappedReal
        ? query(collection(db, 'sales_targets'), limit(500))
        : query(
            collection(db, 'sales_targets'),
            where('authorizedEmails', 'array-contains', effectiveAuthEmail),
            limit(500)
          );
      unsubscribers.push(
        onSnapshot(
          targetsQuery,
          (snap) => {
            if (!active) return;
            setSalesTargets(
              snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SalesTarget, 'id'>) }))
            );
          },
          reportListenerError('sales_targets')
        )
      );
    } else {
      setFinancialEntries([]);
      setBankAccounts([]);
      setSalesTargets([]);
    }

    return () => {
      active = false;
      unsubscribers.forEach((fn) => fn());
    };
  }, [authReady, firebaseUser, userProfile]);

  const signInWithGoogle = async () => {
    if (Date.now() < cooldownUntil) {
      setAuthError(
        `Muitas tentativas consecutivas. Aguarde ${authCooldownSeconds}s antes de tentar novamente.`
      );
      return;
    }

    setAuthError(null);
    try {
      await signInWithPopup(auth, googleAuthProvider);
      setFailedAttempts(0);
    } catch (err: unknown) {
      const nextFailures = failedAttempts + 1;
      setFailedAttempts(nextFailures);
      if (nextFailures >= 3) {
        const waitMs = Math.min(60000, nextFailures * 10000);
        setCooldownUntil(Date.now() + waitMs);
        setNowTick(Date.now());
      }
      const message = err instanceof Error ? err.message : '';
      if (message.includes('popup-closed-by-user')) {
        setAuthError('A janela de autenticação foi fechada antes da conclusão.');
      } else {
        setAuthError(
          'Falha ao autenticar com sua conta Google. Verifique sua conexão e tente novamente.'
        );
      }
    }
  };

  const signOut = async () => {
    setSimulatedIdentity(null);
    if (firebaseUser) {
      await firebaseSignOut(auth);
    }
  };

  const session: ActingSession | null = useMemo(() => {
    if (!authReady) return null;

    // Direct Production Mode without Login
    if (!firebaseUser) {
      const primaryAdminStaff = staffDirectory.find(
        (s) => s.active && !s.isDemo && s.role === UserRole.ADMINISTRADOR
      );

      const defaultAdminId = primaryAdminStaff?.id ?? 'adm_agroreal_matriz';

      if (simulatedIdentity && simulatedIdentity.staffId !== defaultAdminId) {
        return {
          authUid: DEMO_WORKSPACE_UID,
          authEmail: BOOTSTRAPPED_ADMIN_EMAIL,
          isRealAdmin: true,
          activeRole: simulatedIdentity.role,
          activeName: simulatedIdentity.name,
          activeEmail: simulatedIdentity.email,
          activeStaffId: simulatedIdentity.staffId,
          maxDiscountBps: simulatedIdentity.maxDiscountBps,
          isSimulatingRole: simulatedIdentity.role !== UserRole.ADMINISTRADOR,
        };
      }

      return {
        authUid: DEMO_WORKSPACE_UID,
        authEmail: BOOTSTRAPPED_ADMIN_EMAIL,
        isRealAdmin: true,
        activeRole: UserRole.ADMINISTRADOR,
        activeName: primaryAdminStaff?.name ?? 'Administração Agro Real',
        activeEmail: primaryAdminStaff?.email ?? 'comercial@agroreal.com.br',
        activeStaffId: defaultAdminId,
        maxDiscountBps: primaryAdminStaff?.maxDiscountBps ?? 5000,
        isSimulatingRole: false,
      };
    }

    if (!userProfile) return null;
    const authEmail = (firebaseUser.email ?? '').toLowerCase();

    if (isRealAdmin && simulatedIdentity) {
      return {
        authUid: firebaseUser.uid,
        authEmail,
        isRealAdmin: true,
        activeRole: simulatedIdentity.role,
        activeName: simulatedIdentity.name,
        activeEmail: simulatedIdentity.email,
        activeStaffId: simulatedIdentity.staffId,
        maxDiscountBps: simulatedIdentity.maxDiscountBps,
        isSimulatingRole: true,
      };
    }

    return {
      authUid: firebaseUser.uid,
      authEmail,
      isRealAdmin,
      activeRole: isRealAdmin ? UserRole.ADMINISTRADOR : userProfile.role,
      activeName: userProfile.displayName,
      activeEmail: authEmail,
      activeStaffId: userProfile.id,
      maxDiscountBps: isRealAdmin ? 5000 : userProfile.maxDiscountBps,
      isSimulatingRole: false,
    };
  }, [authReady, firebaseUser, userProfile, isRealAdmin, simulatedIdentity, staffDirectory]);

  const products = useMemo(() => {
    if (inactiveProducts.length === 0) return activeProducts;
    const activeIds = new Set(activeProducts.map((p) => p.id));
    const merged = [
      ...activeProducts,
      ...inactiveProducts.filter((p) => !activeIds.has(p.id)),
    ];
    return merged.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }, [activeProducts, inactiveProducts]);

  const ensureInactiveProductsLoaded = useCallback(async (): Promise<Product[]> => {
    if (inactiveProductsLoaded) return inactiveProducts;
    if (!authReady || loadingInactiveProducts) return inactiveProducts;

    const isDemoGuest = !firebaseUser;
    const effectiveAuthEmail = isDemoGuest
      ? BOOTSTRAPPED_ADMIN_EMAIL
      : (firebaseUser.email ?? '').toLowerCase();
    const isBootstrappedReal = !isDemoGuest && effectiveAuthEmail === BOOTSTRAPPED_ADMIN_EMAIL;

    setLoadingInactiveProducts(true);
    try {
      const q = isBootstrappedReal
        ? query(collection(db, 'products'), where('active', '==', false), limit(12000))
        : query(
            collection(db, 'products'),
            where('authorizedEmails', 'array-contains', effectiveAuthEmail),
            where('active', '==', false),
            limit(12000)
          );
      const snap = await getDocs(q);
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<Product, 'id'>) }))
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
      setInactiveProducts(list);
      setInactiveProductsLoaded(true);
      return list;
    } catch (err) {
      console.error('Erro ao carregar produtos inativos sob demanda:', err);
      return inactiveProducts;
    } finally {
      setLoadingInactiveProducts(false);
    }
  }, [authReady, firebaseUser, inactiveProducts, inactiveProductsLoaded, loadingInactiveProducts]);

  const ensureProductCostsLoaded = useCallback(
    async (productIds: string[], forceRefresh = false): Promise<void> => {
      if (!authReady) return;
      const isDemoGuest = !firebaseUser;
      const effectiveAuthEmail = isDemoGuest
        ? BOOTSTRAPPED_ADMIN_EMAIL
        : (firebaseUser.email ?? '').toLowerCase();
      const isBootstrappedReal = !isDemoGuest && effectiveAuthEmail === BOOTSTRAPPED_ADMIN_EMAIL;
      if (!isBootstrappedReal && !isDemoGuest) return;

      const targets = Array.from(new Set(productIds)).filter(
        (id) => id && (forceRefresh || !requestedCostIdsRef.current.has(id))
      );
      if (targets.length === 0) return;

      targets.forEach((id) => requestedCostIdsRef.current.add(id));

      try {
        const fetched: ProductCost[] = [];
        for (let i = 0; i < targets.length; i += 25) {
          const slice = targets.slice(i, i + 25);
          const snaps = await Promise.all(
            slice.map((id) => getDoc(doc(db, 'product_costs', id)))
          );
          for (const snap of snaps) {
            if (snap.exists()) {
              fetched.push({
                id: snap.id,
                ...(snap.data() as Omit<ProductCost, 'id'>),
              });
            }
          }
        }
        if (fetched.length > 0) {
          setProductCosts((prev) => {
            const map = new Map(prev.map((c) => [c.productId, c]));
            for (const c of fetched) {
              map.set(c.productId, c);
            }
            return Array.from(map.values());
          });
        }
      } catch (err) {
        targets.forEach((id) => {
          if (!forceRefresh) requestedCostIdsRef.current.delete(id);
        });
        console.error('Erro ao carregar custos restritos sob demanda:', err);
      }
    },
    [authReady, firebaseUser]
  );

  const productCostsMap = useMemo(() => {
    if (!session || session.activeRole !== UserRole.ADMINISTRADOR) {
      return new Map<string, ProductCost>();
    }
    return new Map(productCosts.map((c) => [c.productId, c]));
  }, [productCosts, session]);

  const visibleClients = useMemo(() => {
    if (!session) return [];
    return clients.filter((c) =>
      canAccessClientRecord(session.activeRole, session.activeEmail, session.activeStaffId, c)
    );
  }, [clients, session]);

  const visibleOrders = useMemo(() => {
    if (!session) return [];
    return orders.filter((o) =>
      canAccessOrderRecord(session.activeRole, session.activeEmail, session.activeStaffId, o)
    );
  }, [orders, session]);

  const value: AppContextValue = {
    authReady,
    firebaseUser,
    userProfile,
    isRealAdmin,
    isOpenDemoSession,
    session,
    simulatedIdentity,
    setSimulatedIdentity,
    signInWithGoogle,
    signOut,
    authError,
    authCooldownSeconds,
    dataLoading,
    dataError,
    products,
    inactiveProductsLoaded,
    loadingInactiveProducts,
    ensureInactiveProductsLoaded,
    productCostsMap,
    ensureProductCostsLoaded,
    clients,
    visibleClients,
    orders,
    visibleOrders,
    orderItems,
    orderHistory,
    orderDeliveries,
    stockMovements,
    financialEntries,
    bankAccounts,
    salesTargets,
    suppliers,
    staffDirectory,
    auditLogs: session?.activeRole === UserRole.ADMINISTRADOR ? auditLogs : [],
    settings,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useApp must be used within AppProvider');
  }
  return ctx;
}
