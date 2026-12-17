import { z } from 'zod';
import {
  CatalogProductRef,
  ExtractedStockPayload,
  StockRequestOperation,
} from '../../types/whatsappAudio';

const STOCK_REQUEST_OPERATIONS = [
  'ENTRADA',
  'SAIDA',
  'VENDA',
  'DEVOLUCAO',
  'TRANSFERENCIA',
  'AJUSTE',
  'NECESSIDADE_COMPRA',
  'INDEFINIDA',
] as const;

const PROPOSAL_INTENTS = [
  'PEDIDO',
  'MOVIMENTACAO_ESTOQUE',
  'CONSULTA',
  'INDEFINIDA',
] as const;

export const extractedItemRefSchema = z.object({
  productQuery: z.string().trim().max(240).default(''),
  matchedProductId: z.string().trim().max(128).nullable().default(null),
  matchedProductCode: z.string().trim().max(60).nullable().default(null),
  quantity: z.number().finite().positive().nullable().default(null),
  unit: z.string().trim().max(24).nullable().default(null),
  notes: z.string().trim().max(400).nullable().default(null),
});

export const extractedStockPayloadSchema = z.object({
  operation: z.enum(STOCK_REQUEST_OPERATIONS),
  intent: z.enum(PROPOSAL_INTENTS).default('MOVIMENTACAO_ESTOQUE'),
  productQuery: z.string().trim().max(240).default(''),
  matchedProductId: z.string().trim().max(128).nullable().default(null),
  matchedProductCode: z.string().trim().max(60).nullable().default(null),
  quantity: z.number().finite().positive().nullable().default(null),
  unit: z.string().trim().max(24).nullable().default(null),
  customerQuery: z.string().trim().max(160).nullable().default(null),
  unitPrice: z.number().finite().nonnegative().nullable().default(null),
  items: z.array(extractedItemRefSchema).max(20).default([]),
  notes: z.string().trim().max(800).default(''),
  ambiguities: z.array(z.string().trim().max(240)).max(10).default([]),
  missingInformation: z.array(z.string().trim().max(240)).max(10).default([]),
  confidence: z.number().finite().min(0).max(1).default(0.5),
}).strict();

const nullableString = { anyOf: [{ type: 'string' }, { type: 'null' }] };
const nullableNumber = { anyOf: [{ type: 'number' }, { type: 'null' }] };

const extractionJsonSchema = {
  type: 'object',
  properties: {
    operation: { type: 'string', enum: STOCK_REQUEST_OPERATIONS },
    intent: { type: 'string', enum: PROPOSAL_INTENTS },
    productQuery: { type: 'string' },
    matchedProductId: nullableString,
    matchedProductCode: nullableString,
    quantity: nullableNumber,
    unit: nullableString,
    customerQuery: nullableString,
    unitPrice: nullableNumber,
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          productQuery: { type: 'string' },
          matchedProductId: nullableString,
          matchedProductCode: nullableString,
          quantity: nullableNumber,
          unit: nullableString,
          notes: nullableString,
        },
        required: [
          'productQuery',
          'matchedProductId',
          'matchedProductCode',
          'quantity',
          'unit',
          'notes',
        ],
        additionalProperties: false,
      },
    },
    notes: { type: 'string' },
    ambiguities: { type: 'array', items: { type: 'string' } },
    missingInformation: { type: 'array', items: { type: 'string' } },
    confidence: { type: 'number' },
  },
  required: [
    'operation',
    'intent',
    'productQuery',
    'matchedProductId',
    'matchedProductCode',
    'quantity',
    'unit',
    'customerQuery',
    'unitPrice',
    'items',
    'notes',
    'ambiguities',
    'missingInformation',
    'confidence',
  ],
  additionalProperties: false,
};

export interface StockExtractionInput {
  transcription: string;
  catalogSummary: CatalogProductRef[];
}

export interface StockExtractionResult {
  payload: ExtractedStockPayload;
  model: string;
}

export interface StockExtractionProvider {
  extract(input: StockExtractionInput): Promise<StockExtractionResult>;
}

