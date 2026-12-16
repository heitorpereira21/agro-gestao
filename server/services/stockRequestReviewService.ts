import crypto from 'node:crypto';
import { z } from 'zod';
import { BusinessRuleError, computeStockTransition } from '../../src/domain/businessRules';
import {
  OperationalClassification,
  StockMovementType,
  UserRole,
} from '../../src/domain/types';
import { VerifiedAdminUser } from '../auth/firebaseIdTokenMiddleware';
import { SafeLogger } from '../config/logger';
import {
  ReviewFinalizePatch,
  StockRequestRepository,
} from '../repositories/StockRequestRepository';
import {
  ApprovedStockValueSnapshot,
  PendingStockRequest,
  StockRequestOperation,
} from '../types/whatsappAudio';
import {
  LiveFirestoreProduct,
  StockExecutionError,
  StockExecutionGateway,
} from './firestoreRestGateway';

const ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

export const reviewDecisionBodySchema = z.object({
  decision: z.enum(['APROVADA', 'REJEITADA']),
  reviewNotes: z.string().trim().max(500).default(''),
  correction: z
    .object({
      productId: z.string().trim().regex(ID_PATTERN, 'Selecione um produto válido.').optional(),
      operation: z
        .enum([
          'ENTRADA',
          'SAIDA',
          'VENDA',
          'DEVOLUCAO',
          'TRANSFERENCIA',
          'AJUSTE',
          'NECESSIDADE_COMPRA',
          'INDEFINIDA',
        ])
        .optional(),
      quantity: z.coerce.number().int().min(1, 'Quantidade deve ser um inteiro positivo.').optional(),
      adjustmentTargetPhysical: z.coerce.number().int().min(0).optional(),
      warehouseOrigin: z.string().trim().max(60).optional(),
      warehouseDestination: z.string().trim().max(60).optional(),
      referenceDoc: z.string().trim().max(80).optional(),
      /** Cliente do pedido comercial (obrigatório para aprovar PEDIDO). */
      clientId: z.string().trim().regex(ID_PATTERN, 'Selecione um cliente válido.').optional(),
      /** Correção dos itens do pedido (produto resolvido + quantidade). */
      items: z
        .array(
          z.object({
            productId: z.string().trim().regex(ID_PATTERN, 'Produto inválido.'),
            quantity: z.coerce.number().int().min(1, 'Quantidade deve ser um inteiro positivo.'),
          })
        )
        .max(20)
        .optional(),
    })
    .optional(),
});

export type ReviewDecisionBody = z.infer<typeof reviewDecisionBodySchema>;

export class ReviewValidationError extends Error {
  public readonly statusCode: number;
  constructor(message: string, statusCode = 422) {
    super(message);
    this.name = 'ReviewValidationError';
    this.statusCode = statusCode;
  }
}

export interface ReviewDecisionResult {
  request: PendingStockRequest;
  movementId?: string;
  orderId?: string;
  orderNumber?: string;
  auditId: string;
  stockMutated: boolean;
  resultingStock?: {
    physicalStock: number;
    availableStock: number;
    reservedStock: number;
  };
}

/**
 * Mapeia a operação extraída da mensagem do WhatsApp para o tipo de movimento
 * de estoque existente no domínio (src/domain/types.ts).
 *
 * VENDA e DEVOLUCAO são mapeadas para movimentos de estoque próprios (saída
 * autorizada / entrada por recebimento). O fluxo completo de pedido + faturamento
 * de uma venda continua sendo executado no painel de pedidos (NewOrderMobileView /
 * OrdersAndBillingView); a integração WhatsApp apenas propõe a movimentação de
 * estoque, que só é efetivada após aprovação administrativa.
 */
function mapOperationToMovementType(
  operation: Exclude<StockRequestOperation, 'INDEFINIDA' | 'NECESSIDADE_COMPRA'>
): StockMovementType {
  switch (operation) {
    case 'ENTRADA':
      return StockMovementType.ENTRADA_RECEBIMENTO;
    case 'SAIDA':
    case 'VENDA':
      return StockMovementType.SAIDA_AUTORIZADA;
    case 'DEVOLUCAO':
      return StockMovementType.ENTRADA_RECEBIMENTO;
    case 'TRANSFERENCIA':
      return StockMovementType.TRANSFERENCIA_DEPOSITO;
    case 'AJUSTE':
      return StockMovementType.AJUSTE_INVENTARIO;
  }
}

