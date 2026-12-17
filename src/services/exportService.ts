import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import {
  BILLING_ROUTE_LABELS,
  CLASSIFICATION_LABELS,
  Client,
  MOVEMENT_TYPE_LABELS,
  ORDER_STATUS_LABELS,
  Order,
  OrderItem,
  Product,
  StockMovement,
} from '../domain/types';
import { BRAND_LOGO_SRC } from '../lib/mediaAssets';
import { formatCurrency, formatDateTimeBR } from '../lib/utils';

let cachedLogoDataUrl: string | null = null;
let logoLoadPromise: Promise<string | null> | null = null;

/** Tempo máximo aguardando a logo antes de gerar o PDF com fallback textual. */
const LOGO_LOAD_TIMEOUT_MS = 3000;

/**
 * Carrega a logo oficial uma única vez e devolve o data URL (ou null).
 * Garante que o PDF só é gerado depois da tentativa de carregamento,
 * eliminando a inconsistência de documentos ora com logo, ora sem.
 */
function loadBrandLogoDataUrl(): Promise<string | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (cachedLogoDataUrl) return Promise.resolve(cachedLogoDataUrl);
  if (logoLoadPromise) return logoLoadPromise;

  logoLoadPromise = new Promise<string | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => resolve(null), LOGO_LOAD_TIMEOUT_MS);
    img.onload = () => {
      window.clearTimeout(timer);
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || 1600;
        canvas.height = img.naturalHeight || 738;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0);
          cachedLogoDataUrl = canvas.toDataURL('image/png');
        }
      } catch {
        // Fallback gracefully if canvas export fails
      }
      resolve(cachedLogoDataUrl);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = BRAND_LOGO_SRC;
  });

  return logoLoadPromise;
}

export function preloadBrandLogoDataUrl(): void {
  void loadBrandLogoDataUrl();
}

if (typeof window !== 'undefined') {
  preloadBrandLogoDataUrl();
}

export function exportRowsToExcel(
  sheetName: string,
  fileName: string,
  rows: Record<string, string | number | boolean>[]
): void {
  const worksheet = XLSX.utils.json_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName.slice(0, 31));
  XLSX.writeFile(workbook, `${fileName}.xlsx`);
}

export function exportRowsToCsv(
  fileName: string,
  rows: Record<string, string | number | boolean>[]
): void {
  const worksheet = XLSX.utils.json_to_sheet(rows);
  const csv = XLSX.utils.sheet_to_csv(worksheet, { FS: ';' });
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${fileName}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export async function parseSpreadsheetFile(file: File): Promise<Record<string, unknown>[]> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) return [];
  const sheet = workbook.Sheets[firstSheetName];
  return XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
}

export function downloadImportTemplate(kind: 'PRODUTOS' | 'CLIENTES' | 'ESTOQUE_INICIAL'): void {
  if (kind === 'PRODUTOS') {
    exportRowsToExcel('Modelo_Produtos', 'modelo_importacao_produtos_agro_real', [
      {
        codigo_interno: 'DLV-101',
        sku: 'SKU-DLV-101',
        nome_comercial: 'Mangueira Dupla de Pulsação 15m',
        categoria: 'Peças de Ordenha',
        marca: 'DeLaval',
        unidade: 'MT',
        preco_venda: '185,00',
        custo_aquisicao: '112,00',
        estoque_minimo: 10,
        classificacao: 'ESTOQUE_PROPRIO',
        fornecedor: 'DeLaval Ltda',
        codigo_barras: '7891000200019',
        descricao: 'Mangueira flexível para pulsação pneumática ou eletrônica',
      },
      {
        codigo_interno: 'CRV-205',
        sku: 'SKU-CRV-205',
        nome_comercial: 'Sêmen Bovino Girolando Provado',
        categoria: 'Genética e Reprodução',
        marca: 'CRV Lagoa',
        unidade: 'DS',
        preco_venda: '92,00',
        custo_aquisicao: '0,00',
        estoque_minimo: 0,
        classificacao: 'REPRESENTACAO',
        fornecedor: 'CRV Lagoa',
        codigo_barras: '',
        descricao: 'Comercialização por representação comercial',
      },
    ]);
    return;
  }

  if (kind === 'CLIENTES') {
    exportRowsToExcel('Modelo_Clientes', 'modelo_importacao_clientes_agro_real', [
      {
        codigo: 'CLI-101',
        nome_razao_social: 'Fazenda Boa Vista Agropecuária Ltda',
        nome_propriedade: 'Fazenda Boa Vista',
        tipo_documento: 'CNPJ',
        cpf_cnpj: '12.345.678/0001-90',
        telefone: '(32) 3215-0000',
        whatsapp: '(32) 99911-0000',
        email: 'contato@fazendaboavista.exemplo.br',
        endereco: 'Estrada Rural KM 5',
        municipio: 'Juiz de Fora',
        uf: 'MG',
        condicoes_pagamento: 'À Vista PIX/Transferência; Boleto 30 dias',
        limite_credito: '35000,00',
        email_vendedor: '',
      },
    ]);
    return;
  }

  exportRowsToExcel('Modelo_Estoque_Inicial', 'modelo_implantacao_estoque_inicial_agro_real', [
    {
      codigo_interno: 'DLV-101',
      saldo_fisico_conferido: 25,
      documento_referencia: 'CONTAGEM-FISICA-001',
      justificativa: 'Implantação do estoque inicial após conferência física no galpão BR-040',
    },
  ]);
}

