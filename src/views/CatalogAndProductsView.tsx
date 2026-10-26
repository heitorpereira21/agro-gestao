import React, { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Download,
  Edit3,
  LayoutGrid,
  List,
  Plus,
  Search,
  ShoppingCart,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  Button,
  ClassificationText,
  EmptyState,
  Input,
  Modal,
  ProductThumbnail,
  Select,
  Textarea,
} from '../components/ui/Primitives';
import { useApp } from '../context/AppContext';
import { canViewCostPrice, hasPermission } from '../domain/permissions';
import { ProductFormValues, productFormSchema } from '../domain/schemas';
import {
  CLASSIFICATION_LABELS,
  OperationalClassification,
  Product,
} from '../domain/types';
import { centsToDecimalInput, formatCurrency } from '../lib/utils';
import { exportProductsWorkbook } from '../services/exportService';
import { saveProductWithCost } from '../services/firestoreService';

const PRESET_PRODUCT_IMAGES = [
  {
    label: 'Sem imagem / Ícone padrão',
    url: '',
  },
  {
    label: 'Conjunto Ordenha / Teteiras',
    url: '/src/assets/images/prod_milking_liner_1793033013793.jpg',
  },
  {
    label: 'Tanque Resfriador / Equipamento Inox',
    url: '/src/assets/images/prod_cooling_tank_1793033015296.jpg',
  },
  {
    label: 'Bombonas Higiene / Detergentes',
    url: '/src/assets/images/prod_hygiene_drum_1793033015857.jpg',
  },
  {
    label: 'Botijão Criogênico / Genética',
    url: '/src/assets/images/prod_cryogenic_tank_1793033017445.jpg',
  },
];

interface CatalogAndProductsViewProps {
  mode: 'catalog' | 'admin-products';
  onAddToOrderCart: (product: Product, qty?: number) => void;
}

