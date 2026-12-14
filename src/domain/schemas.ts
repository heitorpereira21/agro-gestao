import { z } from 'zod';
import {
  OperationalClassification,
  OrderStatus,
  StockMovementType,
  UserRole,
} from './types';

export const productFormSchema = z.object({
  internalCode: z.string().trim().min(1, 'Informe o código interno').max(40),
  sku: z.string().trim().min(1, 'Informe o SKU').max(60),
  name: z.string().trim().min(2, 'Informe o nome comercial').max(160),
  description: z.string().trim().max(1000).default(''),
  category: z.string().trim().min(2, 'Informe a categoria').max(80),
  brand: z.string().trim().min(1, 'Informe a marca ou fabricante').max(80),
  unit: z.string().trim().min(1, 'Informe a unidade').max(20),
  barcode: z.string().trim().max(60).default(''),
  imageUrl: z.string().trim().max(300).default(''),
  salePriceInput: z.string().trim().min(1, 'Informe o preço de venda'),
  costPriceInput: z.string().trim().default('0,00'),
  operationalClassification: z.nativeEnum(OperationalClassification),
  minStock: z.coerce.number().int().min(0, 'Estoque mínimo não pode ser negativo'),
  supplierId: z.string().trim().max(128).default(''),
  supplierName: z.string().trim().max(140).default(''),
  commercialInfo: z.string().trim().max(500).default(''),
  internalNotes: z.string().trim().max(500).default(''),
  maxDiscountPercent: z.coerce.number().min(0).max(50).default(10),
  active: z.boolean().default(true),
});

export type ProductFormValues = z.infer<typeof productFormSchema>;

export const clientFormSchema = z.object({
  code: z.string().trim().min(2, 'Informe o código do cliente').max(32),
  name: z.string().trim().min(2, 'Informe o nome ou razão social').max(160),
  tradeName: z.string().trim().max(160).default(''),
  documentType: z.enum(['CPF', 'CNPJ', 'ISENTO']),
  documentNumber: z.string().trim().max(24).default(''),
  stateRegistration: z.string().trim().max(30).default(''),
  contactName: z.string().trim().max(120).default(''),
  phone: z.string().trim().max(32).default(''),
  whatsapp: z.string().trim().max(32).default(''),
  email: z
    .string()
    .trim()
    .max(160)
    .refine((val) => val === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val), 'E-mail inválido')
    .default(''),
  address: z.string().trim().max(240).default(''),
  city: z.string().trim().min(2, 'Informe o município').max(100),
  state: z.string().trim().length(2, 'UF deve ter 2 letras').transform((v) => v.toUpperCase()),
  commercialInfo: z.string().trim().max(500).default(''),
  allowedPaymentTermsText: z.string().trim().min(2, 'Informe ao menos uma condição de pagamento'),
  creditLimitInput: z.string().trim().default('0,00'),
  notes: z.string().trim().max(500).default(''),
  sellerStaffId: z.string().trim().min(1, 'Selecione o vendedor responsável').max(128),
  active: z.boolean().default(true),
});

export type ClientFormValues = z.infer<typeof clientFormSchema>;

export const supplierFormSchema = z.object({
  code: z.string().trim().min(2, 'Informe o código').max(32),
  name: z.string().trim().min(2, 'Informe a razão social').max(140),
  tradeName: z.string().trim().max(140).default(''),
  cnpj: z.string().trim().max(24).default(''),
  relationshipType: z.enum([
    'REVENDEDOR_AUTORIZADO',
    'REPRESENTACAO_COMERCIAL',
    'FORNECEDOR_PADRAO',
    'FATURAMENTO_DIRETO',
  ]),
  contactName: z.string().trim().max(100).default(''),
  phone: z.string().trim().max(32).default(''),
  email: z.string().trim().max(160).default(''),
  city: z.string().trim().max(80).default(''),
  state: z.string().trim().max(2).default('MG'),
  notes: z.string().trim().max(500).default(''),
  active: z.boolean().default(true),
});

export type SupplierFormValues = z.infer<typeof supplierFormSchema>;

export const staffFormSchema = z.object({
  staffCode: z.string().trim().min(2, 'Informe o código funcional').max(32),
  name: z.string().trim().min(2, 'Informe o nome completo').max(120),
  email: z.string().trim().email('Informe um e-mail válido').max(160).transform((v) => v.toLowerCase()),
  phone: z.string().trim().max(32).default(''),
  role: z.nativeEnum(UserRole),
  region: z.string().trim().max(100).default('Juiz de Fora e Região'),
  maxDiscountPercent: z.coerce.number().min(0).max(50).default(8),
  active: z.boolean().default(true),
  whatsappPhoneE164: z.string().trim().max(32).optional().default(''),
  whatsappEnabled: z.boolean().default(false),
});

export type StaffFormValues = z.infer<typeof staffFormSchema>;

export const stockMovementFormSchema = z
  .object({
    productId: z.string().trim().min(1, 'Selecione um produto').max(128),
    movementType: z.enum([
      StockMovementType.ESTOQUE_INICIAL,
      StockMovementType.ENTRADA_RECEBIMENTO,
      StockMovementType.SAIDA_AUTORIZADA,
      StockMovementType.TRANSFERENCIA_DEPOSITO,
      StockMovementType.AJUSTE_INVENTARIO,
    ]),
    quantity: z.coerce.number().int().min(0, 'Quantidade não pode ser negativa'),
    adjustmentTargetPhysical: z.coerce.number().int().min(0).optional(),
    warehouseOrigin: z.string().trim().max(60).default('Depósito Matriz BR-040'),
    warehouseDestination: z.string().trim().max(60).default('Depósito Matriz BR-040'),
    referenceDoc: z.string().trim().max(80).default(''),
    justification: z
      .string()
      .trim()
      .min(3, 'Informe uma justificativa ou referência para rastreabilidade')
      .max(500),
  })
  .superRefine((data, ctx) => {
    if (
      data.movementType !== StockMovementType.ESTOQUE_INICIAL &&
      data.movementType !== StockMovementType.AJUSTE_INVENTARIO &&
      data.quantity < 1
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['quantity'],
        message: 'Quantidade deve ser maior que zero',
      });
    }
  });

