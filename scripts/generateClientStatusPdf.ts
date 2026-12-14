import fs from 'node:fs';
import path from 'node:path';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

const LOGO_PATH = path.resolve(
  process.cwd(),
  'public/assets/aistudio/WhatsApp_Image_2026-11-30_at_09.12.06_22a40215.png'
);

const OUTPUT_PUBLIC_PATH = path.resolve(
  process.cwd(),
  'public/Relatorio_Estagio_Projeto_Agro_Real_Gestao.pdf'
);

// Official Agro Real Brand Palette
const NAVY: [number, number, number] = [16, 62, 112]; // #103E70
const NAVY_DEEP: [number, number, number] = [10, 34, 61]; // #0A223D
const NAVY_TINT: [number, number, number] = [239, 244, 250]; // #EFF4FA
const NAVY_BORDER: [number, number, number] = [200, 218, 238]; // #C8DAEE
const CRIMSON: [number, number, number] = [146, 20, 26]; // #92141A
const CRIMSON_TINT: [number, number, number] = [253, 242, 242]; // #FDF2F2
const CRIMSON_BORDER: [number, number, number] = [245, 194, 196]; // #F5C2C4
const INK_DARK: [number, number, number] = [15, 23, 42]; // #0F172A
const INK_MUTED: [number, number, number] = [71, 85, 105]; // #475569
const SURFACE_SUBTLE: [number, number, number] = [246, 248, 251]; // #F6F8FB
const TABLE_HEAD_ALT: [number, number, number] = [240, 244, 249]; // #F0F4F9
const BORDER_GRAY: [number, number, number] = [220, 228, 238]; // #DCE4EE
const EMERALD_TEXT: [number, number, number] = [21, 128, 61];
const EMERALD_TINT: [number, number, number] = [236, 253, 245];
const AMBER_TEXT: [number, number, number] = [180, 83, 9];
const AMBER_TINT: [number, number, number] = [255, 251, 235];

function loadLogoDataUri(): string {
  const buf = fs.readFileSync(LOGO_PATH);
  return `data:image/png;base64,${buf.toString('base64')}`;
}

function drawRunningHeader(doc: jsPDF, logoDataUri: string, sectionLabel: string): void {
  const pageWidth = doc.internal.pageSize.getWidth();
  // Subtle top bar
  doc.setFillColor(...NAVY_DEEP);
  doc.rect(0, 0, pageWidth, 4, 'F');
  doc.setFillColor(...CRIMSON);
  doc.rect(0, 4, pageWidth, 0.9, 'F');

  // Official Logo (natural aspect ratio 1600x738 ~= 2.168:1 -> 28mm x 12.9mm)
  doc.addImage(logoDataUri, 'PNG', 14, 9.5, 28, 12.9);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(...NAVY);
  doc.text('AGRO REAL GESTÃO — RELATÓRIO DE ESTÁGIO DO PROJETO', 46, 14.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...INK_MUTED);
  doc.text(sectionLabel, 46, 19.5);

  doc.setDrawColor(...BORDER_GRAY);
  doc.setLineWidth(0.35);
  doc.line(14, 25.5, pageWidth - 14, 25.5);
}

function drawRunningFooter(doc: jsPDF, pageNumber: number, totalPages: number): void {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const y = pageHeight - 13;

  doc.setDrawColor(...BORDER_GRAY);
  doc.setLineWidth(0.3);
  doc.line(14, y - 3, pageWidth - 14, y - 3);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(...INK_MUTED);
  doc.text(
    'Agro Real Comércio e Representação Agropecuária · Documento para apresentação ao cliente',
    14,
    y + 1.5
  );
  doc.text(`Página ${pageNumber} de ${totalPages}`, pageWidth - 14, y + 1.5, {
    align: 'right',
  });
}

