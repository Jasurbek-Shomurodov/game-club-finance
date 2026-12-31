'use client';

// Route: /stock-purchase

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { usePathname, useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { announceActivity } from '@/lib/activityNotices';
import { runWithJwtTimingRetry } from '@/lib/supabase/authRetry';
import { useSectionTabs } from '@/components/layout/SectionTabs';
import { useClub } from '@/components/layout/DashboardShell';
import {
  Badge,
  Button,
  ButtonLink,
  Card,
  CardFooter,
  CardHeader,
  CurrencyInput,
  DataTable,
  DatePicker,
  DetailHero,
  DetailList,
  Disclosure,
  EmptyState,
  Field,
  IconButton,
  InlineAlert,
  Input,
  LoadErrorAlert,
  Modal,
  Money,
  PageHeader,
  ProductImage,
  SearchInput,
  SectionHeading,
  Select,
  StatTile,
  TableSkeleton,
  Textarea,
  toneForAmount,
  useConfirm,
  useToast,
} from '@/components/PresentationFoundation';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import { useBusinessToday } from '@/lib/useBusinessToday';
import { useClubQuery } from '@/lib/useClubQuery';
import { canAccessFeature, canReadStockCounts } from '@/lib/permissions';
import {
  loadProductSales,
  loadPurchaseFilterProducts,
  loadPurchasePage,
  loadPurchaseSpendingRows,
} from '@/lib/usecases/inventory';
import type { StockPurchaseWithProduct } from '@/lib/repositories/inventory';
import {
  buildProductSalesSummary,
  withIngredientUse,
  buildPurchaseSuggestions,
  salesPeriodStart,
  type ProductSalesRow,
  type PurchaseSuggestion,
} from '@/lib/calculations/productSales';
import { fetchActiveProductsOrdered, fetchProductIdsByName } from '@/lib/supabase/products';
import { recordStockPurchase } from '@/lib/supabase/stockPurchases';
import { isInsufficientBalanceError } from '@/lib/supabase/errors';
import { isCollectedInsufficientError } from '@/lib/supabase/moneyCollections';
import type { CollectionBalances } from '@/lib/calculations/collectedMoney';
import { autoMoneySourceMove, barTillShortKey } from '@/lib/calculations/moneySourceHeld';
import {
  offersCollectedBarPurchase,
  purchaseHeld,
  purchaseOverHeld,
  suggestedCollectedPurchase,
  type PurchasePaidFrom as PaidFrom,
} from '@/lib/calculations/purchaseMoneySource';
import { loadMoneySourceCollected } from '@/lib/usecases/moneySources';
import {
  isInvalidPurchaseSalePrice,
  isPrefilledAmountEdited,
  prefillAmount,
  resolvePrefilledAmount,
  type PrefilledAmount,
} from '@/lib/productWrites';
import {
  formatCurrency,
  formatDateOnly,
  formatDateTime,
  formatNumber,
  formatUnitCurrency,
  parseCurrencyInput,
  cleanQuantityInput,
} from '@/lib/formatters';
import {
  unitCostOfTotal,
  calculateWeightedAverageCost,
  isWholePositiveStockQuantity,
  resolveLowStockThreshold,
  stockLevel,
} from '@/lib/calculations/stock';
import { classifyStockWriteError, type StockWriteErrorLike } from '@/lib/stockWriteErrors';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  HandCoins,
  Package,
  ShoppingCart,
  Trash2,
} from 'lucide-react';
import { defaultPaymentMethod, isTerminalOwnerOnlyError, spendablePaymentMethods } from '@/lib/paymentMethods';
import { closingStockHref } from '@/lib/detailLinks';
import { productDisplayName } from '@/lib/productNames';
import {
  defaultPurchaseFilters,
  productOptionsInCategory,
  purchaseCategories,
  purchaseDateBounds,
  purchaseFiltersFromParams,
  purchaseFiltersToParams,
  purchasePaymentMethods,
  purchaseProductIds,
  summarizePurchaseSpending,
  type PurchaseFilterProduct,
  type PurchaseHistoryFilters,
  type PurchaseSpendingRow,
} from '@/lib/calculations/purchaseHistory';
import { PurchaseHistoryFilterBar } from '@/components/stock-purchase/PurchaseHistoryFilters';
import { PurchaseSpendingSummary } from '@/components/stock-purchase/PurchaseSpendingSummary';
import { PAYMENT_METHODS, type EntryPaymentMethod, type Product } from '@/types';
import { scrollBehavior } from '@/lib/scroll';
import { useIngredientUnits, useIngredientUse } from '@/components/bar/useIngredients';
import { PurchasePaidFrom } from './PurchasePaidFrom';

const PURCHASES_PAGE_SIZE = 10;
const SEARCH_DEBOUNCE_MS = 300;

type PurchaseWithProduct = StockPurchaseWithProduct;