// ===========================================================================
// Exportações XLSX formatadas com a identidade Agro Real (ExcelJS).
// Modelos de importação permanecem planilhas simples e legíveis por máquina
// (exportRowsToExcel, com SheetJS).
// ===========================================================================

export interface BrandedColumn {
  header: string;
  width?: number;
  /** Formato numérico do Excel (ex.: 'R$ #,##0.00') aplicado às células de dados. */
  numberFormat?: string;
  align?: 'left' | 'right' | 'center';
}

const INSTITUTIONAL_LINE =
  'Revendedor Autorizado DELAVAL · Representante Comercial CRV LAGOA · Rodovia BR-040, KM 794, Juiz de Fora — MG · (32) 99955-8451';

const NAVY_ARGB = 'FF103E70';
const NAVY_DEEP_ARGB = 'FF0A223D';
const TINT_ARGB = 'FFEFF4FA';
const BORDER_ARGB = 'FFC8DAEE';
const MUTED_ARGB = 'FF475569';
const ZEBRA_ARGB = 'FFF6F8FB';

const HEADER_ROW_INDEX = 6; // 1-based (linhas 1-5 são o bloco institucional)

interface BrandedWorkbookParams {
  sheetName: string;
  fileName: string;
  title: string;
  subtitle?: string;
  columns: BrandedColumn[];
  rows: Array<Array<string | number | null>>;
  totals?: Array<string | number | null>;
}

/**
 * Monta o workbook ExcelJS completo (testável fora do navegador).
 * Importação dinâmica para não pesar o bundle inicial do frontend.
 */
