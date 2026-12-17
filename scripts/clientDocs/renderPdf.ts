import fs from 'node:fs';
import path from 'node:path';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { DocBlock, DocDefinition, DocMeta } from './types';

const LOGO_PATH = path.resolve(
  process.cwd(),
  'public/assets/aistudio/WhatsApp_Image_2026-11-30_at_09.12.06_22a40215.png'
);

// Identidade visual oficial da Agro Real
const NAVY: [number, number, number] = [16, 62, 112]; // #103E70
const NAVY_DEEP: [number, number, number] = [10, 34, 61]; // #0A223D
const NAVY_TINT: [number, number, number] = [239, 244, 250]; // #EFF4FA
const NAVY_BORDER: [number, number, number] = [200, 218, 238]; // #C8DAEE
const CRIMSON: [number, number, number] = [146, 20, 26]; // #92141A
const INK_DARK: [number, number, number] = [15, 23, 42]; // #0F172A
const INK_MUTED: [number, number, number] = [71, 85, 105]; // #475569
const BORDER_GRAY: [number, number, number] = [220, 228, 238]; // #DCE4EE

const PAGE_WIDTH = 210;
const PAGE_HEIGHT = 297;
const MARGIN = 18;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;
const CONTENT_TOP = 32;
const CONTENT_BOTTOM = PAGE_HEIGHT - 20;

let logoCache: string | null = null;
function loadLogoDataUri(): string {
  if (logoCache) return logoCache;
  const buf = fs.readFileSync(LOGO_PATH);
  logoCache = `data:image/png;base64,${buf.toString('base64')}`;
  return logoCache;
}

function drawHeader(doc: jsPDF, meta: DocMeta): void {
  doc.setFillColor(...NAVY_DEEP);
  doc.rect(0, 0, PAGE_WIDTH, 3.2, 'F');
  doc.setFillColor(...CRIMSON);
  doc.rect(0, 3.2, PAGE_WIDTH, 0.7, 'F');

  // Alias reutiliza o mesmo objeto de imagem no PDF (evita duplicar o PNG por página).
  doc.addImage(loadLogoDataUri(), 'PNG', MARGIN, 7.5, 24, 11.1, 'brand-logo');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.8);
  doc.setTextColor(...NAVY);
  doc.text('AGRO REAL GESTÃO', MARGIN + 28, 12.2);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.4);
  doc.setTextColor(...INK_MUTED);
  doc.text(meta.title, MARGIN + 28, 16.6);

  doc.setDrawColor(...BORDER_GRAY);
  doc.setLineWidth(0.3);
  doc.line(MARGIN, 23, PAGE_WIDTH - MARGIN, 23);
}

