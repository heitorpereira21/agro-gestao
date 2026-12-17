/**
 * Gera a documentação oficial do cliente:
 *   docs/cliente/manual-usuario-agro-real.pdf
 *   docs/cliente/manual-usuario-agro-real.docx
 *   docs/cliente/guia-rapido-agro-real.pdf
 *   docs/cliente/checklist-operacional-agro-real.pdf
 *
 * Execute: npm run docs:client
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { MANUAL, OPERATIONAL_CHECKLIST, QUICK_GUIDE } from './clientDocs/content';
import { renderDocx } from './clientDocs/renderDocx';
import { renderPdf } from './clientDocs/renderPdf';
import { DocDefinition } from './clientDocs/types';

const OUTPUT_DIR = path.resolve(process.cwd(), 'docs/cliente');

interface GeneratedFile {
  file: string;
  bytes: number;
  pages?: number;
}

async function writePdf(definition: DocDefinition): Promise<GeneratedFile> {
  const { doc, pageCount } = renderPdf(definition);
  const file = path.join(OUTPUT_DIR, `${definition.meta.fileNameBase}.pdf`);
  const arrayBuffer = doc.output('arraybuffer');
  await fs.writeFile(file, Buffer.from(arrayBuffer));
  return { file, bytes: Buffer.from(arrayBuffer).byteLength, pages: pageCount };
}

async function writeDocx(definition: DocDefinition): Promise<GeneratedFile> {
  const buffer = await renderDocx(definition);
  const file = path.join(OUTPUT_DIR, `${definition.meta.fileNameBase}.docx`);
  await fs.writeFile(file, buffer);
  return { file, bytes: buffer.byteLength };
}

async function main(): Promise<void> {
  await fs.mkdir(OUTPUT_DIR, { recursive: true });

  const generated: GeneratedFile[] = [
    await writePdf(MANUAL),
    await writeDocx(MANUAL),
    await writePdf(QUICK_GUIDE),
    await writePdf(OPERATIONAL_CHECKLIST),
  ];

  // Validação: arquivos existem, não estão vazios e têm assinatura correta.
  for (const item of generated) {
    const content = await fs.readFile(item.file);
    if (content.byteLength === 0) {
      throw new Error(`Arquivo vazio: ${item.file}`);
    }
    const ext = path.extname(item.file);
    if (ext === '.pdf' && content.subarray(0, 4).toString() !== '%PDF') {
      throw new Error(`PDF inválido (assinatura ausente): ${item.file}`);
    }
    if (ext === '.docx' && !(content[0] === 0x50 && content[1] === 0x4b)) {
      throw new Error(`DOCX inválido (arquivo não é um ZIP OOXML): ${item.file}`);
    }
    const rel = path.relative(process.cwd(), item.file);
    const pagesInfo = item.pages ? ` | ${item.pages} páginas` : '';
    console.log(`OK ${rel} | ${(item.bytes / 1024).toFixed(1)} KB${pagesInfo}`);
  }
}

main().catch((error) => {
  console.error('Falha ao gerar a documentação do cliente:', error);
  process.exit(1);
});
