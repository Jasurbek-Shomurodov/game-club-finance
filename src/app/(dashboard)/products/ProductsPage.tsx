'use client';

// Route: /products

import { useState, useEffect, useCallback, useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { createClient } from '@/lib/supabase/client';
import { announceActivity } from '@/lib/activityNotices';
import { useSectionTabs } from '@/components/layout/SectionTabs';
import { useClub } from '@/components/layout/DashboardShell';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Checkbox,
  CurrencyInput,
  DataTable,
  DetailList,
  EmptyState,
  Field,
  IconButton,
  InlineAlert,
  Input,
  LoadErrorAlert,
  MetricCard,
  MetricMoney,
  Modal,
  PageHeader,
  ProductImage,
  ButtonLink,
  SectionHeading,
  SegmentedControl,
  Select,
  SkeletonStatus,
  metricGridClassName,
  toneForAmount,
  useConfirm,
  useToast,
  type SegmentedOption,
} from '@/components/PresentationFoundation';
import { ProductSalesSkeleton, ProductsSkeleton } from './ProductsSkeleton';
import { cleanQuantityInput, formatCurrency, formatDate, formatNumber, formatUnitCurrency } from '@/lib/formatters';
import { fetchProductsOrdered, isMissingProductNames, isMissingSortOrder, updateProductSortOrders } from '@/lib/supabase/products';
import {
  buildProductInsertPayload,
  buildProductUpdatePayload,
  costsByPurchase,
  isPrefilledAmountEdited,
  planProductReorder,
  prefillAmount,
  validateProductForm,
  type PrefilledAmount,
  type ProductWriteForm,
} from '@/lib/productWrites';
import { LOW_STOCK_DEFAULT, resolveLowStockThreshold, stockLevel } from '@/lib/calculations/stock';
import { moneyDetailsHref, stockPurchaseHref } from '@/lib/detailLinks';
import { canAccessPath, canAddProduct } from '@/lib/permissions';
import { groupByCategory } from '@/lib/productSections';
import { productDisplayName, productLanguageNames, productSearchNames, type ProductLanguageNames } from '@/lib/productNames';
import { matchesProductSearch } from '@/lib/productSearch';
import { buildProductSalesSummary, salesPeriodStart, withIngredientUse, type ProductSalesRow } from '@/lib/calculations/productSales';
import { loadProductSales } from '@/lib/usecases/inventory';
import { PRODUCT_UNITS } from '@/lib/calculations/units';
import { recipeUnitCost, withRecipeCosts } from '@/lib/calculations/recipes';
import { completeRecipeLines, recipeFormChanged, recipeFormLines, recipeRpcItems, validateRecipeForm, type RecipeFormLine } from '@/lib/productRecipeForm';
import { useIngredientUse, useRecipes } from '@/components/bar/useIngredients';
import { isMissingDatabaseColumn, isMissingDatabaseFunction } from '@/lib/supabase/errors';
import { ProductRecipeFields } from './ProductRecipeFields';
import { useBusinessToday } from '@/lib/useBusinessToday';
import { cn } from '@/lib/utils';
import { useClubQuery } from '@/lib/useClubQuery';
import { ArrowDown, ArrowUp, Banknote, Check, ChevronRight, ListOrdered, Lock, Package, Pencil, Plus, ShoppingCart, Trash2, TrendingUp, Trophy } from 'lucide-react';
import { usePageSearch } from '@/lib/quickActions';
import { ProductAlsoNamed } from '@/components/bar/ProductAlsoNamed';
import { ProductNameFields } from '@/components/bar/ProductNameFields';
import { ProductPictureField } from '@/components/bar/ProductPictureField';
import { ProductSearchBox } from '@/components/bar/ProductSearchBox';
import { ExportButton, type ExportFile } from '@/components/ExportButton';
import { sheetFileName } from '@/lib/sheetExport';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import type { Product, ProductUnit } from '@/types';

type ProductForm = ProductWriteForm;
type StockFilter = 'all' | 'low' | 'out' | 'inactive';
type ProductSort = 'catalog' | 'bestSellers' | 'runsOut';

/** Sales pace and stock runway look at this many days ending today. */
const SALES_PERIOD_DAYS = 30;
const NO_SALES: ProductSalesRow[] = [];

const NO_PRODUCTS: Product[] = [];

const emptyForm = (): ProductForm => ({
  name: '',
  name_uz: '',
  name_ru: '',
  name_en: '',
  category: '',
  sale_price: '',
  cost_price: '',
  current_stock: '',
  low_stock_threshold: String(LOW_STOCK_DEFAULT),
  tracks_inventory: true,
  is_ingredient: false,
  unit: 'pcs',
  is_active: true,
});

function productCategory(value: string | null | undefined): string {
  return String(value ?? '').trim();
}

