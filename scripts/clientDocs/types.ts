/**
 * Blocos de conteúdo compartilhados entre os renderizadores PDF e DOCX.
 * A mesma fonte de conteúdo gera o manual completo nos dois formatos.
 */

export type DocBlock =
  | { type: 'h1'; text: string }
  | { type: 'h2'; text: string }
  | { type: 'h3'; text: string }
  | { type: 'p'; text: string }
  | { type: 'bullet'; text: string }
  | { type: 'numbered'; text: string }
  | { type: 'note'; title?: string; text: string }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'check'; text: string }
  | { type: 'flow'; steps: string[] };

export interface DocMeta {
  title: string;
  subtitle: string;
  version: string;
  issuedAt: string;
  fileNameBase: string;
  /** Exibe sumário com os capítulos (h1) e páginas */
  includeToc?: boolean;
}

export interface DocDefinition {
  meta: DocMeta;
  blocks: DocBlock[];
}