function drawSectionHeading(
  doc: jsPDF,
  numberTag: string,
  title: string,
  subtitle: string,
  y: number
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  doc.setFillColor(...NAVY);
  doc.roundedRect(14, y, 8.5, 7.2, 1.2, 1.2, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(255, 255, 255);
  doc.text(numberTag, 18.25, y + 5, { align: 'center' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(...NAVY_DEEP);
  doc.text(title, 25.5, y + 5.2);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(...INK_MUTED);
  doc.text(subtitle, 25.5, y + 10.2);

  doc.setDrawColor(...CRIMSON);
  doc.setLineWidth(0.5);
  doc.line(14, y + 13, 44, y + 13);
  doc.setDrawColor(...BORDER_GRAY);
  doc.setLineWidth(0.25);
  doc.line(44, y + 13, pageWidth - 14, y + 13);

  return y + 18;
}

function drawParagraph(
  doc: jsPDF,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  fontSize = 9.5,
  color: [number, number, number] = INK_DARK,
  lineHeightFactor = 1.42
): number {
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(fontSize);
  doc.setTextColor(...color);
  const lines = doc.splitTextToSize(text, maxWidth) as string[];
  const lineSpacing = fontSize * 0.352778 * lineHeightFactor;
  doc.text(lines, x, y);
  return y + lines.length * lineSpacing;
}

function generateReport(): void {
  const logoDataUri = loadLogoDataUri();
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const contentWidth = pageWidth - 28; // 14mm left + 14mm right = 182mm

  // =========================================================================
  // PAGE 1 — CAPA EXECUTIVA E RESUMO DO ESTÁGIO ATUAL
  // =========================================================================
  // Top hero header block in Deep Navy
  doc.setFillColor(...NAVY_DEEP);
  doc.rect(0, 0, pageWidth, 62, 'F');
  doc.setFillColor(...CRIMSON);
  doc.rect(0, 62, pageWidth, 1.8, 'F');

  // Crisp white logo badge inside dark navy header (no filters, preserves authentic logo)
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(14, 12, 62, 31, 2.5, 2.5, 'F');
  // Natural ratio 1600x738 = 2.168:1 -> 54mm x 24.9mm centered inside 62x31
  doc.addImage(logoDataUri, 'PNG', 18, 15.05, 54, 24.9);

  // Header Right Title Block
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(191, 219, 254); // soft blue label
  doc.text('DOCUMENTO DE ACOMPANHAMENTO DO PROJETO', 84, 18);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(255, 255, 255);
  doc.text('Agro Real Gestão', 84, 27);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.setTextColor(226, 232, 240);
  doc.text('Estágio Atual do Desenvolvimento e Plano para Entrega', 84, 34);

  doc.setFontSize(8.5);
  doc.setTextColor(191, 219, 254);
  doc.text(
    'Comércio e Representação Agropecuária · BR-040 KM 794, Juiz de Fora — MG',
    84,
    42.5
  );

  // Metadata cards row (4 compact clean boxes)
  const metaY = 72;
  const metaCardW = (contentWidth - 9) / 4;
  const metaItems = [
    { label: 'CLIENTE', value: 'Agro Real Agropecuária', highlight: false },
    { label: 'DATA DO RELATÓRIO', value: '11 de dezembro de 2026', highlight: false },
    { label: 'FASE DO PROJETO', value: 'Reta Final / Integração', highlight: false },
    { label: 'META DE ENTREGA', value: 'Antes do Natal de 2026*', highlight: true },
  ];

  metaItems.forEach((item, idx) => {
    const x = 14 + idx * (metaCardW + 3);
    doc.setFillColor(...(item.highlight ? NAVY_TINT : SURFACE_SUBTLE));
    doc.setDrawColor(...(item.highlight ? NAVY_BORDER : BORDER_GRAY));
    doc.setLineWidth(0.3);
    doc.roundedRect(x, metaY, metaCardW, 17, 1.8, 1.8, 'FD');

    if (item.highlight) {
      doc.setFillColor(...CRIMSON);
      doc.rect(x, metaY, metaCardW, 1.1, 'F');
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(...INK_MUTED);
    doc.text(item.label, x + 3.5, metaY + 6.2);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(...(item.highlight ? NAVY : INK_DARK));
    doc.text(item.value, x + 3.5, metaY + 12.5);
  });

  // Executive Summary Callout Card
  let curY = 97;
  doc.setFillColor(...NAVY_TINT);
  doc.setDrawColor(...NAVY_BORDER);
  doc.setLineWidth(0.35);
  doc.roundedRect(14, curY, contentWidth, 49, 2.2, 2.2, 'FD');
  doc.setFillColor(...NAVY);
  doc.rect(14, curY, 2.2, 49, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(...NAVY_DEEP);
  doc.text('Resumo Executivo', 20, curY + 8);

  let sumY = curY + 14.5;
  sumY = drawParagraph(
    doc,
    'O desenvolvimento do Agro Real Gestão avançou de forma consistente e a maior parte do sistema operacional principal já se encontra implementada no código-fonte, incluindo gestão comercial, estoque, pedidos, faturamento, financeiro, importação de dados históricos, relatórios gerenciais, governança de perfis e a nova identidade visual oficial da Agro Real.',
    20,
    sumY,
    contentWidth - 10,
    9.2,
    INK_DARK,
    1.38
  );
  drawParagraph(
    doc,
    'Neste momento, o projeto entra na etapa final antes da entrega. O foco principal restante está na conclusão e ativação da integração entre WhatsApp e Inteligência Artificial (com suporte a mensagens de texto e áudios sob aprovação obrigatória do administrador), além da conferência final dos dados migrados, validação de segurança em produção e testes gerais do sistema.',
    20,
    sumY + 2,
    contentWidth - 10,
    9.2,
    INK_DARK,
    1.38
  );

  // Overview table of project fronts (without invented percentages)
  curY = 153;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(...NAVY_DEEP);
  doc.text('Visão Geral por Frente de Trabalho', 14, curY);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(...INK_MUTED);
  doc.text(
    'Distinção transparente entre o que já foi construído e o que depende de conexão, ajustes e testes finais.',
    14,
    curY + 4.8
  );

  autoTable(doc, {
    startY: curY + 8,
    margin: { left: 14, right: 14 },
    head: [['Frente do Projeto', 'Situação no Código', 'Ações Restantes para Entrega']],
    body: [
      [
        'Sistema Principal (Web e Mobile)',
        'Implementado',
        'Conferência dos dados reais migrados e testes gerais de uso com os perfis da equipe.',
      ],
      [
        'Identidade Visual Oficial Agro Real',
        'Implementado',
        'Revisão visual final em navegador desktop e celular com usuário autenticado.',
      ],
      [
        'Base WhatsApp + IA e Tela de Revisão',
        'Estrutura Pronta (Áudio)',
        'Incluir suporte a mensagens de texto, configurar chaves/provedor e validar em operação.',
      ],
      [
        'Permissões e Segurança em Produção',
        'Implementado em Base',
        'Desativar modo demonstração aberto e validar regras do banco com logins reais.',
      ],
      [
        'Base Histórica e Dados Migrados',
        'Preparado p/ Importação',
        'Conferência conjunta de preços, saldos iniciais, clientes e títulos financeiros.',
      ],
    ],
    theme: 'grid',
    headStyles: {
      fillColor: NAVY,
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8.5,
      cellPadding: 3,
    },
    styles: {
      fontSize: 8.2,
      cellPadding: 3,
      textColor: INK_DARK,
      lineColor: BORDER_GRAY,
      lineWidth: 0.25,
      valign: 'middle',
    },
    columnStyles: {
      0: { cellWidth: 52, fontStyle: 'bold' },
      1: { cellWidth: 44, halign: 'center', fontStyle: 'bold' },
      2: { cellWidth: 86 },
    },
    didParseCell: (data) => {
      if (data.section === 'body' && data.column.index === 1) {
        const text = String(data.cell.raw);
        if (text === 'Implementado') {
          data.cell.styles.fillColor = EMERALD_TINT;
          data.cell.styles.textColor = EMERALD_TEXT;
        } else if (text.includes('Estrutura')) {
          data.cell.styles.fillColor = AMBER_TINT;
          data.cell.styles.textColor = AMBER_TEXT;
        } else {
          data.cell.styles.fillColor = NAVY_TINT;
          data.cell.styles.textColor = NAVY;
        }
      }
    },
  });

  const postTableY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 232;

  // Footnote about delivery target
  doc.setFillColor(...SURFACE_SUBTLE);
  doc.setDrawColor(...BORDER_GRAY);
  doc.roundedRect(14, postTableY + 6, contentWidth, 16, 1.8, 1.8, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(...CRIMSON);
  doc.text('* Nota sobre a previsão de entrega:', 18, postTableY + 12);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...INK_MUTED);
  doc.text(
    'A meta de entrega antes do Natal de 2026 depende da conclusão da integração WhatsApp + IA, disponibilização das credenciais e aprovação nos testes finais.',
    18,
    postTableY + 17.5,
    { maxWidth: contentWidth - 8 }
  );

  // =========================================================================
  // PAGE 2 — 1. SISTEMA PRINCIPAL (FUNCIONALIDADES JÁ IMPLEMENTADAS)
  // =========================================================================
  doc.addPage();
  drawRunningHeader(doc, logoDataUri, '1. Módulos e Funcionalidades do Sistema Principal');

  curY = drawSectionHeading(
    doc,
    '1',
    'Sistema Principal — Funcionalidades Implementadas',
    'Recursos já desenvolvidos e integrados na aplicação web responsiva (desktop e celular).',
    31
  );

  curY = drawParagraph(
    doc,
    'A plataforma comercial e operacional da Agro Real já contempla o fluxo completo de trabalho entre vendedores, estoquista, equipe de faturamento e administração. Abaixo estão listados os módulos efetivamente implementados no código atual do sistema:',
    14,
    curY,
    contentWidth,
    9.2,
    INK_DARK,
    1.4
  );

  autoTable(doc, {
    startY: curY + 4,
    margin: { left: 14, right: 14 },
    head: [['Módulo', 'Funcionalidades Já Implementadas no Sistema', 'Observação / Próximo Passo']],
    body: [
      [
        'Painel Executivo\n(Dashboard)',
        'Indicadores de pedidos registrados e faturamento concluído, filtro por período (histórico, mês atual, 30 e 7 dias), gráfico comparativo por vendedor, ranking de produtos mais vendidos e alertas de estoque mínimo.',
        'Validar indicadores com dados definitivos de produção.',
      ],
      [
        'Catálogo Comercial\ne Produtos',
        'Cadastro completo com visualização em grade e lista, separação entre Estoque Próprio, Sob Encomenda, Representação (ex.: CRV Lagoa) e Terceiros, imagens de produtos e proteção de custos de aquisição restritos ao administrador.',
        'Conferir preços e custos da matriz junto ao cliente.',
      ],
      [
        'Controle de Estoque\ne Depósitos',
        'Implantação de estoque inicial, registro de entradas, saídas autorizadas, transferências entre depósitos (Matriz BR-040 e unidades auxiliares), inventário/ajustes, reserva automática em pedidos e histórico rastreável.',
        'Validar saldos iniciais após contagem física.',
      ],
      [
        'Clientes e\nFornecedores',
        'Carteira de clientes e propriedades rurais (CPF/CNPJ, condições comerciais, limite de crédito e vendedor responsável), além de cadastro de fornecedores e representadas.',
        'Revisar carteira e vínculos de vendedores.',
      ],
      [
        'Pedidos Mobile e\nFaturamento',
        'Emissão otimizada para celular em campo, salvamento e correção de rascunhos/pedidos devolvidos, validação de alçada de desconto, fila de faturamento (NF-e ou protocolo da representada), entregas parciais pós-NF-e e espelho em PDF.',
        'Testar fluxo completo entre perfis reais.',
      ],
      [
        'Financeiro, Caixa\ne Boletos',
        'Controle de contas bancárias e lançamentos a pagar/receber, gráfico de projeção diária de caixa, comparativo orçado vs. realizado, calculadora de multa e juros de mora de boletos em atraso e apuração de comissões.',
        'Conferir base financeira e regras de comissão.',
      ],
      [
        'Importação Segura\ne Relatórios',
        'Assistente de importação por planilha (Excel/CSV) com pré-visualização, módulo de conciliação da base histórica legada com quarentena de divergências e relatórios gerenciais exportáveis em Excel, CSV e PDF.',
        'Executar conferência assistida dos registros migrados.',
      ],
      [
        'Governança, RBAC\ne Marca Oficial',
        'Perfis distintos (Administrador, Vendedor, Estoquista e Faturamento), trilha de auditoria de ações críticas, parâmetros operacionais, tour guiado e redesign visual completo com a logo e as cores oficiais da Agro Real.',
        'Ativar regras finais de login obrigatório em produção.',
      ],
    ],
    theme: 'grid',
    headStyles: {
      fillColor: NAVY,
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8.5,
      cellPadding: 3,
    },
    styles: {
      fontSize: 8,
      cellPadding: 2.8,
      textColor: INK_DARK,
      lineColor: BORDER_GRAY,
      lineWidth: 0.25,
      valign: 'top',
    },
    alternateRowStyles: {
      fillColor: SURFACE_SUBTLE,
    },
    columnStyles: {
      0: { cellWidth: 34, fontStyle: 'bold', textColor: NAVY_DEEP },
      1: { cellWidth: 103 },
      2: { cellWidth: 45, textColor: INK_MUTED },
    },
  });

  const afterMainTableY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 245;

  doc.setFillColor(...NAVY_TINT);
  doc.setDrawColor(...NAVY_BORDER);
  doc.roundedRect(14, afterMainTableY + 6, contentWidth, 22, 2, 2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(...NAVY_DEEP);
  doc.text('Transparência sobre o estágio do sistema principal:', 18, afterMainTableY + 12.2);
  drawParagraph(
    doc,
    'Todos os módulos acima estão codificados e passando nas verificações automáticas de compilação e regras de negócio. Antes da entrada oficial em uso, passarão pelos testes gerais integrados em ambiente real com a equipe da Agro Real.',
    18,
    afterMainTableY + 17,
    contentWidth - 8,
    8.2,
    INK_DARK,
    1.35
  );

  // =========================================================================
  // PAGE 3 — 2, 3 e 4. WHATSAPP + IA + APROVAÇÃO DO ADMINISTRADOR
  // =========================================================================
  doc.addPage();
  drawRunningHeader(doc, logoDataUri, '2, 3 e 4. Integração WhatsApp, Inteligência Artificial e Governança');

  curY = drawSectionHeading(
    doc,
    '2',
    'Integração com WhatsApp (Texto e Áudio para Estoque)',
    'Canal prático para os vendedores em campo registrarem informações sem sair da rotina.',
    31
  );

  curY = drawParagraph(
    doc,
    'O objetivo desta entrega é permitir que vendedores autorizados enviem mensagens de texto ou áudios pelo WhatsApp relatando entradas, saídas, transferências, ajustes ou necessidades de compra. Hoje o servidor backend já conta com receptor de webhook autenticado (assinatura HMAC), validação de remetente cadastrado, bloqueio de duplicidade por identificador de mensagem e infraestrutura desacoplada para provedor WhatsApp; entretanto, o recebimento atual trata apenas áudios e a conexão com o provedor real de mensageria ainda será configurada e testada.',
    14,
    curY,
    contentWidth,
    9,
    INK_DARK,
    1.38
  );

  curY = drawSectionHeading(
    doc,
    '3',
    'Inteligência Artificial com Extração Assistida',
    'Interpretação estruturada de mensagens e áudios sem inventar dados operacionais.',
    curY + 4
  );

  curY = drawParagraph(
    doc,
    'Ao receber uma mensagem válida, o sistema transcreverá o áudio (ou lerá o texto enviado) e utilizará modelo de Inteligência Artificial via API para identificar o produto, a quantidade, a unidade, o tipo de operação e eventuais observações. Quando houver dúvida ou ambiguidade (por exemplo, nome parcial de produto ou quantidade incerta), a IA sinaliza o aviso para revisão em vez de inventar dados, gerando apenas uma proposta de lançamento pendente.',
    14,
    curY,
    contentWidth,
    9,
    INK_DARK,
    1.38
  );

  curY = drawSectionHeading(
    doc,
    '4',
    'Aprovação Obrigatória do Administrador (Segurança Operacional)',
    'Nenhuma movimentação altera o estoque automaticamente sem autorização humana.',
    curY + 4
  );

  // 4-step architectural flow diagram (crisp vector cards)
  const stepY = curY + 1;
  const stepGap = 4;
  const stepW = (contentWidth - stepGap * 3) / 4;
  const stepH = 34;

  const flowSteps = [
    {
      num: 'PASSO 1',
      title: 'Envio no WhatsApp',
      body: 'Vendedor autorizado envia áudio ou mensagem de texto relatando o item.',
      accent: NAVY,
      fill: SURFACE_SUBTLE,
      border: BORDER_GRAY,
    },
    {
      num: 'PASSO 2',
      title: 'Interpretação por IA',
      body: 'Transcreve e extrai produto, quantidade, unidade, operação e avisos.',
      accent: NAVY,
      fill: SURFACE_SUBTLE,
      border: BORDER_GRAY,
    },
    {
      num: 'PASSO 3',
      title: 'Proposta Pendente',
      body: 'Solicitação entra na fila sem alterar saldo de estoque ou pedidos.',
      accent: NAVY,
      fill: NAVY_TINT,
      border: NAVY_BORDER,
    },
    {
      num: 'PASSO 4',
      title: 'Aval do Administrador',
      body: 'Admin confere, corrige se preciso e aprova ou rejeita com auditoria.',
      accent: CRIMSON,
      fill: CRIMSON_TINT,
      border: CRIMSON_BORDER,
    },
  ];

  flowSteps.forEach((step, idx) => {
    const sx = 14 + idx * (stepW + stepGap);
    doc.setFillColor(...step.fill);
    doc.setDrawColor(...step.border);
    doc.setLineWidth(0.35);
    doc.roundedRect(sx, stepY, stepW, stepH, 2, 2, 'FD');

    doc.setFillColor(...step.accent);
    doc.rect(sx, stepY, stepW, 1.5, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    doc.setTextColor(...step.accent);
    doc.text(step.num, sx + 3, stepY + 6.5);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(...INK_DARK);
    doc.text(step.title, sx + 3, stepY + 12);

    drawParagraph(doc, step.body, sx + 3, stepY + 17.5, stepW - 6, 7.8, INK_MUTED, 1.32);

    if (idx < flowSteps.length - 1) {
      const arrowX = sx + stepW + 0.8;
      const arrowY = stepY + stepH / 2;
      doc.setDrawColor(...NAVY);
      doc.setLineWidth(0.5);
      doc.line(arrowX, arrowY, arrowX + 2.4, arrowY);
    }
  });

  // Comparison table: Ready in architecture vs Pending for live operation
  autoTable(doc, {
    startY: stepY + stepH + 7,
    margin: { left: 14, right: 14 },
    head: [['Aspecto da Integração WhatsApp + IA', 'O que Já Existe no Código', 'O que Falta Concluir e Validar']],
    body: [
      [
        'Canais de Entrada\n(Texto e Áudio)',
        'Webhook seguro com suporte estruturado para áudios e proteção contra duplicidade.',
        'Adicionar tratamento para mensagens de texto e conectar ao provedor oficial/WhatsApp.',
      ],
      [
        'Transcrição e IA\n(OpenRouter / Áudio)',
        'Conectores e validador anti-alucinação prontos para extrair campos e marcar ambiguidades.',
        'Configurar as chaves reais de API e testar precisão com áudios e textos reais da operação.',
      ],
      [
        'Painel de Revisão e\nAprovação Admin',
        'Tela "Áudios WhatsApp" criada com edição manual antes do aceite, bloqueio de duplicidade e auditoria.',
        'Testar fluxo completo de aprovação gravando no banco em produção e revisar persistência em nuvem.',
      ],
    ],
    theme: 'grid',
    headStyles: {
      fillColor: NAVY,
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8.3,
      cellPadding: 3,
    },
    styles: {
      fontSize: 8,
      cellPadding: 2.8,
      textColor: INK_DARK,
      lineColor: BORDER_GRAY,
      lineWidth: 0.25,
      valign: 'top',
    },
    alternateRowStyles: {
      fillColor: SURFACE_SUBTLE,
    },
    columnStyles: {
      0: { cellWidth: 42, fontStyle: 'bold', textColor: NAVY_DEEP },
      1: { cellWidth: 70 },
      2: { cellWidth: 70 },
    },
  });

  // =========================================================================
  // PAGE 4 — 5 e 6. ETAPAS FINAIS PARA ENTREGA E PREVISÃO ANTES DO NATAL
  // =========================================================================
  doc.addPage();
  drawRunningHeader(doc, logoDataUri, '5 e 6. Etapas Finais, Validação e Previsão de Entrega');

  curY = drawSectionHeading(
    doc,
    '5',
    'Etapas Finais até a Entrega Oficial',
    'Sequência objetiva de atividades para concluir a integração e liberar o sistema com segurança.',
    31
  );

  autoTable(doc, {
    startY: curY,
    margin: { left: 14, right: 14 },
    head: [['Etapa', 'Atividade Prevista', 'Objetivo Técnico e Operacional']],
    body: [
      [
        '1. Texto no WhatsApp',
        'Estender o receptor de mensagens para aceitar texto além de áudios.',
        'Permitir que o vendedor escolha livremente enviar áudio ou mensagem escrita no dia a dia.',
      ],
      [
        '2. Credenciais e Canal',
        'Configurar chaves da API de IA, transcrição e provedor WhatsApp.',
        'Conectar o servidor do sistema ao número e serviços reais utilizados pela empresa.',
      ],
      [
        '3. Validação WhatsApp + IA',
        'Testar envio, interpretação, edição manual, aprovação e rejeição.',
        'Garantir que nenhuma solicitação altere o estoque sem aprovação e que falhas não gerem lançamentos parciais.',
      ],
      [
        '4. Segurança e Permissões',
        'Revisar regras do banco Firebase e perfis de acesso em produção.',
        'Desativar acessos de demonstração, confirmar proteção de custos e validar permissões de cada cargo.',
      ],
      [
        '5. Dados Migrados',
        'Conferir produtos, preços, saldos iniciais, clientes e financeiro.',
        'Validar junto à equipe da Agro Real os dados importados das planilhas e documentos legados.',
      ],
      [
        '6. Testes Gerais e Ajustes',
        'Executar testes ponta a ponta no desktop e celular e corrigir desvios.',
        'Confirmar estabilidade de pedidos, faturamento, estoque, relatórios e usabilidade antes da virada.',
      ],
    ],
    theme: 'grid',
    headStyles: {
      fillColor: NAVY,
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8.5,
      cellPadding: 3,
    },
    styles: {
      fontSize: 8.1,
      cellPadding: 2.9,
      textColor: INK_DARK,
      lineColor: BORDER_GRAY,
      lineWidth: 0.25,
      valign: 'top',
    },
    alternateRowStyles: {
      fillColor: SURFACE_SUBTLE,
    },
    columnStyles: {
      0: { cellWidth: 38, fontStyle: 'bold', textColor: NAVY_DEEP },
      1: { cellWidth: 66 },
      2: { cellWidth: 78 },
    },
  });

  const afterRoadmapY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 145;

  curY = drawSectionHeading(
    doc,
    '6',
    'Previsão de Entrega',
    'Cronograma alvo e condições necessárias para conclusão segura do projeto.',
    afterRoadmapY + 9
  );

  // Delivery target highlight box
  doc.setFillColor(...NAVY_TINT);
  doc.setDrawColor(...NAVY);
  doc.setLineWidth(0.45);
  doc.roundedRect(14, curY, contentWidth, 50, 2.5, 2.5, 'FD');
  doc.setFillColor(...CRIMSON);
  doc.rect(14, curY, 2.6, 50, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(...NAVY_DEEP);
  doc.text('Meta de Conclusão: Antes do Natal de 2026', 21, curY + 9);

  let delY = curY + 15.5;
  delY = drawParagraph(
    doc,
    'Com a estrutura principal do Agro Real Gestão já desenvolvida e a arquitetura da fila de aprovação pronta, a meta definida para conclusão e entrega do sistema é antes do Natal de 2026.',
    21,
    delY,
    contentWidth - 11,
    9.2,
    INK_DARK,
    1.4
  );

  drawParagraph(
    doc,
    'Condição de cumprimento do prazo: esta previsão está diretamente vinculada à conclusão e validação da integração entre WhatsApp e Inteligência Artificial (dependendo da disponibilização e configuração das chaves de API e do provedor de WhatsApp), à conferência dos dados migrados junto à Agro Real e à aprovação nos testes finais de segurança e funcionamento geral.',
    21,
    delY + 2.5,
    contentWidth - 11,
    9,
    INK_DARK,
    1.4
  );

  // Clean closing summary & sign-off card
  const closeY = curY + 58;
  doc.setFillColor(...SURFACE_SUBTLE);
  doc.setDrawColor(...BORDER_GRAY);
  doc.setLineWidth(0.3);
  doc.roundedRect(14, closeY, contentWidth, 30, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(...NAVY_DEEP);
  doc.text('Próximo Alinhamento Recomendado com a Agro Real', 18, closeY + 8);

  drawParagraph(
    doc,
    '1) Definir e disponibilizar as credenciais do provedor WhatsApp e das APIs de IA/transcrição; 2) Agendar a conferência conjunta dos cadastros migrados (preços, estoques iniciais e clientes); 3) Validar os testes finais com os perfis de vendedor, estoquista, faturamento e administrador.',
    18,
    closeY + 14.2,
    contentWidth - 8,
    8.5,
    INK_MUTED,
    1.38
  );

  // Add running footers across all pages
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    drawRunningFooter(doc, i, totalPages);
  }

  const pdfArrayBuffer = doc.output('arraybuffer');
  fs.writeFileSync(OUTPUT_PUBLIC_PATH, Buffer.from(pdfArrayBuffer));
  console.log(`PDF gerado com sucesso em: ${OUTPUT_PUBLIC_PATH}`);
}

generateReport();