export class StockRequestReviewService {
  private readonly repository: StockRequestRepository;
  private readonly stockGateway: StockExecutionGateway;
  private readonly logger: SafeLogger;
  private readonly allowAdminSelfApproval: boolean;

  constructor(deps: {
    repository: StockRequestRepository;
    stockGateway: StockExecutionGateway;
    logger: SafeLogger;
    allowAdminSelfApproval?: boolean;
  }) {
    this.repository = deps.repository;
    this.stockGateway = deps.stockGateway;
    this.logger = deps.logger;
    this.allowAdminSelfApproval = deps.allowAdminSelfApproval ?? false;
  }

  public async reviewRequest(params: {
    requestId: string;
    adminUser: VerifiedAdminUser;
    input: ReviewDecisionBody;
  }): Promise<ReviewDecisionResult> {
    const { requestId, adminUser, input } = params;

    return this.repository.withRequestReviewLock<ReviewDecisionResult>(requestId, async (current) => {
      const reviewedAtIso = new Date().toISOString();

      if (input.decision === 'REJEITADA') {
        const rejectionReason = input.reviewNotes.trim();
        if (rejectionReason.length < 3) {
          throw new ReviewValidationError(
            'Informe o motivo da rejeição (mínimo de 3 caracteres).',
            400
          );
        }

        const { auditId } = await this.stockGateway.commitDecisionAuditOnly({
          idToken: adminUser.idToken,
          requestId,
          action: 'WHATSAPP_SOLICITACAO_REJEITADA',
          actorUid: adminUser.uid,
          actorName: adminUser.name,
          actorEmail: adminUser.email,
          actorRole: UserRole.ADMINISTRADOR,
          entityType: 'StockRequest',
          entityId: requestId,
          summary: `Solicitação WhatsApp ${requestId} rejeitada sem alteração de estoque.`,
          changeDetails: `Vendedor: ${current.senderName}; Operação extraída: ${current.extractedData.operation}; Motivo: ${rejectionReason}`,
        });

        await this.repository.appendAudit({
          id: `waud_${crypto.randomUUID()}`,
          createdAtIso: reviewedAtIso,
          eventType: 'STOCK_REQUEST_REJECTED',
          requestId,
          messageId: current.messageId,
          actorEmail: adminUser.email,
          summary: `Solicitação ${requestId} rejeitada por ${adminUser.email}. Estoque mantido inalterado.`,
        });

        this.logger.info('whatsapp_stock_request_rejected', {
          requestId,
          actorEmail: adminUser.email,
          auditId,
        });

        const updatedSnapshot: PendingStockRequest = {
          ...current,
          status: 'REJEITADA',
          reviewedByUid: adminUser.uid,
          reviewedByEmail: adminUser.email,
          reviewedByName: adminUser.name,
          reviewedAtIso,
          reviewNotes: rejectionReason,
          linkedAuditId: auditId,
          syncedToFirestore: true,
          updatedAtIso: reviewedAtIso,
        };

        return {
          patch: {
            status: 'REJEITADA',
            reviewedByUid: adminUser.uid,
            reviewedByEmail: adminUser.email,
            reviewedByName: adminUser.name,
            reviewedAtIso,
            reviewNotes: rejectionReason,
            linkedAuditId: auditId,
            syncedToFirestore: true,
          },
          result: {
            request: updatedSnapshot,
            auditId,
            stockMutated: false,
          },
        };
      }

      // ------------------------------------------------------------------
      // APPROVAL PATH: strict server-side re-validation + atomic commit
      // ------------------------------------------------------------------
      // Um administrador nunca deve aprovar uma proposta que ele próprio originou
      // (vendedor com WhatsApp cadastrado que também possui login de administrador),
      // salvo regra de negócio explícita autorizada pelo cliente.
      if (
        !this.allowAdminSelfApproval &&
        current.senderEmail &&
        current.senderEmail.toLowerCase() === adminUser.email.toLowerCase()
      ) {
        const rejectionReason = 'Tentativa de auto-aprovação de própria solicitação WhatsApp.';
        await this.repository.appendAudit({
          id: `waud_${crypto.randomUUID()}`,
          createdAtIso: reviewedAtIso,
          eventType: 'STOCK_REQUEST_APPROVAL_FAILED',
          requestId,
          messageId: current.messageId,
          actorEmail: adminUser.email,
          summary: `Auto-aprovação bloqueada para ${adminUser.email} na solicitação ${requestId}.`,
        });
        throw new ReviewValidationError(
          'Um administrador não pode aprovar sua própria solicitação de estoque via WhatsApp.',
          403
        );
      }

      try {
        const correction = input.correction ?? {};
        const currentIntent =
          current.intent ?? current.extractedData.intent ?? 'MOVIMENTACAO_ESTOQUE';

        // ------------------------------------------------------------------
        // ORDER PATH: registra PEDIDO comercial sem baixar estoque.
        // A baixa só acontece no faturamento do pedido (fluxo de pedidos).
        //
        // Regra de negócio (opção B acordada com o cliente):
        // vira pedido quando a intenção é PEDIDO, quando a operação é VENDA,
        // ou quando a mensagem identifica venda com cliente E preço.
        // Saídas operacionais (SAIDA) continuam como movimentação direta.
        // ------------------------------------------------------------------
        const isOrderProposal =
          currentIntent === 'PEDIDO' ||
          current.extractedData.operation === 'VENDA' ||
          (Boolean(current.extractedData.customerQuery) &&
            typeof current.extractedData.unitPriceCents === 'number');

        if (isOrderProposal) {
          return await this.approveOrderRequest({
            requestId,
            current,
            adminUser,
            input,
            correction,
            reviewedAtIso,
          });
        }

        const finalOperation = correction.operation ?? current.extractedData.operation;

        if (!finalOperation || finalOperation === 'INDEFINIDA') {
          throw new ReviewValidationError(
            'Selecione um tipo de operação válido antes de aprovar a solicitação.',
            422
          );
        }

        // If AI had ambiguity / multi-product candidates without unique match, require explicit manual selection
        const extractedMatchedId = current.extractedData.matchedProduct?.id ?? '';
        const hadProductAmbiguity =
          !extractedMatchedId || current.extractedData.candidateProducts.length > 1;
        const resolvedProductId = correction.productId?.trim() || (hadProductAmbiguity ? '' : extractedMatchedId);

        if (!resolvedProductId) {
          throw new ReviewValidationError(
            'Produto não identificado com segurança na transcrição. Selecione manualmente o produto do catálogo antes de aprovar.',
            422
          );
        }

        const resolvedQuantity =
          typeof correction.quantity === 'number'
            ? correction.quantity
            : current.extractedData.quantity;

        if (
          finalOperation !== 'AJUSTE' &&
          (resolvedQuantity === null ||
            !Number.isInteger(resolvedQuantity) ||
            resolvedQuantity < 1)
        ) {
          throw new ReviewValidationError(
            'Informe uma quantidade inteira positiva válida antes de aprovar.',
            422
          );
        }

        if (finalOperation === 'AJUSTE') {
          const target =
            typeof correction.adjustmentTargetPhysical === 'number'
              ? correction.adjustmentTargetPhysical
              : resolvedQuantity;
          if (target === null || !Number.isInteger(target) || target < 0) {
            throw new ReviewValidationError(
              'Informe o saldo físico alvo conferido para o ajuste de inventário.',
              422
            );
          }
        }

        // Authoritative backend product read directly from Firestore (and fallback verify in catalog if mocked)
        const liveProduct = await this.stockGateway.getProduct({
          productId: resolvedProductId,
          idToken: adminUser.idToken,
        });

        if (!liveProduct) {
          throw new ReviewValidationError(
            'Produto selecionado não foi encontrado no banco de dados.',
            422
          );
        }
        if (!liveProduct.active) {
          throw new ReviewValidationError(
            `O produto "${liveProduct.name}" está inativo e não pode ser movimentado.`,
            422
          );
        }

        const warehouseOrigin =
          correction.warehouseOrigin?.trim() || 'Depósito Matriz BR-040';
        const warehouseDestination =
          correction.warehouseDestination?.trim() ||
          (finalOperation === 'TRANSFERENCIA'
            ? 'Depósito Técnico Secundário'
            : 'Depósito Matriz BR-040');
        const referenceDoc =
          correction.referenceDoc?.trim() || `WA-${current.messageId.slice(0, 32)}`;
        const justification =
          input.reviewNotes.trim() ||
          current.extractedData.notes.trim() ||
          `Aprovação administrativa de áudio WhatsApp (${current.senderName})`;

        // Purchase need approval never mutates physical stock
        if (finalOperation === 'NECESSIDADE_COMPRA') {
          const safeQty = resolvedQuantity ?? 1;
          const approvedValues: ApprovedStockValueSnapshot = {
            operation: finalOperation,
            productId: liveProduct.id,
            productCode: liveProduct.internalCode,
            productName: liveProduct.name,
            unit: liveProduct.unit,
            operationalClassification: liveProduct.operationalClassification,
            quantity: safeQty,
            warehouseOrigin,
            warehouseDestination,
            referenceDoc,
            stockMutated: false,
          };

          const { auditId } = await this.stockGateway.commitDecisionAuditOnly({
            idToken: adminUser.idToken,
            requestId,
            action: 'WHATSAPP_COMPRA_APROVADA',
            actorUid: adminUser.uid,
            actorName: adminUser.name,
            actorEmail: adminUser.email,
            actorRole: UserRole.ADMINISTRADOR,
            entityType: 'StockRequest',
            entityId: requestId,
            summary: `Necessidade de compra aprovada: ${safeQty} ${liveProduct.unit} de "${liveProduct.name}" (${liveProduct.internalCode}).`,
            changeDetails: `Vendedor: ${current.senderName}; Obs: ${justification}; Saldo físico mantido inalterado.`,
          });

          await this.repository.appendAudit({
            id: `waud_${crypto.randomUUID()}`,
            createdAtIso: reviewedAtIso,
            eventType: 'STOCK_REQUEST_APPROVED',
            requestId,
            messageId: current.messageId,
            actorEmail: adminUser.email,
            summary: `Solicitação de compra ${requestId} aprovada sem alteração de estoque.`,
          });

          const updatedSnapshot: PendingStockRequest = {
            ...current,
            status: 'APROVADA',
            reviewedByUid: adminUser.uid,
            reviewedByEmail: adminUser.email,
            reviewedByName: adminUser.name,
            reviewedAtIso,
            reviewNotes: justification,
            approvedValues,
            linkedAuditId: auditId,
            syncedToFirestore: true,
            updatedAtIso: reviewedAtIso,
          };

          return {
            patch: {
              status: 'APROVADA',
              reviewedByUid: adminUser.uid,
              reviewedByEmail: adminUser.email,
              reviewedByName: adminUser.name,
              reviewedAtIso,
              reviewNotes: justification,
              approvedValues,
              linkedAuditId: auditId,
              syncedToFirestore: true,
            },
            result: {
              request: updatedSnapshot,
              auditId,
              stockMutated: false,
            },
          };
        }

        // Physical stock operation: re-validate every rule with computeStockTransition
        if (liveProduct.operationalClassification !== OperationalClassification.ESTOQUE_PROPRIO) {
          throw new ReviewValidationError(
            `Produto "${liveProduct.name}" possui classificação ${liveProduct.operationalClassification} e não movimenta estoque físico próprio.`,
            422
          );
        }

        const movementType = mapOperationToMovementType(finalOperation);
        const targetPhysical =
          finalOperation === 'AJUSTE'
            ? (correction.adjustmentTargetPhysical ?? resolvedQuantity ?? 0)
            : undefined;
        const effectiveQuantity =
          finalOperation === 'AJUSTE' ? targetPhysical ?? 0 : resolvedQuantity!;

        let transition;
        try {
          transition = computeStockTransition({
            product: liveProduct,
            movementType,
            quantity: effectiveQuantity,
            adjustmentTargetPhysical: targetPhysical,
            warehouseOrigin,
            warehouseDestination,
          });
        } catch (err) {
          if (err instanceof BusinessRuleError) {
            throw new ReviewValidationError(err.message, 422);
          }
          throw err;
        }

        const { movementId, auditId } = await this.stockGateway.commitStockApproval({
          idToken: adminUser.idToken,
          requestId,
          messageId: current.messageId,
          actorUid: adminUser.uid,
          actorName: adminUser.name,
          actorEmail: adminUser.email,
          actorRole: UserRole.ADMINISTRADOR,
          product: liveProduct,
          movementType,
          nextStock: transition.next,
          deltaQuantity: transition.deltaQuantity,
          warehouseOrigin,
          warehouseDestination,
          referenceDoc,
          justification,
          auditSummary: `Solicitação WhatsApp aprovada (${finalOperation}): ${transition.deltaQuantity} ${liveProduct.unit} de "${liveProduct.name}". Físico: ${liveProduct.physicalStock} -> ${transition.next.physicalStock}.`,
          auditChangeDetails: `Solicitante: ${current.senderName}; Movimentação: ${movementType}; Disponível: ${liveProduct.availableStock} -> ${transition.next.availableStock}; Obs: ${justification}`,
        });

        const approvedValues: ApprovedStockValueSnapshot = {
          operation: finalOperation,
          productId: liveProduct.id,
          productCode: liveProduct.internalCode,
          productName: liveProduct.name,
          unit: liveProduct.unit,
          operationalClassification: liveProduct.operationalClassification,
          quantity: transition.deltaQuantity,
          adjustmentTargetPhysical: targetPhysical,
          warehouseOrigin,
          warehouseDestination,
          referenceDoc,
          stockMutated: true,
        };

        await this.repository.appendAudit({
          id: `waud_${crypto.randomUUID()}`,
          createdAtIso: reviewedAtIso,
          eventType: 'STOCK_REQUEST_APPROVED',
          requestId,
          messageId: current.messageId,
          actorEmail: adminUser.email,
          summary: `Solicitação ${requestId} aprovada (${finalOperation}, ${transition.deltaQuantity} ${liveProduct.unit}) com movimentação ${movementId}.`,
        });

        this.logger.info('whatsapp_stock_request_approved', {
          requestId,
          actorEmail: adminUser.email,
          movementId,
          auditId,
          operation: finalOperation,
        });

        const updatedSnapshot: PendingStockRequest = {
          ...current,
          status: 'APROVADA',
          reviewedByUid: adminUser.uid,
          reviewedByEmail: adminUser.email,
          reviewedByName: adminUser.name,
          reviewedAtIso,
          reviewNotes: justification,
          approvedValues,
          linkedMovementId: movementId,
          linkedAuditId: auditId,
          syncedToFirestore: true,
          updatedAtIso: reviewedAtIso,
        };

        return {
          patch: {
            status: 'APROVADA',
            reviewedByUid: adminUser.uid,
            reviewedByEmail: adminUser.email,
            reviewedByName: adminUser.name,
            reviewedAtIso,
            reviewNotes: justification,
            approvedValues,
            linkedMovementId: movementId,
            linkedAuditId: auditId,
            syncedToFirestore: true,
          },
          result: {
            request: updatedSnapshot,
            movementId,
            auditId,
            stockMutated: true,
            resultingStock: {
              physicalStock: transition.next.physicalStock,
              availableStock: transition.next.availableStock,
              reservedStock: transition.next.reservedStock,
            },
          },
        };
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Falha desconhecida durante aprovação.';
        await this.repository.appendAudit({
          id: `waud_${crypto.randomUUID()}`,
          createdAtIso: new Date().toISOString(),
          eventType: 'STOCK_REQUEST_APPROVAL_FAILED',
          requestId,
          messageId: current.messageId,
          actorEmail: adminUser.email,
          summary: `Aprovação da solicitação ${requestId} não efetivada (mantida pendente): ${msg}`,
        });
        this.logger.warn('whatsapp_stock_request_approval_failed', {
          requestId,
          actorEmail: adminUser.email,
          reason: msg,
        });
        if (err instanceof ReviewValidationError || err instanceof StockExecutionError) {
          throw err;
        }
        throw err;
      }
    });
  }

