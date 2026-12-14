import fs from 'node:fs';
import path from 'node:path';
import { collection, getDocs, query, where } from 'firebase/firestore';
import {
  buildLegacyCatalogPreview,
  LegacyBundleData,
  PriceConflictStrategy,
} from '../src/domain/legacyImport';
import { Product, StaffMember, UserRole } from '../src/domain/types';
import { db } from '../src/lib/firebase';
import { DEMO_WORKSPACE_UID } from '../src/services/demoSeedService';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  commitLegacyCatalogIdempotent,
  commitLegacyFinanceAndCompanyBaseline,
  commitLegacyInitialStockIdempotent,
} from '../src/services/firestoreService';

function formatBrl(cents: number): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(
    cents / 100
  );
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const shouldCommit = args.has('--commit');
  const strategy: PriceConflictStrategy = args.has('--prefer-updated')
    ? 'PREFER_UPDATED'
    : 'PREFER_MATRIZ';

  const bundlePath = path.resolve(process.cwd(), 'public/data/legacy_bundle.json');
  if (!fs.existsSync(bundlePath)) {
    throw new Error(`Pacote não encontrado em ${bundlePath}. Execute extractLegacyPdfs.py primeiro.`);
  }

  const rawJson = fs.readFileSync(bundlePath, 'utf-8');
  const bundle = JSON.parse(rawJson) as LegacyBundleData;

  console.log('===================================================================');
  console.log('AGRO REAL GESTÃO — CONCILIAÇÃO SEGURA & IDEMPOTENTE (9 PDFs LEGADOS)');
  console.log(`Modo: ${shouldCommit ? 'EXECUÇÃO DEFINITIVA (--commit)' : 'DRY-RUN / PRÉVIA SEGURA (ZERO GRAVAÇÕES)'}`);
  console.log(`Estratégia de Preço: ${strategy}`);
  console.log('===================================================================\n');

  let existingProducts: Product[] = [];
  let existingCostIds = new Set<string>();
  let staffDirectory: StaffMember[] = [];

  try {
    const prodSnap = await getDocs(
      query(collection(db, 'products'), where('authorizedEmails', 'array-contains', BOOTSTRAPPED_ADMIN_EMAIL))
    );
    existingProducts = prodSnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<Product, 'id'>),
    }));

    const costSnap = await getDocs(
      query(collection(db, 'product_costs'), where('createdByUid', '==', DEMO_WORKSPACE_UID))
    );
    existingCostIds = new Set(costSnap.docs.map((d) => d.id));

    const staffSnap = await getDocs(
      query(
        collection(db, 'staff_directory'),
        where('authorizedEmails', 'array-contains', BOOTSTRAPPED_ADMIN_EMAIL)
      )
    );
    staffDirectory = staffSnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<StaffMember, 'id'>),
    }));
  } catch (err) {
    console.warn(
      `Aviso: não foi possível consultar o Firestore remoto para checar pré-existentes (${err instanceof Error ? err.message : String(err)}). Calculando prévia offline.`
    );
  }

  const preview = buildLegacyCatalogPreview(bundle, existingProducts, strategy);

  console.log('--- RESUMO DA PRÉ-VISUALIZAÇÃO ---');
  console.log(`Produtos existentes no Firestore : ${existingProducts.length}`);
  console.log(`Produtos únicos nos PDFs         : ${preview.totalCatalogItems}`);
  console.log(`  -> Novos a inserir             : ${preview.newProductsCount}`);
  console.log(`  -> Já existentes (preservados) : ${preview.existingSkippedOrUpdatedCount}`);
  console.log(`  -> Ativos (preço>0 ou saldo>0) : ${preview.activeProductsCount}`);
  console.log(`  -> Inativos (R$ 0,00)          : ${preview.inactiveUnpricedCount}`);
  console.log(`Estoques iniciais válidos (+)    : ${preview.validInitialStockCount} itens (${preview.totalInitialStockUnits} un.)`);
  console.log(`Valorização estoque válido       : ${formatBrl(preview.resolvedCatalogValuePreviewCents)}`);
  console.log(`Estoques bloqueados (quarentena) : ${preview.quarantinedStockCount}`);
  console.log(`Divergências MATRIZ vs ATUALIZ.  : ${preview.priceConflictCount}`);
  console.log(`Inconsistências catalogadas      : ${preview.inconsistencies.length}`);

  console.log('\n--- CONTAS 2025 & METAS 2025 ---');
  console.log(`CNPJ Ficha Cadastral             : ${bundle.company.cnpj} (${bundle.company.legalName})`);
  console.log(`Saldo Bancário Ref. 30/11/2026   : ${formatBrl(bundle.contas2025.summaryTotals.totalBalanceCents)}`);
  console.log(`Atrasados Total                  : ${formatBrl(bundle.contas2025.summaryTotals.overdueReceivableCents)}`);
  console.log(`A Receber Futuro                 : ${formatBrl(bundle.contas2025.summaryTotals.futureReceivableCents)}`);
  console.log(`A Pagar Futuros                  : ${formatBrl(bundle.contas2025.summaryTotals.futurePayableCents)}`);
  console.log(`Série projeção diária            : ${bundle.contas2025.dailyProjection.length} dias`);
  console.log(`Fornecedores identificados       : ${bundle.contas2025.identifiedSuppliers.length}`);
  console.log(`Meta Anual 2025                  : ${formatBrl(bundle.gestao2025.annualGoalCents)}`);

  if (bundle.gestao2025.auditWarnings.length > 0) {
    console.log('\n--- RESSALVAS DE AUDITORIA (2025.pdf) ---');
    for (const w of bundle.gestao2025.auditWarnings) {
      console.log(`  * ${w}`);
    }
  }

  if (!shouldCommit) {
    console.log('\n[DRY-RUN CONCLUÍDO] Nenhum dado foi gravado ou sobrescrito no Firestore.');
    console.log('Para gravar definitivamente após autorização do usuário, execute com: --commit');
    return;
  }

  const adminSession = {
    authUid: DEMO_WORKSPACE_UID,
    authEmail: BOOTSTRAPPED_ADMIN_EMAIL,
    isRealAdmin: true,
    activeRole: UserRole.ADMINISTRADOR,
    activeName: 'Administração Agro Real',
    activeEmail: bundle.company.email || 'agroreal23@gmail.com',
    activeStaffId: 'adm_agroreal_matriz',
    maxDiscountBps: 5000,
    isSimulatingRole: false,
  };

  console.log('\nIniciando gravação idempotente no Firestore...');
  const catRes = await commitLegacyCatalogIdempotent({
    session: adminSession,
    preview,
    staffDirectory,
    existingCostIds,
    includeOnlyNew: true,
    onProgress: (done, total, stage) => {
      if (done === total || done % 1000 === 0) {
        console.log(`  ${stage} (${done}/${total})`);
      }
    },
  });
  console.log('Catálogo gravado:', JSON.stringify(catRes));

  const prodAfterSnap = await getDocs(
    query(collection(db, 'products'), where('authorizedEmails', 'array-contains', BOOTSTRAPPED_ADMIN_EMAIL))
  );
  const productsAfter = prodAfterSnap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<Product, 'id'>),
  }));

  const stockRes = await commitLegacyInitialStockIdempotent({
    session: adminSession,
    preview,
    existingProducts: productsAfter,
    staffDirectory,
  });
  console.log('Estoques iniciais gravados:', JSON.stringify(stockRes));

  const finRes = await commitLegacyFinanceAndCompanyBaseline({
    session: adminSession,
    bundle,
    staffDirectory,
  });
  console.log('Empresa & baseline financeiro gravados:', JSON.stringify(finRes));
}

main().catch((err) => {
  console.error('Erro na importação legada:', err);
  process.exit(1);
});