export type StockMovementFormValues = z.infer<typeof stockMovementFormSchema>;

export const orderSubmissionSchema = z.object({
  clientId: z.string().trim().min(1, 'Selecione o cliente').max(128),
  paymentTerms: z.string().trim().min(2, 'Selecione a condição de pagamento').max(100),
  discountCents: z.number().int().min(0),
  discountReason: z.string().trim().max(200).default(''),
  notes: z.string().trim().max(1000).default(''),
  submitAsDraft: z.boolean().default(false),
  items: z
    .array(
      z.object({
        productId: z.string().trim().min(1).max(128),
        quantity: z.number().int().min(1, 'Quantidade mínima é 1'),
        discountCents: z.number().int().min(0).default(0),
      })
    )
    .min(1, 'Adicione ao menos um produto ao pedido'),
});

export type OrderSubmissionInput = z.infer<typeof orderSubmissionSchema>;

export const billingActionSchema = z.object({
  orderId: z.string().trim().min(1).max(128),
  targetStatus: z.nativeEnum(OrderStatus),
  fiscalDocNumber: z.string().trim().max(60).default(''),
  fiscalDocKey: z.string().trim().max(60).default(''),
  externalPartnerRef: z.string().trim().max(80).default(''),
  billedAtIso: z.string().trim().max(40).default(''),
  billingNotes: z.string().trim().max(1000).default(''),
  justification: z.string().trim().min(2, 'Informe a justificativa ou observação do processamento').max(500),
});

export type BillingActionInput = z.infer<typeof billingActionSchema>;

export const settingsFormSchema = z.object({
  companyName: z.string().trim().min(2).max(160),
  legalName: z.string().trim().max(160).default(''),
  cnpj: z.string().trim().max(24).default(''),
  stateRegistration: z.string().trim().max(32).default(''),
  email: z.string().trim().max(160).default(''),
  cep: z.string().trim().max(16).default(''),
  tradeRepresentationNotes: z.string().trim().max(500),
  phone: z.string().trim().max(32),
  address: z.string().trim().max(240),
  allowNegativeStock: z.boolean(),
  enableMultiWarehouse: z.boolean(),
  requireFiscalDocForBilling: z.boolean(),
  defaultMaxSellerDiscountPercent: z.coerce.number().min(0).max(50),
  defaultPaymentTermsText: z.string().trim().min(2),
  annualSalesGoalInput: z.string().trim().default('0,00'),
  monthlySalesGoalInput: z.string().trim().default('0,00'),
  quarterlySalesGoalInput: z.string().trim().default('0,00'),
});

export type SettingsFormValues = z.infer<typeof settingsFormSchema>;

export const financialEntryFormSchema = z.object({
  entryType: z.enum(['RECEITA_REALIZADA', 'RECEITA_PREVISTA', 'DESPESA', 'ATRASADO']),
  category: z.string().trim().min(2, 'Informe a classificação financeira').max(80),
  description: z.string().trim().min(2, 'Informe a descrição do lançamento').max(200),
  counterpartyName: z.string().trim().max(160).default(''),
  paymentMethod: z.enum([
    'BOLETO',
    'PIX',
    'DEPOSITO',
    'DINHEIRO',
    'CHEQUE',
    'CARTAO',
    'DELAVAL',
    'CRV_LAGOA',
  ]),
  amountInput: z.string().trim().min(1, 'Informe o valor'),
  budgetInput: z.string().trim().default('0,00'),
  dueDateIso: z.string().trim().min(8, 'Informe a data de vencimento/referência').max(20),
  paidDateIso: z.string().trim().max(20).default(''),
  status: z.enum(['PENDENTE', 'PAGO', 'ATRASADO', 'CANCELADO']),
  responsibleName: z.string().trim().max(120).default(''),
  bankAccountId: z.string().trim().max(128).default(''),
  referenceDoc: z.string().trim().max(80).default(''),
  notes: z.string().trim().max(500).default(''),
});

export type FinancialEntryFormValues = z.infer<typeof financialEntryFormSchema>;

export const bankAccountFormSchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome da conta').max(80),
  bankName: z.string().trim().max(80).default(''),
  accountNumber: z.string().trim().max(40).default(''),
  balanceInput: z.string().trim().min(1, 'Informe o saldo'),
  referenceDateIso: z.string().trim().min(8).max(20),
  active: z.boolean().default(true),
});

export type BankAccountFormValues = z.infer<typeof bankAccountFormSchema>;

export const orderDeliveryFormSchema = z.object({
  orderId: z.string().trim().min(1).max(128),
  orderItemId: z.string().trim().min(1).max(128),
  quantityDelivered: z.coerce.number().int().min(1, 'Informe a quantidade entregue (>= 1)'),
  deliveredAtIso: z.string().trim().min(8, 'Informe a data da entrega').max(20),
  carrierOrReceiver: z.string().trim().min(2, 'Informe quem recebeu/transportou').max(120),
  notes: z.string().trim().max(500).default(''),
});

export type OrderDeliveryFormValues = z.infer<typeof orderDeliveryFormSchema>;