function parseQuantity(value: string) {
  const parsed = parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

function sanitizePurchaseSearch(value: string) {
  return value.replace(/[,%()*.\\]/g, ' ').trim();
}

function paymentBadgeVariant(method: string): 'success' | 'primary' | 'purple' | 'neutral' {
  if (method === 'cash') return 'success';
  if (method === 'terminal') return 'primary';
  if (method === 'card') return 'purple';
  return 'neutral';
}

interface PurchasePage {
  /** The club these rows belong to; another club's rows are never shown. */
  clubId: string | null;
  rows: PurchaseWithProduct[];
  count: number;
}

const NO_PRODUCTS: Product[] = [];
const EMPTY_PURCHASE_PAGE: PurchasePage = { clubId: null, rows: [], count: 0 };
const NO_FILTER_PRODUCTS: PurchaseFilterProduct[] = [];

interface SpendingRows {
  clubId: string | null;
  rows: PurchaseSpendingRow[];
}
const EMPTY_SPENDING: SpendingRows = { clubId: null, rows: [] };

interface PurchaseForm {
  date: string;
  product_id: string;
  quantity: string;
  cost_price: string;
  sale_price: string;
  /** What the whole quantity cost: asked in place of a unit cost for an ingredient in grams or millilitres (263). */
  total_paid: string;
  payment_method: EntryPaymentMethod;
  paid_from: PaidFrom;
  comment: string;
  /** Catalog prices copied in on product selection; untouched means "keep". */
  cost_prefill: PrefilledAmount | null;
  sale_prefill: PrefilledAmount | null;
}

const emptyItemFields = {
  product_id: '',
  quantity: '',
  cost_price: '',
  sale_price: '',
  total_paid: '',
  comment: '',
  cost_prefill: null,
  sale_prefill: null,
} satisfies Partial<PurchaseForm>;

/** The form paid from another source: collected bar money is the bar's cash, so paying from it pays in cash. */
function withPaidFrom(form: PurchaseForm, paidFrom: PaidFrom): PurchaseForm {
  return { ...form, paid_from: paidFrom, ...(paidFrom === 'collected' ? { payment_method: 'cash' as const } : {}) };
}

/** The form on another day: unless the user picked "Paid from", it starts on the till again and that day's balances decide. */
function onDate(form: PurchaseForm, date: string, sourceTouched: boolean): PurchaseForm {
  return { ...form, date, ...(sourceTouched ? {} : { paid_from: 'till' as const }) };
}

/** Suggestions are sized from the sales of this many days ending today, to cover the next week. */
const SUGGESTION_SALES_DAYS = 30;
const NO_SALES: ProductSalesRow[] = [];

export default function StockPurchasePage() {
  const sectionTabs = useSectionTabs('bar');
  const t = useTranslations('stockPurchase');
  const te = useTranslations('expenses');
  const tc = useTranslations('common');
  const { selectedClubId, businessDayStartHour, enabledPaymentMethods, role, featureAccess } = useClub();
  const canWrite = role === 'owner' || role === 'admin';
  // Terminal money is the owner's to spend (262): the form does not offer it to anyone else.
  const spendableMethods = useMemo(() => spendablePaymentMethods(enabledPaymentMethods, role === 'owner'), [enabledPaymentMethods, role]);
  const { locale } = useAppLocale();
  const { showToast, toastElement } = useToast();
  const { confirm, confirmDialog } = useConfirm();
  const businessToday = useBusinessToday(businessDayStartHour);
  // An untouched form date follows the business day across midnight; a date
  // the user picked is never replaced.
  const dateTouched = useRef(false);
  // `?product=<id>&quantity=<n>` (from the dashboard's running-low list) opens the form on that product.
  const searchParams = useSearchParams();
  const linkedProduct = useRef<{ id: string; quantity: string } | null>(
    searchParams.get('product') ? { id: searchParams.get('product') ?? '', quantity: searchParams.get('quantity') ?? '' } : null,
  );
  // Client id reused across retries of one submit, so a save whose response was
  // lost is recorded once. Cleared on edit and on success.
  const purchaseRequestId = useRef<string | null>(null);
  // The user picked "Paid from" themselves (or the alert's switch): the form no longer moves to where the
  // money is on its own (PUR-R50) until a save succeeds, a reset or a club switch.
  const sourceTouched = useRef(false);

  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [selectedPurchase, setSelectedPurchase] = useState<PurchaseWithProduct | null>(null);
  const [formError, setFormError] = useState('');
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [purchasePage, setPurchasePage] = useState(1);
  const pathname = usePathname();
  // History filters live in the URL so a reload or a shared link keeps them.
  const [historyFilters, setHistoryFilters] = useState<PurchaseHistoryFilters>(
    () => purchaseFiltersFromParams(searchParams, businessToday, enabledPaymentMethods),
  );

  const [form, setForm] = useState<PurchaseForm>(() => ({
    date: businessToday,
    ...emptyItemFields,
    payment_method: defaultPaymentMethod(spendableMethods),
    paid_from: 'till',
  }));

  // Edited values are a different purchase, not a retry of the last attempt.
  useEffect(() => { purchaseRequestId.current = null; }, [form]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const next = query.trim();
      if (next === debouncedQuery) return;
      // Change the query and page together so a search from page 2+ fetches once.
      setDebouncedQuery(next);
      setPurchasePage(1);
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [debouncedQuery, query]);

  const fetchProducts = useCallback(async (): Promise<Product[]> => {
    if (!selectedClubId) return NO_PRODUCTS;
    const supabase = createClient();
    const productsRes = await runWithJwtTimingRetry(
      supabase,
      async () => fetchActiveProductsOrdered(supabase, selectedClubId, { tracksInventoryOnly: true }),
    );
    if (productsRes.error) throw new Error(productsRes.error.message);
    return productsRes.data ?? [];
  }, [selectedClubId]);
  // A slower response for a previously selected club must never replace (or
  // be selected in) the current club's product list.
  const productsQuery = useClubQuery(fetchProducts, NO_PRODUCTS);
  const { loading: productsLoading, error: productsError, reload: loadProducts } = productsQuery;
  // A full load starts from an empty list; a silent reload keeps the current one.
  const products = productsLoading ? NO_PRODUCTS : productsQuery.data;

  // Every product the club ever had, archived ones included: old purchases
  // still point at them, and the category filter needs their categories.
  const fetchFilterProducts = useCallback(async (): Promise<PurchaseFilterProduct[]> => {
    if (!selectedClubId) return NO_FILTER_PRODUCTS;
    const supabase = createClient();
    const result = await runWithJwtTimingRetry(supabase, async () => loadPurchaseFilterProducts(supabase, selectedClubId));
    if (result.error) throw new Error(result.error.message);
    return result.data ?? NO_FILTER_PRODUCTS;
  }, [selectedClubId]);
  const filterProductsQuery = useClubQuery(fetchFilterProducts, NO_FILTER_PRODUCTS);
  const filterProducts = filterProductsQuery.loading ? NO_FILTER_PRODUCTS : filterProductsQuery.data;
  const filterCategories = useMemo(() => purchaseCategories(filterProducts), [filterProducts]);
  const filterProductOptions = useMemo(
    () => productOptionsInCategory(filterProducts, historyFilters.category, locale),
    [filterProducts, historyFilters.category, locale],
  );
  // Category and product filters resolve to ids once the catalog is in.
  const needsFilterProducts = Boolean(historyFilters.category || historyFilters.product);
  const waitingForFilterProducts = needsFilterProducts && filterProductsQuery.loading;
  const filterProductsFailed = needsFilterProducts && filterProductsQuery.error;
  const { period, day, month, from: rangeFrom, to: rangeTo, category, product, paymentMethod } = historyFilters;
  const purchaseScope = useMemo(() => {
    const filters = { period, day, month, from: rangeFrom, to: rangeTo, category, product, paymentMethod };
    return {
      bounds: purchaseDateBounds(filters),
      productIds: purchaseProductIds(filterProducts, filters),
      paymentMethods: purchasePaymentMethods(filters),
    };
  }, [category, day, filterProducts, month, paymentMethod, period, product, rangeFrom, rangeTo]);

  /** The text search as an `or` filter; `none` when it can match nothing. */
  const resolveSearch = useCallback(async (
    supabase: ReturnType<typeof createClient>,
    clubId: string,
    isCurrent: () => boolean,
  ): Promise<{ search: string | null; none: boolean }> => {
    if (!debouncedQuery) return { search: null, none: false };
    const paymentSearch = sanitizePurchaseSearch(debouncedQuery);
    // Match the purchase's product by name across the whole club catalog,
    // including inactive and archived products that still have receipts.
    const matches = await runWithJwtTimingRetry(
      supabase,
      async () => fetchProductIdsByName(supabase, clubId, debouncedQuery),
    );
    if (matches.error) throw new Error(matches.error.message);
    if (!isCurrent()) return { search: null, none: true };
    const filters: string[] = [];
    // payment_method holds one of three known values: match them in memory
    // instead of an ilike the database cannot index.
    const paymentMethods = paymentSearch
      ? PAYMENT_METHODS.filter((method) => method.includes(paymentSearch.toLowerCase()))
      : [];
    if (paymentMethods.length) filters.push(`payment_method.in.(${paymentMethods.join(',')})`);
    if (matches.data.length) filters.push(`product_id.in.(${matches.data.join(',')})`);
    // A query that matches no product and sanitises to no payment text (for
    // example "%") lists nothing rather than the whole club.
    return filters.length ? { search: filters.join(','), none: false } : { search: null, none: true };
  }, [debouncedQuery]);

  const fetchSpending = useCallback(async (isCurrent: () => boolean): Promise<SpendingRows> => {
    if (!selectedClubId) return EMPTY_SPENDING;
    if (purchaseScope.productIds?.length === 0) return { clubId: selectedClubId, rows: [] };
    const supabase = createClient();
    const { search, none } = await resolveSearch(supabase, selectedClubId, isCurrent);
    if (none) return { clubId: selectedClubId, rows: [] };
    // Every matching row, past Supabase's 1,000-row cap, so the totals are whole.
    const result = await runWithJwtTimingRetry(supabase, async () => loadPurchaseSpendingRows(supabase, selectedClubId, { ...purchaseScope, search }));
    if (result.error) throw new Error(result.error.message);
    return { clubId: selectedClubId, rows: result.data ?? [] };
  }, [purchaseScope, resolveSearch, selectedClubId]);
  const spendingQuery = useClubQuery(waitingForFilterProducts ? null : fetchSpending, EMPTY_SPENDING);
  const spendingRows = spendingQuery.data.clubId === selectedClubId ? spendingQuery.data.rows : EMPTY_SPENDING.rows;
  // Ingredients are bought in pieces, grams or millilitres (263); everything else in pieces.
  const ingredientUnits = useIngredientUnits(selectedClubId);
  const spending = useMemo(() => summarizePurchaseSpending(spendingRows, ingredientUnits), [ingredientUnits, spendingRows]);
  const unitLabel = (productId: string) => tc(`productUnits.${ingredientUnits.get(productId) ?? 'pcs'}`);

  const fetchPurchases = useCallback(async (isCurrent: () => boolean): Promise<PurchasePage> => {
    if (!selectedClubId) return EMPTY_PURCHASE_PAGE;
    const from = (purchasePage - 1) * PURCHASES_PAGE_SIZE;
    const to = from + PURCHASES_PAGE_SIZE - 1;
    if (purchaseScope.productIds?.length === 0) return { clubId: selectedClubId, rows: [], count: 0 };
    const supabase = createClient();
    const { search, none } = await resolveSearch(supabase, selectedClubId, isCurrent);
    if (none) return { clubId: selectedClubId, rows: [], count: 0 };

    const { data, error, count } = await runWithJwtTimingRetry(
      supabase,
      async () => loadPurchasePage(supabase, selectedClubId, { ...purchaseScope, search }, { from, to }),
    );
    if (error) throw new Error(error.message);
    return { clubId: selectedClubId, rows: data ?? [], count: count ?? 0 };
  }, [purchasePage, purchaseScope, resolveSearch, selectedClubId]);
  const purchasesQuery = useClubQuery(waitingForFilterProducts ? null : fetchPurchases, EMPTY_PURCHASE_PAGE);
  // A club switch clears the list at once; paging keeps the old rows dimmed.
  const { rows: purchases, count: purchaseCount } = purchasesQuery.data.clubId === selectedClubId ? purchasesQuery.data : EMPTY_PURCHASE_PAGE;
  const purchasesLoading = purchasesQuery.loading || waitingForFilterProducts;
  const purchasesError = purchasesQuery.error || filterProductsFailed;
  const { reload: reloadPurchaseRows } = purchasesQuery;
  const { reload: reloadFilterProducts } = filterProductsQuery;
  const loadPurchases = useCallback(async () => {
    if (filterProductsFailed) await reloadFilterProducts();
    else await reloadPurchaseRows();
  }, [filterProductsFailed, reloadFilterProducts, reloadPurchaseRows]);

  function changeHistoryFilters(next: PurchaseHistoryFilters) {
    // Change the filters and page together so a filter from page 2+ fetches once.
    setHistoryFilters(next);
    setPurchasePage(1);
  }

  // Mirror the filters into the URL without a navigation; other parameters stay.
  useEffect(() => {
    const current = window.location.search.replace(/^\?/, '');
    const next = purchaseFiltersToParams(historyFilters, current).toString();
    if (next !== current) window.history.replaceState(null, '', next ? `${pathname}?${next}` : pathname);
  }, [historyFilters, pathname]);

  // A different club has different products: never carry a product, prices or
  // comment from the previous club into this form.
  // Category and product filters name the previous club's catalog too; the
  // first run keeps the ones a link or reload brought in.
  const filtersClubId = useRef(selectedClubId);
  useEffect(() => {
    setPurchasePage(1);
    setFormError('');
    dateTouched.current = false;
    sourceTouched.current = false;
    setForm((prev) => ({ ...prev, ...emptyItemFields, paid_from: 'till' }));
    if (filtersClubId.current !== selectedClubId) {
      if (filtersClubId.current) setHistoryFilters((prev) => ({ ...prev, category: '', product: '' }));
      filtersClubId.current = selectedClubId;
    }
  }, [selectedClubId]);

  useEffect(() => {
    if (dateTouched.current) return;
    setForm((prev) => (prev.date === businessToday ? prev : onDate(prev, businessToday, sourceTouched.current)));
  }, [businessToday, selectedClubId]);

  useEffect(() => {
    setForm((prev) => (spendableMethods.some((method) => method === prev.payment_method)
      ? prev
      : { ...prev, payment_method: defaultPaymentMethod(spendableMethods) }));
  }, [spendableMethods]);

  // What to buy: only for someone who records purchases and may read the counts
  // the pace comes from. A failed sales read just leaves the suggestions out.
  const canSuggest = canWrite && canReadStockCounts(role, featureAccess);
  const loadSales = useCallback(async (): Promise<ProductSalesRow[]> => (
    loadProductSales(createClient(), selectedClubId, { from: salesPeriodStart(businessToday, SUGGESTION_SALES_DAYS), to: businessToday })
  ), [selectedClubId, businessToday]);
  const salesQuery = useClubQuery(selectedClubId && canSuggest ? loadSales : null, NO_SALES);
  // An ingredient is never sold: what tech cards used of it is its pace (263).
  const ingredientUse = useIngredientUse(canSuggest ? selectedClubId : null, products, salesPeriodStart(businessToday, SUGGESTION_SALES_DAYS), businessToday);
  const salesSummary = useMemo(
    () => (salesQuery.error || salesQuery.loading ? null : buildProductSalesSummary(products, withIngredientUse(salesQuery.data, ingredientUse))),
    [ingredientUse, products, salesQuery.data, salesQuery.error, salesQuery.loading],
  );
  const suggestions = useMemo(() => buildPurchaseSuggestions(products, salesSummary), [products, salesSummary]);

  // What the bar till and collected bar money can pay on the purchase's day, for everyone who records one:
  // the database refuses more from either (203, 255). Whoever collects money (or the owner) may pay from
  // collected bar money (203); the choice is offered while it can pay something on the day.
  const canPayFromCollected = canWrite && (role === 'owner' || canAccessFeature(role, featureAccess, 'collection'));
  const loadBalances = useCallback(async (): Promise<CollectionBalances | null> => (
    selectedClubId ? loadMoneySourceCollected(createClient(), selectedClubId, form.date) : null
  ), [form.date, selectedClubId]);
  const balancesQuery = useClubQuery<CollectionBalances | null>(canWrite ? loadBalances : null, null);
  const fromCollected = form.paid_from === 'collected';
  // While the day's balances load, the figures on hand are the previous date's: neither show nor check
  // them. Unknown balances never block: the database decides.
  const balancesLoading = balancesQuery.loading;
  const balances = balancesLoading || balancesQuery.error ? null : balancesQuery.data;
  // The choice stays on screen while another day's balances load.
  const showPaidFrom = offersCollectedBarPurchase(canPayFromCollected, { date: form.date, balances: balancesQuery.data }, fromCollected);
  // The till holds nothing and collected bar money does (PUR-R50). Not while the balances are re-read
  // after a save, so it never acts on old ones.
  const suggestedCollected = balancesQuery.refreshing ? null : suggestedCollectedPurchase({
    paidFrom: form.paid_from, paymentMethod: form.payment_method, canPayFromCollected, date: form.date, balances,
  });
  const moveToCollected = suggestedCollected !== null;
  useEffect(() => {
    if (!moveToCollected) return;
    const move = autoMoneySourceMove(
      { source: 'collected_bar', method: 'cash', offered: true },
      // A request id exists only once an attempt was sent with it (`handleSubmit`): its retry stays that purchase.
      { touched: sourceTouched.current, busy: saving, requestSent: purchaseRequestId.current !== null },
    );
    if (move) setForm((prev) => withPaidFrom(prev, 'collected'));
  }, [moveToCollected, saving]);

  const selectedProduct = products.find((product) => product.id === form.product_id) ?? null;
  // A history row carries its product's name only; the catalogue names the category its picture is drawn from.
  const categoryByProductId = useMemo(() => new Map(products.map((product) => [product.id, product.category])), [products]);
  /** Each catalogue product's name in the app's language; its picture goes by the main one. */
  const shownNameByProductId = useMemo(() => new Map(products.map((product) => [product.id, productDisplayName(product, locale)])), [locale, products]);
  const purchasedProductName = (purchase: PurchaseWithProduct, missing = '—') => (purchase.products ? productDisplayName(purchase.products, locale) : missing);
  const selectedInsight = selectedProduct ? salesSummary?.byProduct.get(selectedProduct.id) : undefined;
  const quantity = parseQuantity(form.quantity);
  /** Grams and millilitres are bought by the total: their unit cost is rarely a whole sum (PUR-R55). */
  const paysByTotal = selectedProduct?.is_ingredient === true && (selectedProduct.unit ?? 'pcs') !== 'pcs';
  const totalPaid = parseCurrencyInput(form.total_paid);
  const costPrice = paysByTotal ? unitCostOfTotal(totalPaid, quantity) : resolvePrefilledAmount(form.cost_price, form.cost_prefill);
  const salePrice = form.sale_price
    ? resolvePrefilledAmount(form.sale_price, form.sale_prefill)
    : selectedProduct?.sale_price ?? 0;
  // Send a sale price only when the user changed it: the purchase trigger
  // copies a non-null price onto the catalog and would otherwise overwrite a
  // newer catalog price with this page's stale copy.
  const requestedSalePrice = form.sale_price && isPrefilledAmountEdited(form.sale_price, form.sale_prefill)
    ? parseCurrencyInput(form.sale_price)
    : null;
  const totalCost = paysByTotal ? totalPaid : quantity * costPrice;
  const overHeld = purchaseOverHeld(totalCost, form.paid_from, { date: form.date, balances });
  const totalSaleValue = quantity * salePrice;
  const estimatedProfit = quantity * (salePrice - costPrice);
  const savedSalePrice = selectedProduct?.sale_price ?? 0;
  const salePriceChanged = !!selectedProduct && salePrice !== savedSalePrice;
  const projectedAverageCost = selectedProduct
    ? calculateWeightedAverageCost({
        currentStock: selectedProduct.current_stock,
        currentCostPrice: selectedProduct.cost_price,
        purchasedQuantity: quantity,
        purchaseCostPrice: costPrice,
      })
    : 0;

  const selectedProductLevel = selectedProduct
    ? stockLevel(selectedProduct.current_stock, selectedProduct.low_stock_threshold)
    : null;
  /** An ingredient has no sale price (263): the form asks for none and shows no sale figures. */
  const isIngredient = selectedProduct?.is_ingredient === true;
  const selectedUnit = tc(`productUnits.${selectedProduct?.unit ?? 'pcs'}`);
  const perUnit = t('perUnit', { unit: selectedUnit });
  const formDisabled = !canWrite;
  const noTrackedProducts = !productsLoading && !productsError && products.length === 0;

  // A list with grams or millilitres (263) says what each such price is for in its row, not in the heading.
  const isMeasured = (purchase: PurchaseWithProduct) => (ingredientUnits.get(purchase.product_id) ?? 'pcs') !== 'pcs';
  const historyPriceHeader = (price: 'costPrice' | 'salePrice') => (purchases.some(isMeasured) ? t(price) : `${t(price)} (${t('perPcs')})`);

  const purchasePageCount = Math.max(1, Math.ceil(purchaseCount / PURCHASES_PAGE_SIZE));
  const purchaseRangeFrom = purchaseCount === 0 ? 0 : (purchasePage - 1) * PURCHASES_PAGE_SIZE + 1;
  const purchaseRangeTo = Math.min(purchasePage * PURCHASES_PAGE_SIZE, purchaseCount);
  const currency = tc('currency');

  function set<K extends keyof PurchaseForm>(field: K, value: PurchaseForm[K]) {
    if (field === 'date') dateTouched.current = true;
    setForm((prev) => (field === 'date' ? onDate(prev, value as string, sourceTouched.current) : { ...prev, [field]: value }));
    setFormError('');
  }

  function choosePaidFrom(paidFrom: PaidFrom) {
    sourceTouched.current = true;
    setForm((prev) => withPaidFrom(prev, paidFrom));
    setFormError('');
  }

  /** Why the chosen source cannot pay: the till's says how its sales get into it, and names collected bar money only to whoever may pay from it. */
  const shortText = () => (fromCollected ? t('collectedBarInsufficient') : te(barTillShortKey(canPayFromCollected)));

  function writeErrorMessage(writeError: StockWriteErrorLike, fallback: string) {
    if (isTerminalOwnerOnlyError(writeError)) return tc('terminalOwnerOnly');
    switch (classifyStockWriteError(writeError)) {
      case 'permission':
      case 'adminPastDate':
      case 'adjustmentOwnerOnly':
        return t('errorPermission');
      case 'futureDate': return t('errorFutureDate');
      case 'productUnavailable': return t('errorProductUnavailable');
      case 'notFound': return t('errorNotFound');
      case 'insufficientStock': return t('errorInsufficientStock');
      case 'invalid':
      case 'laterCountInvalid':
        return t('errorInvalid');
      default: return fallback;
    }
  }

  /** Clears the item fields after a save but keeps the date and payment method. */
  function clearItemFields() {
    setForm((prev) => ({ ...prev, ...emptyItemFields }));
    setFormError('');
  }

  function resetForm() {
    dateTouched.current = false;
    sourceTouched.current = false;
    setForm({
      date: businessToday,
      ...emptyItemFields,
      payment_method: defaultPaymentMethod(spendableMethods),
      paid_from: 'till',
    });
    setFormError('');
  }

  function selectProduct(productId: string) {
    const product = products.find((item) => item.id === productId);
    setFormError('');
    setForm((prev) => {
      if (!product) return { ...prev, product_id: productId };
      // Fractional weighted-average costs are shown exactly and, while left
      // untouched, submitted exactly instead of as rounded whole sums.
      const costPrefill = prefillAmount(product.cost_price);
      const salePrefill = product.is_ingredient ? null : prefillAmount(product.sale_price);
      return {
        ...prev,
        product_id: productId,
        cost_price: costPrefill?.input ?? '',
        total_paid: '',
        sale_price: salePrefill?.input ?? '',
        cost_prefill: costPrefill,
        sale_prefill: salePrefill,
      };
    });
  }

  /** Puts a suggested product and its quantity into the form; prices come from the product as usual. */
  function applySuggestion(item: PurchaseSuggestion) {
    selectProduct(item.id);
    setForm((prev) => ({ ...prev, quantity: String(item.shortfall) }));
    document.getElementById('stock-purchase-form')?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
  }

  useEffect(() => {
    const linked = linkedProduct.current;
    if (!linked || !canWrite || !products.some((product) => product.id === linked.id)) return;
    linkedProduct.current = null;
    selectProduct(linked.id);
    if (/^\d+$/.test(linked.quantity) && Number(linked.quantity) > 0) {
      setForm((prev) => ({ ...prev, quantity: linked.quantity }));
    }
    document.getElementById('stock-purchase-form')?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
    // selectProduct reads the current products; it runs once, when they first arrive.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products, canWrite]);

  async function reloadAfterMutation(nextPage: number) {
    // Independent reads: run them together instead of one after the other.
    const spendingReload = spendingQuery.reload({ silent: true });
    // A purchase, or its deletion, moves what the till or collected bar money holds.
    void balancesQuery.reload({ silent: true });
    if (nextPage === purchasePage) {
      await Promise.all([loadProducts({ silent: true }), loadPurchases(), spendingReload]);
    } else {
      setPurchasePage(nextPage);
      await Promise.all([loadProducts({ silent: true }), spendingReload]);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canWrite) return;
    if (!selectedClubId || !form.product_id || !form.quantity || !(paysByTotal ? form.total_paid : form.cost_price)) {
      setFormError(tc('required'));
      return;
    }

    if (!isWholePositiveStockQuantity(quantity)) {
      setFormError(t('quantityWholePositive'));
      return;
    }

    if (isInvalidPurchaseSalePrice(requestedSalePrice)) {
      setFormError(t('salePricePositive'));
      return;
    }

    // The database refuses an over-limit purchase too; the client check waits for the day's balances.
    if (overHeld) {
      setFormError(shortText());
      return;
    }

    setSaving(true);
    setFormError('');

    const supabase = createClient();
    let err: StockWriteErrorLike | null = null;
    try {
      const result = await recordStockPurchase(supabase, {
        requestId: (purchaseRequestId.current ??= crypto.randomUUID()),
        clubId: selectedClubId,
        date: form.date,
        productId: form.product_id,
        quantity,
        costPrice,
        salePrice: requestedSalePrice,
        paymentMethod: fromCollected ? 'cash' : form.payment_method,
        comment: form.comment.trim() || null,
        paidFromCollected: fromCollected,
      });
      err = result.error;
    } catch {
      err = { message: 'network' };
    }

    setSaving(false);

    if (err) {
      // Money was spent meanwhile: say so and show what is left now.
      if (isCollectedInsufficientError(err) || isInsufficientBalanceError(err)) {
        setFormError(shortText());
        void balancesQuery.reload({ silent: true });
        return;
      }
      setFormError(err.code === '55000' ? t('purchaseBlockedByClosing') : writeErrorMessage(err, t('saveFailed')));
      if (classifyStockWriteError(err) === 'productUnavailable') void loadProducts({ silent: true });
      return;
    }

    announceActivity(selectedClubId);
    purchaseRequestId.current = null;
    sourceTouched.current = false;
    clearItemFields();
    showToast(t('success'));
    await reloadAfterMutation(1);
  }

  async function handleDeletePurchase(purchase: PurchaseWithProduct) {
    if (!selectedClubId || !canWrite) return;
    const confirmed = await confirm({
      title: tc('delete'),
      description: t('deleteConfirmDetailed', {
        product: purchasedProductName(purchase),
        quantity: formatNumber(purchase.quantity),
        unit: unitLabel(purchase.product_id),
        date: formatDateOnly(purchase.date, locale),
      }),
      confirmLabel: tc('delete'),
      tone: 'danger',
    });
    if (!confirmed) return;

    setDeletingId(purchase.id);

    const supabase = createClient();
    let deleteError: StockWriteErrorLike | null = null;
    try {
      const result = await supabase.rpc('delete_stock_purchase', {
        p_club_id: selectedClubId,
        p_purchase_id: purchase.id,
      });
      deleteError = result.error;
    } catch {
      deleteError = { message: 'network' };
    }

    setDeletingId(null);

    if (deleteError) {
      showToast(deleteError.code === '55000' ? t('deleteBlockedByClosing') : writeErrorMessage(deleteError, t('deleteFailed')), 'error');
      if (classifyStockWriteError(deleteError) === 'notFound') await reloadAfterMutation(purchasePage);
      return;
    }

    announceActivity(selectedClubId);
    showToast(t('deleteSuccess'));
    const nextPage = purchases.length === 1 && purchasePage > 1 ? purchasePage - 1 : purchasePage;
    await reloadAfterMutation(nextPage);
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('title')}
        tabs={sectionTabs}
      />

      {!canWrite && (
        <InlineAlert variant="info" title={t('viewerReadOnlyTitle')}>{t('viewerReadOnlyBody')}</InlineAlert>
      )}

      {productsError && (
        <LoadErrorAlert retrying={productsLoading} onRetry={() => void loadProducts()}>
          {t('productsLoadFailed')}
        </LoadErrorAlert>
      )}

      {noTrackedProducts && (
        <Card>
          <EmptyState
            icon={Package}
            title={t('noTrackedProductsTitle')}
            description={t('noTrackedProductsBody')}
            action={<ButtonLink href="/products" variant="primary">{t('goToProducts')}</ButtonLink>}
          />
        </Card>
      )}

      {/* With no tracked product there is nothing to buy: the empty state above stands in for the form. */}
      {!noTrackedProducts && (
      <div className={selectedProduct ? 'grid gap-5 2xl:grid-cols-[minmax(0,1fr)_480px]' : 'grid gap-5'}>
        <Card as="form" id="stock-purchase-form" onSubmit={handleSubmit}>
          <SectionHeading title={t('addStockPurchase')} className="mb-5" />

          <div className="grid gap-4 md:grid-cols-2">
            <Field label={t('date')} required>
              <DatePicker ariaLabel={t('date')} value={form.date} max={businessToday} disabled={formDisabled} onChange={(value) => set('date', value)} />
            </Field>

            <Field label={t('product')} htmlFor="purchase-product" required>
              <Select
                id="purchase-product"
                className="font-semibold"
                value={form.product_id}
                onChange={(event) => selectProduct(event.target.value)}
                disabled={formDisabled || productsLoading}
                required
              >
                <option value="">{productsLoading ? tc('loading') : t('selectProduct')}</option>
                {products.map((product) => (
                  <option key={product.id} value={product.id}>{productDisplayName(product, locale)}</option>
                ))}
              </Select>
            </Field>

            <Field label={t('quantity')} htmlFor="purchase-quantity" required>
              <Input
                id="purchase-quantity"
                type="text"
                inputMode="numeric"
                className="font-semibold"
                trailingAddon={selectedUnit}
                value={form.quantity}
                disabled={formDisabled}
                onChange={(event) => set('quantity', cleanQuantityInput(event.target.value))}
                required
              />
            </Field>

            {paysByTotal ? (
            <Field
              label={t('totalPaid')}
              htmlFor="purchase-total"
              required
              hint={costPrice > 0
                ? t('unitCostWorkedOut', { cost: formatUnitCurrency(costPrice), currency, unit: selectedUnit })
                : t('totalPaidHint', { unit: selectedUnit })}
            >
              <CurrencyInput
                id="purchase-total"
                className="font-semibold"
                trailingAddon={currency}
                value={form.total_paid}
                disabled={formDisabled}
                onValueChange={(value) => set('total_paid', value)}
                required
              />
            </Field>
            ) : (
            <Field label={`${t('costPrice')} (${perUnit})`} htmlFor="purchase-cost" required>
              <CurrencyInput
                id="purchase-cost"
                className="font-semibold"
                trailingAddon={currency}
                value={form.cost_price}
                disabled={formDisabled}
                onValueChange={(value) => set('cost_price', value)}
                required
              />
            </Field>
            )}

            {!isIngredient && (
            <Field label={`${t('salePrice')} (${perUnit})`} htmlFor="purchase-sale" hint={salePriceChanged ? `${t('currentSavedPrice')} ${formatCurrency(savedSalePrice)} ${currency}` : undefined}>
              <CurrencyInput
                id="purchase-sale"
                className="font-semibold"
                trailingAddon={currency}
                value={form.sale_price}
                disabled={formDisabled}
                onValueChange={(value) => set('sale_price', value)}
              />
            </Field>
            )}

            <Field
              label={t('paymentMethod')}
              htmlFor="purchase-payment"
              hint={!fromCollected && spendableMethods.length < enabledPaymentMethods.length ? tc('terminalOwnerOnly') : undefined}
              required
            >
              <Select
                id="purchase-payment"
                className="font-semibold"
                value={fromCollected ? 'cash' : form.payment_method}
                disabled={formDisabled || fromCollected}
                onChange={(event) => set('payment_method', event.target.value as EntryPaymentMethod)}
              >
                {(fromCollected ? ['cash' as const] : spendableMethods).map((method) => (
                  <option key={method} value={method}>{tc(`paymentMethods.${method}`)}</option>
                ))}
              </Select>
            </Field>

            <PurchasePaidFrom
              paidFrom={form.paid_from}
              onChange={choosePaidFrom}
              choice={showPaidFrom}
              held={purchaseHeld(form.paid_from, { date: form.date, balances })}
              loading={balancesLoading}
              disabled={formDisabled}
              suggested={suggestedCollected}
            />

            <Field label={t('comment')} htmlFor="purchase-comment" className="md:col-span-2">
              <Textarea
                id="purchase-comment"
                rows={2}
                maxLength={250}
                placeholder={t('commentPlaceholder')}
                value={form.comment}
                disabled={formDisabled}
                onChange={(event) => set('comment', event.target.value)}
              />
            </Field>
          </div>

          <Card tone="muted" padding="sm" className="mt-5">
            <p className="text-xs font-medium text-gray-500">{t('purchaseSummary')}</p>
            <div className="mt-2 grid grid-cols-1 divide-y divide-gray-200 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
              <StatTile variant="flat" size="sm" className="py-2 sm:pr-4 sm:py-0" label={t('totalCost')} value={formatCurrency(totalCost)} unit={currency} />
              {!isIngredient && (
                <>
                  <StatTile variant="flat" size="sm" className="py-2 sm:px-4 sm:py-0" label={t('totalSaleValue')} value={formatCurrency(totalSaleValue)} unit={currency} />
                  <StatTile variant="flat" size="sm" className="py-2 sm:px-4 sm:py-0" label={t('estimatedProfit')} value={formatCurrency(estimatedProfit)} unit={currency} tone={toneForAmount(estimatedProfit)} />
                </>
              )}
            </div>
            {selectedProduct && quantity > 0 && costPrice > 0 && (
              <p className="mt-3 text-sm text-gray-600">
                {t('newAverageBuyPrice')} <span className="font-semibold tabular-nums text-gray-900">{formatUnitCurrency(projectedAverageCost)} {currency}</span>
              </p>
            )}
          </Card>

          {(formError || overHeld) && <InlineAlert variant="danger" className="mt-3">{formError || shortText()}</InlineAlert>}

          <div className="mt-5 flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
            <Button type="button" variant="ghost" onClick={resetForm} disabled={saving || formDisabled}>
              {t('reset')}
            </Button>
            <Button type="submit" loading={saving} loadingLabel={tc('saving')} disabled={formDisabled || overHeld} icon={<Check size={17} aria-hidden="true" />}>
              {t('submit')}
            </Button>
          </div>

          <Disclosure summary={t('howItWorks')} className="-ml-3 mt-4 text-sm">
            <ul className="mt-2 space-y-1 pl-8 text-gray-600">
              {[t('hintStock'), t('hintClosing'), t('hintProfit')].map((hint) => (
                <li key={hint} className="list-disc">{hint}</li>
              ))}
            </ul>
          </Disclosure>
        </Card>

        {selectedProduct && (
          <Card as="aside">
            <SectionHeading
              title={t('productInfo')}
              badge={selectedProductLevel === 'out'
                ? <Badge variant="danger">{t('outOfStock')}</Badge>
                : selectedProductLevel === 'low'
                  ? <Badge variant="warning">{t('lowStock')}</Badge>
                  : selectedProductLevel === 'ok'
                    ? <Badge variant="success">{t('inStock')}</Badge>
                    : undefined}
              className="mb-5"
            />

            <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
              <ProductImage name={selectedProduct.name} category={selectedProduct.category} size="lg" />
              <div className="min-w-0">
                <p className="break-words text-xl font-bold tracking-tight text-gray-950">{productDisplayName(selectedProduct, locale)}</p>
                {!isIngredient && (
                  <p className="mt-2 text-sm text-gray-600">
                    {t('salePriceLabel')} <span className="font-semibold tabular-nums text-gray-900">{formatCurrency(salePrice)} {currency}</span>
                  </p>
                )}
                <p className="mt-1 text-sm text-gray-600">
                  {t('costPriceLabel')} <span className="font-semibold tabular-nums text-gray-900">{formatUnitCurrency(selectedProduct.cost_price)} {currency}</span>
                </p>
                {quantity > 0 && costPrice > 0 && (
                  <p className="mt-1 text-sm text-gray-600">
                    {t('newAvgCost')} <span className="font-semibold tabular-nums text-gray-900">{formatUnitCurrency(projectedAverageCost)} {currency}</span>
                  </p>
                )}
              </div>
            </div>

            <Card tone="muted" padding="sm" className="mt-5">
              <div className="grid grid-cols-2 gap-3">
                <StatTile variant="flat" size="sm" label={t('currentStock')} value={formatNumber(selectedProduct.current_stock)} unit={selectedUnit} tone={selectedProductLevel === 'out' ? 'danger' : selectedProductLevel === 'low' ? 'warning' : 'default'} />
                <StatTile variant="flat" size="sm" label={t('lowStockAlert')} value={formatNumber(resolveLowStockThreshold(selectedProduct.low_stock_threshold))} unit={selectedUnit} />
                <StatTile variant="flat" size="sm" label={t('stockValue')} value={formatCurrency(selectedProduct.current_stock * selectedProduct.cost_price)} unit={currency} className="col-span-2 border-t border-gray-200 pt-3" />
                {selectedInsight && (
                  <>
                    <StatTile variant="flat" size="sm" label={t(isIngredient ? 'usedRecently' : 'soldRecently', { days: SUGGESTION_SALES_DAYS })} value={formatNumber(isIngredient ? selectedInsight.used ?? 0 : selectedInsight.sold)} unit={selectedUnit} className="border-t border-gray-200 pt-3" />
                    <StatTile variant="flat" size="sm" label={t('stockLasts')} value={selectedInsight.daysLeft === null || selectedProduct.current_stock <= 0 ? '—' : t('daysCount', { count: selectedInsight.daysLeft })} className="border-t border-gray-200 pt-3" />
                  </>
                )}
              </div>
            </Card>
          </Card>
        )}
      </div>
      )}

      {/* Below the form: it arrives after the sales load and must not push the form down. */}
      {suggestions.items.length > 0 && (
        <Card as="section" padding="none" className="overflow-hidden" aria-label={t('suggestTitle')}>
          <CardHeader>
            <SectionHeading
              size="sm"
              title={t('suggestTitle')}
              badge={<Badge variant="neutral" size="sm">{suggestions.items.length + suggestions.more}</Badge>}
              description={t('suggestDesc', { days: SUGGESTION_SALES_DAYS })}
            />
          </CardHeader>
          <ul className="divide-y divide-gray-100">
            {suggestions.items.map((item) => (
              <li key={item.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:px-5">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <ProductImage name={item.name} category={categoryByProductId.get(item.id)} size="sm" />
                  <div className="min-w-0">
                    <p className="break-words font-semibold text-gray-900">{shownNameByProductId.get(item.id) ?? item.name}</p>
                    <p className="mt-0.5 text-xs text-gray-500">
                      {item.currentStock > 0 ? t('suggestLeft', { count: formatNumber(item.currentStock) }) : t('outOfStock')}
                      {' · '}
                      {item.used === undefined
                        ? t('suggestSold', { count: formatNumber(item.sold ?? 0), days: SUGGESTION_SALES_DAYS })
                        : t('suggestUsed', { count: formatNumber(item.used), unit: unitLabel(item.id), days: SUGGESTION_SALES_DAYS })}
                    </p>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-3 sm:justify-end">
                  <p className="text-sm tabular-nums text-gray-600">≈ {formatCurrency(item.cost)} {currency}</p>
                  <Button type="button" size="sm" variant="outline" onClick={() => applySuggestion(item)} disabled={saving}>
                    {t('suggestBuy', { count: formatNumber(item.shortfall), unit: unitLabel(item.id) })}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          <CardFooter className="flex flex-wrap items-center justify-between gap-2 text-sm text-gray-600">
            <span>{suggestions.more > 0 ? t('suggestMore', { count: suggestions.more }) : ''}</span>
            <span>{t('suggestTotal')}: <span className="font-semibold tabular-nums text-gray-900">≈ {formatCurrency(suggestions.totalCost)} {currency}</span></span>
          </CardFooter>
        </Card>
      )}

      <Card as="section" padding="none" className="overflow-hidden">
        <CardHeader>
          <SectionHeading
            title={t('recentPurchases')}
            action={(
              <SearchInput
                className="w-full sm:w-72"
                controlSize="sm"
                value={query}
                onChange={setQuery}
                placeholder={t('searchPlaceholder')}
              />
            )}
          />
        </CardHeader>

        <PurchaseHistoryFilterBar
          filters={historyFilters}
          onChange={changeHistoryFilters}
          onClear={() => changeHistoryFilters(defaultPurchaseFilters(businessToday))}
          categories={filterCategories}
          productOptions={filterProductOptions}
          productsLoading={filterProductsQuery.loading}
          paymentMethods={enabledPaymentMethods}
          businessToday={businessToday}
        />

        <PurchaseSpendingSummary
          summary={spending}
          loading={spendingQuery.loading || waitingForFilterProducts}
          error={spendingQuery.error && !filterProductsFailed}
          onRetry={() => void spendingQuery.reload()}
          defaultGrouping={historyFilters.period === 'all' ? 'month' : 'day'}
        />

        {purchasesError && (
          <LoadErrorAlert className="mx-4 mt-4 sm:mx-5" retrying={purchasesLoading} onRetry={() => void loadPurchases()}>
            {t('purchasesLoadFailed')}
          </LoadErrorAlert>
        )}

        {purchasesLoading && purchases.length === 0 ? (
          <TableSkeleton bare rows={6} columns={8} />
        ) : purchasesError && purchases.length === 0 ? null : (
          <DataTable
            mobileCards
            bare
            label={t('recentPurchases')}
            keyExtractor={(row) => row.id}
            onRowClick={setSelectedPurchase}
            data={purchases}
            minWidth={980}
            busy={purchasesLoading}
            emptyState={<EmptyState compact icon={ShoppingCart} title={t('historyEmptyTitle')} description={t('historyEmptyBody')} />}
            columns={[
              { key: 'index', header: '#', className: 'w-12', mobile: 'hidden', render: (_row, index) => <span className="text-gray-500 tabular-nums">{(purchasePage - 1) * PURCHASES_PAGE_SIZE + index + 1}</span> },
              { key: 'date', header: t('date'), mobile: 'title', render: (row) => <span className="font-medium text-gray-900">{formatDateOnly(row.date, locale)}</span> },
              {
                key: 'product',
                header: t('product'),
                render: (row) => (
                  <div className="flex items-center gap-3">
                    <ProductImage name={row.products?.name ?? ''} category={categoryByProductId.get(row.product_id)} size="sm" />
                    <span className="font-semibold text-gray-900">{purchasedProductName(row)}</span>
                  </div>
                ),
              },
              { key: 'quantity', header: t('quantity'), align: 'right', render: (row) => <span className="tabular-nums">{formatNumber(row.quantity)} <span className="text-xs text-gray-500">{unitLabel(row.product_id)}</span></span> },
              { key: 'cost', header: historyPriceHeader('costPrice'), align: 'right', render: (row) => <span className="tabular-nums">{formatUnitCurrency(row.cost_price)}{isMeasured(row) && <span className="text-xs text-gray-500"> {t('perUnit', { unit: unitLabel(row.product_id) })}</span>}</span> },
              { key: 'sale', header: historyPriceHeader('salePrice'), align: 'right', render: (row) => <span className="tabular-nums">{ingredientUnits.has(row.product_id) ? '—' : formatCurrency(row.sale_price ?? row.products?.sale_price ?? 0)}</span> },
              { key: 'total', header: `${t('totalCostHeader')} (${currency})`, align: 'right', render: (row) => <span className="font-semibold tabular-nums text-gray-900">{formatCurrency(row.quantity * row.cost_price)}</span> },
              {
                key: 'payment',
                header: t('payment'),
                align: 'center',
                render: (row) => (
                  <span className="inline-flex flex-col items-center gap-1">
                    <Badge variant={paymentBadgeVariant(row.payment_method)} icon={<CreditCard size={13} aria-hidden="true" />}>
                      {tc.has(`paymentMethods.${row.payment_method}`) ? tc(`paymentMethods.${row.payment_method}` as Parameters<typeof tc>[0]) : row.payment_method}
                    </Badge>
                    {row.paid_from_collected && (
                      <Badge variant="neutral" size="sm" icon={<HandCoins size={12} aria-hidden="true" />}>{t('paidFromCollectedBadge')}</Badge>
                    )}
                  </span>
                ),
              },
              ...(canWrite ? [{
                key: 'actions',
                header: <span className="sr-only">{tc('actions')}</span>,
                align: 'right' as const,
                render: (row: PurchaseWithProduct) => (
                  <IconButton
                    size="sm"
                    variant="danger"
                    label={`${tc('delete')} · ${purchasedProductName(row, '')}`}
                    icon={<Trash2 size={16} />}
                    loading={deletingId === row.id}
                    disabled={Boolean(deletingId)}
                    onClick={() => handleDeletePurchase(row)}
                  />
                ),
              }] : []),
            ]}
          />
        )}

        <CardFooter className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-gray-500" role="status">
            {purchasesLoading ? tc('loading') : t('paginationShowing', { from: purchaseRangeFrom, to: purchaseRangeTo, total: purchaseCount })}
          </p>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={purchasePage <= 1 || purchasesLoading}
              onClick={() => setPurchasePage((page) => Math.max(1, page - 1))}
              icon={<ChevronLeft size={16} aria-hidden="true" />}
            >
              {t('previousPage')}
            </Button>
            <span className="min-w-20 text-center text-sm font-medium text-gray-700 tabular-nums">
              {t('paginationPage', { page: purchasePage, total: purchasePageCount })}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={purchasePage >= purchasePageCount || purchasesLoading}
              onClick={() => setPurchasePage((page) => Math.min(purchasePageCount, page + 1))}
              iconRight={<ChevronRight size={16} aria-hidden="true" />}
            >
              {t('nextPage')}
            </Button>
          </div>
        </CardFooter>
      </Card>

      {toastElement}
      <Modal open={Boolean(selectedPurchase)} onClose={() => setSelectedPurchase(null)} title={t('purchaseDetails')}
        footer={selectedPurchase ? (
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            {canWrite ? (
              <Button
                variant="danger"
                icon={<Trash2 size={16} />}
                loading={deletingId === selectedPurchase.id}
                disabled={Boolean(deletingId)}
                onClick={() => {
                  const row = selectedPurchase;
                  setSelectedPurchase(null);
                  void handleDeletePurchase(row);
                }}
              >
                {tc('delete')}
              </Button>
            ) : <span />}
            <Button variant="secondary" onClick={() => setSelectedPurchase(null)}>{tc('close')}</Button>
          </div>
        ) : undefined}
      >
        {selectedPurchase && (() => {
          const sale = ingredientUnits.has(selectedPurchase.product_id) ? null : selectedPurchase.sale_price ?? selectedPurchase.products?.sale_price ?? null;
          const per = t('perUnit', { unit: unitLabel(selectedPurchase.product_id) });
          const total = selectedPurchase.quantity * selectedPurchase.cost_price;
          const facts: Array<{ label: string; value: string }> = [
            { label: t('date'), value: formatDateOnly(selectedPurchase.date, locale) },
            { label: t('quantity'), value: `${formatNumber(selectedPurchase.quantity)} ${unitLabel(selectedPurchase.product_id)}` },
            { label: `${t('costPrice')} (${per})`, value: `${formatUnitCurrency(selectedPurchase.cost_price)} ${currency}` },
            ...(sale !== null ? [
              { label: `${t('salePrice')} (${per})`, value: `${formatCurrency(sale)} ${currency}` },
              { label: t('purchaseMarginPerUnit'), value: `${formatUnitCurrency(sale - selectedPurchase.cost_price)} ${currency}` },
            ] : []),
            {
              label: t('payment'),
              value: tc.has(`paymentMethods.${selectedPurchase.payment_method}`)
                ? tc(`paymentMethods.${selectedPurchase.payment_method}` as Parameters<typeof tc>[0])
                : selectedPurchase.payment_method,
            },
            ...(selectedPurchase.paid_from_collected ? [{ label: t('paidFrom'), value: t('paidFromCollected') }] : []),
            { label: t('purchaseRecordedAt'), value: formatDateTime(selectedPurchase.created_at, locale) },
            ...(selectedPurchase.comment ? [{ label: t('comment'), value: selectedPurchase.comment }] : []),
          ];
          return (
            <div className="space-y-5">
              <div className="flex items-start gap-3">
                <ProductImage name={selectedPurchase.products?.name ?? ''} category={categoryByProductId.get(selectedPurchase.product_id)} size="lg" />
                <DetailHero
                  className="flex-1"
                  title={purchasedProductName(selectedPurchase)}
                  amount={<Money amount={total} currencyClassName="text-sm font-medium tracking-normal text-gray-500" />}
                  amountLabel={t('totalCostHeader')}
                />
              </div>
              <DetailList items={facts} />
              <ButtonLink href={closingStockHref(selectedPurchase.date)} variant="secondary" className="w-full" iconRight={<ChevronRight size={15} aria-hidden="true" />}>
                {t('purchaseOpenDay')}
              </ButtonLink>
            </div>
          );
        })()}
      </Modal>
      {confirmDialog}
    </div>
  );
}
