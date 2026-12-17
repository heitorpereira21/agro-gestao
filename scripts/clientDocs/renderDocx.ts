import fs from 'node:fs';
import path from 'node:path';
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  PageBreak,
  PageNumber,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { DocBlock, DocDefinition } from './types';

const LOGO_PATH = path.resolve(
  process.cwd(),
  'public/assets/aistudio/WhatsApp_Image_2026-11-30_at_09.12.06_22a40215.png'
);

const NAVY = '103E70';
const NAVY_DEEP = '0A223D';
const CRIMSON = '92141A';
const INK_DARK = '0F172A';
const INK_MUTED = '475569';
const NAVY_TINT = 'EFF4FA';
const NAVY_BORDER = 'C8DAEE';
const BORDER_GRAY = 'DCE4EE';

function convertBlocks(blocks: DocBlock[]): Array<Paragraph | Table> {
  const out: Array<Paragraph | Table> = [];
  let numberedCounter = 0;

  for (const block of blocks) {
    switch (block.type) {
      case 'h1':
        numberedCounter = 0;
        out.push(
          new Paragraph({
            heading: HeadingLevel.HEADING_1,
            pageBreakBefore: true,
            spacing: { before: 240, after: 240 },
            children: [
              new TextRun({ text: block.text, bold: true, size: 32, color: NAVY, font: 'Arial' }),
            ],
          })
        );
        break;
      case 'h2':
        numberedCounter = 0;
        out.push(
          new Paragraph({
            heading: HeadingLevel.HEADING_2,
            spacing: { before: 240, after: 120 },
            children: [
              new TextRun({ text: block.text, bold: true, size: 26, color: NAVY, font: 'Arial' }),
            ],
          })
        );
        break;
      case 'h3':
        numberedCounter = 0;
        out.push(
          new Paragraph({
            heading: HeadingLevel.HEADING_3,
            spacing: { before: 180, after: 80 },
            children: [
              new TextRun({ text: block.text, bold: true, size: 22, color: NAVY_DEEP, font: 'Arial' }),
            ],
          })
        );
        break;
      case 'p':
        numberedCounter = 0;
        out.push(
          new Paragraph({
            spacing: { after: 120 },
            children: [new TextRun({ text: block.text, size: 20, color: INK_DARK, font: 'Arial' })],
          })
        );
        break;
      case 'bullet':
        numberedCounter = 0;
        out.push(
          new Paragraph({
            bullet: { level: 0 },
            spacing: { after: 60 },
            children: [new TextRun({ text: block.text, size: 20, color: INK_DARK, font: 'Arial' })],
          })
        );
        break;
      case 'numbered':
        numberedCounter += 1;
        out.push(
          new Paragraph({
            indent: { left: 480 },
            spacing: { after: 60 },
            children: [
              new TextRun({
                text: `${numberedCounter}. `,
                bold: true,
                size: 20,
                color: NAVY,
                font: 'Arial',
              }),
              new TextRun({ text: block.text, size: 20, color: INK_DARK, font: 'Arial' }),
            ],
          })
        );
        break;
      case 'note':
        numberedCounter = 0;
        out.push(
          new Paragraph({
            spacing: { before: 120, after: 160 },
            shading: { type: ShadingType.CLEAR, fill: NAVY_TINT },
            border: {
              left: { style: BorderStyle.SINGLE, size: 18, color: NAVY },
              top: { style: BorderStyle.SINGLE, size: 4, color: NAVY_BORDER },
              bottom: { style: BorderStyle.SINGLE, size: 4, color: NAVY_BORDER },
              right: { style: BorderStyle.SINGLE, size: 4, color: NAVY_BORDER },
            },
            children: [
              ...(block.title
                ? [
                    new TextRun({
                      text: `${block.title}\n`,
                      bold: true,
                      size: 19,
                      color: NAVY,
                      font: 'Arial',
                    }),
                  ]
                : []),
              new TextRun({ text: block.text, size: 18, color: INK_DARK, font: 'Arial' }),
            ],
          })
        );
        break;
      case 'table': {
        numberedCounter = 0;
        const headerRow = new TableRow({
          tableHeader: true,
          children: block.headers.map(
            (header) =>
              new TableCell({
                shading: { type: ShadingType.CLEAR, fill: NAVY },
                children: [
                  new Paragraph({
                    children: [
                      new TextRun({
                        text: header,
                        bold: true,
                        color: 'FFFFFF',
                        size: 16,
                        font: 'Arial',
                      }),
                    ],
                  }),
                ],
              })
          ),
        });
        const bodyRows = block.rows.map(
          (row, rowIdx) =>
            new TableRow({
              children: row.map(
                (cell) =>
                  new TableCell({
                    shading:
                      rowIdx % 2 === 1
                        ? { type: ShadingType.CLEAR, fill: 'F6F8FB' }
                        : undefined,
                    children: [
                      new Paragraph({
                        children: [
                          new TextRun({ text: cell, size: 16, color: INK_DARK, font: 'Arial' }),
                        ],
                      }),
                    ],
                  })
              ),
            })
        );
        out.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [headerRow, ...bodyRows],
          })
        );
        out.push(new Paragraph({ spacing: { after: 120 }, children: [] }));
        break;
      }
      case 'check':
        numberedCounter = 0;
        out.push(
          new Paragraph({
            spacing: { after: 40 },
            children: [
              new TextRun({ text: '\u2610  ', size: 20, color: NAVY, font: 'Arial' }),
              new TextRun({ text: block.text, size: 20, color: INK_DARK, font: 'Arial' }),
            ],
          })
        );
        break;
      case 'flow':
        numberedCounter = 0;
        block.steps.forEach((step, idx) => {
          out.push(
            new Paragraph({
              indent: { left: 240 },
              spacing: { after: 40 },
              children: [
                new TextRun({
                  text: `${idx + 1}. `,
                  bold: true,
                  size: 20,
                  color: CRIMSON,
                  font: 'Arial',
                }),
                new TextRun({ text: step, size: 20, color: INK_DARK, font: 'Arial' }),
              ],
            })
          );
          if (idx < block.steps.length - 1) {
            out.push(
              new Paragraph({
                indent: { left: 240 },
                spacing: { after: 40 },
                children: [
                  new TextRun({ text: '\u2193', size: 20, color: NAVY, font: 'Arial' }),
                ],
              })
            );
          }
        });
        out.push(new Paragraph({ spacing: { after: 120 }, children: [] }));
        break;
    }
  }

  return out;
}