export async function buildBrandedWorkbook(
  params: Omit<BrandedWorkbookParams, 'fileName'>
): Promise<import('exceljs').Workbook> {
  const exceljs = await import('exceljs');
  const WorkbookCtor =
    exceljs.Workbook ??
    (exceljs as unknown as { default?: { Workbook?: typeof exceljs.Workbook } }).default
      ?.Workbook;
  if (!WorkbookCtor) {
    throw new Error('Biblioteca ExcelJS indisponível para exportação.');
  }

  const workbook = new WorkbookCtor();
  workbook.creator = 'Agro Real Gestão';
  workbook.created = new Date();

  const worksheet = workbook.addWorksheet(params.sheetName.slice(0, 31), {
    views: [{ state: 'frozen', ySplit: HEADER_ROW_INDEX }],
  });

  const lastColumn = params.columns.length;
  params.columns.forEach((column, index) => {
    worksheet.getColumn(index + 1).width =
      column.width ?? Math.max(12, Math.min(60, column.header.length + 4));
  });

  const mergeFullWidth = (row: number) => {
    if (lastColumn > 1) worksheet.mergeCells(row, 1, row, lastColumn);
  };

  // Linha 1: empresa
  mergeFullWidth(1);
  const companyCell = worksheet.getCell(1, 1);
  companyCell.value = 'AGRO REAL COMÉRCIO E REPRESENTAÇÃO AGROPECUÁRIA';
  companyCell.font = { bold: true, size: 13, color: { argb: NAVY_ARGB } };
  companyCell.alignment = { vertical: 'middle' };
  worksheet.getRow(1).height = 22;

  // Linha 2: linha institucional
  mergeFullWidth(2);
  const institutionalCell = worksheet.getCell(2, 1);
  institutionalCell.value = INSTITUTIONAL_LINE;
  institutionalCell.font = { size: 9, color: { argb: MUTED_ARGB } };

  // Linha 3: título do relatório
  mergeFullWidth(3);
  const titleCell = worksheet.getCell(3, 1);
  titleCell.value = params.title;
  titleCell.font = { bold: true, size: 12, color: { argb: NAVY_DEEP_ARGB } };
  worksheet.getRow(3).height = 18;

  // Linha 4: subtítulo/data
  mergeFullWidth(4);
  const subtitleCell = worksheet.getCell(4, 1);
  subtitleCell.value = params.subtitle ?? `Gerado em ${formatDateTimeBR(new Date())}`;
  subtitleCell.font = { size: 9, italic: true, color: { argb: MUTED_ARGB } };

  // Linha 6: cabeçalho das colunas
  const headerRow = worksheet.getRow(HEADER_ROW_INDEX);
  params.columns.forEach((column, index) => {
    const cell = headerRow.getCell(index + 1);
    cell.value = column.header;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY_ARGB } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: BORDER_ARGB } },
      bottom: { style: 'thin', color: { argb: BORDER_ARGB } },
      left: { style: 'thin', color: { argb: BORDER_ARGB } },
      right: { style: 'thin', color: { argb: BORDER_ARGB } },
    };
  });
  headerRow.height = 22;

  // Linhas de dados
  params.rows.forEach((row, rowIndex) => {
    const excelRow = worksheet.getRow(HEADER_ROW_INDEX + 1 + rowIndex);
    row.forEach((value, columnIndex) => {
      const cell = excelRow.getCell(columnIndex + 1);
      const column = params.columns[columnIndex];
      if (value === null || value === undefined || value === '') {
        cell.value = null;
      } else {
        cell.value = value;
      }
      if (column?.numberFormat && typeof value === 'number') {
        cell.numFmt = column.numberFormat;
      }
      cell.alignment = {
        vertical: 'middle',
        horizontal:
          column?.align ?? (typeof value === 'number' ? 'right' : 'left'),
      };
      cell.border = { bottom: { style: 'hair', color: { argb: BORDER_ARGB } } };
      if (rowIndex % 2 === 1) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ZEBRA_ARGB } };
      }
    });
  });

  // Linha de totais
  if (params.totals) {
    const totalsRow = worksheet.getRow(HEADER_ROW_INDEX + 1 + params.rows.length);
    params.totals.forEach((value, columnIndex) => {
      if (value === null || value === undefined) return;
      const cell = totalsRow.getCell(columnIndex + 1);
      cell.value = value;
      cell.font = { bold: true, color: { argb: NAVY_DEEP_ARGB } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: TINT_ARGB } };
      cell.border = { top: { style: 'medium', color: { argb: NAVY_ARGB } } };
      const column = params.columns[columnIndex];
      if (column?.numberFormat && typeof value === 'number') {
        cell.numFmt = column.numberFormat;
      }
      cell.alignment = {
        vertical: 'middle',
        horizontal: typeof value === 'number' ? 'right' : 'left',
      };
    });
  }

  // Filtro automático apenas sobre cabeçalho + dados (sem totais)
  worksheet.autoFilter = {
    from: { row: HEADER_ROW_INDEX, column: 1 },
    to: { row: HEADER_ROW_INDEX + params.rows.length, column: lastColumn },
  };

  // Impressão em paisagem com ajuste à largura e rodapé numerado
  worksheet.pageSetup = {
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    margins: { left: 0.4, right: 0.4, top: 0.6, bottom: 0.6, header: 0.2, footer: 0.2 },
  };
  worksheet.headerFooter = {
    oddFooter: '&LAgro Real Gestão&R&P de &N',
  };

  return workbook;
}

