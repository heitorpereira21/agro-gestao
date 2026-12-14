import { describe, expect, it } from 'vitest';
import {
  AGRO_REAL_EXPENSE_CATEGORIES,
  calculateBoletoCharges,
  computeFinanceSummary,
  computePendingDeliveryQty,
} from '../financeRules';
import { BankAccount, FinancialEntry } from '../types';

describe('Finance Rules & Boleto Calculator (CALCULO_DE_JUROS_DE_BOLETO.pdf)', () => {
  it('reproduces the exact reference boleto calculation (R$ 236,20 · 65 days -> R$ 251,16)', () => {
    const res = calculateBoletoCharges({
      valorBoletoCents: 23620,
      dataVencimentoIso: '2026-08-01',
      dataCalculoIso: '2026-10-05', // 65 days later
      multaBps: 200, // 2%
      moraMesBps: 200, // 2% a.m.
    });

    expect(res.diasAtraso).toBe(65);
    expect(res.valorOriginalCents).toBe(23620);
    expect(res.multaCents).toBe(472); // R$ 4,72
    expect(res.valorComMultaCents).toBe(24092); // R$ 240,92
    expect(res.moraCents).toBe(1024); // R$ 10,24 (computed on principal)
    expect(res.totalAtualizadoCents).toBe(25116); // R$ 251,16
    expect(res.acrescimoTotalCents).toBe(1496);
  });

  it('applies zero charges when payment is on or before the due date', () => {
    const onTime = calculateBoletoCharges({
      valorBoletoCents: 50000,
      dataVencimentoIso: '2026-10-10',
      dataCalculoIso: '2026-10-10',
      multaBps: 200,
      moraMesBps: 200,
    });
    expect(onTime.diasAtraso).toBe(0);
    expect(onTime.multaCents).toBe(0);
    expect(onTime.moraCents).toBe(0);
    expect(onTime.totalAtualizadoCents).toBe(50000);

    const early = calculateBoletoCharges({
      valorBoletoCents: 50000,
      dataVencimentoIso: '2026-10-15',
      dataCalculoIso: '2026-10-10',
      multaBps: 200,
      moraMesBps: 200,
    });
    expect(early.diasAtraso).toBe(0);
    expect(early.totalAtualizadoCents).toBe(50000);
  });

  it('calculates post-NF-e partial delivery pending balance cleanly (INSERVICE model)', () => {
    expect(computePendingDeliveryQty({ quantity: 100, deliveredQuantity: 0 })).toBe(100);
    expect(computePendingDeliveryQty({ quantity: 100, deliveredQuantity: 35 })).toBe(65);
    expect(computePendingDeliveryQty({ quantity: 100, deliveredQuantity: 100 })).toBe(0);
    expect(computePendingDeliveryQty({ quantity: 100, deliveredQuantity: 120 })).toBe(0);
    expect(computePendingDeliveryQty({ quantity: 50 })).toBe(50);
  });

  it('computes treasury summary metrics across active accounts and financial entries', () => {
    const accounts: BankAccount[] = [
      {
        id: 'acc_1',
        name: 'Conta 1',
        bankName: 'Banco',
        accountNumber: '1',
        balanceCents: 1142934,
        referenceDateIso: '2026-11-30',
        active: true,
        isDemo: false,
        authorizedEmails: [],
        createdByUid: 'u',
      },
      {
        id: 'acc_2',
        name: 'Conta 2',
        bankName: 'Banco',
        accountNumber: '2',
        balanceCents: 40495,
        referenceDateIso: '2026-11-30',
        active: true,
        isDemo: false,
        authorizedEmails: [],
        createdByUid: 'u',
      },
      {
        id: 'acc_inactive',
        name: 'Antiga',
        bankName: 'Banco',
        accountNumber: '3',
        balanceCents: 999999,
        referenceDateIso: '2025-01-01',
        active: false,
        isDemo: false,
        authorizedEmails: [],
        createdByUid: 'u',
      },
    ];

    const entries: FinancialEntry[] = [
      {
        id: 'f1',
        entryType: 'ATRASADO',
        category: 'CARTEIRA ATRASADA',
        description: 'Boletos vencidos',
        counterpartyName: 'Clientes',
        paymentMethod: 'BOLETO',
        amountCents: 6343422,
        budgetCents: 0,
        dueDateIso: '2026-11-30',
        paidDateIso: '',
        status: 'ATRASADO',
        responsibleName: 'Adm',
        bankAccountId: 'acc_1',
        orderId: '',
        referenceDoc: 'CONTAS-2025',
        notes: '',
        isDemo: false,
        authorizedEmails: [],
        createdByUid: 'u',
      },
      {
        id: 'f2',
        entryType: 'RECEITA_REALIZADA',
        category: 'VENDAS',
        description: 'PIX Outubro',
        counterpartyName: 'Vendas',
        paymentMethod: 'PIX',
        amountCents: 5473801,
        budgetCents: 6000000,
        dueDateIso: '2026-10-31',
        paidDateIso: '2026-10-31',
        status: 'PAGO',
        responsibleName: 'Adm',
        bankAccountId: 'acc_1',
        orderId: '',
        referenceDoc: 'CONTAS-2025',
        notes: '',
        isDemo: false,
        authorizedEmails: [],
        createdByUid: 'u',
      },
      {
        id: 'f3',
        entryType: 'DESPESA',
        category: 'FORNECEDOR',
        description: 'Boleto a pagar',
        counterpartyName: 'DeLaval',
        paymentMethod: 'BOLETO',
        amountCents: 1200000,
        budgetCents: 0,
        dueDateIso: '2026-12-15',
        paidDateIso: '',
        status: 'PENDENTE',
        responsibleName: 'Adm',
        bankAccountId: 'acc_1',
        orderId: '',
        referenceDoc: '',
        notes: '',
        isDemo: false,
        authorizedEmails: [],
        createdByUid: 'u',
      },
    ];

    const summary = computeFinanceSummary(accounts, entries);
    expect(summary.totalBankBalanceCents).toBe(1183429);
    expect(summary.overdueReceivableCents).toBe(6343422);
    expect(summary.futurePayableCents).toBe(1200000);
    expect(summary.realizedRevenueCents).toBe(5473801);
    expect(AGRO_REAL_EXPENSE_CATEGORIES).toContain('TARIFAS BANCARIAS');
    expect(AGRO_REAL_EXPENSE_CATEGORIES).toHaveLength(18);
  });
});