function drawFooter(doc: jsPDF, meta: DocMeta, pageNumber: number, totalPages: number): void {
  const y = PAGE_HEIGHT - 11;
  doc.setDrawColor(...BORDER_GRAY);
  doc.setLineWidth(0.25);
  doc.line(MARGIN, y - 3.5, PAGE_WIDTH - MARGIN, y - 3.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(...INK_MUTED);
  doc.text(
    `Agro Real Comércio e Representação Agropecuária · ${meta.title} · Versão ${meta.version}`,
    MARGIN,
    y
  );
  doc.text(`Página ${pageNumber} de ${totalPages}`, PAGE_WIDTH - MARGIN, y, { align: 'right' });
}

/** Desenha a capa (página 1). Retorna nada; a próxima página é adicionada pelo chamador. */
function drawCover(doc: jsPDF, meta: DocMeta): void {
  doc.setFillColor(...NAVY_DEEP);
  doc.rect(0, 0, PAGE_WIDTH, PAGE_HEIGHT, 'F');
  doc.setFillColor(...CRIMSON);
  doc.rect(0, PAGE_HEIGHT - 6, PAGE_WIDTH, 1.2, 'F');

  // Faixa branca central para legibilidade da logo colorida.
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(MARGIN, 42, CONTENT_WIDTH, 78, 3, 3, 'F');
  try {
    doc.addImage(loadLogoDataUri(), 'PNG', MARGIN + 8, 50, 52, 24, 'brand-logo');
  } catch {
    // Sem logo: segue com texto.
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.setTextColor(...NAVY_DEEP);
  doc.text('AGRO REAL GESTÃO', MARGIN + 8, 86);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(...INK_MUTED);
  doc.text('Comércio e Representação Agropecuária', MARGIN + 8, 92);
  doc.text('Revendedor Autorizado DELAVAL · Representante Comercial CRV LAGOA', MARGIN + 8, 97);
  doc.text('Rodovia BR-040, KM 794, Juiz de Fora — MG · (32) 99955-8451', MARGIN + 8, 102);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(26);
  doc.setTextColor(255, 255, 255);
  doc.text(meta.title, MARGIN, 150);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(12);
  doc.setTextColor(200, 218, 238);
  const subtitleLines = doc.splitTextToSize(meta.subtitle, CONTENT_WIDTH);
  doc.text(subtitleLines, MARGIN, 160);

  doc.setDrawColor(...CRIMSON);
  doc.setLineWidth(1);
  doc.line(MARGIN, 170, MARGIN + 40, 170);

  doc.setFontSize(10);
  doc.setTextColor(255, 255, 255);
  doc.text(`Versão do documento: ${meta.version}`, MARGIN, 182);
  doc.text(`Data de emissão: ${meta.issuedAt}`, MARGIN, 188);

  doc.setFontSize(8);
  doc.setTextColor(148, 163, 184);
  doc.text('Documento de uso interno da Agro Real Gestão. Não contém credenciais.', MARGIN, PAGE_HEIGHT - 18);
}

interface RenderState {
  doc: jsPDF;
  y: number;
  chapterPages: Map<string, number>;
  numberedCounter: number;
}

function ensureSpace(state: RenderState, needed: number): void {
  if (state.y + needed > CONTENT_BOTTOM) {
    state.doc.addPage();
    state.y = CONTENT_TOP;
    state.numberedCounter = 0;
  }
}

function wrapText(doc: jsPDF, text: string, width: number, fontSize: number): string[] {
  doc.setFontSize(fontSize);
  return doc.splitTextToSize(text, width) as string[];
}

function renderBlocks(
  doc: jsPDF,
  blocks: DocBlock[],
  options: { collectChapters: boolean }
): Map<string, number> {
  const state: RenderState = {
    doc,
    y: CONTENT_TOP,
    chapterPages: new Map(),
    numberedCounter: 0,
  };

  for (const block of blocks) {
    switch (block.type) {
      case 'h1': {
        if (doc.getNumberOfPages() > 0 && state.y > CONTENT_TOP) {
          doc.addPage();
        }
        state.y = 38;
        if (options.collectChapters) {
          state.chapterPages.set(block.text, doc.getNumberOfPages());
        }
        doc.setFillColor(...NAVY);
        doc.roundedRect(MARGIN, state.y - 3, CONTENT_WIDTH, 12, 1.5, 1.5, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(13.5);
        doc.setTextColor(255, 255, 255);
        const titleLines = wrapText(doc, block.text, CONTENT_WIDTH - 8, 13.5);
        doc.text(titleLines.slice(0, 1), MARGIN + 4, state.y + 4.6);
        state.y += 15;
        state.numberedCounter = 0;
        break;
      }
      case 'h2': {
        ensureSpace(state, 14);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(11.5);
        doc.setTextColor(...NAVY);
        const lines = wrapText(doc, block.text, CONTENT_WIDTH, 11.5);
        doc.text(lines, MARGIN, state.y);
        state.y += lines.length * 5 + 2;
        state.numberedCounter = 0;
        break;
      }
      case 'h3': {
        ensureSpace(state, 11);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9.8);
        doc.setTextColor(...NAVY_DEEP);
        const lines = wrapText(doc, block.text, CONTENT_WIDTH, 9.8);
        doc.text(lines, MARGIN, state.y);
        state.y += lines.length * 4.6 + 1.5;
        state.numberedCounter = 0;
        break;
      }
      case 'p': {
        doc.setFont('helvetica', 'normal');
        const lines = wrapText(doc, block.text, CONTENT_WIDTH, 9.2);
        const lineH = 4.5;
        for (const line of lines) {
          ensureSpace(state, lineH);
          doc.setFontSize(9.2);
          doc.setTextColor(...INK_DARK);
          doc.text(line, MARGIN, state.y);
          state.y += lineH;
        }
        state.y += 1.4;
        state.numberedCounter = 0;
        break;
      }
      case 'bullet': {
        doc.setFont('helvetica', 'normal');
        const lines = wrapText(doc, block.text, CONTENT_WIDTH - 6, 9.2);
        const lineH = 4.4;
        lines.forEach((line, idx) => {
          ensureSpace(state, lineH);
          doc.setFontSize(9.2);
          doc.setTextColor(...INK_DARK);
          if (idx === 0) {
            doc.setTextColor(...CRIMSON);
            doc.text('•', MARGIN + 1, state.y);
            doc.setTextColor(...INK_DARK);
          }
          doc.text(line, MARGIN + 5, state.y);
          state.y += lineH;
        });
        state.y += 0.6;
        state.numberedCounter = 0;
        break;
      }
      case 'numbered': {
        state.numberedCounter += 1;
        const prefix = `${state.numberedCounter}.`;
        doc.setFont('helvetica', 'normal');
        const lines = wrapText(doc, block.text, CONTENT_WIDTH - 8, 9.2);
        const lineH = 4.4;
        lines.forEach((line, idx) => {
          ensureSpace(state, lineH);
          doc.setFontSize(9.2);
          doc.setTextColor(...INK_DARK);
          if (idx === 0) {
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(...NAVY);
            doc.text(prefix, MARGIN + 1, state.y);
            doc.setFont('helvetica', 'normal');
            doc.setTextColor(...INK_DARK);
          }
          doc.text(line, MARGIN + 7, state.y);
          state.y += lineH;
        });
        state.y += 0.6;
        break;
      }
      case 'note': {
        doc.setFont('helvetica', 'normal');
        const titleLines = block.title ? wrapText(doc, block.title, CONTENT_WIDTH - 12, 9) : [];
        const textLines = wrapText(doc, block.text, CONTENT_WIDTH - 12, 8.8);
        const boxH = 7 + titleLines.length * 4.2 + textLines.length * 4.1;
        ensureSpace(state, boxH + 4);
        doc.setFillColor(...NAVY_TINT);
        doc.setDrawColor(...NAVY_BORDER);
        doc.setLineWidth(0.3);
        doc.roundedRect(MARGIN, state.y - 3.5, CONTENT_WIDTH, boxH, 1.5, 1.5, 'FD');
        doc.setFillColor(...NAVY);
        doc.rect(MARGIN, state.y - 3.5, 1.6, boxH, 'F');
        let ny = state.y + 1;
        if (titleLines.length) {
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(9);
          doc.setTextColor(...NAVY);
          doc.text(titleLines, MARGIN + 6, ny);
          ny += titleLines.length * 4.2;
        }
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.8);
        doc.setTextColor(...INK_DARK);
        for (const line of textLines) {
          doc.text(line, MARGIN + 6, ny);
          ny += 4.1;
        }
        state.y += boxH + 4;
        state.numberedCounter = 0;
        break;
      }
      case 'table': {
        ensureSpace(state, 16);
        autoTable(doc, {
          startY: state.y,
          head: [block.headers],
          body: block.rows,
          margin: { left: MARGIN, right: MARGIN, bottom: 22 },
          headStyles: { fillColor: NAVY, fontSize: 8, fontStyle: 'bold' },
          styles: { fontSize: 7.8, cellPadding: 1.8, textColor: INK_DARK },
          alternateRowStyles: { fillColor: [246, 248, 251] },
          theme: 'grid',
        });
        const finalY =
          (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ??
          state.y + 10;
        state.y = finalY + 5;
        state.numberedCounter = 0;
        break;
      }
      case 'check': {
        doc.setFont('helvetica', 'normal');
        const lines = wrapText(doc, block.text, CONTENT_WIDTH - 8, 9.2);
        const lineH = 4.5;
        lines.forEach((line, idx) => {
          ensureSpace(state, lineH + 0.5);
          doc.setFontSize(9.2);
          doc.setTextColor(...INK_DARK);
          if (idx === 0) {
            doc.setDrawColor(...NAVY);
            doc.setLineWidth(0.35);
            doc.rect(MARGIN + 0.5, state.y - 3.2, 3.4, 3.4);
          }
          doc.text(line, MARGIN + 6.5, state.y);
          state.y += lineH;
        });
        state.y += 0.8;
        state.numberedCounter = 0;
        break;
      }
      case 'flow': {
        const boxH = 9;
        ensureSpace(state, block.steps.length * (boxH + 5) + 4);
        block.steps.forEach((step, idx) => {
          doc.setFillColor(...NAVY_TINT);
          doc.setDrawColor(...NAVY_BORDER);
          doc.setLineWidth(0.3);
          doc.roundedRect(MARGIN + 10, state.y - 2, CONTENT_WIDTH - 20, boxH, 1.5, 1.5, 'FD');
          doc.setFillColor(...NAVY);
          doc.circle(MARGIN + 15, state.y + 2.5, 3, 'F');
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(7.5);
          doc.setTextColor(255, 255, 255);
          doc.text(String(idx + 1), MARGIN + 15, state.y + 3.4, { align: 'center' });
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(8.6);
          doc.setTextColor(...INK_DARK);
          doc.text(step, MARGIN + 21, state.y + 3.6);
          state.y += boxH;
          if (idx < block.steps.length - 1) {
            doc.setDrawColor(...CRIMSON);
            doc.setLineWidth(0.5);
            doc.line(MARGIN + 15, state.y + 0.5, MARGIN + 15, state.y + 4.6);
            doc.triangle(
              MARGIN + 14.3,
              state.y + 4.2,
              MARGIN + 15.7,
              state.y + 4.2,
              MARGIN + 15,
              state.y + 5.6,
              'F'
            );
            state.y += 5;
          }
        });
        state.y += 5;
        state.numberedCounter = 0;
        break;
      }
    }
  }

  return state.chapterPages;
}

export interface RenderedPdf {
  doc: jsPDF;
  pageCount: number;
}

/**
 * Renderiza o documento completo (capa, sumário opcional e conteúdo) com
 * cabeçalho/rodapé em todas as páginas numeradas.
 */
export function renderPdf(definition: DocDefinition): RenderedPdf {
  const { meta, blocks } = definition;

  // Passo 1: medir a paginação do conteúdo para numerar o sumário.
  let chapterPages = new Map<string, number>();
  let tocPages = 0;
  if (meta.includeToc) {
    const probe = new jsPDF({ unit: 'mm', format: 'a4' });
    probe.addPage();
    chapterPages = renderBlocks(probe, blocks, { collectChapters: true });
    const chapterCount = blocks.filter((b) => b.type === 'h1').length;
    tocPages = Math.max(1, Math.ceil(chapterCount / 34));
  }

  // Passo 2: documento final.
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  drawCover(doc, meta);

  if (meta.includeToc && tocPages > 0) {
    doc.addPage();
    let y = 40;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(18);
    doc.setTextColor(...NAVY_DEEP);
    doc.text('Sumário', MARGIN, y);
    doc.setDrawColor(...CRIMSON);
    doc.setLineWidth(0.8);
    doc.line(MARGIN, y + 3, MARGIN + 26, y + 3);
    y += 14;

    const chapters = blocks.filter((b) => b.type === 'h1') as Array<{ type: 'h1'; text: string }>;
    chapters.forEach((chapter) => {
      if (y > CONTENT_BOTTOM - 6) {
        doc.addPage();
        y = 40;
      }
      const pageNumber = chapterPages.get(chapter.text);
      const absolutePage = pageNumber ? pageNumber + 1 + tocPages : null;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.6);
      doc.setTextColor(...INK_DARK);
      const lines = doc.splitTextToSize(chapter.text, CONTENT_WIDTH - 16) as string[];
      doc.text(lines[0], MARGIN + 2, y);
      doc.setDrawColor(...BORDER_GRAY);
      doc.setLineDashPattern([0.8, 0.8], 0);
      doc.line(MARGIN + 2 + doc.getTextWidth(lines[0]) + 2, y - 1, PAGE_WIDTH - MARGIN - 10, y - 1);
      doc.setLineDashPattern([], 0);
      if (absolutePage !== null) {
        doc.setTextColor(...NAVY);
        doc.text(String(absolutePage), PAGE_WIDTH - MARGIN, y, { align: 'right' });
      }
      y += 6.6;
    });
  }

  doc.addPage();
  renderBlocks(doc, blocks, { collectChapters: false });

  // Passo 3: cabeçalho/rodapé em todas as páginas numeradas (exceto capa).
  const totalPages = doc.getNumberOfPages();
  for (let page = 2; page <= totalPages; page += 1) {
    doc.setPage(page);
    drawHeader(doc, meta);
    drawFooter(doc, meta, page, totalPages);
  }

  return { doc, pageCount: totalPages };
}
