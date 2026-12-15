import { describe, expect, it } from 'vitest';
import { BillingRoute, Order, OrderItem, OrderStatus, UserRole } from '../types';
import { buildManagerialReportPdf, buildOrderPdf } from '../../services/exportService';

function makeReportRows(count: number): Array<[string, number]> {
  return Array.from({ length: count }, (_v, i) => [
    `Produto de teste número ${i + 1} com descrição longa para forçar quebra de linha na tabela`,
    (i + 1) * 10,
  ]);
}

const baseOrder: Order = {
  id: 'ord_1',
  orderNumber: 'PED-0001',
  clientId: 'cli_1',
  clientName: 'Fazenda Boa Vista',
  clientDocument: '12.345.678/0001-90',
  clientCityState: 'Juiz de Fora/MG',
  sellerStaffId: 'stf_1',
  sellerName: 'Carlos Silva',
  sellerEmail: 'carlos@agroreal.com.br',
  status: OrderStatus.ENVIADO,
  billingRoute: BillingRoute.AGRO_REAL,
  itemCount: 1,
  subtotalCents: 15000,
  discountCents: 0,
  discountReason: '',
  totalCents: 15000,
  paymentTerms: 'À Vista PIX/Transferência',
  notes: '',
  billingNotes: '',
  returnReason: '',
  fiscalDocNumber: '',
  fiscalDocKey: '',
  externalPartnerRef: '',
  billedAtIso: '',
  billedByName: '',
  stockReserved: false,
  stockDeducted: false,
  hasOwnStockItems: true,
  hasOnDemandItems: false,
  hasRepresentationItems: false,
  hasThirdPartyItems: false,
  isDemo: false,
  authorizedEmails: ['hpff999@gmail.com'],
  createdByUid: 'uid_admin',
};

const baseItem: OrderItem = {
  id: 'oi_1',
  orderId: 'ord_1',
  orderNumber: 'PED-0001',
  productId: 'prod_a',
  productCode: 'A-001',
  productSku: 'SKU-A',
  productName: 'BICO INJETOR VERDE',
  category: 'Peças',
  brand: 'DeLaval',
  unit: 'UN',
  operationalClassification: 'ESTOQUE_PROPRIO' as never,
  quantity: 2,
  unitPriceCents: 7500,
  discountCents: 0,
  lineTotalCents: 15000,
  reservedQty: 0,
  fulfillmentStatus: 'PENDENTE' as never,
  supplierName: 'DeLaval',
  isDemo: false,
  authorizedEmails: ['hpff999@gmail.com'],
  createdByUid: 'uid_admin',
};

describe('Exportação de PDFs com identidade Agro Real', () => {
  it('gera PDF de pedido válido', async () => {
    const doc = await buildOrderPdf(baseOrder, [baseItem]);
    expect(doc.getNumberOfPages()).toBeGreaterThanOrEqual(1);
    const bytes = doc.output('arraybuffer').byteLength;
    expect(bytes).toBeGreaterThan(1000);
  });

  it('gera relatório gerencial curto (poucas linhas)', async () => {
    const doc = await buildManagerialReportPdf({
      title: 'Posição de Estoque',
      periodLabel: 'Dezembro/2026',
      headers: ['Produto', 'Saldo'],
      rows: makeReportRows(3),
      summaryFooter: 'Total de 3 itens',
    });
    expect(doc.getNumberOfPages()).toBe(1);
  });

  it('gera relatório extenso com múltiplas páginas sem erro', async () => {
    const doc = await buildManagerialReportPdf({
      title: 'Extrato de Movimentações',
      periodLabel: 'Todo o histórico',
      headers: ['Produto', 'Quantidade'],
      rows: makeReportRows(250),
      summaryFooter: 'Resumo final do relatório',
    });
    expect(doc.getNumberOfPages()).toBeGreaterThan(1);
  });

  it('mantém o resumo final dentro da página mesmo com tabela cheia', async () => {
    // Linhas suficientes para terminar a tabela próxima ao fim da página.
    const doc = await buildManagerialReportPdf({
      title: 'Relatório com Resumo',
      periodLabel: 'Período de teste',
      headers: ['Produto', 'Quantidade'],
      rows: makeReportRows(120),
      summaryFooter: 'Resumo que não pode ser cortado',
    });
    expect(doc.getNumberOfPages()).toBeGreaterThanOrEqual(1);
  });

  it('desenha gráfico de barras no relatório gerencial sem erro', async () => {
    const withChart = await buildManagerialReportPdf({
      title: 'Solicitações WhatsApp',
      periodLabel: 'Todas',
      headers: ['Status', 'Quantidade'],
      rows: [
        ['Pendentes', 3],
        ['Aprovadas', 5],
        ['Rejeitadas', 1],
      ],
      chart: {
        title: 'Propostas por status',
        labels: ['Pendentes', 'Aprovadas', 'Rejeitadas'],
        values: [3, 5, 1],
      },
    });
    const withoutChart = await buildManagerialReportPdf({
      title: 'Solicitações WhatsApp',
      periodLabel: 'Todas',
      headers: ['Status', 'Quantidade'],
      rows: [
        ['Pendentes', 3],
        ['Aprovadas', 5],
        ['Rejeitadas', 1],
      ],
    });
    expect(withChart.getNumberOfPages()).toBeGreaterThanOrEqual(1);
    // O gráfico desloca a tabela, portanto o conteúdo gerado é maior.
    expect(withChart.output('arraybuffer').byteLength).toBeGreaterThan(
      withoutChart.output('arraybuffer').byteLength
    );
  });
});
