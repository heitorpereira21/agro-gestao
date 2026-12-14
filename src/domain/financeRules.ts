import { BankAccount, FinancialEntry, FinancialPaymentMethod, OrderItem } from './types';

export interface BoletoChargesInput {
  valorBoletoCents: number;
  dataVencimentoIso: string; // YYYY-MM-DD
  dataCalculoIso: string; // YYYY-MM-DD
  multaBps: number; // 200 = 2.00%
  moraMesBps: number; // 200 = 2.00% a.m.
}

export interface BoletoChargesResult {
  diasAtraso: number;
  valorOriginalCents: number;
  multaCents: number;
  valorComMultaCents: number;
  moraCents: number;
  totalAtualizadoCents: number;
  acrescimoTotalCents: number;
}

export const AGRO_REAL_EXPENSE_CATEGORIES = [
  'ABASTECIMENTO',
  'ALMOÇO',
  'CARRO',
  'FERRAMENTAS',
  'IMPOSTOS',
  'INTERNET',
  'MANUTENÇÃO LOJA',
  'MANUTENÇÃO PROGRAMA',
  'FORNECEDOR',
  'OUTROS',
  'SALÁRIO',
  'TARIFAS BANCARIAS',
  'CONTABILIDADE',
  'CONSELHO',
  'ALUGUEL',
  'RDC',
  'FINANCIAMENTO',
  'CONSULTA CADASTRO',
] as const;

export const FINANCIAL_METHOD_LABELS: Record<FinancialPaymentMethod, string> = {
  BOLETO: 'Boleto',
  PIX: 'PIX',
  DEPOSITO: 'Depósito',
  DINHEIRO: 'Dinheiro',
  CHEQUE: 'Cheque',
  CARTAO: 'Cartão',
  DELAVAL: 'DeLaval',
  CRV_LAGOA: 'CRV Lagoa',
};

function parseIsoUtcMidnight(iso: string): number {
  const clean = iso.trim().slice(0, 10);
  const parts = clean.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return NaN;
  }
  return Date.UTC(parts[0], parts[1] - 1, parts[2]);
}

/**
 * Computes late boleto charges reproducing CALCULO_DE_JUROS_DE_BOLETO.pdf exact centavo rules:
 * - multaCents = round(valorOriginal * multaBps / 10000) when diasAtraso > 0
 * - valorComMultaCents = valorOriginal + multaCents
 * - moraCents = round(valorOriginal * (moraMesBps / 10000) * diasAtraso / 30)
 * - totalAtualizadoCents = valorComMultaCents + moraCents
 */
export function calculateBoletoCharges(input: BoletoChargesInput): BoletoChargesResult {
  const valorOriginalCents = Math.max(0, Math.round(input.valorBoletoCents));
  const vencMs = parseIsoUtcMidnight(input.dataVencimentoIso);
  const calcMs = parseIsoUtcMidnight(input.dataCalculoIso);

  const rawDays =
    Number.isFinite(vencMs) && Number.isFinite(calcMs)
      ? Math.round((calcMs - vencMs) / (1000 * 60 * 60 * 24))
      : 0;
  const diasAtraso = Math.max(0, rawDays);

  if (diasAtraso === 0 || valorOriginalCents === 0) {
    return {
      diasAtraso: 0,
      valorOriginalCents,
      multaCents: 0,
      valorComMultaCents: valorOriginalCents,
      moraCents: 0,
      totalAtualizadoCents: valorOriginalCents,
      acrescimoTotalCents: 0,
    };
  }

  const multaBps = Math.max(0, input.multaBps);
  const moraMesBps = Math.max(0, input.moraMesBps);

  const multaCents = Math.round((valorOriginalCents * multaBps) / 10000);
  const valorComMultaCents = valorOriginalCents + multaCents;
  const moraCents = Math.round(
    (valorOriginalCents * (moraMesBps / 10000) * diasAtraso) / 30
  );
  const totalAtualizadoCents = valorComMultaCents + moraCents;

  return {
    diasAtraso,
    valorOriginalCents,
    multaCents,
    valorComMultaCents,
    moraCents,
    totalAtualizadoCents,
    acrescimoTotalCents: multaCents + moraCents,
  };
}

