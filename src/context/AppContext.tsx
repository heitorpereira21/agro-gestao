import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  User as FirebaseUser,
} from 'firebase/auth';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { canAccessClientRecord, canAccessOrderRecord } from '../domain/permissions';
import {
  ActingSession,
  AuditLog,
  Client,
  OperationalSettings,
  Order,
  OrderHistoryEntry,
  OrderItem,
  Product,
  ProductCost,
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
  productCostsMap: Map<string, ProductCost>;
  clients: Client[];
  visibleClients: Client[];
  orders: Order[];
  visibleOrders: Order[];
  orderItems: OrderItem[];
  orderHistory: OrderHistoryEntry[];
  stockMovements: StockMovement[];
  suppliers: Supplier[];
  staffDirectory: StaffMember[];
  auditLogs: AuditLog[];
  settings: OperationalSettings;
}

const DEFAULT_SETTINGS: OperationalSettings = {
  id: 'global',
  companyName: 'Agro Real Comércio e Representação Agropecuária',
  tradeRepresentationNotes:
    'Segmentos: Comércio e representação agropecuária · Revendedor autorizado DELAVAL · Representante comercial CRV LAGOA',
  phone: '(32) 99955-8451',
  address: 'Rodovia BR-040, KM 794, Juiz de Fora - MG',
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

  const [products, setProducts] = useState<Product[]>([]);
  const [productCosts, setProductCosts] = useState<ProductCost[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [orderItems, setOrderItems] = useState<OrderItem[]>([]);
  const [orderHistory, setOrderHistory] = useState<OrderHistoryEntry[]>([]);
  const [stockMovements, setStockMovements] = useState<StockMovement[]>([]);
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
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (!user) {
        setUserProfile(null);
        // In temporary open demonstration mode (no login), allow full profile switching
        setIsRealAdmin(true);
        setAuthReady(true);
        return;
      }

      try {
        const synced = await ensureAuthenticatedUserProfile({
          uid: user.uid,
          email: user.email ?? '',
          displayName: user.displayName ?? '',
        });
        setUserProfile(synced.profile);
        setIsRealAdmin(synced.isAdminUser);
        setAuthError(null);
      } catch (err) {
        console.error('Erro ao sincronizar perfil:', err);
        setAuthError('Não foi possível sincronizar seu perfil de acesso. Tente novamente.');
      } finally {
        setAuthReady(true);
      }
    });
    return () => unsub();
  }, []);

  // Real-time Firestore subscriptions (works both in Open Demo Mode and Authenticated Mode)
  useEffect(() => {
    if (!authReady) return;
    // If a Google user is signing in, wait until userProfile finishes syncing
    if (firebaseUser && !userProfile) return;

    setDataLoading(true);
    setDataError(null);

    const isDemoGuest = !firebaseUser;
    const effectiveAuthEmail = isDemoGuest
      ? BOOTSTRAPPED_ADMIN_EMAIL
      : (firebaseUser.email ?? '').toLowerCase();
    const isBootstrappedReal = !isDemoGuest && effectiveAuthEmail === BOOTSTRAPPED_ADMIN_EMAIL;

    const reportListenerError = (path: string) => (err: Error) => {
      const errObj = {
        error: err.message,
        operationType: OperationType.LIST,
        path,
        userId: firebaseUser?.uid ?? DEMO_WORKSPACE_UID,
      };
      console.error('Firestore Error: ', JSON.stringify(errObj));
      setDataError(`Falha na leitura em tempo real (${path}). Verifique suas permissões.`);
      setDataLoading(false);
    };

    const unsubscribers: Array<() => void> = [];

    // 1. Products
    const productsQuery = isBootstrappedReal
      ? query(collection(db, 'products'))
      : query(
          collection(db, 'products'),
          where('authorizedEmails', 'array-contains', effectiveAuthEmail)
        );
    unsubscribers.push(
      onSnapshot(
        productsQuery,
        (snap) => {
          setProducts(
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
      ? query(collection(db, 'suppliers'))
      : query(
          collection(db, 'suppliers'),
          where('authorizedEmails', 'array-contains', effectiveAuthEmail)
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

    // 3. Staff Directory
    const staffQuery = isBootstrappedReal
      ? query(collection(db, 'staff_directory'))
      : query(
          collection(db, 'staff_directory'),
          where('authorizedEmails', 'array-contains', effectiveAuthEmail)
        );
    unsubscribers.push(
      onSnapshot(
        staffQuery,
        (snap) => {
          setStaffDirectory(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<StaffMember, 'id'>) }))
              .sort((a, b) => a.staffCode.localeCompare(b.staffCode))
          );
        },
        reportListenerError('staff_directory')
      )
    );

    // 4. Clients
    const clientsQuery = isBootstrappedReal
      ? query(collection(db, 'clients'))
      : !isDemoGuest && userProfile?.role === UserRole.VENDEDOR
        ? query(collection(db, 'clients'), where('sellerEmail', '==', effectiveAuthEmail))
        : query(
            collection(db, 'clients'),
            where('authorizedEmails', 'array-contains', effectiveAuthEmail)
          );
    unsubscribers.push(
      onSnapshot(
        clientsQuery,
        (snap) => {
          setClients(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<Client, 'id'>) }))
              .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
          );
        },
        reportListenerError('clients')
      )
    );

    // 5. Orders
    const ordersQuery = isBootstrappedReal
      ? query(collection(db, 'orders'))
      : !isDemoGuest && userProfile?.role === UserRole.VENDEDOR
        ? query(collection(db, 'orders'), where('sellerEmail', '==', effectiveAuthEmail))
        : query(
            collection(db, 'orders'),
            where('authorizedEmails', 'array-contains', effectiveAuthEmail)
          );
    unsubscribers.push(
      onSnapshot(
        ordersQuery,
        (snap) => {
          setOrders(
            sortByCreatedAtDesc(
              snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Order, 'id'>) }))
            )
          );
        },
        reportListenerError('orders')
      )
    );

    // 6. Order Items
    const itemsQuery = isBootstrappedReal
      ? query(collection(db, 'order_items'))
      : query(
          collection(db, 'order_items'),
          where('authorizedEmails', 'array-contains', effectiveAuthEmail)
        );
    unsubscribers.push(
      onSnapshot(
        itemsQuery,
        (snap) => {
          setOrderItems(
            snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<OrderItem, 'id'>) }))
          );
        },
        reportListenerError('order_items')
      )
    );

    // 7. Order History
    const historyQuery = isBootstrappedReal
      ? query(collection(db, 'order_history'))
      : query(
          collection(db, 'order_history'),
          where('authorizedEmails', 'array-contains', effectiveAuthEmail)
        );
    unsubscribers.push(
      onSnapshot(
        historyQuery,
        (snap) => {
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

    // 8. Stock Movements
    const movementsQuery = isBootstrappedReal
      ? query(collection(db, 'stock_movements'))
      : query(
          collection(db, 'stock_movements'),
          where('authorizedEmails', 'array-contains', effectiveAuthEmail)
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
      ? query(collection(db, 'settings'))
      : query(
          collection(db, 'settings'),
          where('authorizedEmails', 'array-contains', effectiveAuthEmail)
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

    // 10. Restricted Admin-Only Collections (Product Costs & Audit Logs)
    if (isBootstrappedReal || isDemoGuest) {
      const costsQuery = isBootstrappedReal
        ? query(collection(db, 'product_costs'))
        : query(
            collection(db, 'product_costs'),
            where('createdByUid', '==', DEMO_WORKSPACE_UID)
          );

      unsubscribers.push(
        onSnapshot(
          costsQuery,
          (snap) => {
            setProductCosts(
              snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ProductCost, 'id'>) }))
            );
          },
          reportListenerError('product_costs')
        )
      );

      const auditsQuery = isBootstrappedReal
        ? query(collection(db, 'audit_logs'))
        : query(
            collection(db, 'audit_logs'),
            where('authorizedEmails', 'array-contains', BOOTSTRAPPED_ADMIN_EMAIL)
          );

      unsubscribers.push(
        onSnapshot(
          auditsQuery,
          (snap) => {
            setAuditLogs(
              sortByCreatedAtDesc(
                snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLog, 'id'>) }))
              )
            );
          },
          reportListenerError('audit_logs')
        )
      );
    }

    return () => {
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
    productCostsMap,
    clients,
    visibleClients,
    orders,
    visibleOrders,
    orderItems,
    orderHistory,
    stockMovements,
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