function downloadBinaryFile(
  data: ArrayBuffer | Uint8Array,
  fileName: string,
  mimeType: string
): void {
  const blob = new Blob([data as BlobPart], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

async function exportBrandedWorkbook(params: BrandedWorkbookParams): Promise<void> {
  const workbook = await buildBrandedWorkbook(params);
  const buffer = await workbook.xlsx.writeBuffer();
  downloadBinaryFile(
    buffer as ArrayBuffer,
    `${params.fileName}.xlsx`,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
}

export async function exportProductsWorkbook(products: Product[], format: 'xlsx' | 'csv' = 'xlsx'): Promise<void> {
  const columns: BrandedColumn[] = [
    { header: 'Código Interno' },
    { header: 'SKU' },
    { header: 'Nome Comercial', width: 38 },
    { header: 'Categoria' },
    { header: 'Marca' },
    { header: 'Unidade', width: 9 },
    { header: 'Classificação Operacional', width: 26 },
    { header: 'Preço de Venda', width: 16, numberFormat: 'R$ #,##0.00' },
    { header: 'Estoque Inicializado', width: 12 },
    { header: 'Saldo Físico', numberFormat: '#,##0' },
    { header: 'Reservado', numberFormat: '#,##0' },
    { header: 'Saldo Disponível', numberFormat: '#,##0' },
    { header: 'Estoque Mínimo', numberFormat: '#,##0' },
    { header: 'Fornecedor', width: 22 },
    { header: 'Situação', width: 10 },
  ];

  const rows = products.map((p) => [
    p.internalCode,
    p.sku,
    p.name,
    p.category,
    p.brand,
    p.unit,
    CLASSIFICATION_LABELS[p.operationalClassification],
    p.salePriceCents / 100,
    p.stockInitialized ? 'Sim' : 'Não',
    p.physicalStock,
    p.reservedStock,
    p.availableStock,
    p.minStock,
    p.supplierName,
    p.active ? 'Ativo' : 'Inativo',
  ]);

  const totals: Array<string | number | null> = [
    'TOTAL',
    '',
    `${products.length} produto(s)`,
    '',
    '',
    '',
    '',
    null,
    '',
    products.reduce((acc, p) => acc + p.physicalStock, 0),
    products.reduce((acc, p) => acc + p.reservedStock, 0),
    products.reduce((acc, p) => acc + p.availableStock, 0),
    products.reduce((acc, p) => acc + p.minStock, 0),
    '',
    '',
  ];

  if (format === 'csv') {
    exportRowsToCsv(
      'catalogo_e_estoque_agro_real',
      products.map((p) => ({
        Codigo_Interno: p.internalCode,
        SKU: p.sku,
        Nome_Comercial: p.name,
        Categoria: p.category,
        Marca: p.brand,
        Unidade: p.unit,
        Classificacao_Operacional: CLASSIFICATION_LABELS[p.operationalClassification],
        Preco_Venda_BRL: formatCurrency(p.salePriceCents),
        Estoque_Inicializado: p.stockInitialized ? 'Sim' : 'Não',
        Saldo_Fisico_Matriz: p.physicalStock,
        Reservado: p.reservedStock,
        Saldo_Disponivel: p.availableStock,
        Estoque_Minimo: p.minStock,
        Fornecedor: p.supplierName,
        Ativo: p.active ? 'Ativo' : 'Inativo',
      }))
    );
  } else {
    await exportBrandedWorkbook({
      sheetName: 'Produtos_Estoque',
      fileName: 'catalogo_e_estoque_agro_real',
      title: 'Catálogo de Produtos e Posição de Estoque',
      subtitle: `Posição atual · Gerado em ${formatDateTimeBR(new Date())}`,
      columns,
      rows,
      totals,
    });
  }
}

export async function exportOrdersWorkbook(orders: Order[], format: 'xlsx' | 'csv' = 'xlsx'): Promise<void> {
  const columns: BrandedColumn[] = [
    { header: 'Número do Pedido', width: 18 },
    { header: 'Data de Criação', width: 18 },
    { header: 'Cliente', width: 32 },
    { header: 'Documento do Cliente', width: 20 },
    { header: 'Município/UF', width: 20 },
    { header: 'Vendedor', width: 22 },
    { header: 'Status', width: 22 },
    { header: 'Fluxo de Faturamento', width: 28 },
    { header: 'Condição de Pagamento', width: 24 },
    { header: 'Subtotal', width: 15, numberFormat: 'R$ #,##0.00' },
    { header: 'Desconto', width: 14, numberFormat: 'R$ #,##0.00' },
    { header: 'Total Líquido', width: 15, numberFormat: 'R$ #,##0.00' },
    { header: 'Documento Fiscal', width: 18 },
    { header: 'Protocolo Representada', width: 22 },
    { header: 'Data de Faturamento', width: 18 },
  ];

  const rows = orders.map((o) => [
    o.orderNumber,
    formatDateTimeBR(o.createdAt),
    o.clientName,
    o.clientDocument,
    o.clientCityState,
    o.sellerName,
    ORDER_STATUS_LABELS[o.status],
    BILLING_ROUTE_LABELS[o.billingRoute],
    o.paymentTerms,
    o.subtotalCents / 100,
    o.discountCents / 100,
    o.totalCents / 100,
    o.fiscalDocNumber || '—',
    o.externalPartnerRef || '—',
    o.billedAtIso ? formatDateTimeBR(o.billedAtIso) : '—',
  ]);

  const totals: Array<string | number | null> = [
    'TOTAL',
    '',
    `${orders.length} pedido(s)`,
    '',
    '',
    '',
    '',
    '',
    '',
    orders.reduce((acc, o) => acc + o.subtotalCents, 0) / 100,
    orders.reduce((acc, o) => acc + o.discountCents, 0) / 100,
    orders.reduce((acc, o) => acc + o.totalCents, 0) / 100,
    '',
    '',
    '',
  ];

  if (format === 'csv') {
    exportRowsToCsv(
      'pedidos_comerciais_agro_real',
      orders.map((o) => ({
        Numero_Pedido: o.orderNumber,
        Data_Criacao: formatDateTimeBR(o.createdAt),
        Cliente: o.clientName,
        Documento_Cliente: o.clientDocument,
        Municipio_UF: o.clientCityState,
        Vendedor: o.sellerName,
        Status: ORDER_STATUS_LABELS[o.status],
        Fluxo_Faturamento: BILLING_ROUTE_LABELS[o.billingRoute],
        Condicao_Pagamento: o.paymentTerms,
        Subtotal_BRL: formatCurrency(o.subtotalCents),
        Desconto_BRL: formatCurrency(o.discountCents),
        Total_Liquido_BRL: formatCurrency(o.totalCents),
        Documento_Fiscal: o.fiscalDocNumber || '—',
        Protocolo_Representada: o.externalPartnerRef || '—',
        Data_Faturamento: o.billedAtIso ? formatDateTimeBR(o.billedAtIso) : '—',
      }))
    );
  } else {
    await exportBrandedWorkbook({
      sheetName: 'Pedidos',
      fileName: 'pedidos_comerciais_agro_real',
      title: 'Pedidos Comerciais',
      subtitle: `Carteira de pedidos · Gerado em ${formatDateTimeBR(new Date())}`,
      columns,
      rows,
      totals,
    });
  }
}

export async function exportMovementsWorkbook(
  movements: StockMovement[],
  format: 'xlsx' | 'csv' = 'xlsx'
): Promise<void> {
  const columns: BrandedColumn[] = [
    { header: 'Data/Hora', width: 18 },
    { header: 'Código do Produto', width: 16 },
    { header: 'Produto', width: 34 },
    { header: 'Tipo de Operação', width: 26 },
    { header: 'Quantidade', width: 12, numberFormat: '#,##0' },
    { header: 'Unidade', width: 9 },
    { header: 'Físico Anterior', width: 13, numberFormat: '#,##0' },
    { header: 'Físico Resultante', width: 13, numberFormat: '#,##0' },
    { header: 'Reservado Anterior', width: 14, numberFormat: '#,##0' },
    { header: 'Reservado Resultante', width: 14, numberFormat: '#,##0' },
    { header: 'Disponível Resultante', width: 14, numberFormat: '#,##0' },
    { header: 'Pedido Relacionado', width: 18 },
    { header: 'Documento de Referência', width: 20 },
    { header: 'Responsável', width: 22 },
    { header: 'Justificativa', width: 40 },
  ];

  const rows = movements.map((m) => [
    formatDateTimeBR(m.createdAt),
    m.productCode,
    m.productName,
    MOVEMENT_TYPE_LABELS[m.movementType],
    m.quantity,
    m.unit,
    m.previousPhysical,
    m.resultingPhysical,
    m.previousReserved,
    m.resultingReserved,
    m.resultingAvailable,
    m.orderNumber || '—',
    m.referenceDoc || '—',
    m.actorName,
    m.justification,
  ]);

  if (format === 'csv') {
    exportRowsToCsv(
      'historico_movimentacoes_estoque_agro_real',
      movements.map((m) => ({
        Data_Hora: formatDateTimeBR(m.createdAt),
        Codigo_Produto: m.productCode,
        Produto: m.productName,
        Tipo_Operacao: MOVEMENT_TYPE_LABELS[m.movementType],
        Quantidade: m.quantity,
        Unidade: m.unit,
        Fisico_Anterior: m.previousPhysical,
        Fisico_Resultante: m.resultingPhysical,
        Reservado_Anterior: m.previousReserved,
        Reservado_Resultante: m.resultingReserved,
        Disponivel_Resultante: m.resultingAvailable,
        Pedido_Relacionado: m.orderNumber || '—',
        Documento_Referencia: m.referenceDoc || '—',
        Responsavel: m.actorName,
        Justificativa: m.justification,
      }))
    );
  } else {
    await exportBrandedWorkbook({
      sheetName: 'Movimentacoes',
      fileName: 'historico_movimentacoes_estoque_agro_real',
      title: 'Histórico de Movimentações de Estoque',
      subtitle: `${movements.length} movimentação(ões) · Gerado em ${formatDateTimeBR(new Date())}`,
      columns,
      rows,
    });
  }
}

export async function exportClientsWorkbook(clients: Client[]): Promise<void> {
  const columns: BrandedColumn[] = [
    { header: 'Código', width: 12 },
    { header: 'Nome / Razão Social', width: 34 },
    { header: 'Propriedade / Fantasia', width: 28 },
    { header: 'Tipo Doc.', width: 10 },
    { header: 'Documento', width: 20 },
    { header: 'Telefone', width: 16 },
    { header: 'WhatsApp', width: 16 },
    { header: 'Município', width: 18 },
    { header: 'UF', width: 6 },
    { header: 'Vendedor Responsável', width: 24 },
    { header: 'Limite de Crédito', width: 16, numberFormat: 'R$ #,##0.00' },
    { header: 'Status', width: 10 },
  ];

  const rows = clients.map((c) => [
    c.code,
    c.name,
    c.tradeName,
    c.documentType,
    c.documentNumber,
    c.phone,
    c.whatsapp,
    c.city,
    c.state,
    c.sellerName,
    c.creditLimitCents / 100,
    c.active ? 'Ativo' : 'Inativo',
  ]);

  const totals: Array<string | number | null> = [
    'TOTAL',
    `${clients.length} cliente(s)`,
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    clients.reduce((acc, c) => acc + c.creditLimitCents, 0) / 100,
    '',
  ];

  await exportBrandedWorkbook({
    sheetName: 'Clientes',
    fileName: 'carteira_clientes_agro_real',
    title: 'Carteira de Clientes',
    subtitle: `Cadastro comercial · Gerado em ${formatDateTimeBR(new Date())}`,
    columns,
    rows,
    totals,
  });
}

export async function exportLegacyInconsistencies(
  inconsistencies: Array<{
    severity: string;
    category: string;
    code: string;
    name: string;
    source: string;
    detail: string;
  }>,
  format: 'xlsx' | 'csv' = 'xlsx'
): Promise<void> {
  const columns: BrandedColumn[] = [
    { header: 'Linha', width: 8, numberFormat: '#,##0' },
    { header: 'Severidade', width: 12 },
    { header: 'Categoria', width: 22 },
    { header: 'Código', width: 16 },
    { header: 'Produto ou Registro', width: 30 },
    { header: 'Origem', width: 18 },
    { header: 'Detalhe', width: 50 },
  ];

  const rows = inconsistencies.map((inc, index) => [
    index + 1,
    inc.severity,
    inc.category,
    inc.code || '—',
    inc.name || '—',
    inc.source,
    inc.detail,
  ]);

  if (format === 'csv') {
    exportRowsToCsv(
      'relatorio_inconsistencias_agro_real',
      inconsistencies.map((inc, index) => ({
        Linha: index + 1,
        Severidade: inc.severity,
        Categoria: inc.category,
        Codigo: inc.code || '—',
        Produto_ou_Registro: inc.name || '—',
        Origem: inc.source,
        Detalhe: inc.detail,
      }))
    );
  } else {
    await exportBrandedWorkbook({
      sheetName: 'Inconsistencias',
      fileName: 'relatorio_inconsistencias_agro_real',
      title: 'Relatório de Inconsistências do Pacote Legado',
      subtitle: `${inconsistencies.length} inconsistência(ões) · Gerado em ${formatDateTimeBR(new Date())}`,
      columns,
      rows,
    });
  }
}

/**
 * Draws the institutional footer with page numbering on every page.
 * Applied after all content so the total page count is accurate.
 */
function drawPdfFooters(docPdf: jsPDF): void {
  const totalPages = docPdf.getNumberOfPages();
  const pageWidth = docPdf.internal.pageSize.getWidth();
  const pageHeight = docPdf.internal.pageSize.getHeight();

  for (let page = 1; page <= totalPages; page += 1) {
    docPdf.setPage(page);
    docPdf.setFontSize(8);
    docPdf.setTextColor(100, 116, 139);
    docPdf.text(
      'Agro Real Gestão · documento gerado pelo sistema',
      14,
      pageHeight - 8
    );
    docPdf.text(
      `Página ${page} de ${totalPages}`,
      pageWidth - 14,
      pageHeight - 8,
      { align: 'right' }
    );
  }
}

/**
 * Builds the order mirror PDF without saving (testable in Node).
 */
export async function buildOrderPdf(order: Order, items: OrderItem[]): Promise<jsPDF> {
  const logoDataUrl = await loadBrandLogoDataUrl();
  const docPdf = new jsPDF();
  const hasLogo = Boolean(logoDataUrl);
  const textX = hasLogo ? 56 : 14;

  if (logoDataUrl) {
    // Natural aspect ratio 1600x738 (~2.168:1) -> 38mm x 17.5mm
    docPdf.addImage(logoDataUrl, 'PNG', 14, 11, 38, 17.5);
  }

  docPdf.setFontSize(12);
  docPdf.setTextColor(16, 62, 112); // Agro Real Navy #103E70
  docPdf.text('AGRO REAL COMÉRCIO E REPRESENTAÇÃO AGROPECUÁRIA', textX, 17);

  docPdf.setFontSize(8.5);
  docPdf.setTextColor(71, 85, 105);
  docPdf.text('Revendedor Autorizado DELAVAL · Representante Comercial CRV LAGOA', textX, 22.5);
  docPdf.text('Rodovia BR-040, KM 794, Juiz de Fora — MG · Tel: (32) 99955-8451', textX, 27.5);

  docPdf.setDrawColor(146, 20, 26); // Agro Real Crimson #92141A accent hairline
  docPdf.setLineWidth(0.7);
  docPdf.line(14, 33, 196, 33);
  docPdf.setLineWidth(0.2);

  docPdf.setFontSize(11);
  docPdf.setTextColor(16, 62, 112);
  docPdf.text(`ESPELHO DE PEDIDO: ${order.orderNumber}`, 14, 41);

  docPdf.setFontSize(9);
  docPdf.setTextColor(15, 23, 42);
  docPdf.text(`Status: ${ORDER_STATUS_LABELS[order.status]}`, 14, 48);
  docPdf.text(`Fluxo Operacional: ${BILLING_ROUTE_LABELS[order.billingRoute]}`, 105, 48);
  docPdf.text(`Cliente: ${order.clientName} (${order.clientDocument || 'Isento'})`, 14, 54);
  docPdf.text(`Localidade: ${order.clientCityState}`, 14, 60);
  docPdf.text(`Vendedor: ${order.sellerName}`, 105, 60);
  docPdf.text(`Condição Comercial: ${order.paymentTerms}`, 14, 66);
  docPdf.text(`Emissão: ${formatDateTimeBR(order.createdAt)}`, 105, 66);

  autoTable(docPdf, {
    startY: 73,
    head: [['Código', 'Produto', 'Classificação', 'Qtd', 'Unitário', 'Desc.', 'Total']],
    body: items.map((i) => [
      i.productCode,
      i.productName,
      CLASSIFICATION_LABELS[i.operationalClassification],
      `${i.quantity} ${i.unit}`,
      formatCurrency(i.unitPriceCents),
      formatCurrency(i.discountCents),
      formatCurrency(i.lineTotalCents),
    ]),
    headStyles: { fillColor: [16, 62, 112] },
    styles: { fontSize: 8 },
    margin: { top: 73, left: 14, right: 14, bottom: 18 },
  });

  let finalY =
    (docPdf as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 120;
  const pageHeight = docPdf.internal.pageSize.getHeight();
  if (finalY + 40 > pageHeight - 18) {
    docPdf.addPage();
    finalY = 20;
  }

  docPdf.setFontSize(10);
  docPdf.setTextColor(15, 23, 42);
  docPdf.text(`Subtotal: ${formatCurrency(order.subtotalCents)}`, 135, finalY + 10);
  docPdf.text(`Descontos: ${formatCurrency(order.discountCents)}`, 135, finalY + 16);
  docPdf.setFontSize(11);
  docPdf.setTextColor(16, 62, 112);
  docPdf.text(`TOTAL LÍQUIDO: ${formatCurrency(order.totalCents)}`, 135, finalY + 23);

  if (order.fiscalDocNumber || order.externalPartnerRef) {
    docPdf.setFontSize(9);
    docPdf.setTextColor(71, 85, 105);
    docPdf.text(
      `Registro Faturamento — NF: ${order.fiscalDocNumber || '—'} · Protocolo Parceiro: ${order.externalPartnerRef || '—'}`,
      14,
      finalY + 32
    );
  }

  drawPdfFooters(docPdf);
  return docPdf;
}

export async function generateOrderPdf(order: Order, items: OrderItem[]): Promise<void> {
  const doc = await buildOrderPdf(order, items);
  doc.save(`pedido_${order.orderNumber}.pdf`);
}

export interface ManagerialReportChart {
  title: string;
  labels: string[];
  values: number[];
}

export interface ManagerialReportParams {
  title: string;
  periodLabel: string;
  headers: string[];
  rows: (string | number)[][];
  summaryFooter?: string;
  chart?: ManagerialReportChart;
}

/**
 * Draws a compact horizontal bar chart with the Agro Real palette.
 * Returns the Y coordinate immediately below the chart.
 */
function drawReportChart(
  docPdf: jsPDF,
  chart: ManagerialReportChart,
  startY: number
): number {
  const items = chart.labels
    .map((label, index) => ({ label, value: Number(chart.values[index]) || 0 }))
    .slice(0, 8);

  const maxValue = Math.max(1, ...items.map((i) => i.value));
  const labelWidth = 42;
  const barMaxWidth = 110;
  const rowHeight = 7;
  let y = startY;

  docPdf.setFontSize(9.5);
  docPdf.setTextColor(16, 62, 112);
  docPdf.text(chart.title, 14, y);
  y += 5;

  const palette: Array<[number, number, number]> = [
    [16, 62, 112],
    [146, 20, 26],
    [100, 116, 139],
  ];

  items.forEach((item, index) => {
    const barWidth = Math.max(1, (item.value / maxValue) * barMaxWidth);
    docPdf.setFontSize(8);
    docPdf.setTextColor(51, 65, 85);
    docPdf.text(item.label.slice(0, 28), 14, y + 3.6);
    const color = palette[index % palette.length];
    docPdf.setFillColor(color[0], color[1], color[2]);
    docPdf.rect(14 + labelWidth, y, barWidth, 5, 'F');
    docPdf.setTextColor(71, 85, 105);
    docPdf.text(String(item.value), 14 + labelWidth + barWidth + 2, y + 3.6);
    y += rowHeight;
  });

  return y + 2;
}

/**
 * Builds the managerial report PDF without saving (testable in Node).
 */
export async function buildManagerialReportPdf(
  params: ManagerialReportParams
): Promise<jsPDF> {
  const logoDataUrl = await loadBrandLogoDataUrl();
  const docPdf = new jsPDF();
  const hasLogo = Boolean(logoDataUrl);
  const textX = hasLogo ? 54 : 14;

  if (logoDataUrl) {
    docPdf.addImage(logoDataUrl, 'PNG', 14, 10, 36, 16.6);
  }

  docPdf.setFontSize(12);
  docPdf.setTextColor(16, 62, 112);
  docPdf.text('AGRO REAL GESTÃO — RELATÓRIO GERENCIAL', textX, 16);

  docPdf.setFontSize(9.5);
  docPdf.setTextColor(15, 23, 42);
  docPdf.text(params.title, textX, 22);

  docPdf.setFontSize(8.5);
  docPdf.setTextColor(71, 85, 105);
  docPdf.text(
    `Período/Filtro: ${params.periodLabel} · Gerado em ${formatDateTimeBR(new Date())}`,
    textX,
    27.5
  );

  docPdf.setDrawColor(146, 20, 26);
  docPdf.setLineWidth(0.6);
  docPdf.line(14, 32, 196, 32);
  docPdf.setLineWidth(0.2);

  const contentStartY = params.chart
    ? drawReportChart(docPdf, params.chart, 37) + 4
    : 37;

  autoTable(docPdf, {
    startY: contentStartY,
    head: [params.headers],
    body: params.rows.map((r) => r.map((cell) => String(cell))),
    headStyles: { fillColor: [16, 62, 112] },
    styles: { fontSize: 8 },
    margin: { top: contentStartY, left: 14, right: 14, bottom: 18 },
  });

  if (params.summaryFooter) {
    let finalY =
      (docPdf as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 150;
    const pageHeight = docPdf.internal.pageSize.getHeight();
    // Reserva espaço para o rodapé antes de desenhar o resumo.
    if (finalY + 16 > pageHeight - 18) {
      docPdf.addPage();
      finalY = 14;
    }
    docPdf.setFontSize(9.5);
    docPdf.setTextColor(16, 62, 112);
    docPdf.text(params.summaryFooter, 14, finalY + 10);
  }

  drawPdfFooters(docPdf);
  return docPdf;
}

export async function generateManagerialReportPdf(
  params: ManagerialReportParams
): Promise<void> {
  const doc = await buildManagerialReportPdf(params);
  doc.save(`relatorio_${params.title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.pdf`);
}