export class ExtractionUpstreamError extends Error {
  public readonly statusCode: number;
  /** Status HTTP original do provedor (quando houve resposta), para decisões de fallback. */
  public readonly upstreamStatus?: number;
  constructor(message: string, statusCode = 502, upstreamStatus?: number) {
    super(message);
    this.name = 'ExtractionUpstreamError';
    this.statusCode = statusCode;
    this.upstreamStatus = upstreamStatus;
  }
}

export interface GroqExtractionOptions {
  apiKey: string;
  baseUrl?: string;
  model?: string;
  timeoutMs?: number;
  maxRetries?: number;
  fetchImpl?: typeof fetch;
  /** Injetável em testes; padrão usa setTimeout real. */
  sleepImpl?: (ms: number) => Promise<void>;
}

export const GROQ_CHAT_COMPLETIONS_URL = 'https://api.groq.com/openai/v1/chat/completions';
export const DEFAULT_GROQ_INTERPRETATION_MODEL = 'openai/gpt-oss-20b';

/** Backoff máximo entre tentativas (ms) para não segurar o webhook indefinidamente. */
const MAX_BACKOFF_MS = 8000;
/** Teto para o cabeçalho Retry-After (ms). */
const MAX_RETRY_AFTER_MS = 15000;

function parseRetryAfterMs(response: Response): number | null {
  const raw = response.headers.get('retry-after');
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) {
    return Math.min(Number(trimmed) * 1000, MAX_RETRY_AFTER_MS);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, Math.min(dateMs - Date.now(), MAX_RETRY_AFTER_MS));
  }
  return null;
}

