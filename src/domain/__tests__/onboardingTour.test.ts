import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildTourStepsForRole,
  computeClampedSpotlightBox,
  computeFloatingCardPlacement,
  resolveResumedStepIndex,
  resolveTourIdentity,
  TOUR_COMPLETION_COPY,
  TOUR_WELCOME_COPY,
} from '../onboardingTour';
import { canAccessSection } from '../permissions';
import { ActingSession, UserRole } from '../types';

function makeSession(overrides: Partial<ActingSession> = {}): ActingSession {
  return {
    authUid: 'firebase_uid_123',
    authEmail: 'carlos.demo@agroreal.local',
    isRealAdmin: true,
    activeRole: UserRole.ADMINISTRADOR,
    activeStaffId: 'demo_stf_admin1',
    activeName: 'Carlos Eduardo Ribeiro',
    activeEmail: 'carlos.demo@agroreal.local',
    maxDiscountBps: 10000,
    isSimulatingRole: false,
    ...overrides,
  };
}

function collectSourceFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== '__tests__') {
        collectSourceFiles(fullPath, acc);
      }
    } else if (entry.name.endsWith('.tsx') || entry.name.endsWith('.ts')) {
      acc.push(fullPath);
    }
  }
  return acc;
}

describe('Tour Guiado Interativo — Adaptação por Permissões e Segurança', () => {
  it('preserva os textos obrigatórios da janela de boas-vindas e da etapa final', () => {
    expect(TOUR_WELCOME_COPY.title).toBe('Bem-vindo ao Agro Real Gestão');
    expect(TOUR_WELCOME_COPY.description).toBe(
      'Conheça as principais ferramentas para organizar pedidos, acompanhar o estoque e gerenciar a operação comercial.'
    );
    expect(TOUR_WELCOME_COPY.startLabel).toBe('Começar tour');
    expect(TOUR_WELCOME_COPY.dismissLabel).toBe('Agora não');

    expect(TOUR_COMPLETION_COPY.title).toBe('Tudo pronto!');
    expect(TOUR_COMPLETION_COPY.description).toBe(
      'Agora você já conhece as principais áreas do Agro Real Gestão. Explore o sistema e encontre as informações de que precisa.'
    );
    expect(TOUR_COMPLETION_COPY.primaryLabel).toBe('Começar a usar');
  });

  it('gera as 7 etapas completas para o Administrador respeitando permissões reais', () => {
    const steps = buildTourStepsForRole(UserRole.ADMINISTRADOR);
    expect(steps.map((s) => s.id)).toEqual([
      'dashboard',
      'products',
      'stock',
      'clients',
      'orders',
      'billing',
      'reports',
    ]);

    expect(steps[0].title).toBe('Visão geral da operação');
    expect(steps[1].title).toBe('Catálogo de produtos');
    expect(steps[2].title).toBe('Controle de estoque');
    expect(steps[3].title).toBe('Gestão de clientes');
    expect(steps[4].title).toBe('Pedidos comerciais');
    expect(steps[5].title).toBe('Acompanhamento do faturamento');
    expect(steps[6].title).toBe('Relatórios e indicadores');

    for (const step of steps) {
      expect(canAccessSection(UserRole.ADMINISTRADOR, step.section)).toBe(true);
    }
  });

  it('adapta o tour do Vendedor apenas aos módulos comerciais autorizados', () => {
    const steps = buildTourStepsForRole(UserRole.VENDEDOR);
    expect(steps.map((s) => s.id)).toEqual([
      'dashboard',
      'products',
      'clients',
      'new-order',
      'orders',
    ]);
    expect(steps.find((s) => s.id === 'products')?.section).toBe('catalogo');

    // Nunca deve expor módulos restritos de estoque físico, fila fiscal ou relatórios financeiros
    const forbiddenIds = ['stock', 'stock-movements', 'billing', 'billing-processing', 'reports'];
    for (const id of forbiddenIds) {
      expect(steps.some((s) => s.id === id)).toBe(false);
    }
    for (const step of steps) {
      expect(canAccessSection(UserRole.VENDEDOR, step.section)).toBe(true);
    }
  });

  it('adapta o tour do Estoquista para dashboard, catálogo, saldos e movimentações', () => {
    const steps = buildTourStepsForRole(UserRole.ESTOQUISTA);
    expect(steps.map((s) => s.id)).toEqual([
      'dashboard',
      'products',
      'stock',
      'stock-movements',
    ]);

    const forbiddenIds = ['clients', 'new-order', 'orders', 'billing', 'reports'];
    for (const id of forbiddenIds) {
      expect(steps.some((s) => s.id === id)).toBe(false);
    }
    for (const step of steps) {
      expect(canAccessSection(UserRole.ESTOQUISTA, step.section)).toBe(true);
    }
  });

  it('adapta o tour do Faturamento para dashboard, pedidos, fila fiscal e processamento', () => {
    const steps = buildTourStepsForRole(UserRole.FATURAMENTO);
    expect(steps.map((s) => s.id)).toEqual([
      'dashboard',
      'orders',
      'billing',
      'billing-processing',
    ]);

    const forbiddenIds = ['products', 'stock', 'clients', 'new-order', 'reports'];
    for (const id of forbiddenIds) {
      expect(steps.some((s) => s.id === id)).toBe(false);
    }
    for (const step of steps) {
      expect(canAccessSection(UserRole.FATURAMENTO, step.section)).toBe(true);
    }
  });

  it('bloqueia resolução de identidade quando não há usuário autenticado ou sessão pronta', () => {
    expect(resolveTourIdentity(false, makeSession(), false)).toBeNull();
    expect(resolveTourIdentity(true, null, false)).toBeNull();
    expect(
      resolveTourIdentity(true, makeSession({ authUid: '   ' }), false)
    ).toBeNull();
    expect(
      resolveTourIdentity(true, makeSession({ activeStaffId: '' }), true)
    ).toBeNull();
  });

  it('gera chaves determinísticas por usuário autenticado, simulação de perfil e demonstração', () => {
    const realAuth = resolveTourIdentity(
      true,
      makeSession({ authUid: 'uid_abc_99', activeStaffId: 'stf_1', isSimulatingRole: false }),
      false
    );
    expect(realAuth?.userKey).toBe('uid_uid_abc_99');
    expect(realAuth?.isDemo).toBe(false);

    const simulated = resolveTourIdentity(
      true,
      makeSession({
        authUid: 'uid_abc_99',
        activeStaffId: 'demo_stf_vend1',
        activeRole: UserRole.VENDEDOR,
        isSimulatingRole: true,
      }),
      false
    );
    expect(simulated?.userKey).toBe('sim_uid_abc_99_demo_stf_vend1');
    expect(simulated?.role).toBe(UserRole.VENDEDOR);

    const prodOperator = resolveTourIdentity(
      true,
      makeSession({
        authUid: 'demo_admin_agroreal',
        activeStaffId: 'adm_agroreal_matriz',
        activeRole: UserRole.ADMINISTRADOR,
      }),
      true
    );
    expect(prodOperator?.userKey).toBe('op_adm_agroreal_matriz');
    expect(prodOperator?.isDemo).toBe(false);

    const demoSwitch = resolveTourIdentity(
      true,
      makeSession({
        authUid: 'demo_admin_agroreal',
        activeStaffId: 'demo_stf_est1',
        activeRole: UserRole.ESTOQUISTA,
      }),
      true
    );
    expect(demoSwitch?.userKey).toBe('demo_demo_stf_est1');
    expect(demoSwitch?.isDemo).toBe(true);
  });

  it('retoma com segurança o índice de uma etapa interrompida ou da tela final', () => {
    const sellerSteps = buildTourStepsForRole(UserRole.VENDEDOR);

    expect(resolveResumedStepIndex(sellerSteps, 'new-order', 3)).toBe(3);
    expect(resolveResumedStepIndex(sellerSteps, 'completion', 5)).toBe(sellerSteps.length);
    // Se um ID antigo não existir mais, faz fallback seguro para o índice limitado
    expect(resolveResumedStepIndex(sellerSteps, 'removed-step', 2)).toBe(2);
    expect(resolveResumedStepIndex(sellerSteps, 'removed-step', 99)).toBe(sellerSteps.length - 1);
  });
});

