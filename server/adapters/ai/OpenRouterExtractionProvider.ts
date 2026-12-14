import { z } from 'zod';
import {
  CatalogProductRef,
  ExtractedStockPayload,
} from '../../types/whatsappAudio';

export const extractedStockPayloadSchema = z.object({
  operation: z.enum([
    'ENTRADA',
    'SAIDA',
    'VENDA',
    'DEVOLUCAO',
    'TRANSFERENCIA',
    'AJUSTE',
    'NECESSIDADE_COMPRA',
    'INDEFINIDA',
  ]),
  productQuery: z.string().trim().max(240).default(''),
  matchedProductId: z.string().trim().max(128).nullable().default(null),
  matchedProductCode: z.string().trim().max(60).nullable().default(null),
  quantity: z.number().finite().positive().nullable().default(null),
  unit: z.string().trim().max(24).nullable().default(null),
  customerQuery: z.string().trim().max(160).nullable().default(null),
  unitPrice: z.number().finite().nonnegative().nullable().default(null),
  notes: z.string().trim().max(800).default(''),
  ambiguities: z.array(z.string().trim().max(240)).max(10).default([]),
  missingInformation: z.array(z.string().trim().max(240)).max(10).default([]),
  confidence: z.number().finite().min(0).max(1).default(0.5),
});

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
  constructor(message: string, statusCode = 502) {
    super(message);
    this.name = 'ExtractionUpstreamError';
    this.statusCode = statusCode;
  }
}

export interface OpenRouterExtractionOptions {
  apiKey: string;
  baseUrl?: string;
  model?: string;
  fetchImpl?: typeof fetch;
}

function stripJsonCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

export class OpenRouterExtractionProvider implements StockExtractionProvider {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: OpenRouterExtractionOptions) {
    this.apiKey = options.apiKey.trim();
    this.baseUrl = (options.baseUrl ?? 'https://openrouter.ai/api/v1').replace(/\/+$/, '');
    this.model = options.model ?? 'google/gemini-2.5-flash';
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  public async extract(input: StockExtractionInput): Promise<StockExtractionResult> {
    if (!this.apiKey) {
      throw new ExtractionUpstreamError(
        'OPENROUTER_API_KEY não configurada no servidor.',
        503
      );
    }

    const catalogLines = input.catalogSummary
      .slice(0, 120)
      .map(
        (p) =>
          `${p.id} | ${p.internalCode} | ${p.name} | unidade:${p.unit} | class:${p.operationalClassification}`
      )
      .join('\n');

    const systemPrompt = [
      'Você extrai intenções de movimentação ou necessidade de estoque a partir de áudio transcrito de vendedores da Agro Real.',
      'REGRAS ESTRITAS:',
      '1. NUNCA invente produto, quantidade, unidade, cliente ou preço. Se algum dado estiver ausente ou incerto, retorne null e descreva o problema em ambiguities e/ou missingInformation.',
      '2. Se houver mais de um produto possível no catálogo, NÃO escolha aleatoriamente: deixe matchedProductId e matchedProductCode como null e explique em ambiguities.',
      '3. Quando um cliente for mencionado, preencha customerQuery com o nome mencionado. Quando houver preço unitário mencionado, preencha unitPrice.',
      '4. Liste dados ausentes ou ambíguos (ex: quantidade, produto, unidade, cliente) em missingInformation para revisão humana.',
      '5. Responda EXCLUSIVAMENTE com JSON válido no formato:',
      '{"operation":"ENTRADA|SAIDA|TRANSFERENCIA|AJUSTE|NECESSIDADE_COMPRA|INDEFINIDA","productQuery":"string","matchedProductId":string|null,"matchedProductCode":string|null,"quantity":number|null,"unit":string|null,"customerQuery":string|null,"unitPrice":number|null,"notes":"string","ambiguities":["string"],"missingInformation":["string"],"confidence":number}',
    ].join('\n');

    const userPrompt = [
      `Catálogo resumido ativo:\n${catalogLines || '(vazio)'}`,
      `\nTranscrição do vendedor:\n"""${input.transcription}"""`,
    ].join('\n');

    const response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: this.model,
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
      signal: AbortSignal.timeout(25000),
    });

    if (!response.ok) {
      throw new ExtractionUpstreamError(
        `Falha ao consultar OpenRouter (HTTP ${response.status}).`,
        502
      );
    }

    const body = (await response.json()) as {
      choices?: Array<{ message?: { content?: unknown } }>;
    };
    const rawContent = body?.choices?.[0]?.message?.content;
    if (typeof rawContent !== 'string' || !rawContent.trim()) {
      throw new ExtractionUpstreamError(
        'Modelo de extração não retornou conteúdo JSON.',
        502
      );
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(stripJsonCodeFence(rawContent));
    } catch {
      throw new ExtractionUpstreamError(
        'Resposta do modelo não está em JSON válido.',
        422
      );
    }

    const validated = extractedStockPayloadSchema.safeParse(parsedJson);
    if (!validated.success) {
      throw new ExtractionUpstreamError(
        'JSON retornado pelo modelo não atende ao schema esperado.',
        422
      );
    }

    return {
      payload: validated.data,
      model: this.model,
    };
  }
}
