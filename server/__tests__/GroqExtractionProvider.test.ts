import { describe, expect, it, vi } from 'vitest';
import {
  GroqExtractionProvider,
  selectRelevantCatalog,
} from '../adapters/ai/GroqExtractionProvider';
import { validateExtractedStockRequest } from '../services/stockRequestValidator';
import { OperationalClassification } from '../../src/domain/types';
import { CatalogProductRef } from '../types/whatsappAudio';

const BASE_PAYLOAD = {
  operation: 'SAIDA',
  productQuery: 'milho',
  matchedProductId: 'prod_milho',
  matchedProductCode: 'AGRO-MILHO-60',
  quantity: 5,
  unit: 'saco',
  customerQuery: null,
  unitPrice: null,
  notes: '',
  ambiguities: [],
  missingInformation: [],
  confidence: 0.95,
};

const CATALOG: CatalogProductRef[] = [
  {
    id: 'prod_milho',
    internalCode: 'AGRO-MILHO-60',
    sku: 'AGRO-MILHO-60',
    name: 'MILHO EM GRÃO SACO 60KG',
    category: 'Grãos',
    brand: 'Agro Real',
    unit: 'saco',
    operationalClassification: OperationalClassification.ESTOQUE_PROPRIO,
    availableStock: 10,
    physicalStock: 10,
    active: true,
  },
];

function createProvider(content: unknown, status = 200) {
  const fetchMock = vi.fn(async (..._args: Parameters<typeof fetch>) =>
    new Response(
      status === 200
        ? JSON.stringify({ choices: [{ message: { content } }] })
        : JSON.stringify({ error: 'private upstream response body' }),
      { status, headers: { 'content-type': 'application/json' } }
    )
  );
  const provider = new GroqExtractionProvider({
    apiKey: 'groq-test-key',
    model: 'openai/gpt-oss-20b',
    fetchImpl: fetchMock as typeof fetch,
  });
  return { provider, fetchMock };
}

async function extract(content: unknown) {
  const { provider } = createProvider(content);
  return provider.extract({ transcription: 'Saída de cinco sacos de milho.', catalogSummary: CATALOG });
}

describe('selectRelevantCatalog (economia de tokens)', () => {
  const makeProduct = (
    id: string,
    name: string,
    category = 'Peças'
  ): CatalogProductRef => ({
    id,
    internalCode: id.toUpperCase(),
    sku: id.toUpperCase(),
    name,
    category,
    brand: 'DeLaval',
    unit: 'UN',
    operationalClassification: OperationalClassification.ESTOQUE_PROPRIO,
    availableStock: 1,
    physicalStock: 1,
    active: true,
  });

  const catalog = [
    makeProduct('p1', 'BICO INJETOR ORDENHA VERDE'),
    makeProduct('p2', 'BICO INJETOR ORDENHA AZUL'),
    makeProduct('p3', 'MANGUEIRA DE ORDENHA'),
    makeProduct('p4', 'TANQUE RESFRIADOR 2000L', 'Equipamentos'),
  ];

  it('envia apenas produtos relevantes para a mensagem', () => {
    const selected = selectRelevantCatalog(catalog, 'Saíram 2 mangueiras de ordenha');
    expect(selected.map((p) => p.id)).toContain('p3');
    expect(selected.map((p) => p.id)).not.toContain('p4');
  });

  it('mantém candidatos ambíguos quando a mensagem cita vários produtos parecidos', () => {
    const selected = selectRelevantCatalog(catalog, 'Preciso de bico injetor');
    expect(selected.map((p) => p.id)).toEqual(expect.arrayContaining(['p1', 'p2']));
  });

  it('respeita o limite máximo de itens enviados', () => {
    const bigCatalog = Array.from({ length: 100 }, (_v, i) =>
      makeProduct(`p${i}`, `PRODUTO DE OLHAL ${i}`)
    );
    expect(selectRelevantCatalog(bigCatalog, 'produto de olhal', 40)).toHaveLength(40);
  });

  it('sem correspondência, envia os primeiros itens para detecção de ambiguidade', () => {
    const selected = selectRelevantCatalog(catalog, 'mensagem sem nomes de produto', 2);
    expect(selected).toHaveLength(2);
    expect(selected[0].id).toBe('p1');
  });
});

