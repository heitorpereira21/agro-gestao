import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  BusinessRuleError,
  computeStockTransition,
  evaluateOrderDraft,
  NormalizedClientImport,
  NormalizedInitialStockImport,
  NormalizedProductImport,
  validateOrderTransition,
} from '../domain/businessRules';
import {
  buildStableFinancialId,
  buildStableStockMovementId,
  buildStableSupplierId,
  LegacyBundleData,
  LegacyImportReconciliationPreview,
} from '../domain/legacyImport';
import {
  assertPermission,
  canAccessClientRecord,
  canAccessOrderRecord,
  canSellerEditOrderContents,
} from '../domain/permissions';
import {
  BankAccountFormValues,
  bankAccountFormSchema,
  BillingActionInput,
  billingActionSchema,
  ClientFormValues,
  clientFormSchema,
  FinancialEntryFormValues,
  financialEntryFormSchema,
  OrderDeliveryFormValues,
  orderDeliveryFormSchema,
  OrderSubmissionInput,
  orderSubmissionSchema,
  ProductFormValues,
  productFormSchema,
  SettingsFormValues,
  settingsFormSchema,
  StaffFormValues,
  staffFormSchema,
  StockMovementFormValues,
  stockMovementFormSchema,
  SupplierFormValues,
  supplierFormSchema,
} from '../domain/schemas';
import {
  ActingSession,
  AuditModule,
  BankAccount,
  Client,
  FinancialEntry,
  FinancialEntryStatus,
  FinancialPaymentMethod,
  FulfillmentStatus,
  OperationalClassification,
  OperationalSettings,
  Order,
  OrderItem,
  OrderStatus,
  Product,
  StaffMember,
  StockMovementType,
  UserProfile,
  UserRole,
} from '../domain/types';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { generateSafeId, parseCurrencyToCents, sanitizeText } from '../lib/utils';

export const BOOTSTRAPPED_ADMIN_EMAIL = 'hpff999@gmail.com';

export const MAX_AUTHORIZED_EMAILS = 100;

export function buildAuthorizedEmails(
  staffList: Array<Pick<StaffMember, 'email' | 'active'> & { role?: StaffMember['role'] }>,
  extraEmails: string[] = []
): string[] {
  const ordered: string[] = [];
  const seen = new Set<string>();
  const pushEmail = (raw?: string | null) => {
    const clean = (raw ?? '').trim().toLowerCase();
    if (clean.length < 3 || seen.has(clean)) return;
    seen.add(clean);
    ordered.push(clean);
  };

  pushEmail(BOOTSTRAPPED_ADMIN_EMAIL);
  for (const e of extraEmails) {
    pushEmail(e);
  }

  // Prioritize active operational/governance roles before field sellers so core access is never truncated
  const rolePriority: Record<string, number> = {
    [UserRole.ADMINISTRADOR]: 0,
    [UserRole.FATURAMENTO]: 1,
    [UserRole.ESTOQUISTA]: 2,
    [UserRole.VENDEDOR]: 3,
  };
  const activeSorted = [...staffList]
    .filter((s) => s.active && s.email.trim().length >= 3)
    .sort(
      (a, b) =>
        (a.role ? (rolePriority[a.role] ?? 9) : 9) -
        (b.role ? (rolePriority[b.role] ?? 9) : 9)
    );

  for (const s of activeSorted) {
    pushEmail(s.email);
    if (ordered.length >= MAX_AUTHORIZED_EMAILS) break;
  }

  return ordered.slice(0, MAX_AUTHORIZED_EMAILS);
}

/**
 * Synchronizes authenticated Firebase user with Firestore profile, PII split subcollection,
 * pre-registered staff directory entry, and default operational settings.
 */