describe('Tour Guiado Interativo — Posicionamento Responsivo e Seletores Estáveis', () => {
  it('mantém spotlight e card flutuante 100% dentro da área visível em Desktop, Tablet e Mobile', () => {
    const viewports = [
      { name: 'Desktop', width: 1440, height: 900 },
      { name: 'Tablet', width: 768, height: 1024 },
      { name: 'Mobile', width: 375, height: 667 },
    ];

    const sampleRects = [
      // Elemento lateral esquerdo (ex: menu de navegação)
      { top: 180, left: 16, width: 224, height: 44, right: 240, bottom: 224 },
      // Container grande ocupando quase toda a tela (ex: dashboard ou tabela)
      { top: 76, left: 268, width: 1120, height: 1280, right: 1388, bottom: 1356 },
      // Elemento próximo à borda inferior
      { top: 580, left: 40, width: 300, height: 60, right: 340, bottom: 640 },
    ];

    for (const vp of viewports) {
      for (const rect of sampleRects) {
        const clamped = computeClampedSpotlightBox(rect, vp, 8);
        expect(clamped.left).toBeGreaterThanOrEqual(8);
        expect(clamped.top).toBeGreaterThanOrEqual(8);
        expect(clamped.left + clamped.width).toBeLessThanOrEqual(vp.width - 8);
        expect(clamped.top + clamped.height).toBeLessThanOrEqual(vp.height - 12);

        const cardHeight = 236;
        const card = computeFloatingCardPlacement({
          spotlight: clamped,
          cardHeight,
          viewport: vp,
          preferredPlacement: 'bottom',
        });

        expect(card.left).toBeGreaterThanOrEqual(12);
        expect(card.top).toBeGreaterThanOrEqual(16);
        expect(card.left + card.width).toBeLessThanOrEqual(vp.width - 12);
        expect(card.top + cardHeight).toBeLessThanOrEqual(vp.height - 12);
      }
    }
  });

  it('garante que todos os seletores data-tour declarados existem nas views/componentes e que firestore.rules protege onboarding_progress', () => {
    const srcDir = path.resolve(process.cwd(), 'src');
    const allFiles = collectSourceFiles(srcDir);
    const combinedSource = allFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n');

    const allRoles = [
      UserRole.ADMINISTRADOR,
      UserRole.VENDEDOR,
      UserRole.ESTOQUISTA,
      UserRole.FATURAMENTO,
    ];

    const declaredTourNames = new Set<string>(['tour-replay-trigger']);
    for (const role of allRoles) {
      for (const step of buildTourStepsForRole(role)) {
        for (const selector of step.targets) {
          const match = selector.match(/data-tour="([^"]+)"/);
          expect(match).not.toBeNull();
          if (match) {
            declaredTourNames.add(match[1]);
          }
        }
      }
    }

    for (const tourAttr of declaredTourNames) {
      const existsLiteral = combinedSource.includes(`data-tour="${tourAttr}"`);
      const existsDynamic = combinedSource.includes(`'${tourAttr}'`);
      expect(
        existsLiteral || existsDynamic,
        `Seletor [data-tour="${tourAttr}"] deve existir no código-fonte`
      ).toBe(true);
    }

    const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
    const rulesContent = fs.readFileSync(rulesPath, 'utf8');
    expect(rulesContent).toContain('match /onboarding_progress/{progressId}');
    expect(rulesContent).toContain('isValidOnboardingProgress');
  });
});