export interface FinanceSummaryMetrics {
  totalBankBalanceCents: number;
  overdueReceivableCents: number;
  futureReceivableCents: number;
  futurePayableCents: number;
  realizedRevenueCents: number;
  realizedExpenseCents: number;
  netCashFlowCents: number;
  revenuesByMethod: Array<{
    method: FinancialPaymentMethod;
    label: string;
    budgetCents: number;
    realizedCents: number;
  }>;
  expensesByCategory: Array<{
    category: string;
    totalCents: number;
    count: number;
  }>;
}

export function computeFinanceSummary(
  accounts: BankAccount[],
  entries: FinancialEntry[]
): FinanceSummaryMetrics {
  const activeAccounts = accounts.filter((a) => a.active);
  const totalBankBalanceCents = activeAccounts.reduce((acc, a) => acc + a.balanceCents, 0);

  let overdueReceivableCents = 0;
  let futureReceivableCents = 0;
  let futurePayableCents = 0;
  let realizedRevenueCents = 0;
  let realizedExpenseCents = 0;

  const methodMap = new Map<
    FinancialPaymentMethod,
    { budgetCents: number; realizedCents: number }
  >();
  (Object.keys(FINANCIAL_METHOD_LABELS) as FinancialPaymentMethod[]).forEach((m) => {
    methodMap.set(m, { budgetCents: 0, realizedCents: 0 });
  });

  const expenseCatMap = new Map<string, { totalCents: number; count: number }>();

  for (const e of entries) {
    if (e.status === 'CANCELADO') continue;

    if (e.entryType === 'ATRASADO' || (e.entryType === 'RECEITA_PREVISTA' && e.status === 'ATRASADO')) {
      overdueReceivableCents += e.amountCents;
    } else if (e.entryType === 'RECEITA_PREVISTA' && e.status === 'PENDENTE') {
      futureReceivableCents += e.amountCents;
    } else if (e.entryType === 'RECEITA_REALIZADA') {
      realizedRevenueCents += e.amountCents;
      const bucket = methodMap.get(e.paymentMethod) ?? { budgetCents: 0, realizedCents: 0 };
      bucket.budgetCents += e.budgetCents;
      bucket.realizedCents += e.amountCents;
      methodMap.set(e.paymentMethod, bucket);
    } else if (e.entryType === 'DESPESA') {
      if (e.status === 'PAGO') {
        realizedExpenseCents += e.amountCents;
      } else {
        futurePayableCents += e.amountCents;
      }
      const cat = e.category || 'OUTROS';
      const cur = expenseCatMap.get(cat) ?? { totalCents: 0, count: 0 };
      cur.totalCents += e.amountCents;
      cur.count += 1;
      expenseCatMap.set(cat, cur);
    }
  }

  const revenuesByMethod = (Object.keys(FINANCIAL_METHOD_LABELS) as FinancialPaymentMethod[]).map(
    (method) => {
      const bucket = methodMap.get(method) ?? { budgetCents: 0, realizedCents: 0 };
      return {
        method,
        label: FINANCIAL_METHOD_LABELS[method],
        budgetCents: bucket.budgetCents,
        realizedCents: bucket.realizedCents,
      };
    }
  );

  const expensesByCategory = Array.from(expenseCatMap.entries())
    .map(([category, v]) => ({ category, totalCents: v.totalCents, count: v.count }))
    .sort((a, b) => b.totalCents - a.totalCents);

  return {
    totalBankBalanceCents,
    overdueReceivableCents,
    futureReceivableCents,
    futurePayableCents,
    realizedRevenueCents,
    realizedExpenseCents,
    netCashFlowCents: realizedRevenueCents - realizedExpenseCents,
    revenuesByMethod,
    expensesByCategory,
  };
}

/**
 * Calculates pending post-NF-e delivery quantity for an order item (INSERVICE model).
 */
export function computePendingDeliveryQty(
  item: Pick<OrderItem, 'quantity' | 'deliveredQuantity'>
): number {
  const delivered = Math.max(0, item.deliveredQuantity ?? 0);
  return Math.max(0, item.quantity - delivered);
}