export const CatalogAndProductsView: React.FC<CatalogAndProductsViewProps> = ({
  mode,
  onAddToOrderCart,
}) => {
  const {
    session,
    products,
    productCostsMap,
    suppliers,
    staffDirectory,
  } = useApp();

  const [search, setSearch] = useState('');
  const [classificationFilter, setClassificationFilter] = useState<string>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [showInactive, setShowInactive] = useState(mode === 'admin-products');
  const [viewLayout, setViewLayout] = useState<'grid' | 'table'>(
    mode === 'catalog' ? 'grid' : 'table'
  );
  const [page, setPage] = useState(1);
  const pageSize = 12;

  const [modalOpen, setModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [saving, setSaving] = useState(false);

  if (!session) return null;

  const canManage = hasPermission(session.activeRole, 'MANAGE_PRODUCTS');
  const showCost = canViewCostPrice(session.activeRole);
  const canCreateOrder = hasPermission(session.activeRole, 'CREATE_ORDER');

  const categories = useMemo(
    () => Array.from(new Set(products.map((p) => p.category).filter(Boolean))).sort(),
    [products]
  );

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (!showInactive && !p.active) return false;
      if (
        classificationFilter !== 'ALL' &&
        p.operationalClassification !== classificationFilter
      ) {
        return false;
      }
      if (categoryFilter !== 'ALL' && p.category !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.internalCode.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q)
      );
    });
  }, [products, search, classificationFilter, categoryFilter, showInactive]);

  const totalPages = Math.max(1, Math.ceil(filteredProducts.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const paginatedProducts = filteredProducts.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize
  );

  const form = useForm<ProductFormValues>({
    resolver: zodResolver(productFormSchema) as never,
    defaultValues: {
      internalCode: '',
      sku: '',
      name: '',
      description: '',
      category: 'Peças de Ordenha',
      brand: 'DeLaval',
      unit: 'UN',
      barcode: '',
      imageUrl: '',
      salePriceInput: '',
      costPriceInput: '0,00',
      operationalClassification: OperationalClassification.ESTOQUE_PROPRIO,
      minStock: 5,
      supplierId: '',
      supplierName: '',
      commercialInfo: '',
      internalNotes: '',
      maxDiscountPercent: 10,
      active: true,
    },
  });

  const openNewProductModal = () => {
    setEditingProduct(null);
    form.reset({
      internalCode: `DLV-${String(products.length + 101)}`,
      sku: `SKU-${String(products.length + 101)}`,
      name: '',
      description: '',
      category: 'Peças de Ordenha',
      brand: 'DeLaval',
      unit: 'UN',
      barcode: '',
      imageUrl: PRESET_PRODUCT_IMAGES[1].url,
      salePriceInput: '',
      costPriceInput: '0,00',
      operationalClassification: OperationalClassification.ESTOQUE_PROPRIO,
      minStock: 5,
      supplierId: suppliers[0]?.id ?? '',
      supplierName: suppliers[0]?.name ?? '',
      commercialInfo: '',
      internalNotes: '',
      maxDiscountPercent: 10,
      active: true,
    });
    setModalOpen(true);
  };

  const openEditProductModal = (prod: Product) => {
    setEditingProduct(prod);
    const costDoc = productCostsMap.get(prod.id);
    form.reset({
      internalCode: prod.internalCode,
      sku: prod.sku,
      name: prod.name,
      description: prod.description,
      category: prod.category,
      brand: prod.brand,
      unit: prod.unit,
      barcode: prod.barcode,
      imageUrl: prod.imageUrl,
      salePriceInput: centsToDecimalInput(prod.salePriceCents),
      costPriceInput: centsToDecimalInput(costDoc?.costPriceCents ?? 0),
      operationalClassification: prod.operationalClassification,
      minStock: prod.minStock,
      supplierId: prod.supplierId,
      supplierName: prod.supplierName,
      commercialInfo: prod.commercialInfo,
      internalNotes: prod.internalNotes,
      maxDiscountPercent: Number((prod.maxDiscountBps / 100).toFixed(1)),
      active: prod.active,
    });
    setModalOpen(true);
  };

  const onSubmitProduct = async (values: ProductFormValues) => {
    setSaving(true);
    try {
      const selectedSup = suppliers.find((s) => s.id === values.supplierId);
      await saveProductWithCost({
        session,
        rawValues: {
          ...values,
          supplierName: selectedSup?.name ?? values.supplierName,
        },
        existingProduct: editingProduct,
        staffDirectory,
      });
      toast.success(
        editingProduct
          ? 'Produto atualizado com sucesso.'
          : 'Produto cadastrado. Inicialize o estoque físico após conferência.'
      );
      setModalOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao salvar produto.');
    } finally {
      setSaving(false);
    }
  };

  const renderAvailabilitySummary = (p: Product) => {
    if (p.operationalClassification === OperationalClassification.REPRESENTACAO) {
      return (
        <span className="text-xs text-sky-800 font-medium">
          Faturamento e estoque pela Representada
        </span>
      );
    }
    if (p.operationalClassification === OperationalClassification.TERCEIRO) {
      return (
        <span className="text-xs text-slate-700 font-medium">
          Expedição direta por fornecedor terceiro
        </span>
      );
    }
    if (p.operationalClassification === OperationalClassification.SOB_ENCOMENDA) {
      return (
        <span className="text-xs text-amber-800 font-medium">
          Pedido sob encomenda ao fabricante
        </span>
      );
    }
    if (!p.stockInitialized) {
      return (
        <span className="text-xs text-amber-700 font-medium">
          Aguardando contagem inicial
        </span>
      );
    }
    return (
      <span
        className={`text-xs font-mono font-semibold tabular-nums ${
          p.availableStock === 0
            ? 'text-red-700'
            : p.availableStock < p.minStock
              ? 'text-amber-700'
              : 'text-emerald-800'
        }`}
      >
        Disponível: {p.availableStock} {p.unit}
        {p.reservedStock > 0 ? ` (Res: ${p.reservedStock})` : ''}
      </span>
    );
  };

  return (
    <div data-tour="products" className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Módulo de Produtos & Classificação Operacional
          </p>
          <h1 className="text-2xl font-bold text-slate-900 font-display mt-1">
            {mode === 'catalog'
              ? 'Catálogo Comercial de Produtos'
              : 'Gestão do Cadastro de Produtos'}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => exportProductsWorkbook(filteredProducts, 'xlsx')}
          >
            <Download className="w-4 h-4" />
            Exportar Excel
          </Button>
          {canManage && (
            <Button type="button" onClick={openNewProductModal}>
              <Plus className="w-4 h-4" />
              Novo Produto
            </Button>
          )}
        </div>
      </div>

      {/* Search & Filter Toolbar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-5 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Buscar por nome, código interno, SKU, categoria ou marca..."
              className="pl-10"
            />
          </div>

          <div className="md:col-span-3">
            <Select
              value={classificationFilter}
              onChange={(e) => {
                setClassificationFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filtrar por classificação operacional"
            >
              <option value="ALL">Todas as Classificações</option>
              <option value={OperationalClassification.ESTOQUE_PROPRIO}>
                1. Estoque Próprio Agro Real
              </option>
              <option value={OperationalClassification.SOB_ENCOMENDA}>
                2. Vendido sob Encomenda
              </option>
              <option value={OperationalClassification.REPRESENTACAO}>
                3. Representação Comercial
              </option>
              <option value={OperationalClassification.TERCEIRO}>
                4. Fornecido/Faturado por Terceiro
              </option>
            </Select>
          </div>

          <div className="md:col-span-3">
            <Select
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filtrar por categoria"
            >
              <option value="ALL">Todas as Categorias</option>
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </Select>
          </div>

          <div className="md:col-span-1 flex items-center justify-end gap-1">
            <button
              type="button"
              onClick={() => setViewLayout('grid')}
              aria-label="Visualização em cartões"
              className={`min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border cursor-pointer ${
                viewLayout === 'grid'
                  ? 'border-[#14532d] bg-[#ecfdf5] text-[#14532d]'
                  : 'border-slate-200 text-slate-500 hover:bg-slate-50'
              }`}
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setViewLayout('table')}
              aria-label="Visualização em tabela"
              className={`min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border cursor-pointer ${
                viewLayout === 'table'
                  ? 'border-[#14532d] bg-[#ecfdf5] text-[#14532d]'
                  : 'border-slate-200 text-slate-500 hover:bg-slate-50'
              }`}
            >
              <List className="w-4 h-4" />
            </button>
          </div>
        </div>

        {canManage && (
          <div className="flex items-center justify-between text-xs text-slate-500 pt-1">
            <span>{filteredProducts.length} produto(s) encontrado(s)</span>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={showInactive}
                onChange={(e) => setShowInactive(e.target.checked)}
                className="rounded border-slate-300 text-[#14532d] focus:ring-[#14532d]"
              />
              Exibir produtos inativos
            </label>
          </div>
        )}
      </div>

      {/* Product Listing */}
      {paginatedProducts.length === 0 ? (
        <EmptyState
          title="Nenhum produto localizado"
          description="Ajuste os filtros de busca ou cadastre novos produtos no catálogo comercial da Agro Real."
          actionLabel={canManage ? 'Cadastrar Primeiro Produto' : undefined}
          onAction={canManage ? openNewProductModal : undefined}
        />
      ) : viewLayout === 'grid' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {paginatedProducts.map((prod) => {
            const costDoc = productCostsMap.get(prod.id);
            const canAdd =
              prod.active &&
              (prod.operationalClassification !== OperationalClassification.ESTOQUE_PROPRIO ||
                (prod.stockInitialized && prod.availableStock > 0));

            return (
              <div
                key={prod.id}
                className="rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col justify-between"
              >
                <div>
                  <ProductThumbnail
                    src={prod.imageUrl}
                    alt={prod.name}
                    className="w-full h-44 border-0 border-b border-slate-100"
                  />
                  <div className="p-4 space-y-2">
                    {/* Quiet 1-line metadata kicker (Zero-Pill discipline) */}
                    <p className="text-xs text-slate-500 truncate">
                      <span className="font-mono">{prod.internalCode}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{prod.brand}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{prod.category}</span>
                    </p>

                    <h3 className="text-sm font-semibold text-slate-900 leading-snug line-clamp-2 min-h-[40px]">
                      {prod.name}
                    </h3>

                    <div className="pt-1">
                      <ClassificationText value={prod.operationalClassification} />
                      <div className="mt-1">{renderAvailabilitySummary(prod)}</div>
                    </div>

                    {prod.commercialInfo && (
                      <p className="text-xs text-slate-500 line-clamp-2">{prod.commercialInfo}</p>
                    )}
                  </div>
                </div>

                <div className="px-4 py-3.5 border-t border-slate-100 bg-slate-50/60 flex items-center justify-between gap-2">
                  <div>
                    <p className="text-base font-bold text-slate-900 font-mono tabular-nums">
                      {formatCurrency(prod.salePriceCents)}
                      <span className="text-xs font-normal text-slate-500"> /{prod.unit}</span>
                    </p>
                    {showCost && costDoc && costDoc.costPriceCents > 0 && (
                      <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                        Custo: {formatCurrency(costDoc.costPriceCents)}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    {canManage && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => openEditProductModal(prod)}
                        aria-label={`Editar ${prod.name}`}
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </Button>
                    )}
                    {canCreateOrder && (
                      <Button
                        type="button"
                        size="sm"
                        disabled={!canAdd}
                        onClick={() => onAddToOrderCart(prod, 1)}
                      >
                        <ShoppingCart className="w-3.5 h-3.5" />
                        Pedir
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Código / SKU</th>
                  <th className="py-3 px-4">Produto / Marca</th>
                  <th className="py-3 px-4">Classificação</th>
                  <th className="py-3 px-4">Disponibilidade</th>
                  <th className="py-3 px-4 text-right">Preço Venda</th>
                  {showCost && <th className="py-3 px-4 text-right">Custo Restrito</th>}
                  <th className="py-3 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {paginatedProducts.map((prod) => {
                  const costDoc = productCostsMap.get(prod.id);
                  const canAdd =
                    prod.active &&
                    (prod.operationalClassification !== OperationalClassification.ESTOQUE_PROPRIO ||
                      (prod.stockInitialized && prod.availableStock > 0));
                  return (
                    <tr key={prod.id} className="hover:bg-slate-50/80">
                      <td className="py-3 px-4 font-mono text-xs whitespace-nowrap">
                        <p className="font-semibold text-slate-900">{prod.internalCode}</p>
                        <p className="text-slate-500">{prod.sku}</p>
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-900">
                          {prod.name}
                          {!prod.active ? ' (Inativo)' : ''}
                        </p>
                        <p className="text-xs text-slate-500">
                          {prod.brand} · {prod.category} · Unid: {prod.unit}
                        </p>
                      </td>
                      <td className="py-3 px-4">
                        <ClassificationText value={prod.operationalClassification} />
                      </td>
                      <td className="py-3 px-4">{renderAvailabilitySummary(prod)}</td>
                      <td className="py-3 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                        {formatCurrency(prod.salePriceCents)}
                      </td>
                      {showCost && (
                        <td className="py-3 px-4 text-right font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                          {costDoc ? formatCurrency(costDoc.costPriceCents) : '—'}
                        </td>
                      )}
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {canManage && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => openEditProductModal(prod)}
                            >
                              Editar
                            </Button>
                          )}
                          {canCreateOrder && (
                            <Button
                              type="button"
                              size="sm"
                              disabled={!canAdd}
                              onClick={() => onAddToOrderCart(prod, 1)}
                            >
                              Adicionar
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between text-xs text-slate-600">
          <span>
            Página {currentPage} de {totalPages} ({filteredProducts.length} registros)
          </span>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={currentPage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              Anterior
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={currentPage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              Próxima
            </Button>
          </div>
        </div>
      )}

      {/* Create / Edit Product Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingProduct ? 'Editar Produto do Catálogo' : 'Novo Produto Comercial'}
        subtitle="Defina a classificação operacional correta para orientar reservas de estoque e fluxo de faturamento"
        maxWidthClass="max-w-3xl"
      >
        <form onSubmit={form.handleSubmit(onSubmitProduct)} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Código Interno *
              </label>
              <Input {...form.register('internalCode')} placeholder="Ex: DLV-001" />
              {form.formState.errors.internalCode && (
                <p className="text-xs text-red-600 mt-1">
                  {form.formState.errors.internalCode.message}
                </p>
              )}
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">SKU *</label>
              <Input {...form.register('sku')} placeholder="Ex: SKU-LINER-04" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Código de Barras (EAN)
              </label>
              <Input {...form.register('barcode')} placeholder="Opcional" />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-8">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Nome Comercial *
              </label>
              <Input
                {...form.register('name')}
                placeholder="Ex: Jogo de Teteiras de Silicone Ordenha 4x1"
              />
              {form.formState.errors.name && (
                <p className="text-xs text-red-600 mt-1">{form.formState.errors.name.message}</p>
              )}
            </div>
            <div className="sm:col-span-4">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Unidade de Medida *
              </label>
              <Select {...form.register('unit')}>
                <option value="UN">UN — Unidade</option>
                <option value="JG">JG — Jogo</option>
                <option value="GL">GL — Galão/Bombona</option>
                <option value="DS">DS — Dose (Sêmen)</option>
                <option value="CX">CX — Caixa</option>
                <option value="MT">MT — Metro</option>
                <option value="LT">LT — Litro</option>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Categoria *</label>
              <Input {...form.register('category')} placeholder="Ex: Peças de Ordenha" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Marca / Fabricante *
              </label>
              <Input {...form.register('brand')} placeholder="Ex: DeLaval / CRV Lagoa" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Fornecedor / Representada
              </label>
              <Select {...form.register('supplierId')}>
                <option value="">Selecionar fornecedor...</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200">
            <div>
              <label className="block text-xs font-semibold text-slate-800 mb-1">
                Classificação Operacional *
              </label>
              <Select {...form.register('operationalClassification')}>
                {Object.values(OperationalClassification).map((cls) => (
                  <option key={cls} value={cls}>
                    {CLASSIFICATION_LABELS[cls]}
                  </option>
                ))}
              </Select>
              <p className="text-[11px] text-slate-500 mt-1">
                Itens de Representação e Terceiro não movimentam o estoque físico próprio da Agro Real.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Estoque Mínimo
                </label>
                <Input type="number" min={0} {...form.register('minStock')} />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Desc. Máx (%)
                </label>
                <Input type="number" min={0} max={50} step="0.5" {...form.register('maxDiscountPercent')} />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Preço de Venda (R$) *
              </label>
              <Input {...form.register('salePriceInput')} placeholder="Ex: 389,00" />
            </div>
            {showCost && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Custo de Aquisição Restrito (R$)
                </label>
                <Input {...form.register('costPriceInput')} placeholder="Ex: 245,00" />
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Imagem de Catálogo
              </label>
              <Select {...form.register('imageUrl')}>
                {PRESET_PRODUCT_IMAGES.map((img) => (
                  <option key={img.label} value={img.url}>
                    {img.label}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Descrição Técnica
            </label>
            <Textarea rows={2} {...form.register('description')} placeholder="Especificações técnicas para consulta rápida do vendedor..." />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Informações Comerciais e Fiscais
              </label>
              <Input
                {...form.register('commercialInfo')}
                placeholder="Ex: Faturamento direto pela CRV Lagoa / ICMS diferido..."
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Observações Internas
              </label>
              <Input {...form.register('internalNotes')} placeholder="Notas administrativas" />
            </div>
          </div>

          <div className="flex items-center justify-between pt-3 border-t border-slate-200">
            <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                {...form.register('active')}
                className="rounded border-slate-300 text-[#14532d]"
              />
              Produto ativo para venda no catálogo
            </label>

            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? 'Salvando...' : editingProduct ? 'Salvar Alterações' : 'Cadastrar Produto'}
              </Button>
            </div>
          </div>
        </form>
      </Modal>
    </div>
  );
};
