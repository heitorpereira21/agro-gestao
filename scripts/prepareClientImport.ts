/**
 * Prepara a importação de clientes a partir da MATRIZ.xlsx (aba "MATRIZ CLIENTES")
 * no formato aceito pela tela Importar & Exportar Excel do Agro Real Gestão.
 *
 * - NÃO grava nada no Firestore: apenas gera o arquivo de importação + relatório.
 * - Valida com a mesma função da interface (previewClientImport).
 * - Não imprime dados pessoais no console (apenas contadores).
 *
 * Uso:
 *   npx tsx scripts/prepareClientImport.ts "<caminho da MATRIZ.xlsx>" "<saida.xlsx>"
 */
import fs from 'node:fs';
import path from 'node:path';
import * as XLSX from 'xlsx';
import { previewClientImport } from '../src/domain/businessRules';

const VALID_UFS = new Set([
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG',
  'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
]);

function clean(value: unknown, maxLen: number): string {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function classifyDocument(raw: unknown): { type: 'CPF' | 'CNPJ' | 'ISENTO'; number: string } {
  const original = clean(raw, 24);
  const digits = original.replace(/\D/g, '');
  if (digits.length === 11) return { type: 'CPF', number: original };
  if (digits.length === 14) return { type: 'CNPJ', number: original };
  return { type: 'ISENTO', number: original };
}

function main(): void {
  const [, , inputPath, outputPath] = process.argv;
  if (!inputPath || !outputPath) {
    console.error('Uso: tsx scripts/prepareClientImport.ts "<MATRIZ.xlsx>" "<saida.xlsx>"');
    process.exit(1);
  }

  const workbook = XLSX.read(fs.readFileSync(inputPath), { type: 'buffer' });
  const sheet = workbook.Sheets['MATRIZ CLIENTES'];
  if (!sheet) {
    console.error('Aba "MATRIZ CLIENTES" não encontrada no arquivo.');
    process.exit(1);
  }

  const sourceRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: '',
    raw: false,
  });

  const templateRows = sourceRows.map((row, index) => {
    const doc = classifyDocument(row['CPF']);
    const city = clean(row['CIDADE'], 100);
    const ufRaw = clean(row['UF'], 2).toUpperCase();
    const addressParts = [clean(row['ENDEREÇO'], 180), clean(row['BAIRRO'], 60)].filter(Boolean);
    const phone = clean(row['TELEFONE'], 32);

    return {
      codigo: `CLI-${String(index + 1).padStart(4, '0')}`,
      nome_razao_social: clean(row['NOME'], 160),
      nome_propriedade: '',
      tipo_documento: doc.type,
      cpf_cnpj: doc.number,
      telefone: phone,
      whatsapp: phone,
      email: clean(row['EMAIL'], 160).toLowerCase(),
      endereco: addressParts.join(' - ').slice(0, 240),
      municipio: city,
      uf: VALID_UFS.has(ufRaw) ? ufRaw : ufRaw.slice(0, 2),
      condicoes_pagamento: 'À Vista PIX/Boleto',
      limite_credito: '0,00',
      email_vendedor: '',
    };
  });

  // Mesma validação usada pela tela de importação (sem clientes existentes no teste).
  const preview = previewClientImport(templateRows, []);

  const pendingRows = preview.rows
    .filter((r) => !r.valid)
    .map((r) => {
      const source = templateRows[r.rowNumber - 2];
      return {
        linha_origem: r.rowNumber,
        codigo: source?.codigo ?? '',
        problemas: r.errors.join(' | '),
      };
    });

  const duplicateDocuments = new Map<string, number>();
  for (const row of templateRows) {
    const digits = String(row.cpf_cnpj).replace(/\D/g, '');
    if (!digits) continue;
    duplicateDocuments.set(digits, (duplicateDocuments.get(digits) ?? 0) + 1);
  }
  const duplicateDocCount = Array.from(duplicateDocuments.values()).filter(
    (count) => count > 1
  ).length;

  const outputWorkbook = XLSX.utils.book_new();
  const mainSheet = XLSX.utils.json_to_sheet(templateRows);
  mainSheet['!cols'] = Object.keys(templateRows[0] ?? {}).map((key) => ({
    wch: Math.max(12, Math.min(40, key.length + 8)),
  }));
  XLSX.utils.book_append_sheet(outputWorkbook, mainSheet, 'CLIENTES');

  const pendingSheet = XLSX.utils.json_to_sheet(
    pendingRows.length > 0 ? pendingRows : [{ linha_origem: '', codigo: '', problemas: 'Nenhuma pendência' }]
  );
  XLSX.utils.book_append_sheet(outputWorkbook, pendingSheet, 'PENDENCIAS');

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  XLSX.writeFile(outputWorkbook, outputPath);

  console.log('Processamento concluído.');
  console.log(`Linhas lidas: ${sourceRows.length}`);
  console.log(`Prontas para importar: ${preview.validCount}`);
  console.log(`Com pendências: ${preview.errorCount}`);
  console.log(`Sem município informado: ${templateRows.filter((r) => !r.municipio).length}`);
  console.log(`UF ausente/inválida: ${templateRows.filter((r) => r.uf.length !== 2).length}`);
  console.log(`Documentos repetidos na origem: ${duplicateDocCount}`);
  console.log(`Arquivo gerado: ${outputPath}`);
  console.log('Nenhum dado foi gravado no Firestore.');
}

main();