export async function renderDocx(definition: DocDefinition): Promise<Buffer> {
  const { meta, blocks } = definition;

  const coverLogo = new ImageRun({
    type: 'png',
    data: fs.readFileSync(LOGO_PATH),
    transformation: { width: 220, height: 101 },
  });

  const cover: Array<Paragraph> = [
    new Paragraph({ spacing: { before: 1200 }, alignment: AlignmentType.CENTER, children: [coverLogo] }),
    new Paragraph({
      spacing: { before: 360, after: 80 },
      alignment: AlignmentType.CENTER,
      children: [
        new TextRun({ text: 'AGRO REAL GESTÃO', bold: true, size: 44, color: NAVY, font: 'Arial' }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [
        new TextRun({
          text: 'Comércio e Representação Agropecuária',
          size: 20,
          color: INK_MUTED,
          font: 'Arial',
        }),
      ],
    }),
    new Paragraph({
      spacing: { before: 480, after: 120 },
      alignment: AlignmentType.CENTER,
      children: [
        new TextRun({ text: meta.title, bold: true, size: 56, color: NAVY_DEEP, font: 'Arial' }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: meta.subtitle, size: 24, color: INK_MUTED, font: 'Arial' })],
    }),
    new Paragraph({
      spacing: { before: 720 },
      alignment: AlignmentType.CENTER,
      children: [
        new TextRun({
          text: `Versão do documento: ${meta.version}  ·  Data de emissão: ${meta.issuedAt}`,
          size: 20,
          color: INK_DARK,
          font: 'Arial',
        }),
      ],
    }),
    new Paragraph({
      spacing: { before: 160 },
      alignment: AlignmentType.CENTER,
      children: [
        new TextRun({
          text: 'Revendedor Autorizado DELAVAL · Representante Comercial CRV LAGOA · Rodovia BR-040, KM 794, Juiz de Fora — MG',
          size: 16,
          color: INK_MUTED,
          font: 'Arial',
        }),
      ],
    }),
    new Paragraph({ children: [new PageBreak()] }),
  ];

  const doc = new Document({
    creator: 'Agro Real Gestão',
    title: meta.title,
    description: meta.subtitle,
    styles: {
      default: {
        document: { run: { font: 'Arial', size: 20, color: INK_DARK } },
      },
    },
    sections: [
      {
        properties: {
          page: {
            margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 },
          },
        },
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                border: {
                  bottom: { style: BorderStyle.SINGLE, size: 4, color: BORDER_GRAY },
                },
                children: [
                  new TextRun({
                    text: 'AGRO REAL GESTÃO · ',
                    bold: true,
                    size: 16,
                    color: NAVY,
                    font: 'Arial',
                  }),
                  new TextRun({
                    text: meta.title,
                    size: 16,
                    color: INK_MUTED,
                    font: 'Arial',
                  }),
                ],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  new TextRun({
                    text: `Versão ${meta.version} · Página `,
                    size: 15,
                    color: INK_MUTED,
                    font: 'Arial',
                  }),
                  new TextRun({ children: [PageNumber.CURRENT], size: 15, color: INK_MUTED, font: 'Arial' }),
                  new TextRun({ text: ' de ', size: 15, color: INK_MUTED, font: 'Arial' }),
                  new TextRun({ children: [PageNumber.TOTAL_PAGES], size: 15, color: INK_MUTED, font: 'Arial' }),
                ],
              }),
            ],
          }),
        },
        children: [...cover, ...convertBlocks(blocks)],
      },
    ],
  });

  return Packer.toBuffer(doc);
}
