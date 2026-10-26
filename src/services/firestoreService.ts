import {
  collection,
  doc,
  getDoc,
  getDocs,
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
  assertPermission,
  canAccessClientRecord,
  canAccessOrderRecord,
} from '../domain/permissions';
import {
  BillingActionInput,
  billingActionSchema,
  ClientFormValues,
  clientFormSchema,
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
  Client,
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

export function buildAuthorizedEmails(
  staffList: Pick<StaffMember, 'email' | 'active'>[],
  extraEmails: string[] = []
): string[] {
  const set = new Set<string>([BOOTSTRAPPED_ADMIN_EMAIL]);
  for (const e of extraEmails) {
    const clean = e.trim().toLowerCase();
    if (clean.length >= 3) set.add(clean);
  }
  for (const s of staffList) {
    if (s.active && s.email.trim().length >= 3) {
      set.add(s.email.trim().toLowerCase());
    }
  }
  return Array.from(set).slice(0, 25);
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
      }
    } else {
      await setDoc(ref, {
        staffCode: sanitizeText(parsed.staffCode.toUpperCase(), 32),
        name: sanitizeText(parsed.name, 120),
        email: sanitizeText(parsed.email.toLowerCase(), 160),
        phone: sanitizeText(parsed.phone, 32),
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
      tradeRepresentationNotes: sanitizeText(parsed.tradeRepresentationNotes, 500),
      phone: sanitizeText(parsed.phone, 32),
      address: sanitizeText(parsed.address, 240),
      allowNegativeStock: parsed.allowNegativeStock,
      enableMultiWarehouse: parsed.enableMultiWarehouse,
      requireFiscalDocForBilling: parsed.requireFiscalDocForBilling,
      defaultMaxSellerDiscountBps: Math.round(parsed.defaultMaxSellerDiscountPercent * 100),
      defaultPaymentTerms:
        defaultPaymentTerms.length > 0 ? defaultPaymentTerms : ['À Vista PIX/Transferência'],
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
      summary: 'Parâmetros operacionais da Agro Real atualizados.',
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

      const summary = evaluateOrderDraft({
        items: Array.from(consolidatedMap.values()),
        headerDiscountCents: parsed.discountCents,
        actorRole: session.activeRole,
        actorMaxDiscountBps: session.maxDiscountBps || settings.defaultMaxSellerDiscountBps,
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

      // Case B: Order cancelled, refused, or returned to draft -> Release active reservations!
      if (
        (parsed.targetStatus === OrderStatus.CANCELADO ||
          parsed.targetStatus === OrderStatus.RECUSADO ||
          parsed.targetStatus === OrderStatus.RASCUNHO) &&
        order.stockReserved &&
        !order.stockDeducted
      ) {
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

          tx.update(doc(db, 'order_items', item.id), {
            reservedQty: 0,
            fulfillmentStatus:
              parsed.targetStatus === OrderStatus.RASCUNHO
                ? FulfillmentStatus.PENDENTE
                : FulfillmentStatus.CANCELADO,
            updatedAt: serverTimestamp(),
          });
        }
        nextStockReserved = false;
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

  const batch = writeBatch(db);
  for (const item of validItems) {
    const matchedSeller = staffDirectory.find(
      (s) => s.email.toLowerCase() === item.sellerEmail.toLowerCase()
    );
    const sellerEmail = matchedSeller?.email ?? session.activeEmail;
    const sellerName = matchedSeller?.name ?? session.activeName;
    const sellerStaffId = matchedSeller?.id ?? session.authUid;
    const authorizedEmails = buildAuthorizedEmails(staffDirectory, [session.authEmail, sellerEmail]);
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

  batch.set(doc(db, 'audit_logs', generateSafeId('aud')), {
    module: AuditModule.IMPORTACAO,
    action: 'IMPORTACAO_CLIENTES_CONFIRMADA',
    entityType: 'ClientBatch',
    entityId: generateSafeId('imp'),
    summary: `Importação confirmada de ${validItems.length} clientes a partir de "${sourceFileName}".`,
    changeDetails: `Origem: ${sourceFileName}`,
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

  try {
    await batch.commit();
    return validItems.length;
  } catch (error) {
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
        quantity: Math.max(1, item.physicalQuantity),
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