describe('GroqExtractionProvider', () => {
  it('valida JSON e solicita structured output estrito com o enum completo', async () => {
    const { provider, fetchMock } = createProvider(JSON.stringify(BASE_PAYLOAD));
    const result = await provider.extract({
      transcription: 'Saída de cinco sacos de milho.',
      catalogSummary: CATALOG,
    });

    expect(result.payload).toMatchObject(BASE_PAYLOAD);
    const request = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(request.response_format.type).toBe('json_schema');
    expect(request.response_format.json_schema.strict).toBe(true);
    expect(request.response_format.json_schema.schema.properties.operation.enum).toContain('VENDA');
    expect(request.response_format.json_schema.schema.properties.operation.enum).toContain(
      'DEVOLUCAO'
    );
    expect(request.response_format.json_schema.schema.required).toHaveLength(14);
    expect(request.response_format.json_schema.schema.properties.intent.enum).toEqual(
      expect.arrayContaining(['PEDIDO', 'MOVIMENTACAO_ESTOQUE', 'CONSULTA', 'INDEFINIDA'])
    );
    expect(request.response_format.json_schema.schema.properties.items.type).toBe('array');
  });

  it('extrai um objeto único de Markdown e texto adicional', async () => {
    const content = `Resultado:\n\`\`\`json\n${JSON.stringify({
      ...BASE_PAYLOAD,
      operation: 'VENDA',
    })}\n\`\`\`\nFim.`;
    const result = await extract(content);

    expect(result.payload.operation).toBe('VENDA');
    expect(result.payload.quantity).toBe(5);
  });

  it('normaliza diferenças recuperáveis sem inventar operação, produto ou quantidade', async () => {
    const result = await extract(
      JSON.stringify({
        operation: 'saída',
        productQuery: 23,
        quantity: 'não sei',
      })
    );

    expect(result.payload.operation).toBe('SAIDA');
    expect(result.payload.productQuery).toBe('');
    expect(result.payload.matchedProductId).toBeNull();
    expect(result.payload.quantity).toBeNull();
    expect(result.payload.missingInformation).toContain('Confirme a quantidade solicitada.');

    const validated = validateExtractedStockRequest(result.payload, CATALOG);
    expect(validated.validationStatus).toBe('NEEDS_DISAMBIGUATION');
    expect(validated.matchedProduct).toBeNull();
    expect(validated.quantity).toBeNull();
  });

  it('converte operação desconhecida em INDEFINIDA para revisão, sem autorizar movimentação', async () => {
    const result = await extract(
      JSON.stringify({
        ...BASE_PAYLOAD,
        operation: 'OPERACAO_DESCONHECIDA',
      })
    );
    const validated = validateExtractedStockRequest(result.payload, CATALOG);

    expect(result.payload.operation).toBe('INDEFINIDA');
    expect(validated.validationStatus).toBe('NEEDS_DISAMBIGUATION');
    expect(validated.ambiguities).toContain(
      'Tipo de movimentação não identificado; confirme a operação.'
    );
  });

  it('mantém produto não identificado em revisão sem selecionar um candidato', async () => {
    const result = await extract(
      JSON.stringify({
        ...BASE_PAYLOAD,
        productQuery: 'produto inexistente',
        matchedProductId: null,
        matchedProductCode: null,
      })
    );
    const validated = validateExtractedStockRequest(result.payload, CATALOG);

    expect(validated.validationStatus).toBe('NEEDS_DISAMBIGUATION');
    expect(validated.matchedProduct).toBeNull();
    expect(validated.candidateProducts).toHaveLength(0);
  });

  it('mantém candidatos ambíguos para seleção manual', async () => {
    const secondProduct: CatalogProductRef = {
      ...CATALOG[0],
      id: 'prod_milho_outro',
      internalCode: 'AGRO-MILHO-25',
      sku: 'AGRO-MILHO-25',
      name: 'MILHO EM GRÃO SACO 25KG',
    };
    const result = await extract(
      JSON.stringify({
        ...BASE_PAYLOAD,
        productQuery: 'milho',
        matchedProductId: null,
        matchedProductCode: null,
      })
    );
    const validated = validateExtractedStockRequest(result.payload, [...CATALOG, secondProduct]);

    expect(validated.validationStatus).toBe('NEEDS_DISAMBIGUATION');
    expect(validated.matchedProduct).toBeNull();
    expect(validated.candidateProducts).toHaveLength(2);
  });

  it('rejeita tipos irrecuperáveis com diagnóstico de campo sem conteúdo da resposta', async () => {
    const maliciousValue = 'não registrar este conteúdo privado';
    const { provider } = createProvider(
      JSON.stringify({
        ...BASE_PAYLOAD,
        ambiguities: maliciousValue,
      })
    );

    await expect(
      provider.extract({ transcription: 'texto privado', catalogSummary: CATALOG })
    ).rejects.toThrow('ambiguities:invalid_type');
    await expect(
      provider.extract({ transcription: 'texto privado', catalogSummary: CATALOG })
    ).rejects.not.toThrow(maliciousValue);
  });

  it('trata resposta vazia ou sem objeto JSON sem expor o conteúdo recebido', async () => {
    for (const [content, expectedMessage] of [
      ['', 'Modelo de extração não retornou conteúdo JSON.'],
      ['Não consigo interpretar a solicitação.', 'Resposta do modelo não está em JSON válido.'],
    ]) {
      const { provider } = createProvider(content);
      await expect(
        provider.extract({ transcription: 'texto privado', catalogSummary: CATALOG })
      ).rejects.toThrow(expectedMessage);
    }
  });

  it.each([401, 429, 503])('trata erro HTTP %s sem propagar o corpo do provedor', async (status) => {
    const { provider } = createProvider(null, status);
    await expect(
      provider.extract({ transcription: 'texto privado', catalogSummary: CATALOG })
    ).rejects.toThrow(`HTTP ${status}`);
    await expect(
      provider.extract({ transcription: 'texto privado', catalogSummary: CATALOG })
    ).rejects.not.toThrow('private upstream response body');
  });

  it('degrada de structured output para json_object e depois texto puro', async () => {
    const fetchMock = vi.fn(async (..._args: Parameters<typeof fetch>) => {
      if (fetchMock.mock.calls.length <= 2) {
        // Modelo gratuito sem suporte a response_format: HTTP 200 com corpo vazio.
        return new Response('', { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify(BASE_PAYLOAD) } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    });
    const provider = new GroqExtractionProvider({
      apiKey: 'groq-test-key',
      model: 'openai/gpt-oss-20b',
      maxRetries: 0,
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await provider.extract({
      transcription: 'Saída de cinco sacos de milho.',
      catalogSummary: CATALOG,
    });

    expect(result.payload.quantity).toBe(5);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    const firstRequest = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    const secondRequest = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    const thirdRequest = JSON.parse(String(fetchMock.mock.calls[2][1]?.body));
    expect(firstRequest.response_format.type).toBe('json_schema');
    expect(firstRequest.provider).toBeUndefined();
    expect(secondRequest.response_format.type).toBe('json_object');
    expect(secondRequest.provider).toBeUndefined();
    expect(thirdRequest.response_format).toBeUndefined();
    expect(thirdRequest.provider).toBeUndefined();
  });

  it('degrada o formato quando o provedor responde HTTP 400 ao modo estrito', async () => {
    const fetchMock = vi.fn(async (..._args: Parameters<typeof fetch>) => {
      if (fetchMock.mock.calls.length === 1) {
        return new Response(
          JSON.stringify({ error: { message: 'response_format json_schema is not supported' } }),
          { status: 400, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify(BASE_PAYLOAD) } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    });
    const provider = new GroqExtractionProvider({
      apiKey: 'groq-test-key',
      maxRetries: 0,
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await provider.extract({
      transcription: 'Saída de cinco sacos de milho.',
      catalogSummary: CATALOG,
    });

    expect(result.payload.quantity).toBe(5);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const secondRequest = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(secondRequest.response_format.type).toBe('json_object');
  });

  it('não repete a chamada quando o Groq responde erro de autenticação', async () => {
    const fetchMock = vi.fn(
      async (..._args: Parameters<typeof fetch>) =>
        new Response(JSON.stringify({ error: { message: 'invalid api key' } }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        })
    );
    const provider = new GroqExtractionProvider({
      apiKey: 'groq-test-key',
      maxRetries: 0,
      fetchImpl: fetchMock as typeof fetch,
    });

    await expect(
      provider.extract({ transcription: 'texto', catalogSummary: CATALOG })
    ).rejects.toThrow('HTTP 401');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('repete uma tentativa após erro transitório e retorna a resposta estruturada', async () => {
    const fetchMock = vi.fn(async (..._args: Parameters<typeof fetch>) => {
      if (fetchMock.mock.calls.length === 1) {
        return new Response('', { status: 503 });
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify(BASE_PAYLOAD) } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    });
    const provider = new GroqExtractionProvider({
      apiKey: 'groq-test-key',
      maxRetries: 1,
      timeoutMs: 1000,
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await provider.extract({
      transcription: 'Saída de cinco sacos de milho.',
      catalogSummary: CATALOG,
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.payload.operation).toBe('SAIDA');
  });

  it('repete timeout transitório e expõe timeout explícito quando as tentativas se esgotam', async () => {
    const fetchMock = vi.fn(async (..._args: Parameters<typeof fetch>) => {
      if (fetchMock.mock.calls.length === 1) {
        throw new DOMException('request timed out', 'TimeoutError');
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify(BASE_PAYLOAD) } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    });
    const provider = new GroqExtractionProvider({
      apiKey: 'groq-test-key',
      maxRetries: 1,
      timeoutMs: 1234,
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await provider.extract({
      transcription: 'Saída de cinco sacos de milho.',
      catalogSummary: CATALOG,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.payload.quantity).toBe(5);

    const alwaysTimeout = vi.fn(async (..._args: Parameters<typeof fetch>) => {
      throw new DOMException('request timed out', 'TimeoutError');
    });
    const timeoutProvider = new GroqExtractionProvider({
      apiKey: 'groq-test-key',
      maxRetries: 0,
      timeoutMs: 1234,
      fetchImpl: alwaysTimeout as typeof fetch,
    });
    await expect(
      timeoutProvider.extract({ transcription: 'texto privado', catalogSummary: CATALOG })
    ).rejects.toThrow('tempo limite (1234 ms)');
  });

  it('falha com 503 quando GROQ_API_KEY não está configurada, sem chamar a API', async () => {
    const fetchMock = vi.fn();
    const provider = new GroqExtractionProvider({
      apiKey: '',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await expect(
      provider.extract({ transcription: 'texto', catalogSummary: CATALOG })
    ).rejects.toThrow('GROQ_API_KEY');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('respeita Retry-After em HTTP 429 com tentativas limitadas', async () => {
    const sleeps: number[] = [];
    const fetchMock = vi.fn(async (..._args: Parameters<typeof fetch>) => {
      if (fetchMock.mock.calls.length === 1) {
        return new Response('', {
          status: 429,
          headers: { 'retry-after': '2' },
        });
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify(BASE_PAYLOAD) } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    });
    const provider = new GroqExtractionProvider({
      apiKey: 'groq-test-key',
      maxRetries: 1,
      fetchImpl: fetchMock as typeof fetch,
      sleepImpl: async (ms) => {
        sleeps.push(ms);
      },
    });

    const result = await provider.extract({
      transcription: 'Saída de cinco sacos de milho.',
      catalogSummary: CATALOG,
    });

    expect(result.payload.quantity).toBe(5);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sleeps).toEqual([2000]); // Retry-After: 2 segundos
  });

  it('não repete indefinidamente em 429 persistente', async () => {
    const fetchMock = vi.fn(
      async (..._args: Parameters<typeof fetch>) =>
        new Response('', { status: 429, headers: { 'retry-after': '1' } })
    );
    const provider = new GroqExtractionProvider({
      apiKey: 'groq-test-key',
      maxRetries: 2,
      fetchImpl: fetchMock as typeof fetch,
      sleepImpl: async () => undefined,
    });

    await expect(
      provider.extract({ transcription: 'texto', catalogSummary: CATALOG })
    ).rejects.toThrow('HTTP 429');
    expect(fetchMock).toHaveBeenCalledTimes(3); // 1 + 2 tentativas
  });
});