export async function ensureAuthenticatedUserProfile(params: {
  uid: string;
  email: string;
  displayName: string;
}): Promise<{ profile: UserProfile; isAdminUser: boolean }> {
  const { uid, email, displayName } = params;
  const normalizedEmail = email.trim().toLowerCase();
  const isBootstrapped = normalizedEmail === BOOTSTRAPPED_ADMIN_EMAIL;

  const userRef = doc(db, 'users', uid);
  const privateRef = doc(db, 'users', uid, 'private', 'pii');
  const adminRef = doc(db, 'admins', uid);

  try {
    const existingSnap = await getDoc(userRef);

    if (isBootstrapped) {
      const adminSnap = await getDoc(adminRef);
      if (!adminSnap.exists()) {
        await setDoc(adminRef, {
          uid,
          grantedByUid: uid,
          createdAt: serverTimestamp(),
        });
      }

      const settingsRef = doc(db, 'settings', 'global');
      const settingsSnap = await getDoc(settingsRef);
      if (!settingsSnap.exists()) {
        await setDoc(settingsRef, {
          companyName: 'Agro Real Comércio e Representação Agropecuária',
          tradeRepresentationNotes:
            'Revendedor autorizado DELAVAL · Representante comercial CRV LAGOA',
          phone: '(32) 99955-8451',
          address: 'Rodovia BR-040, KM 794, Juiz de Fora — MG',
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
          ],
          updatedByName: displayName || 'Administrador Agro Real',
          authorizedEmails: [BOOTSTRAPPED_ADMIN_EMAIL],
          createdByUid: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    if (existingSnap.exists()) {
      const data = existingSnap.data() as Omit<UserProfile, 'id'>;

      // Garante o vínculo equipe (staff_directory) <-> usuário mesmo para quem
      // fez o primeiro login antes de ser cadastrado pela administração.
      // A regra do Firestore permite que o próprio usuário verificado preencha
      // apenas o linkedUid quando ele ainda está vazio.
      if (!isBootstrapped && normalizedEmail) {
        try {
          const staffQuery = query(
            collection(db, 'staff_directory'),
            where('email', '==', normalizedEmail)
          );
          const staffSnaps = await getDocs(staffQuery);
          const matchedStaff = staffSnaps.docs[0];
          if (matchedStaff && !matchedStaff.data().linkedUid) {
            await updateDoc(doc(db, 'staff_directory', matchedStaff.id), {
              linkedUid: uid,
              updatedAt: serverTimestamp(),
            });
          }
        } catch {
          // Vínculo é conveniência; nunca bloqueia o login.
        }
      }

      const adminCheck = isBootstrapped || (await getDoc(adminRef)).exists();
      return {
        profile: { id: existingSnap.id, ...data },
        isAdminUser: adminCheck || data.role === UserRole.ADMINISTRADOR,
      };
    }

    // Check if pre-registered in staff_directory by Administrator
    let assignedRole = isBootstrapped ? UserRole.ADMINISTRADOR : UserRole.VENDEDOR;
    let sellerCode = isBootstrapped ? 'ADM-01' : 'VEND-NOVO';
    let region = 'Juiz de Fora — MG';
    let maxDiscountBps = isBootstrapped ? 5000 : 800;

    if (!isBootstrapped && normalizedEmail) {
      const staffQuery = query(
        collection(db, 'staff_directory'),
        where('email', '==', normalizedEmail)
      );
      const staffSnaps = await getDocs(staffQuery);
      if (!staffSnaps.empty) {
        const matchedDoc = staffSnaps.docs[0];
        const staffData = matchedDoc.data() as Omit<StaffMember, 'id'>;
        if (staffData.active) {
          assignedRole =
            staffData.role === UserRole.ADMINISTRADOR
              ? UserRole.VENDEDOR // Self-registration cannot grant ADMINISTRADOR without admin record
              : staffData.role;
          sellerCode = staffData.staffCode;
          region = staffData.region;
          maxDiscountBps = staffData.maxDiscountBps;
          if (!staffData.linkedUid) {
            await updateDoc(doc(db, 'staff_directory', matchedDoc.id), {
              linkedUid: uid,
              updatedAt: serverTimestamp(),
            });
          }
        }
      }
    }

    const batch = writeBatch(db);
    const cleanName = sanitizeText(displayName || normalizedEmail.split('@')[0] || 'Usuário Agro Real', 120);

    batch.set(userRef, {
      uid,
      displayName: cleanName.length >= 2 ? cleanName : 'Usuário Agro Real',
      role: assignedRole,
      sellerCode,
      region,
      commissionRateBps: assignedRole === UserRole.VENDEDOR ? 300 : 0,
      maxDiscountBps,
      active: true,
      isDemo: false,
      createdByUid: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(privateRef, {
      userId: uid,
      email: normalizedEmail || 'sem-email@agroreal.local',
      phone: '',
      notes: 'Perfil sincronizado via autenticação Google verificada.',
      createdByUid: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const auditRef = doc(db, 'audit_logs', generateSafeId('aud'));
    batch.set(auditRef, {
      module: AuditModule.AUTENTICACAO,
      action: 'PRIMEIRO_ACESSO_SINCRONIZADO',
      entityType: 'UserProfile',
      entityId: uid,
      summary: `Perfil operacional criado para ${cleanName} (${assignedRole}).`,
      changeDetails: `Código: ${sellerCode}; Região: ${region}`,
      actorUid: uid,
      actorName: cleanName,
      actorEmail: normalizedEmail,
      actorRole: assignedRole,
      isDemo: false,
      authorizedEmails: [BOOTSTRAPPED_ADMIN_EMAIL],
      createdByUid: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();

    const createdSnap = await getDoc(userRef);
    const createdData = createdSnap.data() as Omit<UserProfile, 'id'>;
    return {
      profile: { id: createdSnap.id, ...createdData },
      isAdminUser: isBootstrapped,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
  }
}

export async function recordAuditLog(params: {
  session: ActingSession;
  module: AuditModule;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  changeDetails: string;
  isDemo?: boolean;
}): Promise<void> {
  const { session, module, action, entityType, entityId, summary, changeDetails, isDemo = false } =
    params;
  const logId = generateSafeId('aud');
  try {
    await setDoc(doc(db, 'audit_logs', logId), {
      module,
      action: sanitizeText(action, 100),
      entityType: sanitizeText(entityType, 60),
      entityId: sanitizeText(entityId, 128),
      summary: sanitizeText(summary, 500),
      changeDetails: sanitizeText(changeDetails, 1000),
      actorUid: session.authUid,
      actorName: sanitizeText(session.activeName, 120),
      actorEmail: sanitizeText(session.activeEmail, 160),
      actorRole: session.activeRole,
      isDemo,
      authorizedEmails: [BOOTSTRAPPED_ADMIN_EMAIL],
      createdByUid: session.authUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `audit_logs/${logId}`);
  }
}

// =========================================================================
// Products & Restricted Costs CRUD
// =========================================================================

export async function saveProductWithCost(params: {
  session: ActingSession;
  rawValues: ProductFormValues;
  existingProduct?: Product | null;
  staffDirectory: StaffMember[];
}): Promise<string> {
  const { session, rawValues, existingProduct, staffDirectory } = params;
  assertPermission(session.activeRole, 'MANAGE_PRODUCTS', 'cadastrar ou editar produtos');

  const parsed = productFormSchema.parse(rawValues);
  const salePriceCents = parseCurrencyToCents(parsed.salePriceInput);
  const costPriceCents = parseCurrencyToCents(parsed.costPriceInput);
  if (salePriceCents <= 0) {
    throw new BusinessRuleError('O preço de venda deve ser maior que zero.');
  }

  const productId = existingProduct?.id ?? generateSafeId('prod');
  const authorizedEmails = buildAuthorizedEmails(staffDirectory, [session.authEmail]);
  const maxDiscountBps = Math.round(parsed.maxDiscountPercent * 100);

  try {
    const batch = writeBatch(db);
    const productRef = doc(db, 'products', productId);
    const costRef = doc(db, 'product_costs', productId);

    if (existingProduct) {
      // If switching away from ESTOQUE_PROPRIO while reservations exist, block
      if (
        existingProduct.operationalClassification === OperationalClassification.ESTOQUE_PROPRIO &&
        parsed.operationalClassification !== OperationalClassification.ESTOQUE_PROPRIO &&
        existingProduct.reservedStock > 0
      ) {
        throw new BusinessRuleError(
          'Não é possível alterar a classificação de um produto com reservas ativas em pedidos.'
        );
      }

      const resetCounters =
        parsed.operationalClassification !== OperationalClassification.ESTOQUE_PROPRIO;

      batch.update(productRef, {
        internalCode: sanitizeText(parsed.internalCode.toUpperCase(), 40),
        sku: sanitizeText(parsed.sku.toUpperCase(), 60),
        name: sanitizeText(parsed.name, 160),
        description: sanitizeText(parsed.description, 1000),
        category: sanitizeText(parsed.category, 80),
        brand: sanitizeText(parsed.brand, 80),
        unit: sanitizeText(parsed.unit.toUpperCase(), 20),
        barcode: sanitizeText(parsed.barcode, 60),
        imageUrl: sanitizeText(parsed.imageUrl, 300),
        salePriceCents,
        operationalClassification: parsed.operationalClassification,
        stockInitialized: resetCounters ? false : existingProduct.stockInitialized,
        physicalStock: resetCounters ? 0 : existingProduct.physicalStock,
        secondaryWarehouseStock: resetCounters ? 0 : existingProduct.secondaryWarehouseStock,
        reservedStock: resetCounters ? 0 : existingProduct.reservedStock,
        availableStock: resetCounters ? 0 : existingProduct.availableStock,
        minStock: parsed.minStock,
        supplierId: sanitizeText(parsed.supplierId, 128),
        supplierName: sanitizeText(parsed.supplierName, 140),
        commercialInfo: sanitizeText(parsed.commercialInfo, 500),
        internalNotes: sanitizeText(parsed.internalNotes, 500),
        maxDiscountBps,
        active: parsed.active,
        authorizedEmails,
        updatedAt: serverTimestamp(),
      });

      const costSnap = await getDoc(costRef);
      if (costSnap.exists()) {
        batch.update(costRef, {
          costPriceCents,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(costRef, {
          productId,
          costPriceCents,
          lastPurchaseDoc: '',
          internalMarginNotes: '',
          isDemo: existingProduct.isDemo,
          createdByUid: session.authUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      const auditRef = doc(db, 'audit_logs', generateSafeId('aud'));
      batch.set(auditRef, {
        module: AuditModule.PRODUTOS,
        action: 'PRODUTO_ATUALIZADO',
        entityType: 'Product',
        entityId: productId,
        summary: `Produto "${parsed.name}" (${parsed.internalCode}) atualizado.`,
        changeDetails: `Preço anterior: ${existingProduct.salePriceCents} centavos -> Novo: ${salePriceCents} centavos; Classificação: ${parsed.operationalClassification}; Status ativo: ${parsed.active}`,
        actorUid: session.authUid,
        actorName: sanitizeText(session.activeName, 120),
        actorEmail: sanitizeText(session.activeEmail, 160),
        actorRole: session.activeRole,
        isDemo: existingProduct.isDemo,
        authorizedEmails: [BOOTSTRAPPED_ADMIN_EMAIL],
        createdByUid: session.authUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      // CRITICAL (Section 6): Never invent initial stock balance on product creation!
      batch.set(productRef, {
        internalCode: sanitizeText(parsed.internalCode.toUpperCase(), 40),
        sku: sanitizeText(parsed.sku.toUpperCase(), 60),
        name: sanitizeText(parsed.name, 160),
        description: sanitizeText(parsed.description, 1000),
        category: sanitizeText(parsed.category, 80),
        brand: sanitizeText(parsed.brand, 80),
        unit: sanitizeText(parsed.unit.toUpperCase(), 20),
        barcode: sanitizeText(parsed.barcode, 60),
        imageUrl: sanitizeText(parsed.imageUrl, 300),
        salePriceCents,
        operationalClassification: parsed.operationalClassification,
        stockInitialized: false,
        physicalStock: 0,
        secondaryWarehouseStock: 0,
        reservedStock: 0,
        availableStock: 0,
        minStock: parsed.minStock,
        supplierId: sanitizeText(parsed.supplierId, 128),
        supplierName: sanitizeText(parsed.supplierName, 140),
        commercialInfo: sanitizeText(parsed.commercialInfo, 500),
        internalNotes: sanitizeText(parsed.internalNotes, 500),
        maxDiscountBps,
        active: parsed.active,
        isDemo: false,
        authorizedEmails,
        createdByUid: session.authUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(costRef, {
        productId,
        costPriceCents,
        lastPurchaseDoc: '',
        internalMarginNotes: '',
        isDemo: false,
        createdByUid: session.authUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const auditRef = doc(db, 'audit_logs', generateSafeId('aud'));
      batch.set(auditRef, {
        module: AuditModule.PRODUTOS,
        action: 'PRODUTO_CADASTRADO',
        entityType: 'Product',
        entityId: productId,
        summary: `Novo produto "${parsed.name}" (${parsed.internalCode}) cadastrado com saldo aguardando conferência inicial.`,
        changeDetails: `Classificação: ${parsed.operationalClassification}; Preço: ${salePriceCents} centavos`,
        actorUid: session.authUid,
        actorName: sanitizeText(session.activeName, 120),
        actorEmail: sanitizeText(session.activeEmail, 160),
        actorRole: session.activeRole,
        isDemo: false,
        authorizedEmails: [BOOTSTRAPPED_ADMIN_EMAIL],
        createdByUid: session.authUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    return productId;
  } catch (error) {
    if (error instanceof BusinessRuleError) throw error;
    handleFirestoreError(error, OperationType.WRITE, `products/${productId}`);
  }
}

/**
 * Ativa ou desativa um produto com um clique.
 * Desativar é reversível e preserva todo o histórico; é o caminho recomendado
 * para itens que já foram usados em pedidos ou movimentações.
 */
export async function setProductActiveState(params: {
  session: ActingSession;
  product: Product;
  active: boolean;
}): Promise<void> {
  const { session, product, active } = params;
  assertPermission(session.activeRole, 'MANAGE_PRODUCTS', 'ativar ou desativar produtos');

  try {
    await updateDoc(doc(db, 'products', product.id), {
      active,
      updatedAt: serverTimestamp(),
    });

    await recordAuditLog({
      session,
      module: AuditModule.PRODUTOS,
      action: active ? 'PRODUTO_REATIVADO' : 'PRODUTO_DESATIVADO',
      entityType: 'Product',
      entityId: product.id,
      summary: `Produto "${product.name}" (${product.internalCode}) ${active ? 'reativado' : 'desativado'}.`,
      changeDetails: `Status anterior: ${product.active ? 'Ativo' : 'Inativo'} -> ${active ? 'Ativo' : 'Inativo'}. Histórico preservado.`,
      isDemo: product.isDemo,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `products/${product.id}`);
  }
}

/**
 * Exclui um produto SOMENTE se ele nunca foi usado (sem movimentações,
 * itens de pedido, entregas ou reservas). As referências são verificadas
 * diretamente no Firestore, não em listas parciais da tela.
 * Para produtos com histórico, use a desativação.
 */
export async function deleteUnusedProductRecord(params: {
  session: ActingSession;
  product: Product;
}): Promise<{ deleted: boolean; reason?: string }> {
  const { session, product } = params;
  assertPermission(session.activeRole, 'MANAGE_PRODUCTS', 'excluir produtos');

  try {
    const checkedCollections: Array<{ label: string; name: string }> = [
      { label: 'movimentações de estoque', name: 'stock_movements' },
      { label: 'itens de pedidos', name: 'order_items' },
      { label: 'entregas de pedidos', name: 'order_deliveries' },
    ];

    const usedBy: string[] = [];
    for (const entry of checkedCollections) {
      const snap = await getDocs(
        query(
          collection(db, entry.name),
          where('productId', '==', product.id),
          limit(1)
        )
      );
      if (!snap.empty) usedBy.push(entry.label);
    }

    if (product.reservedStock > 0) usedBy.push('reservas ativas em pedidos');

    if (usedBy.length > 0) {
      return {
        deleted: false,
        reason: `Este produto possui ${usedBy.join(', ')} vinculados e não pode ser excluído. Desative-o para retirá-lo do catálogo sem perder o histórico.`,
      };
    }

    await deleteDoc(doc(db, 'products', product.id));

    // Custo restrito associado (a regra permite a limpeza após excluir o produto).
    try {
      const costRef = doc(db, 'product_costs', product.id);
      const costSnap = await getDoc(costRef);
      if (costSnap.exists()) {
        await deleteDoc(costRef);
      }
    } catch {
      // Custo órfão não bloqueia a exclusão do produto.
    }

    await recordAuditLog({
      session,
      module: AuditModule.PRODUTOS,
      action: 'PRODUTO_EXCLUIDO',
      entityType: 'Product',
      entityId: product.id,
      summary: `Produto sem uso "${product.name}" (${product.internalCode}) excluído.`,
      changeDetails: `Sem movimentações, itens de pedido, entregas ou reservas. Código: ${product.internalCode}; SKU: ${product.sku}.`,
      isDemo: product.isDemo,
    });

    return { deleted: true };
  } catch (error) {
    if (error instanceof BusinessRuleError) throw error;
    handleFirestoreError(error, OperationType.DELETE, `products/${product.id}`);
  }
}

// =========================================================================
// Clients, Suppliers, Staff Directory & Operational Settings CRUD
// =========================================================================

export async function saveClientRecord(params: {
  session: ActingSession;
  rawValues: ClientFormValues;
  existingClient?: Client | null;
  staffDirectory: StaffMember[];
}): Promise<string> {
  const { session, rawValues, existingClient, staffDirectory } = params;
  if (existingClient) {
    if (
      session.activeRole !== UserRole.ADMINISTRADOR &&
      !canAccessClientRecord(
        session.activeRole,
        session.activeEmail,
        session.activeStaffId,
        existingClient
      )
    ) {
      assertPermission(session.activeRole, 'MANAGE_ALL_CLIENTS', 'editar clientes de outros vendedores');
    }
  } else {
    assertPermission(session.activeRole, 'CREATE_CLIENT', 'cadastrar clientes');
  }

  const parsed = clientFormSchema.parse(rawValues);
  const matchedSeller = staffDirectory.find((s) => s.id === parsed.sellerStaffId);
  const sellerName = matchedSeller?.name ?? session.activeName;
  const sellerEmail = (matchedSeller?.email ?? session.activeEmail).toLowerCase();
  const creditLimitCents = parseCurrencyToCents(parsed.creditLimitInput);

  const allowedPaymentTerms = parsed.allowedPaymentTermsText
    .split(/[;,]/)
    .map((t) => sanitizeText(t, 100))
    .filter((t) => t.length >= 2)
    .slice(0, 10);

  const authorizedEmails = buildAuthorizedEmails(staffDirectory, [session.authEmail, sellerEmail]);
  const clientId = existingClient?.id ?? generateSafeId('cli');

  try {
    const clientRef = doc(db, 'clients', clientId);
    if (existingClient) {
      if (session.activeRole === UserRole.ADMINISTRADOR) {
        await updateDoc(clientRef, {
          code: sanitizeText(parsed.code.toUpperCase(), 32),
          name: sanitizeText(parsed.name, 160),
          tradeName: sanitizeText(parsed.tradeName, 160),
          documentType: parsed.documentType,
          documentNumber: sanitizeText(parsed.documentNumber, 24),
          stateRegistration: sanitizeText(parsed.stateRegistration, 30),
          contactName: sanitizeText(parsed.contactName, 120),
          phone: sanitizeText(parsed.phone, 32),
          whatsapp: sanitizeText(parsed.whatsapp, 32),
          email: sanitizeText(parsed.email.toLowerCase(), 160),
          address: sanitizeText(parsed.address, 240),
          city: sanitizeText(parsed.city, 100),
          state: parsed.state,
          commercialInfo: sanitizeText(parsed.commercialInfo, 500),
          allowedPaymentTerms:
            allowedPaymentTerms.length > 0 ? allowedPaymentTerms : ['À Vista PIX/Transferência'],
          creditLimitCents,
          notes: sanitizeText(parsed.notes, 500),
          sellerStaffId: sanitizeText(parsed.sellerStaffId, 128),
          sellerName: sanitizeText(sellerName, 120),
          sellerEmail: sanitizeText(sellerEmail, 160),
          active: parsed.active,
          authorizedEmails,
          updatedAt: serverTimestamp(),
        });
      } else {
        // Seller can only update contact & address fields, preserving credit limit and seller assignment
        await updateDoc(clientRef, {
          contactName: sanitizeText(parsed.contactName, 120),
          phone: sanitizeText(parsed.phone, 32),
          whatsapp: sanitizeText(parsed.whatsapp, 32),
          email: sanitizeText(parsed.email.toLowerCase(), 160),
          address: sanitizeText(parsed.address, 240),
          city: sanitizeText(parsed.city, 100),
          state: parsed.state,
          notes: sanitizeText(parsed.notes, 500),
          updatedAt: serverTimestamp(),
        });
      }
    } else {
      await setDoc(clientRef, {
        code: sanitizeText(parsed.code.toUpperCase(), 32),
        name: sanitizeText(parsed.name, 160),
        tradeName: sanitizeText(parsed.tradeName, 160),
        documentType: parsed.documentType,
        documentNumber: sanitizeText(parsed.documentNumber, 24),
        stateRegistration: sanitizeText(parsed.stateRegistration, 30),
        contactName: sanitizeText(parsed.contactName, 120),
        phone: sanitizeText(parsed.phone, 32),
        whatsapp: sanitizeText(parsed.whatsapp, 32),
        email: sanitizeText(parsed.email.toLowerCase(), 160),
        address: sanitizeText(parsed.address, 240),
        city: sanitizeText(parsed.city, 100),
        state: parsed.state,
        commercialInfo: sanitizeText(parsed.commercialInfo, 500),
        allowedPaymentTerms:
          allowedPaymentTerms.length > 0 ? allowedPaymentTerms : ['À Vista PIX/Transferência'],
        creditLimitCents: session.activeRole === UserRole.ADMINISTRADOR ? creditLimitCents : 0,
        notes: sanitizeText(parsed.notes, 500),
        sellerStaffId: sanitizeText(parsed.sellerStaffId, 128),
        sellerName: sanitizeText(sellerName, 120),
        sellerEmail: sanitizeText(sellerEmail, 160),
        active: parsed.active,
        isDemo: false,
        authorizedEmails,
        createdByUid: session.authUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await recordAuditLog({
      session,
      module: AuditModule.CLIENTES,
      action: existingClient ? 'CLIENTE_ATUALIZADO' : 'CLIENTE_CADASTRADO',
      entityType: 'Client',
      entityId: clientId,
      summary: `Cliente "${parsed.name}" (${parsed.city}/${parsed.state}) ${existingClient ? 'atualizado' : 'cadastrado'}.`,
      changeDetails: `Vendedor responsável: ${sellerName}; Limite: ${creditLimitCents} centavos`,
      isDemo: existingClient?.isDemo ?? false,
    });

    return clientId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `clients/${clientId}`);
  }
}

/**
 * Reatribui o vendedor responsável de clientes em lote (correção de importação).
 * Grava em lotes de 400 (limite do Firestore) e registra auditoria.
 */
export async function reassignClientsSeller(params: {
  session: ActingSession;
  clients: Client[];
  fromSellerEmail: string;
  toSeller: { staffId: string; name: string; email: string } | null;
}): Promise<number> {
  const { session, clients, fromSellerEmail, toSeller } = params;
  assertPermission(
    session.activeRole,
    'MANAGE_ALL_CLIENTS',
    'reatribuir vendedor responsável de clientes'
  );

  const fromEmail = fromSellerEmail.trim().toLowerCase();
  const targets = clients.filter(
    (client) => (client.sellerEmail ?? '').trim().toLowerCase() === fromEmail
  );
  if (targets.length === 0) return 0;

  const CHUNK_SIZE = 400;
  let updated = 0;

  try {
    for (let start = 0; start < targets.length; start += CHUNK_SIZE) {
      const batch = writeBatch(db);
      const chunk = targets.slice(start, start + CHUNK_SIZE);
      for (const client of chunk) {
        batch.update(doc(db, 'clients', client.id), {
          sellerStaffId: toSeller?.staffId ?? '',
          sellerName: toSeller?.name ?? '',
          sellerEmail: toSeller?.email ?? '',
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      updated += chunk.length;
    }

    await recordAuditLog({
      session,
      module: AuditModule.CLIENTES,
      action: 'VENDEDOR_CLIENTES_REATRIBUIDO',
      entityType: 'ClientBatch',
      entityId: 'reassign-seller',
      summary: `Vendedor de ${updated} cliente(s) reatribuído de "${fromEmail || 'sem vendedor'}" para "${toSeller?.email || 'sem vendedor'}".`,
      changeDetails: `Correção em lote executada por ${session.activeEmail}.`,
      isDemo: false,
    });

    return updated;
  } catch (error) {
    if (updated > 0) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Reatribuição interrompida após ${updated} cliente(s). Detalhe: ${detail}`
      );
    }
    handleFirestoreError(error, OperationType.UPDATE, 'clients/reassign-seller');
  }
}

export async function saveSupplierRecord(params: {
  session: ActingSession;
  rawValues: SupplierFormValues;
  existingId?: string;
  staffDirectory: StaffMember[];
}): Promise<string> {
  const { session, rawValues, existingId, staffDirectory } = params;
  assertPermission(session.activeRole, 'MANAGE_SUPPLIERS', 'gerenciar fornecedores e representadas');

  const parsed = supplierFormSchema.parse(rawValues);
  const supplierId = existingId ?? generateSafeId('sup');
  const authorizedEmails = buildAuthorizedEmails(staffDirectory, [session.authEmail]);

  try {
    const ref = doc(db, 'suppliers', supplierId);
    if (existingId) {
      await updateDoc(ref, {
        code: sanitizeText(parsed.code.toUpperCase(), 32),
        name: sanitizeText(parsed.name, 140),
        tradeName: sanitizeText(parsed.tradeName, 140),
        cnpj: sanitizeText(parsed.cnpj, 24),
        relationshipType: parsed.relationshipType,
        contactName: sanitizeText(parsed.contactName, 100),
        phone: sanitizeText(parsed.phone, 32),
        email: sanitizeText(parsed.email, 160),
        city: sanitizeText(parsed.city, 80),
        state: sanitizeText(parsed.state.toUpperCase(), 2),
        notes: sanitizeText(parsed.notes, 500),
        active: parsed.active,
        authorizedEmails,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        code: sanitizeText(parsed.code.toUpperCase(), 32),
        name: sanitizeText(parsed.name, 140),
        tradeName: sanitizeText(parsed.tradeName, 140),
        cnpj: sanitizeText(parsed.cnpj, 24),
        relationshipType: parsed.relationshipType,
        contactName: sanitizeText(parsed.contactName, 100),
        phone: sanitizeText(parsed.phone, 32),
        email: sanitizeText(parsed.email, 160),
        city: sanitizeText(parsed.city, 80),
        state: sanitizeText(parsed.state.toUpperCase(), 2),
        notes: sanitizeText(parsed.notes, 500),
        active: parsed.active,
        isDemo: false,
        authorizedEmails,
        createdByUid: session.authUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await recordAuditLog({
      session,
      module: AuditModule.CONFIGURACAO,
      action: existingId ? 'FORNECEDOR_ATUALIZADO' : 'FORNECEDOR_CADASTRADO',
      entityType: 'Supplier',
      entityId: supplierId,
      summary: `Fornecedor/Representada "${parsed.name}" salvo.`,
      changeDetails: `Vínculo: ${parsed.relationshipType}`,
    });

    return supplierId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `suppliers/${supplierId}`);
  }
}

export async function saveStaffMemberRecord(params: {
  session: ActingSession;
  rawValues: StaffFormValues;
  existingStaff?: StaffMember | null;
  staffDirectory: StaffMember[];
}): Promise<string> {
  const { session, rawValues, existingStaff, staffDirectory } = params;
  assertPermission(session.activeRole, 'MANAGE_USERS', 'gerenciar usuários, vendedores e permissões');

  const parsed = staffFormSchema.parse(rawValues);
  const staffId = existingStaff?.id ?? generateSafeId('stf');
  const maxDiscountBps = Math.round(parsed.maxDiscountPercent * 100);
  const authorizedEmails = buildAuthorizedEmails(staffDirectory, [session.authEmail, parsed.email]);

  try {
    const ref = doc(db, 'staff_directory', staffId);
    if (existingStaff) {
      await updateDoc(ref, {
        staffCode: sanitizeText(parsed.staffCode.toUpperCase(), 32),
        name: sanitizeText(parsed.name, 120),
        email: sanitizeText(parsed.email.toLowerCase(), 160),
        phone: sanitizeText(parsed.phone, 32),
        whatsappPhoneE164: sanitizeText(parsed.whatsappPhoneE164, 32),
        whatsappEnabled: Boolean(parsed.whatsappEnabled),
        role: parsed.role,
        region: sanitizeText(parsed.region, 100),
        maxDiscountBps,
        linkedUid: existingStaff.linkedUid,
        active: parsed.active,
        authorizedEmails,
        updatedAt: serverTimestamp(),
      });

      // Also sync linked UserProfile if user has already signed in
      if (existingStaff.linkedUid) {
        const userRef = doc(db, 'users', existingStaff.linkedUid);
        const userSnap = await getDoc(userRef);
        if (userSnap.exists()) {
          await updateDoc(userRef, {
            displayName: sanitizeText(parsed.name, 120),
            role: parsed.role,
            sellerCode: sanitizeText(parsed.staffCode.toUpperCase(), 32),
            region: sanitizeText(parsed.region, 100),
            maxDiscountBps,
            active: parsed.active,
            updatedAt: serverTimestamp(),
          });
        }

        // Promoção a administrador: cria o documento /admins/{uid} exigido
        // pelas regras de segurança do Firestore (isAdmin()).
        if (parsed.role === UserRole.ADMINISTRADOR && parsed.active) {
          const adminRef = doc(db, 'admins', existingStaff.linkedUid);
          const adminSnap = await getDoc(adminRef);
          if (!adminSnap.exists()) {
            await setDoc(adminRef, {
              uid: existingStaff.linkedUid,
              grantedByUid: session.authUid,
              createdAt: serverTimestamp(),
            });
          }
        }
      }
    } else {
      await setDoc(ref, {
        staffCode: sanitizeText(parsed.staffCode.toUpperCase(), 32),
        name: sanitizeText(parsed.name, 120),
        email: sanitizeText(parsed.email.toLowerCase(), 160),
        phone: sanitizeText(parsed.phone, 32),
        whatsappPhoneE164: sanitizeText(parsed.whatsappPhoneE164, 32),
        whatsappEnabled: Boolean(parsed.whatsappEnabled),
        role: parsed.role,
        region: sanitizeText(parsed.region, 100),
        maxDiscountBps,
        linkedUid: '',
        active: parsed.active,
        isDemo: false,
        authorizedEmails,
        createdByUid: session.authUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await recordAuditLog({
      session,
      module: AuditModule.USUARIOS,
      action: existingStaff ? 'PERMISSAO_USUARIO_ALTERADA' : 'USUARIO_AUTORIZADO_CADASTRADO',
      entityType: 'StaffMember',
      entityId: staffId,
      summary: `Membro da equipe "${parsed.name}" (${parsed.role}) ${existingStaff ? 'atualizado' : 'cadastrado'}.`,
      changeDetails: `E-mail: ${parsed.email}; Código: ${parsed.staffCode}; Alçada desconto: ${parsed.maxDiscountPercent}%; Ativo: ${parsed.active}`,
      isDemo: existingStaff?.isDemo ?? false,
    });

    return staffId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `staff_directory/${staffId}`);
  }
}

export async function saveOperationalSettingsRecord(params: {
  session: ActingSession;
  rawValues: SettingsFormValues;
  staffDirectory: StaffMember[];
}): Promise<void> {
  const { session, rawValues, staffDirectory } = params;
  assertPermission(session.activeRole, 'MANAGE_SETTINGS', 'alterar parâmetros operacionais');

  const parsed = settingsFormSchema.parse(rawValues);
  const defaultPaymentTerms = parsed.defaultPaymentTermsText
    .split(/[;,]/)
    .map((t) => sanitizeText(t, 100))
    .filter((t) => t.length >= 2)
    .slice(0, 10);
  const authorizedEmails = buildAuthorizedEmails(staffDirectory, [session.authEmail]);

  try {
    const ref = doc(db, 'settings', 'global');
    const snap = await getDoc(ref);
    const payload = {
      companyName: sanitizeText(parsed.companyName, 160),
      legalName: sanitizeText(parsed.legalName, 160),
      cnpj: sanitizeText(parsed.cnpj, 24),
      stateRegistration: sanitizeText(parsed.stateRegistration, 32),
      email: sanitizeText(parsed.email.toLowerCase(), 160),
      cep: sanitizeText(parsed.cep, 16),
      tradeRepresentationNotes: sanitizeText(parsed.tradeRepresentationNotes, 500),
      phone: sanitizeText(parsed.phone, 32),
      address: sanitizeText(parsed.address, 240),
      allowNegativeStock: parsed.allowNegativeStock,
      enableMultiWarehouse: parsed.enableMultiWarehouse,
      requireFiscalDocForBilling: parsed.requireFiscalDocForBilling,
      defaultMaxSellerDiscountBps: Math.round(parsed.defaultMaxSellerDiscountPercent * 100),
      defaultPaymentTerms:
        defaultPaymentTerms.length > 0 ? defaultPaymentTerms : ['À Vista PIX/Transferência'],
      annualSalesGoalCents: parseCurrencyToCents(parsed.annualSalesGoalInput),
      monthlySalesGoalCents: parseCurrencyToCents(parsed.monthlySalesGoalInput),
      quarterlySalesGoalCents: parseCurrencyToCents(parsed.quarterlySalesGoalInput),
      updatedByName: sanitizeText(session.activeName, 120),
      authorizedEmails,
      updatedAt: serverTimestamp(),
    };

    if (snap.exists()) {
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, {
        ...payload,
        createdByUid: session.authUid,
        createdAt: serverTimestamp(),
      });
    }

    await recordAuditLog({
      session,
      module: AuditModule.CONFIGURACAO,
      action: 'PARAMETROS_ATUALIZADOS',
      entityType: 'OperationalSettings',
      entityId: 'global',
      summary: 'Parâmetros operacionais e metas da Agro Real atualizados.',
      changeDetails: `Exigir NF no faturamento: ${parsed.requireFiscalDocForBilling}; Multi-depósito: ${parsed.enableMultiWarehouse}; Alçada padrão: ${parsed.defaultMaxSellerDiscountPercent}%`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'settings/global');
  }
}

// =========================================================================
// Atomic Stock Movement Transaction (Section 6)
// =========================================================================

export async function executeStockMovementTransaction(params: {
  session: ActingSession;
  rawValues: StockMovementFormValues;
  staffDirectory: StaffMember[];
}): Promise<string> {
  const { session, rawValues, staffDirectory } = params;
  assertPermission(session.activeRole, 'MANAGE_STOCK', 'registrar movimentações de estoque');

  const parsed = stockMovementFormSchema.parse(rawValues);
  const movementId = generateSafeId('mov');
  const auditId = generateSafeId('aud');
  const authorizedEmails = buildAuthorizedEmails(staffDirectory, [session.authEmail]);

  try {
    await runTransaction(db, async (tx) => {
      const productRef = doc(db, 'products', parsed.productId);
      const productSnap = await tx.get(productRef);
      if (!productSnap.exists()) {
        throw new BusinessRuleError('Produto não encontrado no banco de dados.');
      }

      const product = { id: productSnap.id, ...(productSnap.data() as Omit<Product, 'id'>) };

      const { next, deltaQuantity } = computeStockTransition({
        product,
        movementType: parsed.movementType,
        quantity: parsed.quantity,
        adjustmentTargetPhysical: parsed.adjustmentTargetPhysical,
        warehouseOrigin: parsed.warehouseOrigin,
        warehouseDestination: parsed.warehouseDestination,
      });

      tx.update(productRef, {
        stockInitialized: next.stockInitialized,
        physicalStock: next.physicalStock,
        secondaryWarehouseStock: next.secondaryWarehouseStock,
        reservedStock: next.reservedStock,
        availableStock: next.availableStock,
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'stock_movements', movementId), {
        productId: product.id,
        productCode: product.internalCode,
        productName: product.name,
        category: product.category,
        unit: product.unit,
        movementType: parsed.movementType,
        warehouseOrigin: sanitizeText(parsed.warehouseOrigin, 60),
        warehouseDestination: sanitizeText(parsed.warehouseDestination, 60),
        quantity: deltaQuantity,
        previousPhysical: product.physicalStock,
        resultingPhysical: next.physicalStock,
        previousReserved: product.reservedStock,
        resultingReserved: next.reservedStock,
        previousAvailable: product.availableStock,
        resultingAvailable: next.availableStock,
        orderId: '',
        orderNumber: '',
        referenceDoc: sanitizeText(parsed.referenceDoc, 80),
        justification: sanitizeText(parsed.justification, 500),
        actorUid: session.authUid,
        actorName: sanitizeText(session.activeName, 120),
        actorRole: session.activeRole,
        isDemo: product.isDemo,
        authorizedEmails,
        createdByUid: session.authUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'audit_logs', auditId), {
        module: AuditModule.ESTOQUE,
        action: `ESTOQUE_${parsed.movementType}`,
        entityType: 'Product',
        entityId: product.id,
        summary: `Movimentação ${parsed.movementType} em "${product.name}": saldo físico ${product.physicalStock} -> ${next.physicalStock} ${product.unit}.`,
        changeDetails: `Disponível: ${product.availableStock} -> ${next.availableStock}; Doc: ${parsed.referenceDoc || 'N/A'}; Justificativa: ${parsed.justification}`,
        actorUid: session.authUid,
        actorName: sanitizeText(session.activeName, 120),
        actorEmail: sanitizeText(session.activeEmail, 160),
        actorRole: session.activeRole,
        isDemo: product.isDemo,
        authorizedEmails: [BOOTSTRAPPED_ADMIN_EMAIL],
        createdByUid: session.authUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    return movementId;
  } catch (error) {
    if (error instanceof BusinessRuleError) throw error;
    handleFirestoreError(error, OperationType.WRITE, `stock_movements/${movementId}`);
  }
}

// =========================================================================
// Atomic Order Creation & Reservation Transaction (Section 8)
// =========================================================================

export async function createOrderTransaction(params: {
  session: ActingSession;
  rawInput: OrderSubmissionInput;
  staffDirectory: StaffMember[];
  settings: OperationalSettings;
}): Promise<{ orderId: string; orderNumber: string }> {
  const { session, rawInput, staffDirectory, settings } = params;
  assertPermission(session.activeRole, 'CREATE_ORDER', 'criar e enviar pedidos');

  const parsed = orderSubmissionSchema.parse(rawInput);
  const orderId = generateSafeId('ord');
  const orderNumber = `PED-${new Date().getFullYear()}-${String(Date.now()).slice(-5)}`;
  const authorizedEmails = buildAuthorizedEmails(staffDirectory, [
    session.authEmail,
    session.activeEmail,
  ]);

  try {
    await runTransaction(db, async (tx) => {
      // 1. Read client and all products first (Firestore transaction read-before-write rule)
      const clientRef = doc(db, 'clients', parsed.clientId);
      const clientSnap = await tx.get(clientRef);
      if (!clientSnap.exists()) {
        throw new BusinessRuleError('Cliente selecionado não encontrado.');
      }
      const client = { id: clientSnap.id, ...(clientSnap.data() as Omit<Client, 'id'>) };
      if (!client.active) {
        throw new BusinessRuleError(`O cliente "${client.name}" está inativo.`);
      }
      if (
        !canAccessClientRecord(
          session.activeRole,
          session.activeEmail,
          session.activeStaffId,
          client
        )
      ) {
        throw new BusinessRuleError('Você não possui permissão comercial para emitir pedidos para este cliente.');
      }

      const uniqueProductIds = Array.from(new Set(parsed.items.map((i) => i.productId)));
      const productSnaps = await Promise.all(
        uniqueProductIds.map((pid) => tx.get(doc(db, 'products', pid)))
      );
      const productMap = new Map<string, Product>();
      for (const snap of productSnaps) {
        if (!snap.exists()) {
          throw new BusinessRuleError('Um dos produtos selecionados não existe mais no catálogo.');
        }
        productMap.set(snap.id, { id: snap.id, ...(snap.data() as Omit<Product, 'id'>) });
      }

      // Consolidate duplicate lines of same product if any
      const consolidatedMap = new Map<string, { product: Product; quantity: number; discountCents: number }>();
      for (const rawItem of parsed.items) {
        const prod = productMap.get(rawItem.productId)!;
        const prev = consolidatedMap.get(rawItem.productId);
        if (prev) {
          prev.quantity += rawItem.quantity;
          prev.discountCents += rawItem.discountCents;
        } else {
          consolidatedMap.set(rawItem.productId, {
            product: prod,
            quantity: rawItem.quantity,
            discountCents: rawItem.discountCents,
          });
        }
      }

      const resolvedMaxDiscountBps =
        typeof session.maxDiscountBps === 'number' && Number.isFinite(session.maxDiscountBps)
          ? session.maxDiscountBps
          : settings.defaultMaxSellerDiscountBps;

      const summary = evaluateOrderDraft({
        items: Array.from(consolidatedMap.values()),
        headerDiscountCents: parsed.discountCents,
        actorRole: session.activeRole,
        actorMaxDiscountBps: resolvedMaxDiscountBps,
        submitAsDraft: parsed.submitAsDraft,
        allowNegativeStock: settings.allowNegativeStock,
      });

      // 2. Apply atomic stock reservations ONLY for ESTOQUE_PROPRIO lines with reservedQty > 0
      for (const line of summary.lines) {
        if (
          !parsed.submitAsDraft &&
          line.product.operationalClassification === OperationalClassification.ESTOQUE_PROPRIO &&
          line.reservedQty > 0
        ) {
          const { next } = computeStockTransition({
            product: line.product,
            movementType: StockMovementType.RESERVA_PEDIDO,
            quantity: line.reservedQty,
          });

          tx.update(doc(db, 'products', line.product.id), {
            physicalStock: next.physicalStock,
            reservedStock: next.reservedStock,
            availableStock: next.availableStock,
            updatedAt: serverTimestamp(),
          });

          tx.set(doc(db, 'stock_movements', generateSafeId('mov')), {
            productId: line.product.id,
            productCode: line.product.internalCode,
            productName: line.product.name,
            category: line.product.category,
            unit: line.product.unit,
            movementType: StockMovementType.RESERVA_PEDIDO,
            warehouseOrigin: 'Depósito Matriz BR-040',
            warehouseDestination: 'Reserva Comercial',
            quantity: line.reservedQty,
            previousPhysical: line.product.physicalStock,
            resultingPhysical: next.physicalStock,
            previousReserved: line.product.reservedStock,
            resultingReserved: next.reservedStock,
            previousAvailable: line.product.availableStock,
            resultingAvailable: next.availableStock,
            orderId,
            orderNumber,
            referenceDoc: orderNumber,
            justification: `Reserva automática vinculada ao pedido ${orderNumber} (${client.name})`,
            actorUid: session.authUid,
            actorName: sanitizeText(session.activeName, 120),
            actorRole: session.activeRole,
            isDemo: client.isDemo,
            authorizedEmails,
            createdByUid: session.authUid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }

      // 3. Write Order Header
      tx.set(doc(db, 'orders', orderId), {
        orderNumber,
        clientId: client.id,
        clientName: sanitizeText(client.name, 160),
        clientDocument: sanitizeText(client.documentNumber, 24),
        clientCityState: sanitizeText(`${client.city}/${client.state}`, 120),
        sellerStaffId: sanitizeText(session.activeStaffId || client.sellerStaffId || session.authUid, 128),
        sellerName: sanitizeText(session.activeName, 120),
        sellerEmail: sanitizeText(session.activeEmail.toLowerCase(), 160),
        status: summary.initialSubmittedStatus,
        billingRoute: summary.billingRoute,
        itemCount: summary.lines.length,
        subtotalCents: summary.subtotalCents,
        discountCents: summary.totalDiscountCents,
        discountReason: sanitizeText(parsed.discountReason, 200),
        totalCents: summary.totalCents,
        paymentTerms: sanitizeText(parsed.paymentTerms, 100),
        notes: sanitizeText(parsed.notes, 1000),
        billingNotes: '',
        returnReason: '',
        fiscalDocNumber: '',
        fiscalDocKey: '',
        externalPartnerRef: '',
        billedAtIso: '',
        billedByName: '',
        stockReserved: summary.requiresStockReservation,
        stockDeducted: false,
        hasOwnStockItems: summary.hasOwnStockItems,
        hasOnDemandItems: summary.hasOnDemandItems,
        hasRepresentationItems: summary.hasRepresentationItems,
        hasThirdPartyItems: summary.hasThirdPartyItems,
        isDemo: client.isDemo,
        authorizedEmails,
        createdByUid: session.authUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // 4. Write Order Items preserving historical prices & operational classification
      for (const line of summary.lines) {
        tx.set(doc(db, 'order_items', generateSafeId('itm')), {
          orderId,
          orderNumber,
          productId: line.product.id,
          productCode: line.product.internalCode,
          productSku: line.product.sku,
          productName: line.product.name,
          category: line.product.category,
          brand: line.product.brand,
          unit: line.product.unit,
          operationalClassification: line.product.operationalClassification,
          quantity: line.quantity,
          unitPriceCents: line.unitPriceCents,
          discountCents: line.discountCents,
          lineTotalCents: line.lineTotalCents,
          reservedQty: line.reservedQty,
          fulfillmentStatus: line.fulfillmentStatus,
          supplierName: line.product.supplierName || line.product.brand,
          isDemo: client.isDemo,
          authorizedEmails,
          createdByUid: session.authUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      // 5. Write Order History & Audit Log
      tx.set(doc(db, 'order_history', generateSafeId('hst')), {
        orderId,
        orderNumber,
        previousStatus: '',
        newStatus: summary.initialSubmittedStatus,
        actionLabel: parsed.submitAsDraft
          ? 'Rascunho registrado pelo vendedor'
          : 'Pedido enviado para processamento comercial',
        justification: sanitizeText(parsed.notes || 'Emissão inicial do pedido', 500),
        actorUid: session.authUid,
        actorName: sanitizeText(session.activeName, 120),
        actorRole: session.activeRole,
        isDemo: client.isDemo,
        authorizedEmails,
        createdByUid: session.authUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'audit_logs', generateSafeId('aud')), {
        module: AuditModule.PEDIDOS,
        action: parsed.submitAsDraft ? 'PEDIDO_RASCUNHO_CRIADO' : 'PEDIDO_ENVIADO',
        entityType: 'Order',
        entityId: orderId,
        summary: `Pedido ${orderNumber} (${client.name}) criado com status ${summary.initialSubmittedStatus}.`,
        changeDetails: `Itens: ${summary.lines.length}; Total: ${summary.totalCents} centavos; Rota: ${summary.billingRoute}`,
        actorUid: session.authUid,
        actorName: sanitizeText(session.activeName, 120),
        actorEmail: sanitizeText(session.activeEmail, 160),
        actorRole: session.activeRole,
        isDemo: client.isDemo,
        authorizedEmails: [BOOTSTRAPPED_ADMIN_EMAIL],
        createdByUid: session.authUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    return { orderId, orderNumber };
  } catch (error) {
    if (error instanceof BusinessRuleError) throw error;
    handleFirestoreError(error, OperationType.WRITE, `orders/${orderId}`);
  }
}

export async function updateDraftOrderTransaction(params: {
  session: ActingSession;
  orderId: string;
  rawInput: OrderSubmissionInput;
  existingOrderItems: OrderItem[];
  staffDirectory: StaffMember[];
  settings: OperationalSettings;
}): Promise<{ orderId: string; orderNumber: string; nextStatus: OrderStatus }> {
  const { session, orderId, rawInput, existingOrderItems, staffDirectory, settings } = params;
  assertPermission(session.activeRole, 'CREATE_ORDER', 'editar rascunhos de pedido');

  const parsed = orderSubmissionSchema.parse(rawInput);
  const authorizedEmails = buildAuthorizedEmails(staffDirectory, [
    session.authEmail,
    session.activeEmail,
  ]);
  const isPrivilegedAdmin =
    session.isRealAdmin || session.activeRole === UserRole.ADMINISTRADOR;

  let savedOrderNumber = '';
  let nextStatus: OrderStatus = parsed.submitAsDraft ? OrderStatus.RASCUNHO : OrderStatus.ENVIADO;

  try {
    await runTransaction(db, async (tx) => {
      const orderRef = doc(db, 'orders', orderId);
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists()) {
        throw new BusinessRuleError('Pedido em rascunho não encontrado.');
      }

      const existingOrder = { id: orderSnap.id, ...(orderSnap.data() as Omit<Order, 'id'>) };
      savedOrderNumber = existingOrder.orderNumber;

      if (
        !canAccessOrderRecord(
          session.activeRole,
          session.activeEmail,
          session.activeStaffId,
          existingOrder
        )
      ) {
        throw new BusinessRuleError('Você não tem permissão para editar este pedido.');
      }

      if (!canSellerEditOrderContents(session.activeRole, existingOrder.status)) {
        throw new BusinessRuleError(
          `Apenas pedidos em Rascunho podem ter itens e condições editados (status atual: ${existingOrder.status}).`
        );
      }

      const clientRef = doc(db, 'clients', existingOrder.clientId);
      const clientSnap = await tx.get(clientRef);
      if (!clientSnap.exists()) {
        throw new BusinessRuleError('Cliente vinculado ao pedido não encontrado.');
      }
      const client = { id: clientSnap.id, ...(clientSnap.data() as Omit<Client, 'id'>) };

      const existingItemsForOrder = existingOrderItems.filter((it) => it.orderId === orderId);
      const existingItemSnaps = await Promise.all(
        existingItemsForOrder.map((it) => tx.get(doc(db, 'order_items', it.id)))
      );
      const liveExistingItems: OrderItem[] = [];
      for (const snap of existingItemSnaps) {
        if (snap.exists()) {
          liveExistingItems.push({ id: snap.id, ...(snap.data() as Omit<OrderItem, 'id'>) });
        }
      }

      const uniqueProductIds = Array.from(new Set(parsed.items.map((i) => i.productId)));
      const productSnaps = await Promise.all(
        uniqueProductIds.map((pid) => tx.get(doc(db, 'products', pid)))
      );
      const productMap = new Map<string, Product>();
      for (const snap of productSnaps) {
        if (!snap.exists()) {
          throw new BusinessRuleError('Um dos produtos selecionados não existe mais no catálogo.');
        }
        productMap.set(snap.id, { id: snap.id, ...(snap.data() as Omit<Product, 'id'>) });
      }

      const consolidatedMap = new Map<
        string,
        { product: Product; quantity: number; discountCents: number }
      >();
      for (const rawItem of parsed.items) {
        const prod = productMap.get(rawItem.productId)!;
        const prev = consolidatedMap.get(rawItem.productId);
        if (prev) {
          prev.quantity += rawItem.quantity;
          prev.discountCents += rawItem.discountCents;
        } else {
          consolidatedMap.set(rawItem.productId, {
            product: prod,
            quantity: rawItem.quantity,
            discountCents: rawItem.discountCents,
          });
        }
      }

      const resolvedMaxDiscountBps =
        typeof session.maxDiscountBps === 'number' && Number.isFinite(session.maxDiscountBps)
          ? session.maxDiscountBps
          : settings.defaultMaxSellerDiscountBps;

      const summary = evaluateOrderDraft({
        items: Array.from(consolidatedMap.values()),
        headerDiscountCents: parsed.discountCents,
        actorRole: session.activeRole,
        actorMaxDiscountBps: resolvedMaxDiscountBps,
        submitAsDraft: parsed.submitAsDraft,
        allowNegativeStock: settings.allowNegativeStock,
      });

      nextStatus = summary.initialSubmittedStatus;

      // Reserve own stock if re-submitting out of RASCUNHO
      for (const line of summary.lines) {
        if (
          !parsed.submitAsDraft &&
          line.product.operationalClassification === OperationalClassification.ESTOQUE_PROPRIO &&
          line.reservedQty > 0
        ) {
          const { next } = computeStockTransition({
            product: line.product,
            movementType: StockMovementType.RESERVA_PEDIDO,
            quantity: line.reservedQty,
          });

          tx.update(doc(db, 'products', line.product.id), {
            physicalStock: next.physicalStock,
            reservedStock: next.reservedStock,
            availableStock: next.availableStock,
            updatedAt: serverTimestamp(),
          });

          tx.set(doc(db, 'stock_movements', generateSafeId('mov')), {
            productId: line.product.id,
            productCode: line.product.internalCode,
            productName: line.product.name,
            category: line.product.category,
            unit: line.product.unit,
            movementType: StockMovementType.RESERVA_PEDIDO,
            warehouseOrigin: 'Depósito Matriz BR-040',
            warehouseDestination: 'Reserva Comercial',
            quantity: line.reservedQty,
            previousPhysical: line.product.physicalStock,
            resultingPhysical: next.physicalStock,
            previousReserved: line.product.reservedStock,
            resultingReserved: next.reservedStock,
            previousAvailable: line.product.availableStock,
            resultingAvailable: next.availableStock,
            orderId: existingOrder.id,
            orderNumber: existingOrder.orderNumber,
            referenceDoc: existingOrder.orderNumber,
            justification: `Reserva confirmada após edição de rascunho ${existingOrder.orderNumber} (${client.name})`,
            actorUid: session.authUid,
            actorName: sanitizeText(session.activeName, 120),
            actorRole: session.activeRole,
            isDemo: existingOrder.isDemo,
            authorizedEmails,
            createdByUid: session.authUid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }

      // Sync order_items (update matching productId with same price, recreate/delete changed ones)
      const existingByProduct = new Map<string, OrderItem>();
      const toDeleteIds = new Set<string>();
      for (const ex of liveExistingItems) {
        if (!existingByProduct.has(ex.productId)) {
          existingByProduct.set(ex.productId, ex);
        } else {
          toDeleteIds.add(ex.id);
        }
      }

      const consumedIds = new Set<string>();
      for (const line of summary.lines) {
        const matched = existingByProduct.get(line.product.id);
        if (matched && matched.unitPriceCents === line.unitPriceCents) {
          consumedIds.add(matched.id);
          const itemUpdatePayload: Record<string, unknown> = {
            quantity: line.quantity,
            discountCents: line.discountCents,
            lineTotalCents: line.lineTotalCents,
            reservedQty: line.reservedQty,
            fulfillmentStatus: line.fulfillmentStatus,
            updatedAt: serverTimestamp(),
          };
          if (isPrivilegedAdmin) {
            itemUpdatePayload.authorizedEmails = authorizedEmails;
          }
          tx.update(doc(db, 'order_items', matched.id), itemUpdatePayload);
        } else {
          if (matched) {
            toDeleteIds.add(matched.id);
          }
          tx.set(doc(db, 'order_items', generateSafeId('itm')), {
            orderId: existingOrder.id,
            orderNumber: existingOrder.orderNumber,
            productId: line.product.id,
            productCode: line.product.internalCode,
            productSku: line.product.sku,
            productName: line.product.name,
            category: line.product.category,
            brand: line.product.brand,
            unit: line.product.unit,
            operationalClassification: line.product.operationalClassification,
            quantity: line.quantity,
            unitPriceCents: line.unitPriceCents,
            discountCents: line.discountCents,
            lineTotalCents: line.lineTotalCents,
            reservedQty: line.reservedQty,
            fulfillmentStatus: line.fulfillmentStatus,
            supplierName: line.product.supplierName || line.product.brand,
            isDemo: existingOrder.isDemo,
            authorizedEmails: existingOrder.authorizedEmails,
            createdByUid: session.authUid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }

      for (const ex of liveExistingItems) {
        if (!consumedIds.has(ex.id) || toDeleteIds.has(ex.id)) {
          tx.delete(doc(db, 'order_items', ex.id));
        }
      }

      const orderUpdatePayload: Record<string, unknown> = {
        status: summary.initialSubmittedStatus,
        billingRoute: summary.billingRoute,
        itemCount: summary.lines.length,
        subtotalCents: summary.subtotalCents,
        discountCents: summary.totalDiscountCents,
        discountReason: sanitizeText(parsed.discountReason, 200),
        totalCents: summary.totalCents,
        paymentTerms: sanitizeText(parsed.paymentTerms, 100),
        notes: sanitizeText(parsed.notes, 1000),
        returnReason: parsed.submitAsDraft ? existingOrder.returnReason : '',
        stockReserved: summary.requiresStockReservation,
        hasOwnStockItems: summary.hasOwnStockItems,
        hasOnDemandItems: summary.hasOnDemandItems,
        hasRepresentationItems: summary.hasRepresentationItems,
        hasThirdPartyItems: summary.hasThirdPartyItems,
        updatedAt: serverTimestamp(),
      };
      if (isPrivilegedAdmin) {
        orderUpdatePayload.authorizedEmails = authorizedEmails;
      }
      tx.update(orderRef, orderUpdatePayload);

      tx.set(doc(db, 'order_history', generateSafeId('hst')), {
        orderId: existingOrder.id,
        orderNumber: existingOrder.orderNumber,
        previousStatus: existingOrder.status,
        newStatus: summary.initialSubmittedStatus,
        actionLabel: parsed.submitAsDraft
          ? 'Rascunho corrigido e salvo'
          : 'Rascunho corrigido e reenviado para conferência',
        justification: sanitizeText(
          parsed.notes ||
            (existingOrder.returnReason
              ? `Correção referente à devolução: ${existingOrder.returnReason}`
              : 'Edição dos itens e condições do rascunho'),
          500
        ),
        actorUid: session.authUid,
        actorName: sanitizeText(session.activeName, 120),
        actorRole: session.activeRole,
        isDemo: existingOrder.isDemo,
        authorizedEmails,
        createdByUid: session.authUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'audit_logs', generateSafeId('aud')), {
        module: AuditModule.PEDIDOS,
        action: parsed.submitAsDraft ? 'PEDIDO_RASCUNHO_EDITADO' : 'PEDIDO_RASCUNHO_REENVIADO',
        entityType: 'Order',
        entityId: existingOrder.id,
        summary: `Rascunho ${existingOrder.orderNumber} atualizado (${summary.initialSubmittedStatus}).`,
        changeDetails: `Itens: ${summary.lines.length}; Total: ${summary.totalCents} centavos; Rota: ${summary.billingRoute}`,
        actorUid: session.authUid,
        actorName: sanitizeText(session.activeName, 120),
        actorEmail: sanitizeText(session.activeEmail, 160),
        actorRole: session.activeRole,
        isDemo: existingOrder.isDemo,
        authorizedEmails: [BOOTSTRAPPED_ADMIN_EMAIL],
        createdByUid: session.authUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    return { orderId, orderNumber: savedOrderNumber, nextStatus };
  } catch (error) {
    if (error instanceof BusinessRuleError) throw error;
    handleFirestoreError(error, OperationType.WRITE, `orders/${orderId}`);
  }
}

// =========================================================================
// Atomic Order Workflow, Billing & Reservation Release Transaction (Section 8 & 9)
// =========================================================================

export async function transitionOrderStatusTransaction(params: {
  session: ActingSession;
  rawInput: BillingActionInput;
  orderItems: OrderItem[];
  staffDirectory: StaffMember[];
  settings: OperationalSettings;
}): Promise<void> {
  const { session, rawInput, orderItems, staffDirectory, settings } = params;
  const parsed = billingActionSchema.parse(rawInput);
  const authorizedEmails = buildAuthorizedEmails(staffDirectory, [session.authEmail]);

  const itemsForOrder = orderItems.filter((i) => i.orderId === parsed.orderId);

  try {
    await runTransaction(db, async (tx) => {
      const orderRef = doc(db, 'orders', parsed.orderId);
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists()) {
        throw new BusinessRuleError('Pedido não encontrado.');
      }

      const order = { id: orderSnap.id, ...(orderSnap.data() as Omit<Order, 'id'>) };

      if (
        !canAccessOrderRecord(
          session.activeRole,
          session.activeEmail,
          session.activeStaffId,
          order
        )
      ) {
        throw new BusinessRuleError('Você não tem permissão para acessar ou alterar este pedido.');
      }

      validateOrderTransition({
        order,
        targetStatus: parsed.targetStatus,
        actorRole: session.activeRole,
        fiscalDocNumber: parsed.fiscalDocNumber,
        externalPartnerRef: parsed.externalPartnerRef,
        justification: parsed.justification,
        settings,
      });

      // Read all own-stock products involved in this order before performing any writes
      const ownStockItems = itemsForOrder.filter(
        (it) => it.operationalClassification === OperationalClassification.ESTOQUE_PROPRIO
      );
      const productMap = new Map<string, Product>();
      for (const it of ownStockItems) {
        if (!productMap.has(it.productId)) {
          const pSnap = await tx.get(doc(db, 'products', it.productId));
          if (pSnap.exists()) {
            productMap.set(pSnap.id, { id: pSnap.id, ...(pSnap.data() as Omit<Product, 'id'>) });
          }
        }
      }

      let nextStockReserved = order.stockReserved;
      let nextStockDeducted = order.stockDeducted;

      // Case A: Draft submitted -> Reserve own stock now
      if (order.status === OrderStatus.RASCUNHO && parsed.targetStatus === OrderStatus.ENVIADO) {
        let reservedAny = false;
        for (const item of ownStockItems) {
          const prod = productMap.get(item.productId);
          if (!prod) continue;
          const { next } = computeStockTransition({
            product: prod,
            movementType: StockMovementType.RESERVA_PEDIDO,
            quantity: item.quantity,
          });
          productMap.set(prod.id, { ...prod, ...next });
          reservedAny = true;

          tx.update(doc(db, 'products', prod.id), {
            physicalStock: next.physicalStock,
            reservedStock: next.reservedStock,
            availableStock: next.availableStock,
            updatedAt: serverTimestamp(),
          });

          tx.update(doc(db, 'order_items', item.id), {
            reservedQty: item.quantity,
            fulfillmentStatus: FulfillmentStatus.RESERVADO,
            updatedAt: serverTimestamp(),
          });

          tx.set(doc(db, 'stock_movements', generateSafeId('mov')), {
            productId: prod.id,
            productCode: prod.internalCode,
            productName: prod.name,
            category: prod.category,
            unit: prod.unit,
            movementType: StockMovementType.RESERVA_PEDIDO,
            warehouseOrigin: 'Depósito Matriz BR-040',
            warehouseDestination: 'Reserva Comercial',
            quantity: item.quantity,
            previousPhysical: prod.physicalStock,
            resultingPhysical: next.physicalStock,
            previousReserved: prod.reservedStock,
            resultingReserved: next.reservedStock,
            previousAvailable: prod.availableStock,
            resultingAvailable: next.availableStock,
            orderId: order.id,
            orderNumber: order.orderNumber,
            referenceDoc: order.orderNumber,
            justification: `Reserva confirmada no envio do pedido ${order.orderNumber}`,
            actorUid: session.authUid,
            actorName: sanitizeText(session.activeName, 120),
            actorRole: session.activeRole,
            isDemo: order.isDemo,
            authorizedEmails,
            createdByUid: session.authUid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        nextStockReserved = reservedAny;
      }

      // Case B: Order cancelled, refused, or returned to draft -> Release active reservations and reset item fulfillment
      if (
        parsed.targetStatus === OrderStatus.CANCELADO ||
        parsed.targetStatus === OrderStatus.RECUSADO ||
        parsed.targetStatus === OrderStatus.RASCUNHO
      ) {
        if (order.stockReserved && !order.stockDeducted) {
          for (const item of ownStockItems) {
            if (item.reservedQty <= 0) continue;
            const prod = productMap.get(item.productId);
            if (!prod) continue;
            const qtyToRelease = Math.min(item.reservedQty, prod.reservedStock);
            if (qtyToRelease > 0) {
              const { next } = computeStockTransition({
                product: prod,
                movementType: StockMovementType.LIBERACAO_RESERVA,
                quantity: qtyToRelease,
              });
              productMap.set(prod.id, { ...prod, ...next });

              tx.update(doc(db, 'products', prod.id), {
                physicalStock: next.physicalStock,
                reservedStock: next.reservedStock,
                availableStock: next.availableStock,
                updatedAt: serverTimestamp(),
              });

              tx.set(doc(db, 'stock_movements', generateSafeId('mov')), {
                productId: prod.id,
                productCode: prod.internalCode,
                productName: prod.name,
                category: prod.category,
                unit: prod.unit,
                movementType: StockMovementType.LIBERACAO_RESERVA,
                warehouseOrigin: 'Reserva Comercial',
                warehouseDestination: 'Depósito Matriz BR-040',
                quantity: qtyToRelease,
                previousPhysical: prod.physicalStock,
                resultingPhysical: next.physicalStock,
                previousReserved: prod.reservedStock,
                resultingReserved: next.reservedStock,
                previousAvailable: prod.availableStock,
                resultingAvailable: next.availableStock,
                orderId: order.id,
                orderNumber: order.orderNumber,
                referenceDoc: order.orderNumber,
                justification: `Liberação automática de reserva (${parsed.targetStatus}): ${parsed.justification}`,
                actorUid: session.authUid,
                actorName: sanitizeText(session.activeName, 120),
                actorRole: session.activeRole,
                isDemo: order.isDemo,
                authorizedEmails,
                createdByUid: session.authUid,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            }
          }
          nextStockReserved = false;
        }

        if (!order.stockDeducted) {
          for (const item of itemsForOrder) {
            tx.update(doc(db, 'order_items', item.id), {
              reservedQty: 0,
              fulfillmentStatus:
                parsed.targetStatus === OrderStatus.RASCUNHO
                  ? FulfillmentStatus.PENDENTE
                  : FulfillmentStatus.CANCELADO,
              updatedAt: serverTimestamp(),
            });
          }
        }
      }

      // Case C: Order billed -> Definitive stock exit on ESTOQUE_PROPRIO items!
      if (parsed.targetStatus === OrderStatus.FATURADO && !order.stockDeducted) {
        for (const item of itemsForOrder) {
          if (item.operationalClassification === OperationalClassification.ESTOQUE_PROPRIO) {
            const prod = productMap.get(item.productId);
            if (!prod) continue;
            const { next } = computeStockTransition({
              product: prod,
              movementType: StockMovementType.SAIDA_FATURAMENTO,
              quantity: item.quantity,
            });
            productMap.set(prod.id, { ...prod, ...next });

            tx.update(doc(db, 'products', prod.id), {
              physicalStock: next.physicalStock,
              reservedStock: next.reservedStock,
              availableStock: next.availableStock,
              updatedAt: serverTimestamp(),
            });

            tx.set(doc(db, 'stock_movements', generateSafeId('mov')), {
              productId: prod.id,
              productCode: prod.internalCode,
              productName: prod.name,
              category: prod.category,
              unit: prod.unit,
              movementType: StockMovementType.SAIDA_FATURAMENTO,
              warehouseOrigin: 'Depósito Matriz BR-040',
              warehouseDestination: order.clientName.slice(0, 60),
              quantity: item.quantity,
              previousPhysical: prod.physicalStock,
              resultingPhysical: next.physicalStock,
              previousReserved: prod.reservedStock,
              resultingReserved: next.reservedStock,
              previousAvailable: prod.availableStock,
              resultingAvailable: next.availableStock,
              orderId: order.id,
              orderNumber: order.orderNumber,
              referenceDoc: sanitizeText(parsed.fiscalDocNumber || order.orderNumber, 80),
              justification: `Baixa definitiva por faturamento do pedido ${order.orderNumber}`,
              actorUid: session.authUid,
              actorName: sanitizeText(session.activeName, 120),
              actorRole: session.activeRole,
              isDemo: order.isDemo,
              authorizedEmails,
              createdByUid: session.authUid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }

          tx.update(doc(db, 'order_items', item.id), {
            reservedQty: 0,
            fulfillmentStatus: FulfillmentStatus.FATURADO,
            updatedAt: serverTimestamp(),
          });
        }
        nextStockReserved = false;
        nextStockDeducted = order.hasOwnStockItems;
      }

      if (parsed.targetStatus === OrderStatus.CONCLUIDO) {
        for (const item of itemsForOrder) {
          tx.update(doc(db, 'order_items', item.id), {
            fulfillmentStatus: FulfillmentStatus.ENTREGUE,
            updatedAt: serverTimestamp(),
          });
        }
      }

      const isBillingStep =
        parsed.targetStatus === OrderStatus.FATURADO ||
        parsed.targetStatus === OrderStatus.CONCLUIDO;

      tx.update(orderRef, {
        status: parsed.targetStatus,
        billingNotes: sanitizeText(parsed.billingNotes || order.billingNotes, 1000),
        returnReason:
          parsed.targetStatus === OrderStatus.RASCUNHO ||
          parsed.targetStatus === OrderStatus.RECUSADO ||
          parsed.targetStatus === OrderStatus.CANCELADO
            ? sanitizeText(parsed.justification, 500)
            : order.status === OrderStatus.RASCUNHO && parsed.targetStatus === OrderStatus.ENVIADO
              ? ''
              : order.returnReason,
        fiscalDocNumber: sanitizeText(parsed.fiscalDocNumber || order.fiscalDocNumber, 60),
        fiscalDocKey: sanitizeText(parsed.fiscalDocKey || order.fiscalDocKey, 60),
        externalPartnerRef: sanitizeText(parsed.externalPartnerRef || order.externalPartnerRef, 80),
        billedAtIso: isBillingStep
          ? parsed.billedAtIso || order.billedAtIso || new Date().toISOString()
          : order.billedAtIso,
        billedByName: isBillingStep
          ? sanitizeText(session.activeName, 120)
          : order.billedByName,
        stockReserved: nextStockReserved,
        stockDeducted: nextStockDeducted,
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'order_history', generateSafeId('hst')), {
        orderId: order.id,
        orderNumber: order.orderNumber,
        previousStatus: order.status,
        newStatus: parsed.targetStatus,
        actionLabel: `Status alterado de ${order.status} para ${parsed.targetStatus}`,
        justification: sanitizeText(parsed.justification, 500),
        actorUid: session.authUid,
        actorName: sanitizeText(session.activeName, 120),
        actorRole: session.activeRole,
        isDemo: order.isDemo,
        authorizedEmails,
        createdByUid: session.authUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'audit_logs', generateSafeId('aud')), {
        module: isBillingStep ? AuditModule.FATURAMENTO : AuditModule.PEDIDOS,
        action: `PEDIDO_STATUS_${parsed.targetStatus}`,
        entityType: 'Order',
        entityId: order.id,
        summary: `Pedido ${order.orderNumber} atualizado: ${order.status} -> ${parsed.targetStatus}.`,
        changeDetails: `NF: ${parsed.fiscalDocNumber || order.fiscalDocNumber || 'N/A'}; Protocolo Parceiro: ${parsed.externalPartnerRef || order.externalPartnerRef || 'N/A'}; Justificativa: ${parsed.justification}`,
        actorUid: session.authUid,
        actorName: sanitizeText(session.activeName, 120),
        actorEmail: sanitizeText(session.activeEmail, 160),
        actorRole: session.activeRole,
        isDemo: order.isDemo,
        authorizedEmails: [BOOTSTRAPPED_ADMIN_EMAIL],
        createdByUid: session.authUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof BusinessRuleError) throw error;
    handleFirestoreError(error, OperationType.WRITE, `orders/${parsed.orderId}`);
  }
}

// =========================================================================
// Confirmed Spreadsheet Import Persistence (Section 10)
// =========================================================================

export async function commitConfirmedProductImport(params: {
  session: ActingSession;
  validItems: NormalizedProductImport[];
  staffDirectory: StaffMember[];
  sourceFileName: string;
}): Promise<number> {
  const { session, validItems, staffDirectory, sourceFileName } = params;
  assertPermission(session.activeRole, 'IMPORT_EXPORT_DATA', 'importar planilhas de produtos');
  if (validItems.length === 0) return 0;

  const authorizedEmails = buildAuthorizedEmails(staffDirectory, [session.authEmail]);

  const prepared = validItems.map((item) => ({
    productId: generateSafeId('prod'),
    item,
  }));

  try {
    // 1. Commit parent products first (0 exists() rule lookups)
    for (let i = 0; i < prepared.length; i += 250) {
      const productBatch = writeBatch(db);
      for (const { productId, item } of prepared.slice(i, i + 250)) {
        productBatch.set(doc(db, 'products', productId), {
          internalCode: item.internalCode,
          sku: item.sku,
          name: item.name,
          description: item.description,
          category: item.category,
          brand: item.brand,
          unit: item.unit,
          barcode: item.barcode,
          imageUrl: '',
          salePriceCents: item.salePriceCents,
          operationalClassification: item.operationalClassification,
          stockInitialized: false,
          physicalStock: 0,
          secondaryWarehouseStock: 0,
          reservedStock: 0,
          availableStock: 0,
          minStock: item.minStock,
          supplierId: '',
          supplierName: item.supplierName,
          commercialInfo: `Importado via planilha (${sourceFileName})`,
          internalNotes: '',
          maxDiscountBps: 1000,
          active: true,
          isDemo: false,
          authorizedEmails,
          createdByUid: session.authUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await productBatch.commit();
    }

    // 2. Commit restricted product_costs in chunks of 10 (each evaluates 1 exists(product) <= 20 limit)
    for (let i = 0; i < prepared.length; i += 10) {
      const costBatch = writeBatch(db);
      for (const { productId, item } of prepared.slice(i, i + 10)) {
        costBatch.set(doc(db, 'product_costs', productId), {
          productId,
          costPriceCents: item.costPriceCents,
          lastPurchaseDoc: sanitizeText(sourceFileName, 80),
          internalMarginNotes: 'Importação em lote de catálogo',
          isDemo: false,
          createdByUid: session.authUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await costBatch.commit();
    }

    const auditBatch = writeBatch(db);
    auditBatch.set(doc(db, 'audit_logs', generateSafeId('aud')), {
      module: AuditModule.IMPORTACAO,
      action: 'IMPORTACAO_PRODUTOS_CONFIRMADA',
      entityType: 'ProductBatch',
      entityId: generateSafeId('imp'),
      summary: `Importação confirmada de ${validItems.length} produtos a partir de "${sourceFileName}".`,
      changeDetails: 'Todos os produtos criados com estoque inicial aguardando conferência física.',
      actorUid: session.authUid,
      actorName: sanitizeText(session.activeName, 120),
      actorEmail: sanitizeText(session.activeEmail, 160),
      actorRole: session.activeRole,
      isDemo: false,
      authorizedEmails: [BOOTSTRAPPED_ADMIN_EMAIL],
      createdByUid: session.authUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await auditBatch.commit();

    return validItems.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'products/import');
  }
}

export async function commitConfirmedClientImport(params: {
  session: ActingSession;
  validItems: NormalizedClientImport[];
  staffDirectory: StaffMember[];
  sourceFileName: string;
}): Promise<number> {
  const { session, validItems, staffDirectory, sourceFileName } = params;
  assertPermission(session.activeRole, 'IMPORT_EXPORT_DATA', 'importar planilhas de clientes');
  if (validItems.length === 0) return 0;

  // O Firestore limita 500 gravações por writeBatch: lotes de 400.
  const BATCH_CHUNK_SIZE = 400;
  let written = 0;

  try {
    for (let start = 0; start < validItems.length; start += BATCH_CHUNK_SIZE) {
      const batch = writeBatch(db);
      const chunk = validItems.slice(start, start + BATCH_CHUNK_SIZE);

      for (const item of chunk) {
        const matchedSeller = item.sellerEmail
          ? staffDirectory.find(
              (s) => s.email.toLowerCase() === item.sellerEmail.toLowerCase()
            )
          : undefined;
        // Nunca atribui o importador como vendedor: sem vendedor informado (ou
        // sem correspondência), o cliente fica SEM vendedor e pode ser
        // atribuído depois pela tela de clientes.
        const sellerEmail = matchedSeller?.email ?? '';
        const sellerName = matchedSeller?.name ?? '';
        const sellerStaffId = matchedSeller?.id ?? '';
        const authorizedEmails = buildAuthorizedEmails(staffDirectory, [
          session.authEmail,
          sellerEmail,
        ]);
        const clientId = generateSafeId('cli');

        batch.set(doc(db, 'clients', clientId), {
          code: item.code,
          name: item.name,
          tradeName: item.tradeName,
          documentType: item.documentType,
          documentNumber: item.documentNumber,
          stateRegistration: '',
          contactName: '',
          phone: item.phone,
          whatsapp: item.whatsapp,
          email: item.email,
          address: item.address,
          city: item.city,
          state: item.state,
          commercialInfo: `Importado de ${sourceFileName}`,
          allowedPaymentTerms: item.paymentTerms,
          creditLimitCents: item.creditLimitCents,
          notes: '',
          sellerStaffId,
          sellerName,
          sellerEmail,
          active: true,
          isDemo: false,
          authorizedEmails,
          createdByUid: session.authUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();
      written += chunk.length;
    }

    const auditBatch = writeBatch(db);
    auditBatch.set(doc(db, 'audit_logs', generateSafeId('aud')), {
      module: AuditModule.IMPORTACAO,
      action: 'IMPORTACAO_CLIENTES_CONFIRMADA',
      entityType: 'ClientBatch',
      entityId: generateSafeId('imp'),
      summary: `Importação confirmada de ${validItems.length} clientes a partir de "${sourceFileName}".`,
      changeDetails: `Origem: ${sourceFileName}; lotes de ${BATCH_CHUNK_SIZE}`,
      actorUid: session.authUid,
      actorName: sanitizeText(session.activeName, 120),
      actorEmail: sanitizeText(session.activeEmail, 160),
      actorRole: session.activeRole,
      isDemo: false,
      authorizedEmails: [BOOTSTRAPPED_ADMIN_EMAIL],
      createdByUid: session.authUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await auditBatch.commit();

    return written;
  } catch (error) {
    if (written > 0) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Importação interrompida após ${written} cliente(s) gravado(s). ` +
          `Os registros já gravados permanecem; reimporte apenas os restantes. Detalhe: ${detail}`
      );
    }
    handleFirestoreError(error, OperationType.WRITE, 'clients/import');
  }
}

export async function commitConfirmedInitialStockImport(params: {
  session: ActingSession;
  validItems: NormalizedInitialStockImport[];
  staffDirectory: StaffMember[];
  sourceFileName: string;
}): Promise<number> {
  const { session, validItems, staffDirectory, sourceFileName } = params;
  assertPermission(session.activeRole, 'IMPORT_EXPORT_DATA', 'importar inventário inicial');
  if (validItems.length === 0) return 0;

  let count = 0;
  for (const item of validItems) {
    await executeStockMovementTransaction({
      session,
      rawValues: {
        productId: item.productId,
        movementType: StockMovementType.ESTOQUE_INICIAL,
        quantity: item.physicalQuantity,
        warehouseOrigin: 'Conferência Física Inicial',
        warehouseDestination: 'Depósito Matriz BR-040',
        referenceDoc: sanitizeText(`${item.referenceDoc} (${sourceFileName})`, 80),
        justification: sanitizeText(
          `${item.justification} — Origem planilha: ${sourceFileName}`,
          500
        ),
      },
      staffDirectory,
    });
    count += 1;
  }

  return count;
}

// =========================================================================
// Financeiro CRUD & Bank Accounts (CONTAS 2025)
// =========================================================================

export async function saveFinancialEntryRecord(params: {
  session: ActingSession;
  rawValues: FinancialEntryFormValues;
  existingEntry?: FinancialEntry | null;
  staffDirectory: StaffMember[];
}): Promise<string> {
  const { session, rawValues, existingEntry, staffDirectory } = params;
  assertPermission(session.activeRole, 'MANAGE_FINANCE', 'gerenciar lançamentos financeiros');

  const parsed = financialEntryFormSchema.parse(rawValues);
  const amountCents = parseCurrencyToCents(parsed.amountInput);
  const budgetCents = parseCurrencyToCents(parsed.budgetInput);
  if (amountCents <= 0 && budgetCents <= 0) {
    throw new BusinessRuleError('Informe um valor realizado ou orçado maior que zero.');
  }

  const entryId = existingEntry?.id ?? generateSafeId('fin');
  const authorizedEmails = buildAuthorizedEmails(staffDirectory, [session.authEmail]);

  try {
    const ref = doc(db, 'financial_entries', entryId);
    if (existingEntry) {
      await updateDoc(ref, {
        entryType: parsed.entryType,
        category: sanitizeText(parsed.category, 80),
        description: sanitizeText(parsed.description, 200),
        counterpartyName: sanitizeText(parsed.counterpartyName, 160),
        paymentMethod: parsed.paymentMethod,
        amountCents,
        budgetCents,
        dueDateIso: sanitizeText(parsed.dueDateIso, 20),
        paidDateIso: sanitizeText(parsed.paidDateIso, 20),
        status: parsed.status,
        responsibleName: sanitizeText(parsed.responsibleName, 120),
        bankAccountId: sanitizeText(parsed.bankAccountId, 128),
        orderId: existingEntry.orderId || '',
        referenceDoc: sanitizeText(parsed.referenceDoc, 80),
        notes: sanitizeText(parsed.notes, 500),
        authorizedEmails,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        entryType: parsed.entryType,
        category: sanitizeText(parsed.category, 80),
        description: sanitizeText(parsed.description, 200),
        counterpartyName: sanitizeText(parsed.counterpartyName, 160),
        paymentMethod: parsed.paymentMethod,
        amountCents,
        budgetCents,
        dueDateIso: sanitizeText(parsed.dueDateIso, 20),
        paidDateIso: sanitizeText(parsed.paidDateIso, 20),
        status: parsed.status,
        responsibleName: sanitizeText(parsed.responsibleName || session.activeName, 120),
        bankAccountId: sanitizeText(parsed.bankAccountId, 128),
        orderId: '',
        referenceDoc: sanitizeText(parsed.referenceDoc, 80),
        notes: sanitizeText(parsed.notes, 500),
        isDemo: false,
        authorizedEmails,
        createdByUid: session.authUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await recordAuditLog({
      session,
      module: AuditModule.FINANCEIRO,
      action: existingEntry ? 'LANCAMENTO_FINANCEIRO_ATUALIZADO' : 'LANCAMENTO_FINANCEIRO_CRIADO',
      entityType: 'FinancialEntry',
      entityId: entryId,
      summary: `Lançamento financeiro (${parsed.entryType} · ${parsed.category}) salvo: ${parsed.description}.`,
      changeDetails: `Valor: ${amountCents} centavos; Status: ${parsed.status}; Forma: ${parsed.paymentMethod}`,
    });

    return entryId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `financial_entries/${entryId}`);
  }
}

export async function updateFinancialEntryStatus(params: {
  session: ActingSession;
  entry: FinancialEntry;
  newStatus: FinancialEntryStatus;
  paidDateIso?: string;
}): Promise<void> {
  const { session, entry, newStatus, paidDateIso } = params;
  assertPermission(session.activeRole, 'MANAGE_FINANCE', 'atualizar status financeiro');

  try {
    await updateDoc(doc(db, 'financial_entries', entry.id), {
      status: newStatus,
      paidDateIso:
        newStatus === 'PAGO'
          ? sanitizeText(paidDateIso || new Date().toISOString().slice(0, 10), 20)
          : entry.paidDateIso,
      updatedAt: serverTimestamp(),
    });

    await recordAuditLog({
      session,
      module: AuditModule.FINANCEIRO,
      action: `FINANCEIRO_STATUS_${newStatus}`,
      entityType: 'FinancialEntry',
      entityId: entry.id,
      summary: `Status do lançamento "${entry.description}" alterado para ${newStatus}.`,
      changeDetails: `Valor: ${entry.amountCents} centavos`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `financial_entries/${entry.id}`);
  }
}

export async function saveBankAccountRecord(params: {
  session: ActingSession;
  rawValues: BankAccountFormValues;
  existingAccount?: BankAccount | null;
  staffDirectory: StaffMember[];
}): Promise<string> {
  const { session, rawValues, existingAccount, staffDirectory } = params;
  assertPermission(session.activeRole, 'MANAGE_FINANCE', 'gerenciar contas bancárias');

  const parsed = bankAccountFormSchema.parse(rawValues);
  const balanceCents = parseCurrencyToCents(parsed.balanceInput);
  const accountId = existingAccount?.id ?? generateSafeId('acc');
  const authorizedEmails = buildAuthorizedEmails(staffDirectory, [session.authEmail]);

  try {
    const ref = doc(db, 'bank_accounts', accountId);
    if (existingAccount) {
      await updateDoc(ref, {
        name: sanitizeText(parsed.name, 80),
        bankName: sanitizeText(parsed.bankName, 80),
        accountNumber: sanitizeText(parsed.accountNumber, 40),
        balanceCents,
        referenceDateIso: sanitizeText(parsed.referenceDateIso, 20),
        active: parsed.active,
        authorizedEmails,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        name: sanitizeText(parsed.name, 80),
        bankName: sanitizeText(parsed.bankName, 80),
        accountNumber: sanitizeText(parsed.accountNumber, 40),
        balanceCents,
        referenceDateIso: sanitizeText(parsed.referenceDateIso, 20),
        active: parsed.active,
        isDemo: false,
        authorizedEmails,
        createdByUid: session.authUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return accountId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `bank_accounts/${accountId}`);
  }
}

// =========================================================================
// Post-NF-e Partial Deliveries Transaction (INSERVICE model)
// =========================================================================

export async function registerOrderDeliveryTransaction(params: {
  session: ActingSession;
  rawValues: OrderDeliveryFormValues;
  staffDirectory: StaffMember[];
}): Promise<string> {
  const { session, rawValues, staffDirectory } = params;
  const parsed = orderDeliveryFormSchema.parse(rawValues);
  const deliveryId = generateSafeId('del');
  const auditId = generateSafeId('aud');
  const authorizedEmails = buildAuthorizedEmails(staffDirectory, [session.authEmail]);

  try {
    await runTransaction(db, async (tx) => {
      const orderRef = doc(db, 'orders', parsed.orderId);
      const itemRef = doc(db, 'order_items', parsed.orderItemId);
      const [orderSnap, itemSnap] = await Promise.all([tx.get(orderRef), tx.get(itemRef)]);
      if (!orderSnap.exists() || !itemSnap.exists()) {
        throw new BusinessRuleError('Pedido ou item não encontrado.');
      }

      const order = { id: orderSnap.id, ...(orderSnap.data() as Omit<Order, 'id'>) };
      const item = { id: itemSnap.id, ...(itemSnap.data() as Omit<OrderItem, 'id'>) };

      if (order.status !== OrderStatus.FATURADO && order.status !== OrderStatus.CONCLUIDO) {
        throw new BusinessRuleError(
          'Entregas parciais pós-NF-e só podem ser registradas em pedidos já Faturados.'
        );
      }

      const prevDelivered = Math.max(0, item.deliveredQuantity ?? 0);
      const remaining = Math.max(0, item.quantity - prevDelivered);
      if (parsed.quantityDelivered > remaining) {
        throw new BusinessRuleError(
          `Quantidade entregue (${parsed.quantityDelivered}) excede o saldo a entregar (${remaining} ${item.unit}).`
        );
      }

      const nextDelivered = prevDelivered + parsed.quantityDelivered;

      tx.update(itemRef, {
        deliveredQuantity: nextDelivered,
        fulfillmentStatus:
          nextDelivered >= item.quantity ? FulfillmentStatus.ENTREGUE : item.fulfillmentStatus,
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'order_deliveries', deliveryId), {
        orderId: order.id,
        orderNumber: order.orderNumber,
        orderItemId: item.id,
        productId: item.productId,
        productCode: item.productCode,
        productName: item.productName,
        quantityDelivered: parsed.quantityDelivered,
        deliveredAtIso: sanitizeText(parsed.deliveredAtIso, 20),
        carrierOrReceiver: sanitizeText(parsed.carrierOrReceiver, 120),
        notes: sanitizeText(parsed.notes, 500),
        actorUid: session.authUid,
        actorName: sanitizeText(session.activeName, 120),
        isDemo: order.isDemo,
        authorizedEmails,
        createdByUid: session.authUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'audit_logs', auditId), {
        module: AuditModule.FATURAMENTO,
        action: 'ENTREGA_PARCIAL_REGISTRADA',
        entityType: 'OrderDelivery',
        entityId: deliveryId,
        summary: `Entrega parcial (${parsed.quantityDelivered} ${item.unit}) de "${item.productName}" no pedido ${order.orderNumber}.`,
        changeDetails: `Entregue acumulado: ${nextDelivered}/${item.quantity}; Recebedor: ${parsed.carrierOrReceiver}`,
        actorUid: session.authUid,
        actorName: sanitizeText(session.activeName, 120),
        actorEmail: sanitizeText(session.activeEmail, 160),
        actorRole: session.activeRole,
        isDemo: order.isDemo,
        authorizedEmails: [BOOTSTRAPPED_ADMIN_EMAIL],
        createdByUid: session.authUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    return deliveryId;
  } catch (error) {
    if (error instanceof BusinessRuleError) throw error;
    handleFirestoreError(error, OperationType.WRITE, `order_deliveries/${deliveryId}`);
  }
}

// =========================================================================
// Idempotent Legacy Bundle Importers (Explicit Confirmation Only)
// =========================================================================

export async function commitLegacyCatalogIdempotent(params: {
  session: ActingSession;
  preview: LegacyImportReconciliationPreview;
  staffDirectory: StaffMember[];
  existingCostIds?: Set<string>;
  includeOnlyNew?: boolean;
  onProgress?: (done: number, total: number, stage: string) => void;
}): Promise<{ productsWritten: number; costsWritten: number; skippedExisting: number }> {
  const {
    session,
    preview,
    staffDirectory,
    existingCostIds = new Set<string>(),
    includeOnlyNew = true,
    onProgress,
  } = params;
  assertPermission(session.activeRole, 'IMPORT_EXPORT_DATA', 'importar catálogo legado Agro Real');

  const toWrite = includeOnlyNew
    ? preview.preparedItems.filter((item) => !item.alreadyInFirestore)
    : preview.preparedItems;
  const skippedExisting = preview.preparedItems.length - toWrite.length;

  const authorizedEmails = buildAuthorizedEmails(staffDirectory, [session.authEmail]);
  const costItems = preview.preparedItems.filter(
    (item) =>
      (!includeOnlyNew || !existingCostIds.has(item.stableId)) &&
      (item.purchaseCostCents > 0 ||
        item.arrivalCostCents > 0 ||
        item.markupBps > 0 ||
        item.simplesBps > 0 ||
        item.beforeTaxValueCents > 0)
  );

  if (toWrite.length === 0 && costItems.length === 0) {
    return { productsWritten: 0, costsWritten: 0, skippedExisting };
  }

  const totalOps = toWrite.length + costItems.length;
  let completed = 0;

  try {
    // 1. Write products in batches of 250 using deterministic IDs (0 cross-doc exists() lookups)
    for (let i = 0; i < toWrite.length; i += 250) {
      const slice = toWrite.slice(i, i + 250);
      const batch = writeBatch(db);
      for (const item of slice) {
        batch.set(
          doc(db, 'products', item.stableId),
          {
            internalCode: sanitizeText(item.internalCode, 40),
            sku: sanitizeText(item.sku, 60),
            name: sanitizeText(item.name, 160),
            description: sanitizeText(
              item.areaTag ? `Área/Grupo legado: ${item.areaTag}` : 'Item importado do catálogo oficial Agro Real',
              1000
            ),
            category: sanitizeText(item.category, 80),
            brand: sanitizeText(item.brand, 80),
            unit: sanitizeText(item.unit, 20),
            barcode: '',
            imageUrl: '',
            salePriceCents: item.resolvedSalePriceCents,
            priceMatrixCents: item.priceMatrixCents,
            priceUpdatedTableCents: item.priceUpdatedTableCents,
            areaTag: sanitizeText(item.areaTag, 120),
            commercialChannel: sanitizeText(item.commercialChannel, 60),
            hasPriceConflict: item.hasPriceConflict,
            operationalClassification: item.operationalClassification,
            stockInitialized: false,
            physicalStock: 0,
            secondaryWarehouseStock: 0,
            reservedStock: 0,
            availableStock: 0,
            minStock: 0,
            supplierId: '',
            supplierName: item.brand,
            commercialInfo: sanitizeText(
              item.resolvedSalePriceCents === 0
                ? 'Aguardando precificação — importado da base legada'
                : 'Reconciliado da base MATRIZ + PREÇOS ATUALIZADOS',
              500
            ),
            internalNotes: sanitizeText(
              item.stockQuarantinedReason
                ? `Saldo legado em quarentena: ${item.stockQuarantinedReason}`
                : '',
              500
            ),
            maxDiscountBps: 1000,
            active: item.active,
            isDemo: false,
            authorizedEmails,
            createdByUid: session.authUid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
          { merge: false }
        );
      }
      await batch.commit();
      completed += slice.length;
      onProgress?.(completed, totalOps, 'Gravando catálogo de produtos...');
    }

    // 2. Write restricted product_costs in chunks of <= 10 (each create evaluates 1 exists(product) <= 20 limit)
    for (let i = 0; i < costItems.length; i += 10) {
      const slice = costItems.slice(i, i + 10);
      const costBatch = writeBatch(db);
      for (const item of slice) {
        costBatch.set(doc(db, 'product_costs', item.stableId), {
          productId: item.stableId,
          costPriceCents: item.purchaseCostCents,
          transferBps: item.transferBps,
          arrivalCostCents: item.arrivalCostCents,
          markupBps: item.markupBps,
          simplesBps: item.simplesBps,
          beforeTaxValueCents: item.beforeTaxValueCents,
          pricingAuditNote: sanitizeText(
            item.hasPriceConflict
              ? `MATRIZ R$ ${(item.priceMatrixCents / 100).toFixed(2)} vs ATUALIZADO R$ ${(item.priceUpdatedTableCents / 100).toFixed(2)}`
              : 'Consistente entre planilhas',
            300
          ),
          lastPurchaseDoc: 'PREÇOS ATUALIZADOS / FORMAÇÃO',
          internalMarginNotes: sanitizeText(
            `Transf ${(item.transferBps / 100).toFixed(2)}% · Markup ${(item.markupBps / 100).toFixed(2)}% · Simples ${(item.simplesBps / 100).toFixed(2)}%`,
            300
          ),
          isDemo: false,
          createdByUid: session.authUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await costBatch.commit();
      completed += slice.length;
      onProgress?.(completed, totalOps, 'Gravando custos e formação de preço...');
    }

    await recordAuditLog({
      session,
      module: AuditModule.IMPORTACAO,
      action: 'IMPORTACAO_LEGADO_CATALOGO',
      entityType: 'ProductBatch',
      entityId: generateSafeId('leg'),
      summary: `Importação idempotente de ${toWrite.length} produtos legados (${costItems.length} formações de preço; ${skippedExisting} já existentes preservados).`,
      changeDetails: `Ativos: ${preview.activeProductsCount}; Aguardando precificação: ${preview.inactiveUnpricedCount}; Conflitos de preço sinalizados: ${preview.priceConflictCount}`,
    });

    return { productsWritten: toWrite.length, costsWritten: costItems.length, skippedExisting };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'products/legacy-import');
  }
}

export async function commitLegacyInitialStockIdempotent(params: {
  session: ActingSession;
  preview: LegacyImportReconciliationPreview;
  existingProducts: Product[];
  staffDirectory: StaffMember[];
  onProgress?: (done: number, total: number) => void;
}): Promise<{ initializedCount: number; skippedAlreadyInitialized: number }> {
  const { session, preview, existingProducts, staffDirectory, onProgress } = params;
  assertPermission(session.activeRole, 'IMPORT_EXPORT_DATA', 'implantar estoque inicial legado');

  const existingById = new Map(existingProducts.map((p) => [p.id, p]));
  const eligible = preview.preparedItems.filter(
    (item) =>
      item.operationalClassification === OperationalClassification.ESTOQUE_PROPRIO &&
      typeof item.initialStockQty === 'number' &&
      item.initialStockQty > 0 &&
      !item.stockQuarantinedReason
  );

  const authorizedEmails = buildAuthorizedEmails(staffDirectory, [session.authEmail]);
  let initializedCount = 0;
  let skippedAlreadyInitialized = 0;

  for (let i = 0; i < eligible.length; i++) {
    const item = eligible[i];
    const currentProd = existingById.get(item.stableId);
    if (currentProd?.stockInitialized) {
      skippedAlreadyInitialized += 1;
      onProgress?.(i + 1, eligible.length);
      continue;
    }

    const movId = buildStableStockMovementId(item.internalCode, 'MATRIZ_INICIAL');
    const qty = Math.round(item.initialStockQty ?? 0);

    try {
      await runTransaction(db, async (tx) => {
        const prodRef = doc(db, 'products', item.stableId);
        const movRef = doc(db, 'stock_movements', movId);
        const [pSnap, mSnap] = await Promise.all([tx.get(prodRef), tx.get(movRef)]);
        if (!pSnap.exists()) return;
        const pData = pSnap.data() as Omit<Product, 'id'>;
        if (pData.stockInitialized || mSnap.exists()) {
          skippedAlreadyInitialized += 1;
          return;
        }
        tx.update(prodRef, {
          stockInitialized: true,
          physicalStock: qty,
          reservedStock: 0,
          availableStock: qty,
          updatedAt: serverTimestamp(),
        });
        tx.set(movRef, {
          productId: item.stableId,
          productCode: pData.internalCode,
          productName: pData.name,
          category: pData.category,
          unit: pData.unit,
          movementType: StockMovementType.ESTOQUE_INICIAL,
          warehouseOrigin: 'Planilha MATRIZ - PRODUTOS LOJA',
          warehouseDestination: 'Depósito Matriz BR-040',
          quantity: qty,
          previousPhysical: 0,
          resultingPhysical: qty,
          previousReserved: 0,
          resultingReserved: 0,
          previousAvailable: 0,
          resultingAvailable: qty,
          orderId: '',
          orderNumber: '',
          referenceDoc: 'MATRIZ-ESTOQUE-INICIAL',
          justification: 'Implantação segura e idempotente de saldo positivo validado da planilha MATRIZ.',
          actorUid: session.authUid,
          actorName: sanitizeText(session.activeName, 120),
          actorRole: session.activeRole,
          isDemo: false,
          authorizedEmails,
          createdByUid: session.authUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        initializedCount += 1;
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `stock_movements/${movId}`);
    }
    onProgress?.(i + 1, eligible.length);
  }

  // Also mark active ESTOQUE_PROPRIO items explicitly confirmed with ESTOQUE = 0 in MATRIZ
  // as stockInitialized: true (keeping negative, blank, and artificial stocks uninitialized).
  const explicitZeroEligible = preview.preparedItems.filter(
    (item) =>
      item.operationalClassification === OperationalClassification.ESTOQUE_PROPRIO &&
      item.active &&
      item.initialStockQty === 0 &&
      !item.stockQuarantinedReason
  );
  const zeroToUpdate = explicitZeroEligible.filter((item) => {
    const prod = existingById.get(item.stableId);
    return (
      Boolean(prod) &&
      !prod!.stockInitialized &&
      prod!.physicalStock === 0 &&
      prod!.reservedStock === 0
    );
  });

  let zeroConfirmedCount = 0;
  try {
    for (let i = 0; i < zeroToUpdate.length; i += 250) {
      const slice = zeroToUpdate.slice(i, i + 250);
      const batch = writeBatch(db);
      for (const item of slice) {
        batch.update(doc(db, 'products', item.stableId), {
          stockInitialized: true,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      zeroConfirmedCount += slice.length;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'products/explicit-zero-stock-init');
  }

  if (initializedCount > 0 || zeroConfirmedCount > 0) {
    await recordAuditLog({
      session,
      module: AuditModule.ESTOQUE,
      action: 'ESTOQUE_INICIAL_LEGADO_IMPLANTADO',
      entityType: 'StockBatch',
      entityId: generateSafeId('stk'),
      summary: `${initializedCount} saldos positivos implantados (${skippedAlreadyInitialized} já inicializados preservados) e ${zeroConfirmedCount} saldos zero confirmados na MATRIZ.`,
      changeDetails: `Saldos negativos, em branco e artificiais (10M/99k) permanecem bloqueados/não implantados para conferência física.`,
    });
  }

  return { initializedCount: initializedCount + zeroConfirmedCount, skippedAlreadyInitialized };
}

export async function commitLegacyFinanceAndCompanyBaseline(params: {
  session: ActingSession;
  bundle: LegacyBundleData;
  staffDirectory: StaffMember[];
}): Promise<{ suppliersCreated: number; accountsCreated: number; entriesCreated: number }> {
  const { session, bundle, staffDirectory } = params;
  assertPermission(session.activeRole, 'IMPORT_EXPORT_DATA', 'importar baseline financeiro e cadastral');
  const authorizedEmails = buildAuthorizedEmails(staffDirectory, [session.authEmail]);

  let suppliersCreated = 0;
  let accountsCreated = 0;
  let entriesCreated = 0;

  try {
    // 1. Update global settings with corporate registration + goals
    const settingsRef = doc(db, 'settings', 'global');
    const settingsSnap = await getDoc(settingsRef);
    const settingsFields = {
      companyName: sanitizeText(bundle.company.companyName, 160),
      legalName: sanitizeText(bundle.company.legalName, 160),
      cnpj: sanitizeText(bundle.company.cnpj, 24),
      stateRegistration: sanitizeText(bundle.company.stateRegistration, 32),
      email: sanitizeText(bundle.company.email, 160),
      cep: sanitizeText(bundle.company.cep, 16),
      phone: sanitizeText(bundle.company.phone, 32),
      address: sanitizeText(bundle.company.address, 240),
      annualSalesGoalCents: bundle.gestao2025.annualGoalCents,
      monthlySalesGoalCents: bundle.gestao2025.monthlyGoalCents,
      quarterlySalesGoalCents: bundle.gestao2025.quarterlyGoalCents,
      updatedByName: sanitizeText(session.activeName, 120),
      authorizedEmails,
      updatedAt: serverTimestamp(),
    };
    if (settingsSnap.exists()) {
      await updateDoc(settingsRef, settingsFields);
    } else {
      await setDoc(settingsRef, {
        ...settingsFields,
        tradeRepresentationNotes:
          'Revendedor autorizado DELAVAL · Representante comercial CRV LAGOA',
        allowNegativeStock: false,
        enableMultiWarehouse: true,
        requireFiscalDocForBilling: true,
        defaultMaxSellerDiscountBps: 800,
        defaultPaymentTerms: ['À Vista PIX/Transferência', 'Boleto 30 dias'],
        createdByUid: session.authUid,
        createdAt: serverTimestamp(),
      });
    }

    // 2. Suppliers identified in CONTAS 2025 (idempotent)
    for (const sup of bundle.contas2025.identifiedSuppliers) {
      const id = buildStableSupplierId(sup.code);
      const ref = doc(db, 'suppliers', id);
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        await setDoc(ref, {
          code: sanitizeText(sup.code, 32),
          name: sanitizeText(sup.name, 140),
          tradeName: sanitizeText(sup.name, 140),
          cnpj: '',
          relationshipType: sup.relationshipType,
          contactName: '',
          phone: '',
          email: '',
          city: '',
          state: 'MG',
          notes: 'Fornecedor identificado na planilha financeira CONTAS 2025.',
          active: true,
          isDemo: false,
          authorizedEmails,
          createdByUid: session.authUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        suppliersCreated += 1;
      }
    }

    // 3. Bank accounts (Conta 1 + Conta 2)
    for (const acc of bundle.contas2025.bankAccounts) {
      const ref = doc(db, 'bank_accounts', acc.id);
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        await setDoc(ref, {
          name: sanitizeText(acc.name, 80),
          bankName: 'Banco Agro Real',
          accountNumber: acc.id === 'conta_1_principal' ? 'Conta 1' : 'Conta 2',
          balanceCents: acc.balanceCents,
          referenceDateIso: '2026-11-30',
          active: true,
          isDemo: false,
          authorizedEmails,
          createdByUid: session.authUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        accountsCreated += 1;
      }
    }

    // 4. Consolidated CONTAS 2025 baseline entries (idempotent)
    const baselineEntries: Array<{
      id: string;
      entryType: 'RECEITA_REALIZADA' | 'RECEITA_PREVISTA' | 'DESPESA' | 'ATRASADO';
      category: string;
      description: string;
      counterpartyName: string;
      paymentMethod: FinancialPaymentMethod;
      amountCents: number;
      budgetCents: number;
      dueDateIso: string;
      paidDateIso: string;
      status: FinancialEntryStatus;
    }> = [
      {
        id: buildStableFinancialId('ATRASADOS_TOTAL_20261130'),
        entryType: 'ATRASADO',
        category: 'CARTEIRA ATRASADA',
        description: 'Carteira consolidada de boletos/títulos em atraso (CONTAS 2025 · 30/11/2026)',
        counterpartyName: 'Carteira de Clientes',
        paymentMethod: 'BOLETO',
        amountCents: bundle.contas2025.summaryTotals.overdueReceivableCents,
        budgetCents: 0,
        dueDateIso: '2026-11-30',
        paidDateIso: '',
        status: 'ATRASADO',
      },
      {
        id: buildStableFinancialId('A_RECEBER_FUTURO_20261130'),
        entryType: 'RECEITA_PREVISTA',
        category: 'CARTEIRA A RECEBER',
        description: 'Carteira futura a receber consolidada (CONTAS 2025 · Dez/2026–Mai/2027)',
        counterpartyName: 'Carteira de Clientes',
        paymentMethod: 'BOLETO',
        amountCents: bundle.contas2025.summaryTotals.futureReceivableCents,
        budgetCents: 0,
        dueDateIso: '2027-05-20',
        paidDateIso: '',
        status: 'PENDENTE',
      },
      {
        id: buildStableFinancialId('A_PAGAR_FUTURO_20261130'),
        entryType: 'DESPESA',
        category: 'FORNECEDOR',
        description: 'Compromissos futuros a pagar consolidados (CONTAS 2025)',
        counterpartyName: 'Fornecedores Diversos',
        paymentMethod: 'BOLETO',
        amountCents: bundle.contas2025.summaryTotals.futurePayableCents,
        budgetCents: 0,
        dueDateIso: '2026-12-31',
        paidDateIso: '',
        status: 'PENDENTE',
      },
      ...bundle.contas2025.revenuesByMethod
        .filter((r) => r.realizedCents > 0 || r.budgetCents > 0)
        .map((r) => ({
          id: buildStableFinancialId(`OUT_REC_${r.method}`),
          entryType: 'RECEITA_REALIZADA' as const,
          category: 'VENDAS OUTUBRO',
          description: `Receita realizada Outubro via ${r.method} (CONTAS 2025)`,
          counterpartyName: 'Vendas Agro Real',
          paymentMethod: (r.method === 'CARTÃO' ? 'CARTAO' : r.method === 'CRV LAGOA' ? 'CRV_LAGOA' : r.method) as FinancialPaymentMethod,
          amountCents: r.realizedCents,
          budgetCents: r.budgetCents,
          dueDateIso: '2026-10-31',
          paidDateIso: '2026-10-31',
          status: 'PAGO' as const,
        })),
    ];

    for (const item of baselineEntries) {
      const ref = doc(db, 'financial_entries', item.id);
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        await setDoc(ref, {
          entryType: item.entryType,
          category: item.category,
          description: item.description,
          counterpartyName: item.counterpartyName,
          paymentMethod: item.paymentMethod,
          amountCents: item.amountCents,
          budgetCents: item.budgetCents,
          dueDateIso: item.dueDateIso,
          paidDateIso: item.paidDateIso,
          status: item.status,
          responsibleName: 'Administração Agro Real',
          bankAccountId: 'conta_1_principal',
          orderId: '',
          referenceDoc: 'CONTAS-2025',
          notes: 'Baseline financeiro consolidado importado de CONTAS 2025.',
          isDemo: false,
          authorizedEmails,
          createdByUid: session.authUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        entriesCreated += 1;
      }
    }

    await recordAuditLog({
      session,
      module: AuditModule.FINANCEIRO,
      action: 'BASELINE_FINANCEIRO_IMPORTADO',
      entityType: 'FinanceBatch',
      entityId: generateSafeId('finb'),
      summary: `Baseline cadastral e financeiro importado (${suppliersCreated} fornecedores, ${accountsCreated} contas, ${entriesCreated} lançamentos).`,
      changeDetails: `CNPJ ${bundle.company.cnpj} e metas anuais sincronizadas em Configurações.`,
    });

    return { suppliersCreated, accountsCreated, entriesCreated };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'financial_entries/baseline');
  }
}

