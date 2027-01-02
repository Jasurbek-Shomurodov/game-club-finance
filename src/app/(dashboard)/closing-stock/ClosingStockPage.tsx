'use client';

// Route: /closing-stock

import { useState, useEffect, useCallback, useMemo, useRef, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { promotionsForProduct } from '@/lib/promotions';
import { SectionBoundary } from '@/components/layout/SectionBoundary';
import { useSectionTabs } from '@/components/layout/SectionTabs';
import { useLeaveGuard } from '@/components/layout/LeaveGuard';
import { useClub } from '@/components/layout/DashboardShell';
import { useTypingInField } from '@/components/layout/BottomNav';
import {
  ActionMenu,
  Badge,
  Button,
  ButtonLink,
  Card,
  CardHeader,
  DatePicker,
  EmptyState,
  InlineAlert,
  LoadErrorAlert,
  MetricCard,
  MetricGridSkeleton,
  MetricMoney,
  PageHeader,
  SectionHeading,
  SegmentedControl,
  Skeleton,
  SkeletonStatus,
  TableSkeleton,
  metricGridClassName,
  toneForAmount,
  useConfirm,
  useToast,
  type ActionMenuItem,
  type MetricTone,
  type Tone,
} from '@/components/PresentationFoundation';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import { BulkStockUpdateModal } from './BulkStockUpdateModal';
import { ClosingStockIngredients } from './ClosingStockIngredients';
import { ClosingStockGallery, ClosingStockGallerySkeleton, type ClosingStockGallerySection } from './ClosingStockGallery';
import { ClosingStockTable } from './ClosingStockTable';
import { ProductDetailsModal } from './ProductDetailsModal';
import { StockWriteOffModal } from '@/components/stock-adjustments/StockWriteOffModal';
import { groupByCategory } from '@/lib/productSections';
import { productDisplayName, productLanguageNames, productSearchNames } from '@/lib/productNames';
import { matchesProductSearch } from '@/lib/productSearch';
import { cn, isoDateParam } from '@/lib/utils';
import { dayRange, financialAnalysisHref, moneyDetailsHref, productsHref, purchaseHistoryHref, reportsHref } from '@/lib/detailLinks';
import { canAccessPath } from '@/lib/permissions';
import { formatCurrency, formatDateOnly, formatDateTime, formatNumber } from '@/lib/formatters';
import { barDayTotals, writeOffRowsOf } from '@/lib/calculations/barDayView';
import { summarizeStockRow, summarizeStockRows, sumStockUnitsLeft } from '@/lib/calculations/stock';
import { DEFAULT_CLOSING_STOCK_VIEW, readClosingStockView, saveClosingStockView, type ClosingStockView } from '@/lib/closingStockView';
import { unitsLeftToMake } from '@/lib/closingStockRecipes';
import { closingStockRowTotalsInput, isIngredientRow, isReadOnlyClosingStockProduct, normalizeStockCount, type ClosingStockRowData } from '@/lib/closingStock';
import { oldestTypedAt } from '@/lib/closingStockKept';
import { rowStockAdjustment, type StockWriteOffEntry } from '@/lib/stockWriteOffs';
import { WriteOffDetailsModal } from '@/components/stock-adjustments/WriteOffDetailsModal';
import { ProductSearchBox } from '@/components/bar/ProductSearchBox';
import {
  Banknote,
  CalendarX,
  LayoutGrid,
  Package,
  PackageMinus,
  PackagePlus,
  Save,
  Search,
  ShoppingCart,
  Table2,
  TrendingUp,
  type LucideIcon,
} from 'lucide-react';
import { StockGlance, StockGlanceSkeleton, type StockGlanceFigure } from './StockGlance';
import { getBrowserStorage } from './browserStorage';
import { useClosingSheet, type ClosingSheetDay } from './useClosingSheet';
import { useSheetWriteOff } from './useSheetWriteOff';

type RowData = ClosingStockRowData;

/** A "yes" this soon after a question came up is the second tap of a double tap on Save, not an answer. */
const DOUBLE_TAP_MS = 500;

/** Asks until the answer is one: on a phone the question's own button comes up where the Save bar was. */
async function answerToQuestion(ask: () => Promise<boolean>): Promise<boolean> {
  const askedAt = Date.now();
  let confirmed = await ask();
  while (confirmed && Date.now() - askedAt < DOUBLE_TAP_MS) confirmed = await ask();
  return confirmed;
}

function productCategory(value: string | null | undefined): string {
  return String(value ?? '').trim();
}

/** The five headline figures: two to a line on phones, one row from `lg`. */
const KPI_GRID = `${metricGridClassName} sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-5`;

/** In the date picker's place when it failed: the day that is being counted must stay in sight. */
function ShownDate({ label, date }: { label: string; date: string }) {
  const { locale } = useAppLocale();
  return <p className="flex min-h-11 items-center text-sm font-semibold text-gray-950">{label}: {formatDateOnly(date, locale)}</p>;
}

function rowSummary(row: RowData) {
  return summarizeStockRow(closingStockRowTotalsInput(row));
}

/** A row's closing stock at cost, shown under its cost in the table and on its card. */
function rowStockValue(row: RowData): number {
  return normalizeStockCount(row.closingStock) * row.product.cost_price;
}

export default function ClosingStockPage() {
  const sectionTabs = useSectionTabs('bar');
  const t = useTranslations('closingStock');
  const tc = useTranslations('common');
  const tPicture = useTranslations('products.picture');
  const { locale } = useAppLocale();
  const { selectedClubId, role: currentRole, featureAccess } = useClub();
  // `?date=YYYY-MM-DD` (from a Reports write-off, for example) opens that day's counts.
  const searchParams = useSearchParams();
  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  // Picture cards or the count table (CLS-R58). The saved choice is read after
  // mount, so the server's markup and the first client render agree.
  const [view, setView] = useState<ClosingStockView>(DEFAULT_CLOSING_STOCK_VIEW);
  useEffect(() => {
    setView(readClosingStockView(getBrowserStorage()));
  }, []);
  // The cards failed: the table takes their place until Cards is picked again or the page is left (CLS-R73).
  // The saved choice stays as it is.
  const [cardsFailed, setCardsFailed] = useState(false);
  const shownView: ClosingStockView = cardsFailed ? 'table' : view;
  /** The loaded day whose products the table failed to draw: that day's own, so another one starts without it. */
  const [tableFailedOn, setTableFailedOn] = useState<ClosingSheetDay | null>(null);
  const productsRef = useRef<HTMLDivElement>(null);
  const changeView = useCallback((next: ClosingStockView) => {
    // Cards that fail leave the page short until the table is in, and a browser that measures it then loses the
    // scroll position: the products keep their height until the next frame, when either view is in.
    const products = productsRef.current;
    if (products) {
      products.style.minHeight = `${products.offsetHeight}px`;
      requestAnimationFrame(() => { products.style.minHeight = ''; });
    }
    setCardsFailed(false);
    // The table is tried again when it is next shown.
    if (next !== shownView) setTableFailedOn(null);
    setView(next);
    saveClosingStockView(getBrowserStorage(), next);
  }, [shownView]);
  /** A save from the page is under way, from the tap on: it may be waiting for an answer before `saving` is set. */
  const submitting = useRef(false);
  const [bulkUpdateOpen, setBulkUpdateOpen] = useState(false);
  const [writeOffOpen, setWriteOffOpen] = useState(false);
  /** Something was saved since a dialog that saves was opened: its failure must not ask to enter it again. */
  const savedSinceOpened = useRef(false);
  /** The opened product's picture was sent: from then on the upload says how it went, also when the window fails before it is done. */
  const pictureSent = useRef(false);
  const [viewedWriteOff, setViewedWriteOff] = useState<StockWriteOffEntry | null>(null);
  // The product opened from its card, by id: the modal shows its row as it stands on the sheet (CLS-R62).
  const [openedProductId, setOpenedProductId] = useState<string | null>(null);
  const { showToast, toastElement } = useToast();
  const { confirm, confirmDialog, confirming, cancelConfirm } = useConfirm();
  const onSaved = () => { savedSinceOpened.current = true; };
  const sheet = useClosingSheet({ requestedDate: isoDateParam(searchParams.get('date')), showToast, onSaved });
  const { countsSales, saveWriteOff } = useSheetWriteOff(sheet, { showToast, onSaved });
  const {
    date, today, day, rows, dirty, loading, refreshing, loadError, saving, keptOffer, staleProductIds, notRestoredIds,
    isOwner, isAdmin, isHistoricalDate, usesSoldEntry, canSave, isReadOnly, isMonthClosed,
    discardTypedCounts, hasUnsavedEdits, setError, placeKeptOffer, stopForKeptOffer, restoreKept, declineKept,
  } = sheet;
  const { hasSavedCounts, promotions, promotionsFailed, purchaseCostsByProduct, chargedToStaff, recipes } = day;
  const { productNameById, productNames } = sheet.messages;
  const showsSavedSnapshotOnly = isHistoricalDate && !isOwner;

  // A question about the sheet that goes with a full load (new date, club or role) is closed.
  useEffect(() => {
    if (loading) cancelConfirm();
  }, [cancelConfirm, loading]);

  useEffect(() => {
    setBulkUpdateOpen(false);
    setWriteOffOpen(false);
    setOpenedProductId(null);
  }, [date, selectedClubId]);

  useEffect(() => {
    if (!selectedCategory) return;
    const categoryExists = rows.some((row) => productCategory(row.product.category) === selectedCategory);
    if (!categoryExists) setSelectedCategory('');
  }, [rows, selectedCategory]);

  /** Asks to discard unsaved counts; resolves true when there are none or the user discards them. */
  const confirmDiscard = useCallback(async () => {
    if (!hasUnsavedEdits()) return true;
    const discarded = await confirm({
      title: t('unsavedChangesTitle'),
      description: t('unsavedChangesBody'),
      confirmLabel: t('discardChanges'),
      tone: 'danger',
    });
    if (discarded) discardTypedCounts();
    return discarded;
  }, [confirm, discardTypedCounts, hasUnsavedEdits, t]);

  // Leaving inside the app (a link, a section tab, the command palette, a club switch) asks the same (CLS-R23).
  useLeaveGuard(dirty, confirmDiscard);

  async function handleDateChange(value: string) {
    if (value === date) return;
    if (!(await confirmDiscard())) return;
    sheet.openDate(value);
  }

  const categoryOptions = useMemo(() => {
    return Array.from(new Set(rows.map((row) => productCategory(row.product.category)).filter(Boolean)))
      .sort((a, b) => a.localeCompare(b));
  }, [rows]);

  // Ingredients (263) have a section of their own: nothing about them is entered.
  const productRows = useMemo(() => rows.filter((row) => !isIngredientRow(row)), [rows]);
  const ingredientRows = useMemo(() => rows.filter(isIngredientRow), [rows]);
  const inView = useCallback((row: RowData) => (
    (!selectedCategory || productCategory(row.product.category) === selectedCategory)
    && matchesProductSearch(query, productSearchNames(row.product))
  ), [query, selectedCategory]);
  const filteredRows = useMemo(() => productRows.filter(inView), [inView, productRows]);
  const filteredIngredientRows = useMemo(() => ingredientRows.filter(inView), [inView, ingredientRows]);
  const leftToMake = useMemo(() => unitsLeftToMake(rows, recipes), [recipes, rows]);

  const hasCategories = categoryOptions.length > 0;
  // Rows are numbered in the sectioned (category) order so numbers stay stable
  // while filtering.
  const rowNumberById = useMemo(() => {
    const ordered = hasCategories
      ? groupByCategory(productRows, (row) => row.product.category).flatMap((section) => section.items)
      : productRows;
    return new Map(ordered.map((row, index) => [row.product.id, index + 1]));
  }, [productRows, hasCategories]);

  // With every category in view, the table reads as one section per category.
  const showSections = hasCategories && !selectedCategory;

  // The cards keep a block per category even with one category picked: its header carries the figures (CLS-R59).
  const gallerySections = (): ClosingStockGallerySection[] => (
    hasCategories
      ? groupByCategory(filteredRows, (row) => row.product.category)
      : [{ category: '', items: filteredRows }]
  ).map((section) => {
    const inputs = section.items.map((row) => closingStockRowTotalsInput(row, purchaseCostsByProduct[row.product.id] ?? 0));
    return { ...section, totals: summarizeStockRows(inputs), unitsLeft: sumStockUnitsLeft(inputs) };
  });

  const writableRows = useMemo(() => rows.filter((row) => !isReadOnlyClosingStockProduct(row.product)), [rows]);
  const bulkRows = useMemo(() => writableRows.filter((row) => !isIngredientRow(row)), [writableRows]);
  // Write-offs remove tracked stock. Anyone who saves the day's counts records
  // them; only owners reduce or remove one (migration 164).
  // The dialog counts against the day as saved; counts not saved yet are refused first (CLS-R37).
  const writeOffRows = useMemo(() => writeOffRowsOf(day.savedRows), [day.savedRows]);
  const canWriteOff = (isOwner || isAdmin) && canSave;

  // Promotions active on the selected date, so staff see what to give away.
  const activePromotions = useMemo(
    () => promotions.filter((promotion) => promotionsForProduct([promotion], promotion.product_id, date).length > 0),
    [promotions, date],
  );

  // KPIs describe the whole day; filters only narrow the table and its footer.
  const totals = useMemo(() => barDayTotals(rows, purchaseCostsByProduct), [rows, purchaseCostsByProduct]);

  const glanceRows = useMemo(() => rows.map((row) => ({
    id: row.product.id,
    name: row.product.name,
    label: productDisplayName(row.product, locale),
    category: productCategory(row.product.category),
    input: closingStockRowTotalsInput(row, purchaseCostsByProduct[row.product.id] ?? 0),
  })), [locale, rows, purchaseCostsByProduct]);
  // A search box or category chips that failed are tried again when the day is read again or the glance picks for them.
  // Failing again, they clear what was picked: nothing stays hidden by a filter that cannot be changed.
  const searchTry = useMemo(() => ({ day, query }), [day, query]);
  const categoryTry = useMemo(() => ({ day, selectedCategory }), [day, selectedCategory]);
  const findProduct = useCallback((name: string) => {
    setSelectedCategory('');
    setQuery(name);
  }, []);
  const selectCategoryFromGlance = useCallback((category: string) => {
    setQuery('');
    setSelectedCategory(category);
  }, []);

  const filteredTotals = useMemo(() => barDayTotals(filteredRows, purchaseCostsByProduct), [filteredRows, purchaseCostsByProduct]);

  /** Asks before a day with nothing sold is recorded (CLS-R77), or the products beside the sales saved already. */
  function confirmNoSales(noSales: 'day' | 'others'): Promise<boolean> {
    const words = noSales === 'day' ? 'zeroDay' : 'zeroOthers';
    return answerToQuestion(() => confirm({
      title: t(`${words}.title`),
      description: t(`${words}.body`, { date: formatDateOnly(date, locale) }),
      confirmLabel: t(`${words}.confirm`),
      tone: 'primary',
    }));
  }

  async function handleSubmitStockCounts() {
    if (stopForKeptOffer() || submitting.current) return;
    submitting.current = true;
    const result = await sheet.save(rows, t('success'), { confirmNoSales })
      .finally(() => { submitting.current = false; });
    if (!result.ok && !result.cancelled) {
      const message = result.message ?? tc('error');
      // A stale sheet has its own alert with a Reload action. A sheet opened since has nothing to do with this save.
      if (!result.stale && sheet.isStillShown()) setError(message);
      // The alert sits near the top of a long list; the toast is seen from the phone's bottom Save bar too.
      showToast(message, 'error');
    }
  }

  /** Opens the details of the write-off a row carries (owners, CLS-R45). */
  const viewWriteOff = useCallback((row: RowData) => {
    const writeOff = rowStockAdjustment(row);
    if (!writeOff || writeOff.sign !== -1) return;
    setViewedWriteOff({
      date,
      productId: row.product.id,
      productName: row.product.name,
      productCategory: row.product.category,
      productNames: productLanguageNames(row.product),
      unit: row.product.unit,
      kind: writeOff.kind === 'correction' ? 'other' : writeOff.kind,
      note: writeOff.note,
      quantity: writeOff.quantity,
      cost: writeOff.quantity * Number(row.product.cost_price),
    });
  }, [date]);

  const range = dayRange(date);
  const dayMoneyHref = moneyDetailsHref('bar', range);
  // Five headline figures; the rest of the day's figures sit in the glance below.
  // Both lists are worked out inside their section's boundary (CLS-R72).
  const kpis = (): Array<{ label: string; value: ReactNode; icon: LucideIcon; tone?: MetricTone; accent?: Tone; href: string; helper?: ReactNode }> => [
    { href: dayMoneyHref, label: t('totalSold'), value: `${formatNumber(totals.sold)} ${t('pcs')}`, icon: ShoppingCart, accent: 'bar' },
    { href: dayMoneyHref, label: t('barIncomeEst'), value: <MetricMoney amount={totals.income} />, icon: Banknote, tone: 'success' },
    // Profit is accounting profit: Financial Analysis of the month explains it, not the cash-left page.
    { href: financialAnalysisHref(date.slice(0, 7)), label: t('barProfitEst'), value: <MetricMoney amount={totals.profit} />, icon: TrendingUp, tone: toneForAmount(totals.profit),
      // Bar profit is the saved one: shortages charged to staff came off bar cost (228). The helper says
      // how much to whoever sees the card; who was charged is the owner's to read (CLS-R57).
      helper: totals.chargeCredit > 0
        ? chargedToStaff?.names.length
          ? t('chargedToStaffNamesHelper', { amount: formatCurrency(totals.chargeCredit), names: chargedToStaff.names.join(', ') })
          : t('chargedToStaffHelper', { amount: formatCurrency(totals.chargeCredit) })
        : undefined },
    { href: '/products', label: t('stockValue'), value: <MetricMoney amount={totals.stockValue} />, icon: Package, accent: 'bar' },
    { href: purchaseHistoryHref(date), label: t('stockPurchased'), value: `${formatNumber(totals.added)} ${t('pcs')}`, icon: PackagePlus, accent: 'bar' },
  ];
  const glanceFigures = (): StockGlanceFigure[] => [
    { href: '/products', label: t('totalProducts'), value: formatNumber(rows.length) },
    { href: '/promotions', label: t('promoCost'), value: formatCurrency(totals.giveawayCost), unit: tc('currency'), tone: totals.giveawayCost > 0 ? 'danger' : 'default' },
    // Write-offs are an owner tool: only owners see their cost and badges.
    ...(isOwner ? [{ href: reportsHref(range, { view: 'writeOffs' }), label: t('writeOffCost'), value: formatCurrency(totals.writeOffCost), unit: tc('currency'), tone: totals.writeOffCost > 0 ? 'danger' as const : 'default' as const }] : []),
  ];
  const categoryChipOptions = [{ value: '', label: tc('all') }, ...categoryOptions.map((category) => ({ value: category, label: category }))];
  const viewOptions: Array<{ value: ClosingStockView; label: string; icon: ReactNode }> = [
    { value: 'cards', label: t('view.cards'), icon: <LayoutGrid size={15} aria-hidden="true" /> },
    { value: 'table', label: t('view.table'), icon: <Table2 size={15} aria-hidden="true" /> },
  ];
  const hasFilters = Boolean(query.trim() || selectedCategory);
  // The phone Save bar steps aside while a count is being typed: with the
  // keyboard up, iOS floats it mid-screen over the fields being edited.
  const typingInField = useTypingInField();
  const saveDisabled = loading || refreshing || isReadOnly || Boolean(loadError) || rows.length === 0;
  // Nobody can have checked products that are not on screen, so without a count on the sheet there is nothing to save (CLS-R78).
  const nothingToSave = shownView === 'table' && tableFailedOn === day
    && !dirty && !sheet.holdsUnsavedCounts();
  const submitDisabled = saveDisabled || nothingToSave;
  const draftDisabled = saving || loading || refreshing || isReadOnly || Boolean(loadError) || hasSavedCounts || nothingToSave;
  /** Opens a dialog that saves; not while typed counts are offered back (CLS-R76). */
  function openDialog(setOpen: (open: boolean) => void) {
    if (stopForKeptOffer()) return;
    setError('');
    savedSinceOpened.current = false;
    setOpen(true);
  }
  // The header shows Submit, Write-off and Save draft; bulk update sits behind "more".
  const moreActions: ActionMenuItem[] = [
    {
      label: t('bulkUpdate'),
      icon: <ShoppingCart size={16} aria-hidden="true" />,
      disabled: saving || saveDisabled || bulkRows.length === 0,
      onSelect: () => openDialog(setBulkUpdateOpen),
    },
  ];
  const bannerTitle = isMonthClosed ? tc('monthClosedHint') : isReadOnly
    ? (isHistoricalDate ? t('readOnlyTitle') : t('viewerReadOnlyTitle'))
    : t('ownerHistoricalEditTitle');
  const bannerBody = isMonthClosed ? tc('monthClosed') : isReadOnly
    ? (isHistoricalDate ? t('readOnlyBody') : t('viewerReadOnlyBody'))
    : t('ownerHistoricalEditBody');

  const openProduct = useCallback((productId: string) => {
    pictureSent.current = false;
    setOpenedProductId(productId);
  }, []);

  const partFailed = <InlineAlert variant="warning" size="sm">{t('sectionFailed.part')}</InlineAlert>;
  /**
   * A dialog that failed is closed, so that it can be opened again. It says so only when it was lost while open:
   * one that fails as it closes, or after its save, has done its work, and "try again" would have that done twice.
   */
  function dialogFailed(open: boolean, close: () => void) {
    close();
    if (open) showToast(t('sectionFailed.dialog'), 'error');
  }

  /**
   * What the cards and the table are both given: the same rows' figures and the same handlers. Each card and row is
   * memoised on these (CLS-R79): a function made anew by every render of the page would redraw all of them.
   */
  const viewProps = {
    rowNumberById,
    query,
    totals: filteredTotals,
    rowSummary,
    rowStockValue,
    leftToMake,
    promotions,
    promotionsFailed,
    date,
    canSave,
    usesSoldEntry,
    isOwner,
    busy: refreshing,
    inputsDisabled: saving || refreshing,
    invalidProductId: sheet.invalidProductId,
    onClosingStockChange: sheet.updateClosingStock,
    onClosingStockStep: sheet.stepClosingStock,
    onSoldQuantityChange: sheet.updateSoldQuantity,
    onSoldQuantityStep: sheet.stepSoldQuantity,
    onGiveawayChange: sheet.updateGiveaway,
    onPromotionChange: sheet.updatePromotion,
    onViewWriteOff: viewWriteOff,
  };

  return (
    <div className="space-y-5">
      <SectionBoundary dialog section="bulk_update" resetKey={bulkUpdateOpen} onError={() => dialogFailed(bulkUpdateOpen && !savedSinceOpened.current, () => setBulkUpdateOpen(false))}>
        {() => (
          <BulkStockUpdateModal
            open={bulkUpdateOpen}
            rows={bulkRows}
            saving={saving}
            onClose={() => setBulkUpdateOpen(false)}
            onSave={sheet.saveBulkOrder}
          />
        )}
      </SectionBoundary>
      <SectionBoundary dialog section="product" resetKey={openedProductId} onError={() => dialogFailed(openedProductId !== null && !pictureSent.current, () => setOpenedProductId(null))}>
        {() => (
          <ProductDetailsModal
            row={rows.find((row) => row.product.id === openedProductId) ?? null}
            onClose={() => setOpenedProductId(null)}
            isOwner={isOwner}
            canOpenProducts={currentRole !== null && canAccessPath(currentRole, featureAccess, productsHref())}
            onPictureUpload={() => { pictureSent.current = true; }}
            onPictureResult={(result) => showToast(tPicture(result), result === 'saved' ? undefined : 'error')}
          />
        )}
      </SectionBoundary>
      <SectionBoundary dialog section="write_off_details" resetKey={viewedWriteOff} onError={() => dialogFailed(viewedWriteOff !== null, () => setViewedWriteOff(null))}>
        {() => (
          <WriteOffDetailsModal entry={viewedWriteOff} onClose={() => setViewedWriteOff(null)} />
        )}
      </SectionBoundary>
      {canWriteOff && (
        <SectionBoundary dialog section="write_off" resetKey={writeOffOpen} onError={() => dialogFailed(writeOffOpen && !savedSinceOpened.current, () => setWriteOffOpen(false))}>
          {() => (
            <StockWriteOffModal
              open={writeOffOpen}
              clubId={selectedClubId}
              date={date}
              today={today}
              rows={writeOffRows}
              canChangeRecorded={isOwner}
              showCost={isOwner}
              countsSales={countsSales}
              saving={saving}
              onClose={() => setWriteOffOpen(false)}
              onSave={saveWriteOff}
            />
          )}
        </SectionBoundary>
      )}

      <PageHeader
        title={t('title')}
        tabs={sectionTabs}
        meta={dirty ? <Badge variant="warning" size="sm">{t('unsavedChanges')}</Badge> : undefined}
        action={(
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
            <div className="flex flex-wrap items-center gap-2">
              <SectionBoundary
                section={null}
                className="w-full sm:w-56"
                resetKey={day}
                placeholder={<Skeleton className="h-11 rounded-xl" />}
                fallback={<ShownDate label={t('date')} date={date} />}
              >
                {() => (
                  <DatePicker
                    ariaLabel={t('date')}
                    value={date}
                    max={today}
                    disabled={saving}
                    onChange={(value) => { void handleDateChange(value); }}
                  />
                )}
              </SectionBoundary>
              {!isReadOnly && (
                <Button
                  className="hidden sm:inline-flex"
                  onClick={handleSubmitStockCounts}
                  disabled={submitDisabled}
                  loading={saving || loading}
                  loadingLabel={saving ? tc('saving') : tc('loading')}
                  icon={<Package size={16} aria-hidden="true" />}
                >
                  {t('submit')}
                </Button>
              )}
            </div>
            {!isReadOnly && !loading && !loadError && (
              <div className="flex flex-wrap items-center gap-2">
                {canWriteOff && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => openDialog(setWriteOffOpen)}
                    disabled={saving || saveDisabled || writeOffRows.length === 0}
                    icon={<PackageMinus size={15} aria-hidden="true" />}
                  >
                    {t('writeOffButton')}
                  </Button>
                )}
                {/* Once the day's counts are saved there is nothing left to draft. */}
                {!hasSavedCounts && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={sheet.saveDraft}
                    disabled={draftDisabled}
                    icon={<Save size={15} aria-hidden="true" />}
                  >
                    {t('saveDraft')}
                  </Button>
                )}
                <ActionMenu label={t('moreActions')} variant="outline" items={moreActions} />
              </div>
            )}
          </div>
        )}
      />

      {(isHistoricalDate || isReadOnly) && (
        <InlineAlert variant={isReadOnly && isHistoricalDate ? 'warning' : 'info'} title={bannerTitle}>
          {bannerBody}
        </InlineAlert>
      )}

      {promotionsFailed && !loading && !loadError && (
        <InlineAlert variant="warning">{t('promotionsLoadFailed')}</InlineAlert>
      )}

      {activePromotions.length > 0 && !loading && !loadError && (
        <InlineAlert variant="info" title={t('activePromotionsTitle', { count: activePromotions.length })}>
          <ul className="mt-1 space-y-0.5">
            {activePromotions.map((promotion) => (
              <li key={promotion.id}>
                <span className="font-medium">{promotion.name}</span>
                {' · '}
                {t('activePromotionRule', {
                  quantity: formatNumber(promotion.free_quantity),
                  product: productNameById.get(promotion.product_id) ?? t('unknownProduct'),
                  spend: formatCurrency(promotion.min_spend),
                  currency: tc('currency'),
                })}
              </li>
            ))}
          </ul>
          <p className="mt-2">{t('activePromotionsHint')}</p>
        </InlineAlert>
      )}

      {loadError && !loading ? (
        <LoadErrorAlert onRetry={() => void sheet.reload()}>
          {t('loadFailed')}
        </LoadErrorAlert>
      ) : (
        <>
          {/* Every boundary stays on the page, with the skeleton inside it: one that arrives with its section cannot catch it (SHELL-R65). */}
          <SectionBoundary
            section="figures"
            resetKey={day}
            loading={loading && <MetricGridSkeleton count={5} className={KPI_GRID} />}
            fallback={partFailed}
          >
            {() => (
              <section className={cn(KPI_GRID, 'stagger')} aria-label={t('title')} aria-busy={refreshing || undefined}>
                {kpis().map((kpi) => (
                  <MetricCard
                    key={kpi.label}
                    href={dirty ? undefined : kpi.href}
                    label={kpi.label}
                    value={kpi.value}
                    icon={kpi.icon}
                    tone={kpi.tone}
                    accent={kpi.accent}
                    helper={kpi.helper}
                  />
                ))}
              </section>
            )}
          </SectionBoundary>

          {canSave && !loading && recipes !== null && recipes.refreshIds.length > 0 && (
            <InlineAlert variant="info" size="sm">{t('recipesChanged', { products: productNames(recipes.refreshIds) })}</InlineAlert>
          )}
          {sheet.error && <InlineAlert variant="danger">{sheet.error}</InlineAlert>}
          {staleProductIds.length > 0 && (
            <InlineAlert
              variant="warning"
              action={(
                <Button variant="outline" size="sm" onClick={sheet.reloadStaleDay} disabled={saving || refreshing}>
                  {t('reloadCounts')}
                </Button>
              )}
            >
              {t('staleCounts', { products: productNames(staleProductIds) })}
            </InlineAlert>
          )}
          {keptOffer && canSave && !loading && (
            <div ref={placeKeptOffer} className="space-y-3">
              {keptOffer.answerFirst && <InlineAlert variant="danger">{t('keptCounts.answerFirst')}</InlineAlert>}
              <InlineAlert variant="info" title={t('keptCounts.title', { count: keptOffer.edits.length })}>
                <p>{t('keptCounts.body', { time: formatDateTime(oldestTypedAt(keptOffer.edits), locale) })}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={restoreKept} disabled={saving || refreshing}>{t('keptCounts.restore')}</Button>
                  <Button variant="ghost" size="sm" onClick={declineKept} disabled={saving || refreshing}>{t('keptCounts.discard')}</Button>
                </div>
              </InlineAlert>
            </div>
          )}
          {notRestoredIds.length > 0 && !loading && (
            <InlineAlert variant="warning">{t('keptCounts.notRestored', { products: productNames(notRestoredIds) })}</InlineAlert>
          )}

          <SectionBoundary
            section="glance"
            resetKey={day}
            loading={loading && <StockGlanceSkeleton figures={isOwner ? 3 : 2} />}
            fallback={partFailed}
          >
            {glanceRows.length === 0 ? null : () => (
              <StockGlance
                rows={glanceRows}
                figures={dirty ? glanceFigures().map((figure) => ({ ...figure, href: undefined })) : glanceFigures()}
                stockValue={totals.stockValue}
                onFindProduct={findProduct}
                onSelectCategory={selectCategoryFromGlance}
              />
            )}
          </SectionBoundary>

          {/* The cards scroll with the page so their category headers can stick under the top bar; only the table is clipped to the card. */}
          <Card as="section" padding="none" className={shownView === 'table' ? 'overflow-hidden' : undefined}>
            <CardHeader>
              <SectionHeading
                size="lg"
                title={t('products')}
                action={(
                  <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:justify-end">
                    <SegmentedControl
                      variant="soft"
                      size="sm"
                      label={t('view.label')}
                      className="max-sm:w-full"
                      options={viewOptions}
                      value={shownView}
                      onChange={changeView}
                    />
                    <SectionBoundary
                      section={null}
                      className="w-full md:w-auto"
                      resetKey={searchTry}
                      placeholder={<Skeleton className="h-10 rounded-xl md:w-72" />}
                      fallback={partFailed}
                      onError={() => setQuery('')}
                    >
                      {() => (
                        <ProductSearchBox
                          inputClassName="md:w-72 md:flex-none"
                          value={query}
                          onChange={setQuery}
                          placeholder={t('searchPlaceholder')}
                          count={filteredRows.length}
                          total={productRows.length}
                        />
                      )}
                    </SectionBoundary>
                  </div>
                )}
              />
            </CardHeader>

            <SectionBoundary section={null} resetKey={categoryTry} onError={() => setSelectedCategory('')}>
              {categoryOptions.length === 0 ? null : () => (
                <div className="border-b border-gray-100 px-4 py-3 sm:px-5">
                  <SegmentedControl
                    variant="chips"
                    label={t('category')}
                    className="flex-nowrap overflow-x-auto pb-1"
                    options={categoryChipOptions}
                    value={selectedCategory}
                    onChange={setSelectedCategory}
                  />
                </div>
              )}
            </SectionBoundary>

            <div ref={productsRef}>
            <SectionBoundary
              section="cards"
              loading={loading && shownView === 'cards' && <SkeletonStatus><ClosingStockGallerySkeleton /></SkeletonStatus>}
              onError={() => setCardsFailed(true)}
            >
              {loading || shownView !== 'cards' || filteredRows.length === 0 ? null : () => (
                <ClosingStockGallery
                  {...viewProps}
                  sections={gallerySections()}
                  showSectionHeaders={hasCategories}
                  totalCount={filteredRows.length}
                  onOpenProduct={openProduct}
                />
              )}
            </SectionBoundary>
            {/* Also what is said when no product is in view, whichever view is chosen. */}
            <SectionBoundary
              section="table"
              resetKey={day}
              loading={loading && shownView === 'table' && <TableSkeleton bare rows={8} columns={10} />}
              fallback={<InlineAlert variant="danger" className="m-3 sm:m-4">{t('sectionFailed.table')}</InlineAlert>}
              onError={() => setTableFailedOn(day)}
            >
              {loading || (shownView === 'cards' && filteredRows.length > 0) ? null : () => (rows.length === 0 ? (
              showsSavedSnapshotOnly ? (
                <EmptyState
                  compact
                  icon={CalendarX}
                  title={t('noSnapshotTitle')}
                  description={t('noSnapshotBody', { date: formatDateOnly(date, locale) })}
                />
              ) : (
                <EmptyState
                  compact
                  icon={Package}
                  title={t('noProductsTitle')}
                  description={t('noProductsBody')}
                  action={isOwner || isAdmin ? (
                    <ButtonLink href="/products" variant="primary" size="sm">{t('viewProducts')}</ButtonLink>
                  ) : undefined}
                />
              )
            ) : filteredRows.length === 0 ? (
              <EmptyState
                compact
                icon={Search}
                title={query.trim() && !selectedCategory ? tc('noSearchMatches', { query: query.trim() }) : t('noMatchTitle')}
                description={t('noMatchBody')}
                action={hasFilters ? (
                  <Button variant="outline" size="sm" onClick={() => { setQuery(''); setSelectedCategory(''); }}>{t('clearFilters')}</Button>
                ) : undefined}
              />
            ) : (
              <>
                {cardsFailed && (
                  <InlineAlert variant="warning" size="sm" className="m-3 sm:m-4">{t('sectionFailed.cards')}</InlineAlert>
                )}
                <ClosingStockTable
                  {...viewProps}
                  rows={filteredRows}
                  showSections={showSections}
                  productNameById={productNameById}
                  withPictures={!cardsFailed}
                />
              </>
              ))}
            </SectionBoundary>
            </div>
          </Card>

          {/* Only a club with ingredients has this section, so the page's skeleton does not hold its place. */}
          <SectionBoundary section="ingredients" resetKey={day} fallback={partFailed}>
            {loading || ingredientRows.length === 0 ? null : () => (
              <ClosingStockIngredients
                rows={filteredIngredientRows}
                busy={refreshing}
                isOwner={isOwner}
                onOpenProduct={openProduct}
              />
            )}
          </SectionBoundary>

          {canSave && rows.length > 0 && !typingInField && (
            <div className="sticky bottom-[var(--bottom-nav,0px)] z-30 -mx-4 border-t border-gray-200 bg-surface/95 px-4 py-3 backdrop-blur sm:hidden">
              <Button
                fullWidth
                onClick={handleSubmitStockCounts}
                disabled={submitDisabled}
                loading={saving}
                loadingLabel={tc('saving')}
                icon={<Package size={16} aria-hidden="true" />}
              >
                {t('submit')}
              </Button>
            </div>
          )}
        </>
      )}

      {toastElement}
      <SectionBoundary dialog section="confirm" resetKey={confirming} onError={() => dialogFailed(confirming, cancelConfirm)}>
        {() => confirmDialog}
      </SectionBoundary>
    </div>
  );
}