function extractJsonObject(raw: string): string | null {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  if (candidate.startsWith('{') && candidate.endsWith('}')) return candidate;
  if (candidate.startsWith('[')) return null;

  let objectDepth = 0;
  let arrayDepth = 0;
  let inString = false;
  let escaped = false;
  let objectStart = -1;
  const objects: string[] = [];

  for (let index = 0; index < candidate.length; index += 1) {
    const character = candidate[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') inString = false;
      continue;
    }

    if (character === '"') {
      inString = true;
    } else if (character === '[' && objectDepth === 0) {
      arrayDepth += 1;
    } else if (character === ']' && objectDepth === 0) {
      arrayDepth = Math.max(0, arrayDepth - 1);
    } else if (character === '{') {
      if (objectDepth === 0 && arrayDepth === 0) objectStart = index;
      objectDepth += 1;
    } else if (character === '}') {
      objectDepth -= 1;
      if (objectDepth < 0) return null;
      if (objectDepth === 0 && objectStart >= 0) {
        objects.push(candidate.slice(objectStart, index + 1));
        objectStart = -1;
      }
    }
  }

  return objects.length === 1 && objectDepth === 0 ? objects[0] : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeOperation(value: unknown): StockRequestOperation | null {
  if (typeof value !== 'string') return null;
  const normalized = value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  return STOCK_REQUEST_OPERATIONS.includes(normalized as StockRequestOperation)
    ? (normalized as StockRequestOperation)
    : null;
}

function parseModelNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;

  const trimmed = value.trim();
  if (/^[+-]?\d+$/.test(trimmed)) {
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (/^[+-]?\d+[.,]\d{1,2}$/.test(trimmed)) {
    const parsed = Number(trimmed.replace(',', '.'));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function normalizeExtractedPayload(value: unknown): unknown {
  if (!isRecord(value)) return value;

  const normalized: Record<string, unknown> = { ...value };
  const ambiguities = Array.isArray(value.ambiguities) ? [...value.ambiguities] : [];
  const missingInformation = Array.isArray(value.missingInformation)
    ? [...value.missingInformation]
    : [];
  const addAmbiguity = (message: string) => {
    if (ambiguities.every((item) => item !== message)) ambiguities.push(message);
  };
  const addMissingInformation = (message: string) => {
    if (missingInformation.every((item) => item !== message)) {
      missingInformation.push(message);
    }
  };

  const operation = normalizeOperation(value.operation);
  normalized.operation = operation ?? 'INDEFINIDA';
  if (!operation) {
    addAmbiguity('Tipo de movimentação não identificado; confirme a operação.');
  }

  const rawIntent = typeof value.intent === 'string' ? value.intent.trim().toUpperCase() : '';
  const intent = (PROPOSAL_INTENTS as readonly string[]).includes(rawIntent)
    ? (rawIntent as (typeof PROPOSAL_INTENTS)[number])
    : 'MOVIMENTACAO_ESTOQUE';
  normalized.intent = intent;

  const rawItems = Array.isArray(value.items) ? value.items : [];
  const normalizedItems: Array<Record<string, unknown>> = [];
  for (const rawItem of rawItems.slice(0, 20)) {
    if (!isRecord(rawItem)) continue;
    const itemQuantity = parseModelNumber(rawItem.quantity);
    normalizedItems.push({
      productQuery:
        typeof rawItem.productQuery === 'string' ? rawItem.productQuery.trim() : '',
      matchedProductId:
        typeof rawItem.matchedProductId === 'string' ? rawItem.matchedProductId.trim() : null,
      matchedProductCode:
        typeof rawItem.matchedProductCode === 'string'
          ? rawItem.matchedProductCode.trim()
          : null,
      quantity: itemQuantity !== null && itemQuantity > 0 ? itemQuantity : null,
      unit: typeof rawItem.unit === 'string' ? rawItem.unit.trim() : null,
      notes: typeof rawItem.notes === 'string' ? rawItem.notes.trim() : null,
    });
  }
  normalized.items = normalizedItems;
  if (intent === 'PEDIDO' && normalizedItems.length === 0) {
    addMissingInformation('Nenhum item de pedido identificado; confirme os produtos.');
  }

  if (typeof value.productQuery !== 'string' && value.productQuery !== undefined) {
    normalized.productQuery = '';
    addAmbiguity('Produto não identificado; confirme o produto.');
  }

  for (const field of ['matchedProductId', 'matchedProductCode', 'unit', 'customerQuery'] as const) {
    const fieldValue = value[field];
    if (fieldValue !== undefined && fieldValue !== null && typeof fieldValue !== 'string') {
      normalized[field] = null;
      addAmbiguity(
        field === 'unit'
          ? 'Unidade não identificada; confirme a unidade.'
          : field === 'customerQuery'
            ? 'Cliente não identificado; confirme o cliente.'
            : 'Produto não identificado; confirme o produto.'
      );
    }
  }

  const quantity = parseModelNumber(value.quantity);
  if (value.quantity !== undefined && value.quantity !== null) {
    normalized.quantity = quantity !== null && quantity > 0 ? quantity : null;
    if (normalized.quantity === null) {
      addMissingInformation('Confirme a quantidade solicitada.');
      addAmbiguity('Quantidade não identificada com segurança.');
    }
  } else {
    normalized.quantity = null;
  }

  const unitPrice = parseModelNumber(value.unitPrice);
  if (value.unitPrice !== undefined && value.unitPrice !== null) {
    normalized.unitPrice = unitPrice !== null && unitPrice >= 0 ? unitPrice : null;
    if (normalized.unitPrice === null) {
      addAmbiguity('Preço unitário não identificado com segurança.');
    }
  } else {
    normalized.unitPrice = null;
  }

  if (typeof value.notes !== 'string' && value.notes !== undefined) {
    normalized.notes = '';
    addAmbiguity('Observações não puderam ser interpretadas; confirme os dados.');
  }

  if (Array.isArray(value.ambiguities)) normalized.ambiguities = ambiguities;
  if (Array.isArray(value.missingInformation)) {
    normalized.missingInformation = missingInformation;
  }
  if (value.ambiguities === undefined) normalized.ambiguities = ambiguities;
  if (value.missingInformation === undefined) {
    normalized.missingInformation = missingInformation;
  }

  const confidence = parseModelNumber(value.confidence);
  normalized.confidence =
    confidence !== null && confidence >= 0 && confidence <= 1 ? confidence : 0.5;

  return normalized;
}

const PROMPT_STOPWORDS = new Set([
  'de', 'da', 'do', 'das', 'dos', 'para', 'por', 'com', 'sem', 'uma', 'uns', 'umas',
  'que', 'se', 'ao', 'aos', 'em', 'no', 'na', 'nos', 'nas', 'cliente', 'vendedor',
  'pedido', 'saiu', 'sairam', 'entrada', 'saida', 'recebi', 'vendi', 'devolveu',
  'unidade', 'unidades', 'reais', 'cada', 'estoque', 'produto', 'favor',
]);

function normalizeForMatch(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/**
 * Seleciona apenas os produtos potencialmente relevantes para a mensagem,
 * reduzindo drasticamente o consumo de tokens por chamada (limite TPM do Groq).
 * Sem correspondência, envia os primeiros itens para ainda permitir a detecção
 * de ambiguidade pelo modelo.
 */
export function selectRelevantCatalog(
  catalog: CatalogProductRef[],
  messageText: string,
  maxItems = 40
): CatalogProductRef[] {
  const tokens = Array.from(
    new Set(
      normalizeForMatch(messageText)
        .split(/[^a-z0-9]+/)
        .filter((token) => token.length >= 3 && !PROMPT_STOPWORDS.has(token))
    )
  );

  if (tokens.length === 0) return catalog.slice(0, maxItems);

  const scored = catalog
    .map((product) => {
      const haystack = normalizeForMatch(
        `${product.internalCode} ${product.sku} ${product.name} ${product.brand} ${product.category}`
      );
      let hits = 0;
      for (const token of tokens) {
        if (haystack.includes(token)) hits += 1;
      }
      return { product, hits };
    })
    .filter((entry) => entry.hits > 0)
    .sort((a, b) => b.hits - a.hits || a.product.name.localeCompare(b.product.name));

  if (scored.length === 0) return catalog.slice(0, maxItems);
  return scored.slice(0, maxItems).map((entry) => entry.product);
}

function describeSchemaIssues(error: z.ZodError): string {
  const knownFields = new Set([
    'operation',
    'intent',
    'items',
    'productQuery',
    'matchedProductId',
    'matchedProductCode',
    'quantity',
    'unit',
    'customerQuery',
    'unitPrice',
    'notes',
    'ambiguities',
    'missingInformation',
    'confidence',
  ]);
  const summaries = error.issues.map((issue) => {
    const firstPathSegment = issue.path[0];
    const field =
      typeof firstPathSegment === 'string' && knownFields.has(firstPathSegment)
        ? firstPathSegment
        : 'payload';
    return `${field}:${issue.code}`;
  });
  return Array.from(new Set(summaries)).slice(0, 6).join(', ');
}

export class GroqExtractionProvider implements StockExtractionProvider {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly fetchImpl: typeof fetch;
  private readonly sleepImpl: (ms: number) => Promise<void>;

  constructor(options: GroqExtractionOptions) {
    this.apiKey = options.apiKey.trim();
    this.baseUrl = (options.baseUrl ?? 'https://api.groq.com/openai/v1').replace(/\/+$/, '');
    this.model = options.model ?? DEFAULT_GROQ_INTERPRETATION_MODEL;
    this.timeoutMs = options.timeoutMs ?? 25000;
    this.maxRetries = options.maxRetries ?? 2;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleepImpl =
      options.sleepImpl ??
      ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  private async requestWithRetries(
    url: string,
    init: Omit<RequestInit, 'signal'>
  ): Promise<Response> {
    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      let response: Response;
      try {
        response = await this.fetchImpl(url, {
          ...init,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (error) {
        if (attempt >= this.maxRetries) {
          const errorName =
            typeof error === 'object' && error !== null && 'name' in error
              ? String(error.name)
              : '';
          if (errorName === 'TimeoutError' || errorName === 'AbortError') {
            throw new ExtractionUpstreamError(
              `Consulta ao Groq excedeu o tempo limite (${this.timeoutMs} ms).`,
              504
            );
          }
          throw new ExtractionUpstreamError('Falha de comunicação com Groq.', 502);
        }
        await this.sleepImpl(Math.min(250 * 2 ** attempt, MAX_BACKOFF_MS));
        continue;
      }

      const retryableStatus = [408, 425, 429, 500, 502, 503, 504].includes(
        response.status
      );
      if (!retryableStatus || attempt >= this.maxRetries) return response;

      // Respeita Retry-After (429/503) quando o provedor informa; senão, backoff exponencial.
      const retryAfterMs = parseRetryAfterMs(response);
      await this.sleepImpl(
        retryAfterMs ?? Math.min(250 * 2 ** attempt, MAX_BACKOFF_MS)
      );
    }

    throw new ExtractionUpstreamError('Falha de comunicação com Groq.', 502);
  }

  public async extract(input: StockExtractionInput): Promise<StockExtractionResult> {
    if (!this.apiKey) {
      throw new ExtractionUpstreamError('GROQ_API_KEY não configurada no servidor.', 503);
    }

    // Somente produtos relevantes para a mensagem (economia de tokens/TMP).
    const catalogLines = selectRelevantCatalog(
      input.catalogSummary,
      input.transcription
    )
      .map(
        (p) =>
          `${p.id}|${p.internalCode}|${p.name}|un:${p.unit}|cls:${p.operationalClassification}`
      )
      .join('\n');

    const systemPrompt = [
      'Você extrai intenções de pedido, movimentação de estoque ou consulta a partir de áudio transcrito de vendedores da Agro Real.',
      'REGRAS ESTRITAS:',
      '1. NUNCA invente produto, quantidade, unidade, cliente ou preço. Se algum dado estiver ausente ou incerto, use null ou string vazia conforme o campo e descreva o problema em ambiguities e/ou missingInformation.',
      '2. Se houver mais de um produto possível no catálogo, NÃO escolha aleatoriamente: deixe matchedProductId e matchedProductCode como null e explique em ambiguities.',
      '3. Quando um cliente for mencionado, preencha customerQuery com o nome mencionado. Quando houver preço unitário mencionado, preencha unitPrice.',
      '4. Liste dados ausentes ou ambíguos (ex: quantidade, produto, unidade, cliente) em missingInformation para revisão humana.',
      '5. operation deve ser exatamente um destes valores: ENTRADA, SAIDA, VENDA, DEVOLUCAO, TRANSFERENCIA, AJUSTE, NECESSIDADE_COMPRA ou INDEFINIDA. Use INDEFINIDA e peça confirmação se não puder classificar com segurança.',
      '6. intent distingue a natureza da mensagem: PEDIDO = o vendedor registra um pedido de venda/mercadoria (NÃO significa que a mercadoria já saiu do estoque); MOVIMENTACAO_ESTOQUE = entrada, saída, devolução, transferência ou ajuste físico; CONSULTA = pergunta sobre produto, preço ou saldo; INDEFINIDA = não foi possível compreender.',
      '7. Sempre que a mensagem citar MAIS DE UM produto (pedido ou movimentação), preencha items com TODOS os itens (productQuery, matchedProductId, matchedProductCode, quantity, unit, notes). Códigos numéricos citados devem ser procurados em internalCode/SKU do catálogo. Se só houver um item, use o mesmo dado em items e nos campos únicos.',
      '8. quantity deve ser um número positivo ou null. Não converta texto incerto em quantidade.',
      '9. Retorne todos os campos do schema, sem campos extras, texto adicional ou Markdown. Campos sem valor devem usar null, string vazia ou array vazio conforme o tipo.',
    ].join('\n');

    const userPrompt = [
      `Catálogo resumido ativo:\n${catalogLines || '(vazio)'}`,
      `\nTranscrição do vendedor:\n"""${input.transcription}"""`,
    ].join('\n');

    // Tentativas em ordem decrescente de exigência do provedor:
    //  1. structured output estrito (melhor precisão quando suportado);
    //  2. JSON mode (json_object);
    //  3. texto puro — o prompt já exige JSON e o parser extrai o objeto.
    // Só avança quando o problema é de formato/capacidade do modelo;
    // autenticação, limite, indisponibilidade e rede são propagados.
    const modes: Array<'structured' | 'json_object' | 'plain'> = [
      'structured',
      'json_object',
      'plain',
    ];

    let lastError: unknown = null;
    for (const mode of modes) {
      try {
        const payload = await this.requestExtraction({
          systemPrompt,
          userPrompt,
          mode,
        });
        return { payload, model: this.model };
      } catch (error) {
        lastError = error;
        const isExtractionError = error instanceof ExtractionUpstreamError;
        const status = isExtractionError ? error.statusCode : 0;
        const upstreamStatus = isExtractionError ? error.upstreamStatus : undefined;
        // HTTP 400 do provedor normalmente indica parâmetro/formato não suportado
        // pelo modelo (ex.: response_format json_schema); vale tentar um formato
        // mais simples. Autenticação, limite, indisponibilidade e modelo
        // inexistente (404) não devem ser mascarados.
        const canFallback =
          status === 422 ||
          (status === 502 && (upstreamStatus === 200 || upstreamStatus === 400));
        if (!canFallback) {
          throw error;
        }
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new ExtractionUpstreamError('Falha ao interpretar a mensagem.', 502);
  }

  private async requestExtraction(params: {
    systemPrompt: string;
    userPrompt: string;
    mode: 'structured' | 'json_object' | 'plain';
  }): Promise<ExtractedStockPayload> {
    const requestBody: Record<string, unknown> = {
      model: this.model,
      temperature: 0,
      messages: [
        { role: 'system', content: params.systemPrompt },
        { role: 'user', content: params.userPrompt },
      ],
    };

    if (params.mode === 'structured') {
      requestBody.response_format = {
        type: 'json_schema',
        json_schema: {
          name: 'stock_request_extraction',
          strict: true,
          schema: extractionJsonSchema,
        },
      };
    } else if (params.mode === 'json_object') {
      // Modo compatível: o prompt já exige JSON e o parser extrai o objeto da resposta.
      requestBody.response_format = { type: 'json_object' };
    }

    const response = await this.requestWithRetries(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody),
    });

    if (!response.ok) {
      // Nunca propaga o corpo do provedor (pode conter dados sensíveis).
      throw new ExtractionUpstreamError(
        `Falha ao consultar Groq (HTTP ${response.status}).`,
        response.status === 429 ? 429 : 502,
        response.status
      );
    }

    let body: {
      choices?: Array<{ message?: { content?: unknown; refusal?: unknown } }>;
    };
    try {
      body = (await response.json()) as typeof body;
    } catch {
      throw new ExtractionUpstreamError(
        `Groq retornou uma resposta inválida (HTTP ${response.status}, tipo ${response.headers.get('content-type') ?? 'desconhecido'}).`,
        502,
        response.status
      );
    }

    const message = body?.choices?.[0]?.message;
    if (message?.refusal) {
      throw new ExtractionUpstreamError(
        'Modelo de extração não processou a solicitação.',
        422,
        200
      );
    }
    const rawContent = message?.content;
    if (typeof rawContent !== 'string' || !rawContent.trim()) {
      throw new ExtractionUpstreamError(
        'Modelo de extração não retornou conteúdo JSON.',
        502,
        200
      );
    }

    let parsedJson: unknown;
    try {
      const jsonObject = extractJsonObject(rawContent);
      if (!jsonObject) throw new Error('No unique JSON object found.');
      parsedJson = JSON.parse(jsonObject);
    } catch {
      throw new ExtractionUpstreamError(
        'Resposta do modelo não está em JSON válido.',
        422,
        200
      );
    }

    const validated = extractedStockPayloadSchema.safeParse(
      normalizeExtractedPayload(parsedJson)
    );
    if (!validated.success) {
      throw new ExtractionUpstreamError(
        `Resposta do modelo incompatível com o schema (${describeSchemaIssues(validated.error)}).`,
        422,
        200
      );
    }

    return validated.data;
  }
}