  /**
   * Aprova um PEDIDO comercial: cria Order + OrderItems no Firestore (commit atômico)
   * SEM baixar estoque. A saída efetiva ocorre no faturamento do pedido.
   */
  private async approveOrderRequest(params: {
    requestId: string;
    current: PendingStockRequest;
    adminUser: VerifiedAdminUser;
    input: ReviewDecisionBody;
    correction: NonNullable<ReviewDecisionBody['correction']>;
    reviewedAtIso: string;
  }): Promise<{ patch: ReviewFinalizePatch; result: ReviewDecisionResult }> {
    const { requestId, current, adminUser, input, correction, reviewedAtIso } = params;

    // 1. Itens: correção manual do admin tem prioridade sobre a extração da IA.
    const rawItems: Array<{ productId: string; quantity: number }> = [];
    if (correction.items && correction.items.length > 0) {
      rawItems.push(...correction.items);
    } else {
      for (const item of current.extractedData.validatedItems ?? []) {
        if (item.matchedProduct && item.quantity !== null) {
          rawItems.push({ productId: item.matchedProduct.id, quantity: item.quantity });
        }
      }
      // Venda de item único (ex.: "vendi 3 bicos por 150 cada"): usa os campos únicos.
      if (rawItems.length === 0) {
        const singleProduct = current.extractedData.matchedProduct;
        const singleQuantity = current.extractedData.quantity;
        if (singleProduct && singleQuantity !== null && singleQuantity > 0) {
          rawItems.push({ productId: singleProduct.id, quantity: singleQuantity });
        }
      }
    }

    if (rawItems.length === 0) {
      throw new ReviewValidationError(
        'Pedido sem itens válidos. Selecione os produtos e quantidades antes de aprovar.',
        422
      );
    }

    // Consolida itens repetidos do mesmo produto.
    const mergedByProduct = new Map<string, number>();
    for (const item of rawItems) {
      mergedByProduct.set(
        item.productId,
        (mergedByProduct.get(item.productId) ?? 0) + item.quantity
      );
    }

    // 2. Cliente obrigatório (regras do Firestore exigem cliente existente para o pedido).
    const clientId = correction.clientId?.trim();
    if (!clientId) {
      throw new ReviewValidationError(
        'Selecione o cliente do pedido antes de aprovar.',
        422
      );
    }
    const liveClient = await this.stockGateway.getClient({
      clientId,
      idToken: adminUser.idToken,
    });
    if (!liveClient) {
      throw new ReviewValidationError('Cliente selecionado não encontrado no banco de dados.', 422);
    }
    if (!liveClient.active) {
      throw new ReviewValidationError(
        `O cliente "${liveClient.name}" está inativo e não pode receber pedidos.`,
        422
      );
    }

    // 3. Produtos ao vivo: existência, atividade e preço de tabela.
    const resolvedItems: Array<{
      product: LiveFirestoreProduct;
      quantity: number;
      unitPriceCents: number;
    }> = [];

    for (const [productId, quantity] of mergedByProduct.entries()) {
      const liveProduct = await this.stockGateway.getProduct({
        productId,
        idToken: adminUser.idToken,
      });
      if (!liveProduct) {
        throw new ReviewValidationError(
          `Produto ${productId} não encontrado no banco de dados.`,
          422
        );
      }
      if (!liveProduct.active) {
        throw new ReviewValidationError(
          `O produto "${liveProduct.name}" está inativo e não pode ser pedido.`,
          422
        );
      }
      resolvedItems.push({
        product: liveProduct,
        quantity,
        unitPriceCents: liveProduct.salePriceCents,
      });
    }

    // 4. Registro do pedido (sem movimentação de estoque).
    const orderNumber = `PED-WA-${Date.now().toString(36).toUpperCase()}`;
    const paymentTerms =
      liveClient.allowedPaymentTerms?.[0] ?? 'À Vista PIX/Transferência';
    const notes = [
      `Pedido criado a partir da solicitação WhatsApp ${requestId}.`,
      current.extractedData.notes,
    ]
      .filter(Boolean)
      .join(' ')
      .slice(0, 1000);
    const justification =
      input.reviewNotes.trim() || 'Aprovação administrativa de pedido via WhatsApp';

    const committed = await this.stockGateway.commitOrderApproval({
      idToken: adminUser.idToken,
      requestId,
      messageId: current.messageId,
      actorUid: adminUser.uid,
      actorName: adminUser.name,
      actorEmail: adminUser.email,
      actorRole: UserRole.ADMINISTRADOR,
      sellerStaffId: current.senderStaffId,
      sellerName: current.senderName,
      sellerEmail: current.senderEmail,
      client: liveClient,
      items: resolvedItems,
      orderNumber,
      paymentTerms,
      notes,
      justification,
    });

    const firstProduct = resolvedItems[0].product;
    const totalQuantity = resolvedItems.reduce((acc, i) => acc + i.quantity, 0);

    const approvedValues: ApprovedStockValueSnapshot = {
      operation:
        current.extractedData.operation === 'INDEFINIDA'
          ? 'VENDA'
          : current.extractedData.operation,
      productId: firstProduct.id,
      productCode: firstProduct.internalCode,
      productName: firstProduct.name,
      unit: firstProduct.unit,
      operationalClassification: firstProduct.operationalClassification,
      quantity: totalQuantity,
      clientId: liveClient.id,
      clientName: liveClient.name,
      warehouseOrigin: 'Pedido comercial',
      warehouseDestination: 'Pedido comercial',
      referenceDoc: orderNumber,
      stockMutated: false,
      orderId: committed.orderId,
      orderNumber: committed.orderNumber,
      itemCount: resolvedItems.length,
      totalCents: committed.totalCents,
    };

    await this.repository.appendAudit({
      id: `waud_${crypto.randomUUID()}`,
      createdAtIso: reviewedAtIso,
      eventType: 'STOCK_REQUEST_APPROVED',
      requestId,
      messageId: current.messageId,
      actorEmail: adminUser.email,
      summary: `Pedido ${committed.orderNumber} aprovado a partir da solicitação ${requestId} (${resolvedItems.length} item(ns)). Nenhuma baixa de estoque executada.`,
    });

    this.logger.info('whatsapp_order_request_approved', {
      requestId,
      actorEmail: adminUser.email,
      orderId: committed.orderId,
      orderNumber: committed.orderNumber,
      auditId: committed.auditId,
    });

    const updatedSnapshot: PendingStockRequest = {
      ...current,
      status: 'APROVADA',
      reviewedByUid: adminUser.uid,
      reviewedByEmail: adminUser.email,
      reviewedByName: adminUser.name,
      reviewedAtIso: reviewedAtIso,
      reviewNotes: justification,
      approvedValues,
      linkedOrderId: committed.orderId,
      linkedOrderNumber: committed.orderNumber,
      linkedAuditId: committed.auditId,
      syncedToFirestore: true,
      updatedAtIso: reviewedAtIso,
    };

    return {
      patch: {
        status: 'APROVADA',
        reviewedByUid: adminUser.uid,
        reviewedByEmail: adminUser.email,
        reviewedByName: adminUser.name,
        reviewedAtIso: reviewedAtIso,
        reviewNotes: justification,
        approvedValues,
        linkedOrderId: committed.orderId,
        linkedOrderNumber: committed.orderNumber,
        linkedAuditId: committed.auditId,
        syncedToFirestore: true,
      },
      result: {
        request: updatedSnapshot,
        orderId: committed.orderId,
        orderNumber: committed.orderNumber,
        auditId: committed.auditId,
        stockMutated: false,
      },
    };
  }
}
