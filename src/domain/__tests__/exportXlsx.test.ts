import { describe, expect, it } from 'vitest';
import { buildBrandedWorkbook } from '../../services/exportService';

async function buildSample() {
  return buildBrandedWorkbook({
    sheetName: 'Teste',
    title: 'Catálogo de Produtos',
    subtitle: 'Gerado em 17/12/2026',
    columns: [
      { header: 'Produto' },
      { header: 'Preço', numberFormat: 'R$ #,##0.00' },
      { header: 'Saldo', numberFormat: '#,##0' },
    ],
    rows: [
      ['Milho', 12.5, 10],
      ['Soja', 20, 5],
    ],
    totals: ['TOTAL', 32.5, 15],
  });
}

describe('Exportação XLSX formatada com identidade Agro Real (ExcelJS)', () => {
  it('possui bloco institucional mesclado, com marca e cores oficiais', async () => {
    const workbook = await buildSample();
    const sheet = workbook.getWorksheet('Teste');
    expect(sheet).toBeDefined();

    expect(sheet!.getCell('A1').value).toBe(
      'AGRO REAL COMÉRCIO E REPRESENTAÇÃO AGROPECUÁRIA'
    );
    expect(String(sheet!.getCell('A2').value)).toContain('DELAVAL');
    expect(sheet!.getCell('A3').value).toBe('Catálogo de Produtos');
    expect(sheet!.getCell('A4').value).toBe('Gerado em 17/12/2026');

    // Estilo da marca: negrito e azul institucional
    expect(sheet!.getCell('A1').font?.bold).toBe(true);
    expect(sheet!.getCell('A1').font?.color?.argb).toBe('FF103E70');

    // Título mesclado em toda a largura
    expect(sheet!.getCell('C1').isMerged).toBe(true);
  });

  it('possui cabeçalho destacado e dados a partir da linha 6', async () => {
    const workbook = await buildSample();
    const sheet = workbook.getWorksheet('Teste')!;

    const header = sheet.getRow(6);
    expect(header.getCell(1).value).toBe('Produto');
    expect(header.getCell(2).value).toBe('Preço');
    expect(header.getCell(1).font?.bold).toBe(true);
    expect(header.getCell(1).font?.color?.argb).toBe('FFFFFFFF');
    expect(header.getCell(1).fill).toMatchObject({
      type: 'pattern',
      fgColor: { argb: 'FF103E70' },
    });

    expect(sheet.getCell('A7').value).toBe('Milho');
    expect(sheet.getCell('B7').value).toBe(12.5);
  });

  it('aplica formatos numéricos e estilo na linha de totais', async () => {
    const workbook = await buildSample();
    const sheet = workbook.getWorksheet('Teste')!;

    expect(sheet.getCell('B7').numFmt).toBe('R$ #,##0.00');
    expect(sheet.getCell('C7').numFmt).toBe('#,##0');

    expect(sheet.getCell('A9').value).toBe('TOTAL');
    expect(sheet.getCell('B9').value).toBe(32.5);
    expect(sheet.getCell('A9').font?.bold).toBe(true);
  });

  it('define larguras, filtro automático e congelamento', async () => {
    const workbook = await buildSample();
    const sheet = workbook.getWorksheet('Teste')!;

    expect(sheet.getColumn(1).width).toBeGreaterThanOrEqual(12);
    expect(sheet.autoFilter).toEqual({
      from: { row: 6, column: 1 },
      to: { row: 8, column: 3 },
    });
    expect(sheet.views?.[0]).toMatchObject({ state: 'frozen', ySplit: 6 });
  });

  it('grava XLSX válido e reabrível com os mesmos dados', async () => {
    const workbook = await buildSample();
    const buffer = await workbook.xlsx.writeBuffer();
    expect(buffer.byteLength).toBeGreaterThan(1000);
    // Assinatura ZIP do arquivo XLSX
    expect(Buffer.from(buffer).subarray(0, 2).toString()).toBe('PK');

    const exceljs = await import('exceljs');
    const WorkbookCtor =
      exceljs.Workbook ??
      (exceljs as unknown as { default?: { Workbook?: typeof exceljs.Workbook } }).default
        ?.Workbook;
    const reloaded = new WorkbookCtor!();
    await reloaded.xlsx.load(
      buffer as unknown as Parameters<typeof reloaded.xlsx.load>[0]
    );

    const sheet = reloaded.getWorksheet('Teste')!;
    expect(sheet.getCell('A1').value).toBe(
      'AGRO REAL COMÉRCIO E REPRESENTAÇÃO AGROPECUÁRIA'
    );
    expect(sheet.getCell('A7').value).toBe('Milho');
    expect(sheet.getCell('B7').value).toBe(12.5);
    expect(sheet.getCell('B7').numFmt).toBe('R$ #,##0.00');
  });
});