export default function ProductsPage() {
  const sectionTabs = useSectionTabs('bar');
  const t = useTranslations('products');
  const tc = useTranslations('common');
  const { selectedClubId, role: currentRole, businessDayStartHour, featureAccess } = useClub();
  const businessToday = useBusinessToday(businessDayStartHour);
  const { locale } = useAppLocale();
  const { showToast, toastElement } = useToast();
  const { confirm, confirmDialog } = useConfirm();
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  /** Product shown read-only, for members who cannot edit the catalog. */
  const [viewingId, setViewingId] = useState<string | null>(null);
  const [form, setForm] = useState<ProductForm>(emptyForm());
  const [loadedCostPrice, setLoadedCostPrice] = useState<PrefilledAmount | null>(null);
  const [loadedSalePrice, setLoadedSalePrice] = useState<PrefilledAmount | null>(null);
  const [loadedNames, setLoadedNames] = useState<ProductLanguageNames | null>(null);
  /** The tech card (263) as the owner changed it in the form; null while it is the saved one. */
  const [recipeDraft, setRecipeDraft] = useState<RecipeFormLine[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [pictureUploading, setPictureUploading] = useState(false);
  const [formError, setFormError] = useState('');
  const [salePriceError, setSalePriceError] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [search, setSearch] = useState('');
  // A product picked in the command palette opens the catalog narrowed to it.
  usePageSearch('products', setSearch);
  const [stockFilter, setStockFilter] = useState<StockFilter>('all');
  const [reordering, setReordering] = useState(false);
  const [sort, setSort] = useState<ProductSort>('catalog');
  const [movingId, setMovingId] = useState<string | null>(null);

  const isOwner = currentRole === 'owner';
  /** The bar's money for the same days the sales tiles count. */
  const salesDetailsHref = currentRole && canAccessPath(currentRole, featureAccess, '/bar-money-details')
    ? moneyDetailsHref('bar', { from: salesPeriodStart(businessToday, SALES_PERIOD_DAYS), to: businessToday })
    : undefined;
  const canManageInventory = currentRole === 'owner' || currentRole === 'admin';
  const canAdd = canAddProduct(currentRole);
  /** Admins edit the catalog but do not add to it: they are told whom to ask. */
  const mustAskOwnerToAdd = canManageInventory && !canAdd;

  const fetchProducts = useCallback(async (): Promise<Product[]> => {
    if (!selectedClubId) return NO_PRODUCTS;
    const result = await fetchProductsOrdered(createClient(), selectedClubId);
    if (result.error) throw new Error(result.error.message);
    return result.data ?? [];
  }, [selectedClubId]);
  const productsQuery = useClubQuery(fetchProducts, NO_PRODUCTS);
  const { data: catalog, setData: setProducts, loading, error: loadError, reload: loadProducts } = productsQuery;
  // A product with a tech card costs what its ingredients cost now (263), not the price typed in the catalog.
  const recipesQuery = useRecipes(selectedClubId, catalog);
  const recipes = recipesQuery.data;
  const products = useMemo(() => withRecipeCosts(catalog, recipes), [catalog, recipes]);
  const ingredients = useMemo(() => products.filter((product) => product.is_ingredient), [products]);
  const recipeLines = useMemo(() => recipeDraft ?? recipeFormLines(editingId ? recipes[editingId] : undefined), [editingId, recipeDraft, recipes]);
  // Sales only decorate the catalog: a failed read leaves the columns empty.
  const fetchSales = useCallback(async (): Promise<ProductSalesRow[]> => {
    if (!selectedClubId) return NO_SALES;
    return loadProductSales(createClient(), selectedClubId, { from: salesPeriodStart(businessToday, SALES_PERIOD_DAYS), to: businessToday });
  }, [selectedClubId, businessToday]);
  const salesQuery = useClubQuery(fetchSales, NO_SALES);
  const ingredientUse = useIngredientUse(selectedClubId, catalog, salesPeriodStart(businessToday, SALES_PERIOD_DAYS), businessToday);
  const sales = useMemo(() => buildProductSalesSummary(products, withIngredientUse(salesQuery.data, ingredientUse)), [ingredientUse, products, salesQuery.data]);
  const hasSales = sales.countedDays > 0;
  const bestSeller = useMemo(() => {
    let best: Product | null = null;
    let bestIncome = 0;
    for (const product of products) {
      const income = sales.byProduct.get(product.id)?.income ?? 0;
      if (income > bestIncome) { best = product; bestIncome = income; }
    }
    return best;
  }, [products, sales]);
  const viewingProduct = viewingId ? products.find((product) => product.id === viewingId) ?? null : null;
  const productIndexById = useMemo(() => new Map(products.map((product, index) => [product.id, index])), [products]);

  // An open editor belongs to the previous club's product; never save it
  // against the newly selected club.
  useEffect(() => {
    setModalOpen(false);
    setEditingId(null);
    setReordering(false);
  }, [selectedClubId]);

  const categoryOptions = useMemo(() => {
    return Array.from(new Set(products.map((product) => productCategory(product.category)).filter(Boolean)))
      .sort((a, b) => a.localeCompare(b));
  }, [products]);

  const filteredProducts = useMemo(() => {
    if (reordering) return products;
    const matching = products.filter((product) => {
      if (selectedCategory && productCategory(product.category) !== selectedCategory) return false;
      if (!matchesProductSearch(search, productSearchNames(product), product.category)) return false;
      if (stockFilter === 'inactive') return !product.is_active;
      if (stockFilter === 'all') return true;
      if (!product.is_active || product.tracks_inventory === false) return false;
      const level = stockLevel(product.current_stock, product.low_stock_threshold);
      return stockFilter === 'out' ? level === 'out' : level === 'low';
    });
    if (sort === 'bestSellers') {
      const income = (product: Product) => sales.byProduct.get(product.id)?.income ?? 0;
      return [...matching].sort((a, b) => income(b) - income(a));
    }
    if (sort === 'runsOut') {
      // Products with no runway (unsold or made to order) go last.
      const days = (product: Product) => sales.byProduct.get(product.id)?.daysLeft ?? Number.POSITIVE_INFINITY;
      return [...matching].sort((a, b) => days(a) - days(b));
    }
    return matching;
  }, [products, selectedCategory, search, stockFilter, reordering, sort, sales]);
  // With every category in view, the catalog reads as one section per category.
  /** The catalog as filtered and sorted on screen, by main name, with the 30-day sales beside each product. */
  function exportProducts(): ExportFile {
    const rows = filteredProducts.map((product) => {
      const insight = sales.byProduct.get(product.id);
      return [
        product.name,
        product.category ?? '',
        product.is_ingredient ? null : product.sale_price,
        product.cost_price,
        product.tracks_inventory === false ? null : product.current_stock,
        insight?.sold ?? 0,
        insight?.income ?? 0,
        product.is_active ? { value: t('active'), tone: 'success' as const } : { value: t('inactive'), tone: 'muted' as const },
      ];
    });
    const currency = tc('currency');
    return {
      fileName: sheetFileName('products', businessToday),
      sheets: [{
        name: t('catalog'),
        period: formatDate(businessToday, locale),
        columns: [
          { header: t('name') },
          { header: t('category') },
          { header: `${t('salePrice')} (${currency})`, type: 'money' },
          { header: `${t('costPrice')} (${currency})`, type: 'money' },
          { header: t('currentStock'), type: 'number' },
          { header: t('soldColumn', { days: SALES_PERIOD_DAYS }), type: 'number', total: true },
          { header: `${t('salesIncome')} (${currency})`, type: 'money', total: true },
          { header: tc('status') },
        ],
        rows,
      }],
    };
  }

  const showSections = !reordering && sort === 'catalog' && !selectedCategory && categoryOptions.length > 0;
  const productSections = useMemo(
    () => (showSections ? groupByCategory(filteredProducts, (product) => product.category) : undefined),
    [showSections, filteredProducts],
  );

  useEffect(() => {
    if (!selectedCategory) return;
    const categoryExists = products.some((product) => productCategory(product.category) === selectedCategory);
    if (!categoryExists) setSelectedCategory('');
  }, [products, selectedCategory]);

  function openAdd() {
    if (!canAdd) return;
    setEditingId(null);
    setForm(emptyForm());
    setLoadedCostPrice(null);
    setLoadedSalePrice(null);
    setLoadedNames(null);
    setRecipeDraft(null);
    setFormError('');
    setSalePriceError('');
    setModalOpen(true);
  }

  function openEdit(p: Product) {
    if (!canManageInventory || p.is_deleted) return;
    const costPrefill = prefillAmount(p.cost_price);
    const salePrefill = prefillAmount(p.sale_price);
    setEditingId(p.id);
    setLoadedCostPrice(costPrefill);
    setLoadedSalePrice(salePrefill);
    setLoadedNames(productLanguageNames(p));
    setRecipeDraft(null);
    setForm({
      name: p.name,
      name_uz: p.name_uz ?? '',
      name_ru: p.name_ru ?? '',
      name_en: p.name_en ?? '',
      category: p.category ?? '',
      sale_price: salePrefill?.input ?? '',
      cost_price: costPrefill?.input ?? '',
      current_stock: String(p.current_stock),
      low_stock_threshold: String(resolveLowStockThreshold(p.low_stock_threshold)),
      tracks_inventory: p.tracks_inventory !== false,
      is_ingredient: p.is_ingredient === true,
      unit: p.unit ?? 'pcs',
      is_active: p.is_active,
    });
    setFormError('');
    setSalePriceError('');
    setModalOpen(true);
  }

  function set(field: keyof ProductForm, value: string | boolean) {
    setForm((prev) => ({ ...prev, [field]: value }));
    if (field === 'sale_price' || field === 'is_active') setSalePriceError('');
  }

  const costOfIngredient = (id: string) => ingredients.find((ingredient) => ingredient.id === id)?.cost_price;
  /** What the edited product's saved card costs now; 0 without a card, or while its ingredients were never bought. */
  const savedCardCost = recipeUnitCost((editingId && recipes[editingId]) || [], costOfIngredient);

  function changeRecipe(lines: RecipeFormLine[]) {
    setRecipeDraft(lines);
    // Clearing a card that costs nothing brings back the cost the catalog holds, on screen too.
    if (lines.length === 0 && savedCardCost === 0 && !isPrefilledAmountEdited(form.cost_price, loadedCostPrice)) {
      const stored = prefillAmount(catalog.find((product) => product.id === editingId)?.cost_price);
      setLoadedCostPrice(stored);
      setForm((prev) => ({ ...prev, cost_price: stored?.input ?? '' }));
    }
  }

  /** Why an ingredient cannot be deleted or made inactive yet (263), or null for any other error. */
  function retireRefusal(error: { hint?: string } | null): string | null {
    if (error?.hint === 'ingredient_in_recipe') return t('ingredientInRecipe');
    return error?.hint === 'ingredient_used_today' ? t('ingredientUsedToday') : null;
  }

  async function handleSave(event?: React.FormEvent) {
    event?.preventDefault();
    if (!canManageInventory) return;
    if (!editingId && !canAdd) {
      setFormError(t('ownerOnlyAdd'));
      return;
    }
    const existingProduct = editingId ? products.find((product) => product.id === editingId) : null;
    // Only archived (deleted) products are read-only in the database; an
    // inactive product can be edited and reactivated.
    if (existingProduct?.is_deleted) {
      setFormError(t('inactiveEditBlocked'));
      return;
    }

    const validation = validateProductForm(form);
    if (!selectedClubId || validation === 'name_required') {
      setFormError(tc('required'));
      return;
    }
    if (validation === 'sale_price_required') {
      setSalePriceError(t('salePriceRequired'));
      return;
    }
    // The tech card (263) is the owner's, and one that could not be read is never saved over.
    const savesRecipe = isOwner && !form.tracks_inventory && recipeDraft !== null && !recipesQuery.error
      && recipeFormChanged(recipeDraft, editingId ? recipes[editingId] : undefined);
    const recipeError = savesRecipe ? validateRecipeForm(recipeLines) : null;
    if (recipeError) {
      setFormError(t(`recipe.${recipeError}`));
      return;
    }
    setSaving(true);
    setFormError('');

    const supabase = createClient();
    /** Before 235 only the language names cannot be saved: say so instead of blaming the connection. */
    const failure = (error: { code?: string; message?: string; hint?: string }) => {
      const refusal = retireRefusal(error);
      if (refusal) return refusal;
      if (error.code === 'PGRST204' ? /is_ingredient|unit/.test(error.message ?? '') : isMissingDatabaseColumn(error, 'is_ingredient')) return t('ingredientMigrationRequired');
      return t(isMissingProductNames(error) ? 'languageNamesMigrationRequired' : 'saveFailed');
    };
    let err: string | null = null;
    let savedId = editingId;
    if (editingId) {
      // A card that cost nothing (its ingredients were never bought) leaves the catalog's cost alone.
      const clearsRecipe = savesRecipe && recipeLines.length === 0 && savedCardCost > 0;
      const payload = buildProductUpdatePayload(form, { isOwner, loadedCostPrice, loadedSalePrice, loadedNames, clearsRecipe });
      const { data: updated, error: e } = await supabase
        .from('products')
        .update(payload)
        .eq('club_id', selectedClubId)
        .eq('id', editingId)
        .select('id');
      // RLS silently filters rows the user may not update; zero rows is a failure.
      err = e ? failure(e) : (updated?.length ?? 0) === 0 ? t('saveNoRows') : null;
    } else {
      const payload = buildProductInsertPayload(form, { isOwner });
      const maxSortOrder = products.reduce(
        (max, product, index) => Math.max(max, product.sort_order ?? index + 1),
        0,
      );
      let added = await supabase.from('products').insert({
        ...payload,
        club_id: selectedClubId,
        sort_order: maxSortOrder + 1,
      }).select('id');
      if (isMissingSortOrder(added.error)) {
        added = await supabase.from('products').insert({ ...payload, club_id: selectedClubId }).select('id');
      }
      err = added.error ? failure(added.error) : null;
      savedId = added.data?.[0]?.id ?? null;
    }

    if (!err && savesRecipe && savedId) {
      const { error: recipeFailure } = await supabase.rpc('set_product_recipe', {
        p_club_id: selectedClubId,
        p_product_id: savedId,
        p_items: recipeRpcItems(recipeLines),
      });
      if (recipeFailure) {
        // The product itself is saved: go on editing it, so saving again only sends the card.
        err = t(isMissingDatabaseFunction(recipeFailure, 'set_product_recipe') ? 'ingredientMigrationRequired' : 'recipe.saveFailed');
        setEditingId(savedId);
        void loadProducts({ silent: true });
      }
    }

    setSaving(false);
    if (err) {
      setFormError(err);
    } else {
      announceActivity(selectedClubId);
      setModalOpen(false);
      showToast(t('success'));
      await Promise.all([loadProducts({ silent: true }), savesRecipe ? recipesQuery.reload({ silent: true }) : undefined]);
    }
  }

  async function handleDelete() {
    if (!editingId || !isOwner || !selectedClubId) return;
    const product = products.find((item) => item.id === editingId);
    const remainingStock = product && product.tracks_inventory !== false ? product.current_stock : 0;
    const confirmed = await confirm({
      title: t('deleteProduct'),
      description: remainingStock > 0
        ? t('deleteConfirmWithStock', { amount: product ? amountOf(product, remainingStock) : formatNumber(remainingStock) })
        : t('deleteConfirm'),
      confirmLabel: tc('delete'),
      tone: 'danger',
    });
    if (!confirmed) return;

    setDeleting(true);
    setFormError('');

    const supabase = createClient();
    const { data, error: deleteError } = await supabase
      .from('products')
      .update({
        is_deleted: true,
        is_active: false,
        deleted_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('club_id', selectedClubId)
      .eq('id', editingId)
      .select('id')
      .single();

    setDeleting(false);
    if (deleteError || !data) {
      // Raw database text is untranslated and may name internals.
      setFormError(retireRefusal(deleteError) ?? tc('error'));
      return;
    }

    announceActivity(selectedClubId);
    setModalOpen(false);
    showToast(t('deleted'));
    await loadProducts({ silent: true });
  }

  async function moveProduct(productId: string, direction: -1 | 1) {
    if (!canManageInventory || !selectedClubId || movingId) return;
    const currentIndex = products.findIndex((product) => product.id === productId);
    const targetIndex = currentIndex + direction;
    if (currentIndex < 0 || targetIndex < 0 || targetIndex >= products.length) return;

    const plan = planProductReorder(products, currentIndex, targetIndex);
    if (!plan) return;
    const sortOrderById = new Map(plan.writes.map((write) => [write.id, write.sort_order]));
    const byId = new Map(products.map((product) => [product.id, product]));

    setMovingId(productId);
    setProducts(plan.order.flatMap((id) => {
      const product = byId.get(id);
      if (!product) return [];
      const sortOrder = sortOrderById.get(id);
      return sortOrder === undefined ? [product] : [{ ...product, sort_order: sortOrder }];
    }));

    try {
      const { error: moveError } = await updateProductSortOrders(createClient(), selectedClubId, plan.writes);
      if (moveError) {
        showToast(isMissingSortOrder(moveError) ? t('sortOrderMigrationRequired') : tc('error'), 'error');
        await loadProducts({ silent: true });
      }
    } catch {
      showToast(tc('error'), 'error');
      await loadProducts({ silent: true });
    } finally {
      setMovingId(null);
    }
  }

  const stockFilterOptions: Array<{ value: StockFilter; label: string }> = [
    { value: 'all', label: tc('all') },
    { value: 'low', label: t('lowStock') },
    { value: 'out', label: t('outOfStock') },
    { value: 'inactive', label: tc('inactive') },
  ];
  const sortOptions: Array<{ value: ProductSort; label: string }> = [
    { value: 'catalog', label: t('sortCatalog') },
    { value: 'bestSellers', label: t('sortBestSellers') },
    { value: 'runsOut', label: t('sortRunsOut') },
  ];
  const categoryChipOptions: SegmentedOption<string>[] = [
    { value: '', label: t('allCategories') },
    ...categoryOptions.map((category) => ({ value: category, label: category })),
  ];
  const editingProduct = editingId ? products.find((product) => product.id === editingId) : undefined;
  const editingInactive = Boolean(editingProduct && !editingProduct.is_active && !editingProduct.is_deleted);
  const editingArchived = Boolean(editingProduct?.is_deleted);
  /** The cost follows the tech card while there is one (263). */
  const costFromRecipe = !form.tracks_inventory && recipeLines.length > 0;
  const recipeCost = recipeUnitCost(completeRecipeLines(recipeLines), costOfIngredient);
  /** Grams and millilitres are bought by their total: neither cost nor stock is typed here (263). */
  const costFromPurchases = costsByPurchase(form);
  /** An amount of a product in what it is counted in: "12 units", or "500 g" of an ingredient. */
  const amountOf = (product: Product, count: number) => ((product.unit ?? 'pcs') === 'pcs'
    ? t('stockUnits', { count: formatNumber(count) })
    : `${formatNumber(count)} ${tc(`productUnits.${product.unit ?? 'pcs'}`)}`);

  // With an empty catalog the empty state carries the primary "Add product".
  const catalogEmpty = !loading && !loadError && products.length === 0;

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('title')}
        tabs={sectionTabs}
        action={canAdd ? (
          <Button variant={catalogEmpty ? 'outline' : 'primary'} onClick={openAdd} icon={<Plus size={16} aria-hidden="true" />}>{t('addProduct')}</Button>
        ) : undefined}
      />

      {/* An empty catalog says it in its empty state instead. */}
      {mustAskOwnerToAdd && !catalogEmpty && <InlineAlert size="sm">{t('ownerOnlyAdd')}</InlineAlert>}

      {loading ? (
        <SkeletonStatus><ProductsSkeleton columns={canManageInventory ? 7 : 5} /></SkeletonStatus>
      ) : loadError && products.length === 0 ? (
        <LoadErrorAlert onRetry={() => void loadProducts()}>
          {t('loadFailed')}
        </LoadErrorAlert>
      ) : products.length === 0 ? (
        <Card>
          <EmptyState
            icon={Package}
            title={t('emptyTitle')}
            description={canAdd ? t('emptyBody') : mustAskOwnerToAdd ? t('ownerOnlyAdd') : undefined}
            action={canAdd ? (
              <Button onClick={openAdd} icon={<Plus size={16} aria-hidden="true" />}>{t('addProduct')}</Button>
            ) : undefined}
          />
        </Card>
      ) : (
        <div className="space-y-5">
          {/* A failed silent reload keeps the catalog on screen; retry quietly. */}
          {loadError && (
            <LoadErrorAlert onRetry={() => void loadProducts({ silent: true })}>
              {t('loadFailed')}
            </LoadErrorAlert>
          )}
          {/* The sales read lands after the catalog: hold the card's place so the list does not jump. */}
          {salesQuery.loading && !hasSales && <ProductSalesSkeleton />}
          {hasSales && (
            <section className="space-y-3" aria-label={t('salesTitle', { days: SALES_PERIOD_DAYS })}>
              <SectionHeading
                size="sm"
                title={t('salesTitle', { days: SALES_PERIOD_DAYS })}
                description={t('salesDaysCounted', { count: sales.countedDays })}
              />
              <div className={cn(metricGridClassName, 'stagger lg:grid-cols-4')}>
                <MetricCard href={salesDetailsHref} icon={ShoppingCart} accent="bar" label={t('salesUnits')} value={formatNumber(sales.sold)} />
                <MetricCard href={salesDetailsHref} icon={Banknote} tone="success" label={t('salesIncome')} value={<MetricMoney amount={sales.income} />} />
                <MetricCard
                  href={salesDetailsHref}
                  icon={TrendingUp}
                  label={sales.marginPercent === null ? t('salesProfit') : `${t('salesProfit')} · ${t('salesMargin', { percent: formatNumber(sales.marginPercent) })}`}
                  tone={toneForAmount(sales.profit)}
                  value={<MetricMoney amount={sales.profit} />}
                />
                <MetricCard
                  icon={Trophy}
                  accent="bar"
                  label={t('salesTop')}
                  value={bestSeller ? productDisplayName(bestSeller, locale) : '—'}
                  onClick={bestSeller ? () => (canManageInventory ? openEdit(bestSeller) : setViewingId(bestSeller.id)) : undefined}
                />
              </div>
            </section>
          )}
          <Card padding="none" className="overflow-hidden">
            <CardHeader className="space-y-4">
              <SectionHeading
                title={t('catalog')}
                description={<span role="status">{t('resultCount', { count: filteredProducts.length, total: products.length })}</span>}
                action={(
                  <div className="flex flex-wrap items-center gap-2">
                  <ExportButton size="sm" build={exportProducts} disabled={filteredProducts.length === 0} />
                  {canManageInventory && (
                  <Button
                    variant={reordering ? 'primary' : 'outline'}
                    size="sm"
                    aria-pressed={reordering}
                    disabled={Boolean(movingId)}
                    onClick={() => setReordering(!reordering)}
                    icon={reordering ? <Check size={16} aria-hidden="true" /> : <ListOrdered size={16} aria-hidden="true" />}
                  >
                    {t(reordering ? 'finishReordering' : 'reorder')}
                  </Button>
                  )}
                  </div>
                )}
              />
              {reordering ? (
                <InlineAlert variant="info">{t('reorderHelp')}</InlineAlert>
              ) : (
                <>
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
                    {/* The heading already announces the result count (PROD-R11). */}
                    <ProductSearchBox
                      className="lg:max-w-md lg:flex-1"
                      value={search}
                      onChange={setSearch}
                      placeholder={t('search')}
                      count={filteredProducts.length}
                      total={products.length}
                      announce={false}
                    />
                    <SegmentedControl variant="chips" label={t('currentStock')} options={stockFilterOptions} value={stockFilter} onChange={setStockFilter} />
                  </div>
                  {categoryOptions.length > 0 && (
                    <SegmentedControl variant="chips" label={t('category')} options={categoryChipOptions} value={selectedCategory} onChange={setSelectedCategory} />
                  )}
                  {hasSales && (
                    <SegmentedControl variant="chips" label={t('sortLabel')} options={sortOptions} value={sort} onChange={setSort} />
                  )}
                </>
              )}
            </CardHeader>

            <DataTable
              mobileCards
              bare
              label={t('catalog')}
              keyExtractor={(r) => r.id}
              data={filteredProducts}
              groups={productSections?.map((section) => ({
                key: section.category || '__uncategorized',
                rows: section.items,
                header: (
                  <span className="flex items-center gap-2">
                    {section.category || tc('uncategorized')}
                    <span className="font-normal text-gray-500">{tc('productCount', { count: section.items.length })}</span>
                  </span>
                ),
              }))}
              stickyHeader
              onRowClick={reordering ? undefined : canManageInventory ? openEdit : (product) => setViewingId(product.id)}
              rowClassName={(r) => (r.is_deleted ? 'cursor-default' : undefined)}
              minWidth={reordering ? 760 : hasSales ? 760 : 640}
              emptyState={(
                <EmptyState
                  compact
                  icon={Package}
                  title={search.trim() && !selectedCategory && stockFilter === 'all' ? tc('noSearchMatches', { query: search.trim() }) : t('noResults')}
                  action={(
                    <Button variant="outline" size="sm" onClick={() => { setSearch(''); setSelectedCategory(''); setStockFilter('all'); }}>
                      {t('clearFilters')}
                    </Button>
                  )}
                />
              )}
              columns={[
                {
                  key: 'name',
                  header: t('name'),
                  className: 'min-w-[200px]',
                  render: (r) => (
                    <span className="flex items-center gap-3">
                      <ProductImage name={r.name} category={r.category} size="sm" />
                      <span className={cn('min-w-0 break-words font-medium', r.is_active ? 'text-gray-900' : 'text-gray-500')}>
                        {productDisplayName(r, locale)}
                        {!reordering && <ProductAlsoNamed product={r} query={search} category={r.category} />}
                        {r.is_ingredient && <Badge variant="outline" size="sm" className="ml-2">{t('ingredient')}</Badge>}
                      </span>
                    </span>
                  ),
                },
                ...(canManageInventory && reordering ? [{
                  key: 'sort_order',
                  header: t('order'),
                  render: (r: Product) => {
                    const index = productIndexById.get(r.id) ?? -1;
                    return (
                      <div className="flex items-center gap-1">
                        <IconButton
                          size="sm"
                          label={t('moveUp')}
                          icon={<ArrowUp size={15} />}
                          disabled={Boolean(movingId) || index <= 0}
                          loading={movingId === r.id}
                          onClick={() => moveProduct(r.id, -1)}
                        />
                        <IconButton
                          size="sm"
                          label={t('moveDown')}
                          icon={<ArrowDown size={15} />}
                          disabled={Boolean(movingId) || index === -1 || index >= products.length - 1}
                          onClick={() => moveProduct(r.id, 1)}
                        />
                      </div>
                    );
                  },
                }] : []),
                ...(reordering || (!selectedCategory && !showSections) ? [{
                  key: 'category',
                  header: t('category'),
                  className: 'hidden lg:table-cell',
                  render: (r: Product) => (r.category ? <Badge variant="neutral">{r.category}</Badge> : <span className="text-gray-300">—</span>),
                }] : []),
                {
                  key: 'sale_price',
                  header: `${t('salePrice')} (${tc('currency')})`,
                  align: 'right',
                  className: 'whitespace-nowrap',
                  cellClassName: 'font-medium text-gray-900',
                  render: (r) => (r.is_ingredient ? <span className="text-gray-500">—</span> : formatCurrency(r.sale_price)),
                },
                {
                  key: 'cost_price',
                  header: `${t('costPrice')} (${tc('currency')})`,
                  align: 'right',
                  className: 'hidden whitespace-nowrap lg:table-cell',
                  cellClassName: 'text-gray-600',
                  render: (r) => formatUnitCurrency(r.cost_price),
                },
                ...(hasSales && !reordering ? [{
                  key: 'sold',
                  header: t('soldColumn', { days: SALES_PERIOD_DAYS }),
                  align: 'right' as const,
                  className: 'whitespace-nowrap',
                  render: (r: Product) => {
                    const insight = sales.byProduct.get(r.id);
                    if (r.is_ingredient && insight?.used) return <span className="text-gray-600">{t('usedAmount', { amount: amountOf(r, insight.used) })}</span>;
                    if (!insight || insight.sold === 0) return <span className="text-gray-500">—</span>;
                    return (
                      <span className="inline-flex flex-col sm:items-end">
                        <span className="font-medium text-gray-900">{t('stockUnits', { count: formatNumber(insight.sold) })}</span>
                        <span className="text-xs text-gray-500">{formatCurrency(insight.income)} {tc('currency')}</span>
                      </span>
                    );
                  },
                }] : []),
                {
                  key: 'current_stock',
                  header: t('currentStock'),
                  align: 'right',
                  className: 'whitespace-nowrap',
                  render: (r) => {
                    if (r.tracks_inventory === false) return <Badge variant="outline">{t('madeToOrder')}</Badge>;
                    const quantity = amountOf(r, r.current_stock);
                    const level = stockLevel(r.current_stock, r.low_stock_threshold);
                    const badge = level === 'out'
                      ? <Badge variant="danger">{t('outOfStock')} · {quantity}</Badge>
                      : level === 'low'
                        ? <Badge variant="warning">{t('lowStock')} · {quantity}</Badge>
                        : <Badge variant="neutral">{quantity}</Badge>;
                    // How long the stock on hand lasts at the recent sales pace.
                    const daysLeft = r.is_active && level !== 'out' ? sales.byProduct.get(r.id)?.daysLeft ?? null : null;
                    if (daysLeft === null || reordering) return badge;
                    return (
                      <span className="inline-flex flex-col gap-1 sm:items-end">
                        {badge}
                        <span className={cn('text-xs', daysLeft <= 3 ? 'font-medium text-warning-700' : 'text-gray-500')}>
                          {t('daysLeft', { count: formatNumber(daysLeft) })}
                        </span>
                      </span>
                    );
                  },
                },
                {
                  key: 'is_active',
                  header: tc('active'),
                  className: 'hidden sm:table-cell',
                  render: (r) => (
                    <Badge variant={r.is_active ? 'success' : 'neutral'}>{r.is_active ? tc('active') : tc('inactive')}</Badge>
                  ),
                },
                ...(canManageInventory ? [{
                  key: 'actions',
                  header: <span className="sr-only">{tc('actions')}</span>,
                  align: 'right' as const,
                  className: 'w-14',
                  render: (r: Product) => (
                    <IconButton
                      variant="ghost"
                      size="sm"
                      label={`${tc('edit')}: ${productDisplayName(r, locale)}`}
                      icon={<Pencil size={15} aria-hidden="true" />}
                      disabled={Boolean(r.is_deleted)}
                      title={r.is_deleted ? t('inactiveEditBlocked') : `${tc('edit')}: ${productDisplayName(r, locale)}`}
                      onClick={(event) => { event.stopPropagation(); openEdit(r); }}
                    />
                  ),
                }] : []),
              ]}
            />
          </Card>
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? t('editProduct') : t('addProduct')}
        locked={saving || deleting || pictureUploading}
        footer={(
          <>
            {editingId && isOwner && (
              <Button variant="dangerOutline" onClick={handleDelete} loading={deleting} loadingLabel={tc('loading')} disabled={saving || pictureUploading} className="sm:mr-auto" icon={<Trash2 size={16} aria-hidden="true" />}>
                {t('deleteProduct')}
              </Button>
            )}
            <Button variant="outline" onClick={() => setModalOpen(false)} disabled={saving || deleting || pictureUploading}>{tc('cancel')}</Button>
            <Button type="submit" form="product-form" loading={saving} loadingLabel={tc('saving')} disabled={deleting || pictureUploading || editingArchived}>{tc('save')}</Button>
          </>
        )}
      >
        <form id="product-form" onSubmit={handleSave} className="space-y-4">
          {editingArchived && <InlineAlert variant="warning">{t('inactiveEditBlocked')}</InlineAlert>}
          {editingInactive && <InlineAlert variant="info">{t('inactiveEditHint')}</InlineAlert>}
          {isOwner && editingProduct && !editingArchived && (
            <ProductPictureField
              name={editingProduct.name}
              typedName={form.name}
              category={editingProduct.category}
              disabled={saving || deleting}
              onUploadingChange={setPictureUploading}
              onResult={(result) => showToast(t(`picture.${result}`), result === 'saved' ? undefined : 'error')}
            />
          )}
          <Field label={t('name')} htmlFor="product-name" required>
            {/* The form still starts at the name, not at the picture button above it. */}
            <Input id="product-name" type="text" autoFocus required maxLength={120} value={form.name} onChange={(e) => set('name', e.target.value)} />
          </Field>
          <ProductNameFields values={form} mainName={form.name.trim()} isOwner={isOwner} onChange={set} />
          <Field label={t('category')} htmlFor="product-category">
            <Input id="product-category" type="text" maxLength={80} list="product-category-options" value={form.category} onChange={(e) => set('category', e.target.value)} />
            <datalist id="product-category-options">
              {categoryOptions.map((category) => <option key={category} value={category} />)}
            </datalist>
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field
              label={t('salePrice')}
              htmlFor="product-sale-price"
              required={form.is_active && !form.is_ingredient}
              error={salePriceError || undefined}
              hint={form.is_ingredient ? t('ingredientNoSalePrice') : undefined}
            >
              <CurrencyInput id="product-sale-price" value={form.is_ingredient ? '' : form.sale_price} disabled={form.is_ingredient} onValueChange={(value) => set('sale_price', value)} trailingAddon={tc('currency')} />
            </Field>
            <Field
              label={t('costPrice')}
              htmlFor="product-cost-price"
              labelAddon={!isOwner ? <Lock size={12} className="text-gray-400" aria-hidden="true" /> : undefined}
              hint={costFromRecipe ? t('recipe.costFromCard') : costFromPurchases ? t('costFromPurchases') : !isOwner ? t('ownerOnlyCostPrice') : undefined}
            >
              <CurrencyInput id="product-cost-price" value={costFromRecipe ? formatUnitCurrency(recipeCost) : form.cost_price} disabled={!isOwner || costFromRecipe || costFromPurchases} onValueChange={(value) => set('cost_price', value)} trailingAddon={tc('currency')} />
            </Field>
            <Field
              label={t('currentStock')}
              htmlFor="product-current-stock"
              labelAddon={(!isOwner || editingId) ? <Lock size={12} className="text-gray-400" aria-hidden="true" /> : undefined}
              hint={editingId ? t('stockManagedByLedger') : costFromPurchases ? t('stockFromPurchases') : !form.tracks_inventory ? t('madeToOrderStockHelp') : !isOwner ? t('ownerOnlyStock') : undefined}
            >
              <Input
                id="product-current-stock"
                type="text"
                inputMode="numeric"
                value={!editingId && costFromPurchases ? '' : form.current_stock}
                disabled={!isOwner || Boolean(editingId) || !form.tracks_inventory || costFromPurchases}
                onChange={(e) => set('current_stock', cleanQuantityInput(e.target.value))}
              />
            </Field>
            <Field label={t('lowStockThreshold')} htmlFor="product-low-stock">
              <Input
                id="product-low-stock"
                type="text"
                inputMode="numeric"
                value={form.low_stock_threshold}
                disabled={!form.tracks_inventory}
                onChange={(e) => set('low_stock_threshold', cleanQuantityInput(e.target.value))}
              />
            </Field>
          </div>
          <Card tone="muted" padding="sm">
            <Checkbox
              id="made_to_order"
              checked={!form.tracks_inventory}
              disabled={!isOwner || Boolean(editingId)}
              onChange={(e) => setForm((prev) => ({ ...prev, tracks_inventory: !e.target.checked, is_ingredient: e.target.checked ? false : prev.is_ingredient, unit: e.target.checked ? 'pcs' : prev.unit }))}
              label={t('madeToOrder')}
              description={(
                <>
                  <span>{t('madeToOrderHelp')}</span>
                  {editingId
                    ? <span className="mt-1 block">{t('trackingModeLockedAfterCreation')}</span>
                    : !isOwner && <span className="mt-1 block">{t('ownerOnlyTrackingMode')}</span>}
                </>
              )}
            />
          </Card>
          {/* An ingredient is chosen when the product is added; later the form only says so. */}
          {isOwner && (!editingId || form.is_ingredient) && (
            <Card tone="muted" padding="sm" className="space-y-3">
              <Checkbox
                id="is_ingredient"
                checked={Boolean(form.is_ingredient)}
                disabled={Boolean(editingId)}
                onChange={(e) => {
                  setForm((prev) => ({ ...prev, is_ingredient: e.target.checked, tracks_inventory: e.target.checked ? true : prev.tracks_inventory, unit: 'pcs' }));
                  setSalePriceError('');
                }}
                label={t('ingredient')}
                description={(
                  <>
                    <span>{t('ingredientHelp')}</span>
                    <span className="mt-1 block">{t('ingredientLocked')}</span>
                  </>
                )}
              />
              {form.is_ingredient && (
                <Field label={t('unit')} htmlFor="product-unit">
                  <Select id="product-unit" value={form.unit} disabled={Boolean(editingId)} onChange={(e) => setForm((prev) => ({ ...prev, unit: e.target.value as ProductUnit, cost_price: '' }))}>
                    {PRODUCT_UNITS.map((unit) => <option key={unit} value={unit}>{t(`unitNames.${unit}`)}</option>)}
                  </Select>
                </Field>
              )}
            </Card>
          )}
          {!form.tracks_inventory && (isOwner || recipeLines.length > 0) && (
            <ProductRecipeFields
              lines={recipeLines}
              ingredients={ingredients}
              isOwner={isOwner}
              disabled={saving || deleting || editingArchived || recipesQuery.loading}
              loadFailed={recipesQuery.error}
              onChange={changeRecipe}
            />
          )}
          <Checkbox id="is_active" checked={form.is_active} onChange={(e) => set('is_active', e.target.checked)} label={tc('active')} />

          {formError && <InlineAlert variant="danger">{formError}</InlineAlert>}
        </form>
      </Modal>

      {toastElement}
      <Modal open={Boolean(viewingProduct)} onClose={() => setViewingId(null)} title={viewingProduct ? productDisplayName(viewingProduct, locale) : ''}>
        {viewingProduct && (() => {
          const insight = sales.byProduct.get(viewingProduct.id);
          const tracked = viewingProduct.tracks_inventory !== false;
          const currency = tc('currency');
          const facts: Array<{ label: string; value: string }> = [
            ...(viewingProduct.category ? [{ label: t('category'), value: viewingProduct.category }] : []),
            ...(viewingProduct.is_ingredient ? [{ label: t('ingredient'), value: t(`unitNames.${viewingProduct.unit ?? 'pcs'}`) }]
              : [{ label: t('salePrice'), value: `${formatCurrency(viewingProduct.sale_price)} ${currency}` }]),
            { label: t('costPrice'), value: `${formatUnitCurrency(viewingProduct.cost_price)} ${currency}` },
            ...(viewingProduct.is_ingredient ? [] : [{ label: t('marginPerUnit'), value: `${formatUnitCurrency(viewingProduct.sale_price - viewingProduct.cost_price)} ${currency}` }]),
            tracked
              ? { label: t('currentStock'), value: amountOf(viewingProduct, viewingProduct.current_stock) }
              : { label: t('currentStock'), value: t('madeToOrder') },
            ...(tracked ? [{ label: t('lowStockThreshold'), value: formatNumber(resolveLowStockThreshold(viewingProduct.low_stock_threshold)) }] : []),
            ...(insight && viewingProduct.is_ingredient && insight.used !== undefined ? [
              { label: t('usedColumn', { days: SALES_PERIOD_DAYS }), value: amountOf(viewingProduct, insight.used) },
            ] : []),
            ...(insight && !viewingProduct.is_ingredient ? [
              { label: t('soldColumn', { days: SALES_PERIOD_DAYS }), value: t('stockUnits', { count: formatNumber(insight.sold) }) },
              { label: t('salesIncome'), value: `${formatCurrency(insight.income)} ${currency}` },
              { label: t('salesProfit'), value: `${formatCurrency(insight.profit)} ${currency}` },
            ] : []),
            ...(insight && insight.daysLeft !== null ? [{ label: t('runsOut'), value: t('daysLeft', { count: formatNumber(insight.daysLeft) }) }] : []),
          ];
          return (
            <div className="space-y-5">
              <DetailList items={facts} />
              {tracked && currentRole && canAccessPath(currentRole, featureAccess, '/stock-purchase') && (
                <ButtonLink
                  href={stockPurchaseHref({ id: viewingProduct.id, shortfall: 0 })}
                  variant="secondary"
                  className="w-full"
                  iconRight={<ChevronRight size={15} aria-hidden="true" />}
                >
                  {t('buyThisProduct')}
                </ButtonLink>
              )}
            </div>
          );
        })()}
      </Modal>
      {confirmDialog}
    </div>
  );
}
