'use client';

// Route: /closing-stock

import { Fragment, useState, useEffect, useCallback, useMemo, useRef, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { createClient, invalidateReadCache } from '@/lib/supabase/client';
import { announceActivity } from '@/lib/activityNotices';
import { fetchSavedCountValues, loadClosingStockDay } from '@/lib/supabase/closingStockQueries';
import { fetchPromotions } from '@/lib/supabase/promotions';
import { fetchShortageChargesOfDay } from '@/lib/supabase/shortageCharges';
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
  Input,
  LoadErrorAlert,
  MetricCard,
  MetricGridSkeleton,
  MetricMoney,
  PageHeader,
  ProductImage,
  SectionHeading,
  SegmentedControl,
  Select,
  Skeleton,
  SkeletonStatus,
  Stepper,
  TableSkeleton,
  TappableSurface,
  stickyOffsetBelow,
  useElementHeight,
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
import { ClosingStockGallery, ClosingStockGallerySkeleton, SOLD_OUT_PICTURE, preventNonSignedIntegerNumberInput, type ClosingStockGallerySection } from './ClosingStockGallery';
import { ProductDetailsModal } from './ProductDetailsModal';
import { StockWriteOffModal } from '@/components/stock-adjustments/StockWriteOffModal';
import { groupByCategory } from '@/lib/productSections';
import { productDisplayName, productLanguageNames, productSearchNames } from '@/lib/productNames';
import { matchesProductSearch } from '@/lib/productSearch';
import { calendarTodayIso, cn, isoDateParam, todayIso } from '@/lib/utils';
import { dayRange, financialAnalysisHref, moneyDetailsHref, productsHref, purchaseHistoryHref, reportsHref } from '@/lib/detailLinks';
import { canAccessPath } from '@/lib/permissions';
import { useClubQuery } from '@/lib/useClubQuery';
import { useBusinessToday } from '@/lib/useBusinessToday';
import { formatCurrency, formatDateOnly, formatDateTime, formatNumber, formatUnitCurrency } from '@/lib/formatters';
import { summarizeStockRow, summarizeStockRows, sumStockUnitsLeft } from '@/lib/calculations/stock';
import { DEFAULT_CLOSING_STOCK_VIEW, readClosingStockView, saveClosingStockView, type ClosingStockView } from '@/lib/closingStockView';
import { deriveRecipeRows, unitsLeftToMake, type ClosingDayRecipes } from '@/lib/closingStockRecipes';
import { archivedIngredientId, classifyStockWriteError, ingredientShortage, laterStockBelowZeroDay, writeOffAvailableQuantity, type StockWriteErrorLike } from '@/lib/stockWriteErrors';
import {
  applyBulkStockOrder,
  applyClosingStockDraft,
  BulkStockAvailabilityError,
  buildEditableClosingStockRows,
  buildClosingStockUpserts,
  calculatePurchaseCostsByProduct,
  changedClosingStockRows,
  clearClosingStockDraft,
  closingStockRowsToSave,
  closingStockRowTotalsInput,
  isIngredientRow,
  isReadOnlyClosingStockProduct,
  isSoldOutRow,
  isWholeNumberInput,
  hasNoSales,
  hasUnsavedSheetCounts,
  normalizeStockCount,
  reapplyClosingStockEdits,
  readClosingStockDraft,
  saveClosingStockDraft,
  savedCountFingerprints,
  staleClosingStockProductIds,
  usesSoldQuantityEntry,
  validateClosingStockRows,
  withClosingStock,
  withGiveaway,
  withSoldQuantity,
  type ClosingStockExistingCount,
  type ClosingStockPurchaseQuantity,
  type ClosingStockRowData,
  type BulkStockOrderItem,
  type BulkStockOrderSummary,
} from '@/lib/closingStock';
import {
  clearKeptCounts,
  keptEditsNotOnSheet,
  keptEditsOf,
  keptEditsToOffer,
  oldestTypedAt,
  readKeptCounts,
  removeOldKeptCounts,
  restoreKeptEdits,
  writeKeptCounts,
  type ClosingStockDayKey,
  type ClosingStockKeptEdit,
  type KeptCountsEntry,
  type ListableStorage,
} from '@/lib/closingStockKept';
import { applyStockWriteOff, countTakesNoSales, notifyStockWriteOff, readSavedStockAdjustment, rowStockAdjustment, saveStockAdjustment, shouldNotifyStockAdjustment, StockWriteOffError, writeOffKindVariant, type StockWriteOffEntry, type StockWriteOffInput } from '@/lib/stockWriteOffs';
import { WriteOffDetailsModal } from '@/components/stock-adjustments/WriteOffDetailsModal';
import { ProductAlsoNamed } from '@/components/bar/ProductAlsoNamed';
import { ProductSearchBox } from '@/components/bar/ProductSearchBox';
import {
  Banknote,
  CalendarX,
  Gift,
  Info,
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
import type { Product, Promotion } from '@/types';
import { useLatestRef } from '@/components/i18n/useLatestRef';
import { StockGlance, StockGlanceSkeleton, type StockGlanceFigure } from './StockGlance';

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

function parseNum(value: string | undefined): number {
  return normalizeStockCount(value);
}

/** Null where a browser refuses access: the page works without the view choice, drafts and kept counts. */
function getBrowserStorage(): ListableStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function applyBrowserDraft(
  date: string,
  clubId: string,
  rows: RowData[],
  businessDayStartHour: number,
  entryMode: 'closingStock' | 'soldQuantity',
): RowData[] {
  const draft = readClosingStockDraft(getBrowserStorage(), date, clubId);
  if (draft?.savedAt) {
    const savedAt = new Date(draft.savedAt);
    const savedCalendarDate = calendarTodayIso(savedAt);
    const savedBusinessDate = todayIso(savedAt, businessDayStartHour);

    if (savedCalendarDate === date && savedBusinessDate !== date) {
      return rows;
    }
  }

  return applyClosingStockDraft(rows, draft, entryMode);
}


function sortRowsByProductOrder(rows: RowData[]): RowData[] {
  return [...rows].sort((a, b) => {
    const trackingOrderA = a.product.tracks_inventory === false ? 0 : 1;
    const trackingOrderB = b.product.tracks_inventory === false ? 0 : 1;
    if (trackingOrderA !== trackingOrderB) return trackingOrderA - trackingOrderB;

    const orderA = a.product.sort_order ?? Number.MAX_SAFE_INTEGER;
    const orderB = b.product.sort_order ?? Number.MAX_SAFE_INTEGER;
    if (orderA !== orderB) return orderA - orderB;
    return a.product.name.localeCompare(b.product.name);
  });
}

function productCategory(value: string | null | undefined): string {
  return String(value ?? '').trim();
}

const stickyHeaderCellClass = 'sticky top-0 z-30 border-b border-gray-100 bg-gray-50 px-4 py-3 align-bottom';
// The row number stays visible next to the product while the wide table scrolls horizontally.
const stickyIndexHeaderCellClass = 'sticky left-0 top-0 z-40 w-12 border-b border-gray-100 bg-gray-50 px-3 py-3 align-bottom';
const stickyIndexCellClass = 'sticky left-0 z-10 w-12 bg-surface px-3 py-4 group-hover:bg-gray-50';
// The product column stays visible while the wide table scrolls horizontally.
const stickyProductHeaderCellClass = 'sticky left-12 top-0 z-40 border-b border-gray-100 bg-gray-50 px-4 py-3 align-bottom shadow-[1px_0_0_0_rgb(var(--c-gray-200))]';
const stickyProductCellClass = 'sticky left-12 z-10 bg-surface px-4 py-4 shadow-[1px_0_0_0_rgb(var(--c-gray-200))] group-hover:bg-gray-50';
const TABLE_COLUMN_COUNT = 11;
/** The five headline figures: two to a line on phones, one row from `lg`. */
const KPI_GRID = `${metricGridClassName} sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-5`;
const addedTodayHeaderCellClass = stickyHeaderCellClass;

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
  return parseNum(row.closingStock) * row.product.cost_price;
}

/** One loaded day: the editable rows plus what the page shows around them. */
interface ClosingStockDayData {
  /** The club and date the rows belong to, whatever is picked by now; null before a day has loaded. */
  key: ClosingStockDayKey | null;
  rows: RowData[];
  /** The same day with each ingredient's stock as saved, not worked out again by today's tech cards: what a count is compared with. */
  savedRows: RowData[];
  hasSavedCounts: boolean;
  promotions: Promotion[];
  /** Promotions failed to load: giveaways stay enterable, just without a label. */
  promotionsFailed: boolean;
  purchaseCostsByProduct: Record<string, number>;
  /** A browser draft changed the loaded rows: they are not what the database holds. */
  draftApplied: boolean;
  /** What each saved count held when the day loaded, to refuse a save over a newer one. */
  savedFingerprints: ReadonlyMap<string, string>;
  /** Owner only: who live charges put this day's shortages on (migration 215), null when none or unreadable. */
  chargedToStaff: { amount: number; names: string[] } | null;
  /** The day's tech cards (263), where this member edits the day; null shows the saved figures as they are. */
  recipes: ClosingDayRecipes | null;
}

const EMPTY_DAY: ClosingStockDayData = { key: null, rows: [], savedRows: [], hasSavedCounts: false, promotions: [], promotionsFailed: false, purchaseCostsByProduct: {}, draftApplied: false, savedFingerprints: new Map(), chargedToStaff: null, recipes: null };

/** `null` date means "follow the club's current business day". */
interface DateSelection {
  clubId: string | null;
  date: string | null;
}

export default function ClosingStockPage() {
  const sectionTabs = useSectionTabs('bar');
  const t = useTranslations('closingStock');
  const tRef = useLatestRef(t);
  const tc = useTranslations('common');
  const tPicture = useTranslations('products.picture');
  const { locale } = useAppLocale();
  const { selectedClubId, selectedClub, role: currentRole, featureAccess, businessDayStartHour } = useClub();
  const [dirty, setDirty] = useState(false);
  // Unsaved edits are never discarded by a day rollover; the clock catches up
  // once they are saved or discarded.
  const today = useBusinessToday(businessDayStartHour, { paused: dirty });
  // `?date=YYYY-MM-DD` (from a Reports write-off, for example) opens that day's counts.
  const searchParams = useSearchParams();
  const [dateSelection, setDateSelection] = useState<DateSelection>(() => ({
    clubId: selectedClubId,
    date: isoDateParam(searchParams.get('date')),
  }));
  // Switching clubs resets to that club's business day in the same render, so
  // the page loads once for the new club instead of once per stale date.
  const date = dateSelection.clubId === selectedClubId && dateSelection.date && dateSelection.date <= today
    ? dateSelection.date
    : today;
  const [rows, setRows] = useState<RowData[]>([]);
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
  const [tableFailedOn, setTableFailedOn] = useState<ClosingStockDayData | null>(null);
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
  const [saving, setSaving] = useState(false);
  /** A save from the page is under way, from the tap on: it may be waiting for an answer before `saving` is set. */
  const submitting = useRef(false);
  const [bulkUpdateOpen, setBulkUpdateOpen] = useState(false);
  const [writeOffOpen, setWriteOffOpen] = useState(false);
  // Off once the database turned out to be older than 274: the dialog then works as it did before it.
  const [countsSales, setCountsSales] = useState(true);
  /** Something was saved since a dialog that saves was opened: its failure must not ask to enter it again. */
  const savedSinceOpened = useRef(false);
  /** The opened product's picture was sent: from then on the upload says how it went, also when the window fails before it is done. */
  const pictureSent = useRef(false);
  const [viewedWriteOff, setViewedWriteOff] = useState<StockWriteOffEntry | null>(null);
  // The product opened from its card, by id: the modal shows its row as it stands on the sheet (CLS-R62).
  const [openedProductId, setOpenedProductId] = useState<string | null>(null);
  const [error, setError] = useState('');
  // Products whose saved counts changed since the sheet loaded; the save was refused.
  const [staleProductIds, setStaleProductIds] = useState<string[]>([]);
  // Set by Reload after a refused save: the edits to put back on the reloaded sheet.
  const pendingEdits = useRef<{ clubId: string | null; date: string; edited: RowData[]; loaded: RowData[]; staleIds: string[] } | null>(null);
  const [invalidProductId, setInvalidProductId] = useState<string | null>(null);
  // Counts typed before a crash or a reload, offered back: only those of products not edited since (CLS-R75).
  // `answerFirst`: something was to be saved meanwhile, so the page asks for an answer.
  const [keptOffer, setKeptOffer] = useState<{ edits: ClosingStockKeptEdit[]; answerFirst?: boolean } | null>(null);
  const keptOfferRef = useRef<HTMLDivElement>(null);
  /** The offer as it was made, until it is answered: what stays kept when only this time's typing is discarded. */
  const offerAsMade = useRef<{ edits: ClosingStockKeptEdit[] } | null>(null);
  const [notRestoredIds, setNotRestoredIds] = useState<string[]>([]);
  /** The rows the day would load with again, which the kept counts are told apart from: as it loaded, or as last drafted. */
  const keptBase = useRef<RowData[]>([]);
  /** Something was typed since the day loaded: until then the kept counts are left alone. */
  const typedSinceLoad = useRef(false);
  /** When each product on the sheet was typed, kept with its count. */
  const typedAt = useRef(new Map<string, string>());
  const { showToast, toastElement } = useToast();
  const { confirm, confirmDialog, confirming, cancelConfirm } = useConfirm();
  const dirtyRef = useRef(false);
  const isHistoricalDate = date < today;
  const isOwner = currentRole === 'owner';
  const isAdmin = currentRole === 'admin';
  const canEditStockCounts = isOwner || (isAdmin && !isHistoricalDate);
  const usesSoldEntry = canEditStockCounts && usesSoldQuantityEntry(selectedClub);
  const usesClosingEntry = canEditStockCounts && !usesSoldEntry;
  const canSave = usesClosingEntry || usesSoldEntry;
  const isReadOnly = !canSave;
  const showsSavedSnapshotOnly = isHistoricalDate && !isOwner;

  const buildEditableRows = useCallback(
    (
      products: Product[],
      counts: ClosingStockExistingCount[],
      purchases: ClosingStockPurchaseQuantity[],
      previousClosings: Record<string, number>,
      isCurrentDate: boolean,
    ) => {
      return sortRowsByProductOrder(buildEditableClosingStockRows({
        products,
        counts,
        purchases,
        previousClosings,
        isCurrentDate,
      }));
    },
    [],
  );

  const loadDay = useCallback(async (): Promise<ClosingStockDayData> => {
    if (!selectedClubId) return EMPTY_DAY;

    const supabase = createClient();
    const readOnlyDate = date < today;
    const canUseDraft = currentRole === 'owner' || (currentRole === 'admin' && !readOnlyDate);
    const draftMode = usesSoldEntry ? 'soldQuantity' : 'closingStock';

    const [{ data: day }, promotionsRes, chargedToStaff] = await Promise.all([
      loadClosingStockDay(supabase, {
        clubId: selectedClubId,
        date,
        today,
        isOwner: currentRole === 'owner',
        unknownProductName: tRef.current('unknownProduct'),
      }),
      fetchPromotions(supabase, selectedClubId),
      // Charges are the owner's to read; a failed read only drops the note under Bar profit.
      currentRole === 'owner'
        ? fetchShortageChargesOfDay(supabase, selectedClubId, date).catch(() => null)
        : Promise.resolve(null),
    ]);
    if (!day) throw new Error('Closing stock day failed to load');

    const recipes = (canUseDraft && day.recipes) || null;
    const savedRows = buildEditableRows(
      day.products,
      day.counts,
      day.purchases,
      day.previousClosings,
      day.isCurrentDate,
    );
    const editableRows = deriveRecipeRows(savedRows, recipes);
    const rows = canUseDraft && day.draftEligible ? deriveRecipeRows(applyBrowserDraft(
      date,
      selectedClubId,
      editableRows,
      businessDayStartHour,
      draftMode,
    ), recipes) : editableRows;
    return {
      key: { clubId: selectedClubId, date },
      rows,
      savedRows,
      recipes,
      hasSavedCounts: day.hasSavedCounts,
      draftApplied: changedClosingStockRows(rows, editableRows).length > 0,
      savedFingerprints: savedCountFingerprints(day.counts),
      // Promotions only label giveaways; a failed read must not block counting.
      promotions: promotionsRes.data ?? [],
      promotionsFailed: Boolean(promotionsRes.error),
      purchaseCostsByProduct: calculatePurchaseCostsByProduct(day.purchases),
      chargedToStaff,
    };
  }, [buildEditableRows, businessDayStartHour, currentRole, date, selectedClubId, today, usesSoldEntry, tRef]);
  const dayQuery = useClubQuery(loadDay, EMPTY_DAY);
  const { loading, refreshing, error: loadError, reload } = dayQuery;
  const { hasSavedCounts, promotions, promotionsFailed, purchaseCostsByProduct, chargedToStaff, recipes, key: loadedDay } = dayQuery.data;
  /** The day on screen by now: a save can return after another day or club was opened. */
  const shownDay = useLatestRef(loadedDay);
  /** The sheet on screen by now, for a question asked about it. */
  const shownSheet = useLatestRef({ rows, loading, clubId: selectedClubId, date });
  /** The day a save was sent from is still the one on screen: no other club or day was opened, or is being opened. */
  const isStillShown = () => {
    const sheet = shownSheet.current;
    return shownDay.current === loadedDay && !sheet.loading && sheet.clubId === selectedClubId && sheet.date === date;
  };
  const keptEntry: KeptCountsEntry = {
    soldEntry: usesSoldEntry,
    promotionIds: promotionsFailed ? null : new Set(promotions.map((promotion) => promotion.id)),
  };

  // Each landed load replaces the editable rows. Inputs are hidden while a
  // full load runs and disabled while a silent one runs, so no unsaved edit
  // can be overwritten; a failed silent reload keeps the rows as they are.
  useEffect(() => {
    const pending = pendingEdits.current;
    pendingEdits.current = null;
    keptBase.current = dayQuery.data.rows;
    if (pending && pending.clubId === selectedClubId && pending.date === date) {
      // Only the stale products take the saved values; every other edit stays.
      const next = deriveRecipeRows(
        reapplyClosingStockEdits(dayQuery.data.rows, pending.edited, pending.loaded, pending.staleIds),
        dayQuery.data.recipes,
      );
      setRows(next);
      setDirty(changedClosingStockRows(next, dayQuery.data.rows).length > 0);
      typedSinceLoad.current = true;
    } else {
      setRows(dayQuery.data.rows);
      setDirty(false);
      typedSinceLoad.current = false;
      typedAt.current.clear();
      const kept = loadedDay && canEditStockCounts ? readKeptCounts(getBrowserStorage(), loadedDay) : null;
      const edits = kept ? keptEditsToOffer(kept.edits, dayQuery.data.rows, keptEntry) : [];
      if (kept && loadedDay) {
        const open = keptEditsNotOnSheet(kept.edits, dayQuery.data.rows, keptEntry);
        if (open.length < kept.edits.length) writeKeptCounts(getBrowserStorage(), loadedDay, open);
      }
      offerAsMade.current = kept && edits.length > 0 ? { edits } : null;
      setKeptOffer(offerAsMade.current);
    }
    setInvalidProductId(null);
    setStaleProductIds([]);
    setNotRestoredIds([]);
    // Runs once per landed load; the club and date are read only to match a pending reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dayQuery.data]);

  useEffect(() => {
    if (selectedClubId) removeOldKeptCounts(getBrowserStorage(), selectedClubId);
  }, [selectedClubId]);

  /** Keeps what is typed on the sheet, together with the counts still offered back (CLS-R74). */
  function keepTypedCounts(sheet: RowData[], offered: ClosingStockKeptEdit[]) {
    if (!loadedDay) return;
    writeKeptCounts(getBrowserStorage(), loadedDay, [
      ...offered,
      ...keptEditsOf(sheet, keptBase.current, dayQuery.data.savedFingerprints, typedAt.current),
    ]);
  }

  // Every edit is kept as soon as it is on the sheet. A day that loads also replaces the rows, and must
  // leave what was kept for it alone: that is when it is needed.
  useEffect(() => {
    if (typedSinceLoad.current) keepTypedCounts(rows, keptOffer?.edits ?? []);
    // Runs once per change of the rows; the offer changes together with them, or is answered by its own buttons.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);

  /** The typed counts were saved or drafted: nothing of them is offered again. */
  const forgetKeptCounts = useCallback(() => {
    if (loadedDay) clearKeptCounts(getBrowserStorage(), loadedDay);
    // What is typed and offered on a day opened since is not this day's.
    if (shownDay.current !== loadedDay) return;
    typedSinceLoad.current = false;
    offerAsMade.current = null;
    setKeptOffer(null);
  }, [loadedDay, shownDay]);

  /**
   * What was typed this time is discarded, from the sheet too: the page may stay open, as for a link back to it. An
   * offer not answered yet is not part of that: it stays kept, and is shown, as it was made.
   */
  const discardTypedCounts = useCallback(() => {
    if (loadedDay) writeKeptCounts(getBrowserStorage(), loadedDay, offerAsMade.current?.edits ?? []);
    typedSinceLoad.current = false;
    typedAt.current.clear();
    setRows(keptBase.current);
    setDirty(false);
    setKeptOffer(offerAsMade.current);
    setError('');
    setInvalidProductId(null);
    setNotRestoredIds([]);
  }, [loadedDay]);

  function handleRestoreKept() {
    if (!keptOffer) return;
    const restored = restoreKeptEdits(rows, keptOffer.edits, dayQuery.data.savedFingerprints, keptEntry);
    const next = deriveRecipeRows(restored.rows, recipes);
    if (restored.restoredIds.length > 0) {
      typedSinceLoad.current = true;
      for (const edit of keptOffer.edits) typedAt.current.set(edit.productId, edit.typedAt);
      setRows(next);
      setDirty(true);
    }
    keepTypedCounts(next, []);
    offerAsMade.current = null;
    setKeptOffer(null);
    setNotRestoredIds(restored.skippedIds);
  }

  function handleDeclineKept() {
    keepTypedCounts(rows, []);
    offerAsMade.current = null;
    setKeptOffer(null);
  }

  /**
   * Nothing is saved while typed counts are offered back (CLS-R76): a save would record the sheet without them,
   * and they could not be restored over it. Says so, brings the offer into view and returns true when it is open.
   */
  function stopForKeptOffer(): boolean {
    if (!keptOffer) return false;
    setKeptOffer({ ...keptOffer, answerFirst: true });
    showToast(t('keptCounts.answerFirst'), 'error');
    keptOfferRef.current?.scrollIntoView?.({ block: 'center' });
    return true;
  }

  // A full load (new date, club or role) starts from a clean slate, and a question about the sheet that goes is closed.
  useEffect(() => {
    if (!loading) return;
    pendingEdits.current = null;
    setDirty(false);
    setError('');
    cancelConfirm();
  }, [cancelConfirm, loading]);

  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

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
    if (!dirtyRef.current) return true;
    const discarded = await confirm({
      title: t('unsavedChangesTitle'),
      description: t('unsavedChangesBody'),
      confirmLabel: t('discardChanges'),
      tone: 'danger',
    });
    if (discarded) discardTypedCounts();
    return discarded;
  }, [confirm, discardTypedCounts, t]);

  // Leaving inside the app (a link, a section tab, the command palette, a club switch) asks the same (CLS-R23).
  useLeaveGuard(dirty, confirmDiscard);

  async function handleDateChange(value: string) {
    if (value === date) return;
    if (!(await confirmDiscard())) return;
    setDateSelection({ clubId: selectedClubId, date: value === today ? null : value });
    setError('');
    setInvalidProductId(null);
  }

  function editRow(productId: string, transform: (row: RowData) => RowData) {
    // Every edit works the ingredients and the carded products' cost out again (263).
    setRows((prev) => deriveRecipeRows(prev.map((row) => (row.product.id === productId ? transform(row) : row)), recipes));
    setDirty(true);
    typedSinceLoad.current = true;
    typedAt.current.set(productId, new Date().toISOString());
    // What is typed now replaces what is offered for the same product, and only for it.
    setKeptOffer((offer) => {
      if (!offer?.edits.some((edit) => edit.productId === productId)) return offer;
      const edits = offer.edits.filter((edit) => edit.productId !== productId);
      return edits.length > 0 ? { ...offer, edits } : null;
    });
    if (invalidProductId === productId) setInvalidProductId(null);
  }

  function updateClosingStock(productId: string, value: string) {
    if (!isWholeNumberInput(value)) return;
    editRow(productId, (row) => withClosingStock(row, value));
  }

  function stepClosingStock(productId: string, amount: number) {
    editRow(productId, (row) => withClosingStock(row, String(Math.max(0, parseNum(row.closingStock) + amount))));
  }

  function updateSoldQuantity(productId: string, value: string) {
    if (!isWholeNumberInput(value)) return;
    editRow(productId, (row) => withSoldQuantity(row, value));
  }

  function updateGiveaway(productId: string, value: string) {
    if (!isWholeNumberInput(value)) return;
    editRow(productId, (row) => {
      const next = withGiveaway(row, value, usesSoldEntry);
      // One active promotion for this product: label the giveaway with it.
      const candidates = promotionsForProduct(promotions, productId, date);
      if (!next.promotionId && candidates.length === 1 && parseNum(value) > 0) {
        return { ...next, promotionId: candidates[0].id };
      }
      return next;
    });
  }

  function updatePromotion(productId: string, value: string) {
    editRow(productId, (row) => ({ ...row, promotionId: value || null }));
  }

  function stepSoldQuantity(productId: string, amount: number) {
    editRow(productId, (row) => withSoldQuantity(row, String(Math.max(0, parseNum(row.soldQuantity) + amount))));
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
  const [tableHeadRef, tableHeadHeight] = useElementHeight<HTMLTableSectionElement>();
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
  // The count steppers are wider than half a phone card, so their cells take a full line while the day is editable.
  const stepperCell = canSave ? 'full' : undefined;
  // Names for the cells when a phone shows each product as a card (.stack-table in globals.css).
  const labels = {
    salePrice: `${t('salePrice')} (${tc('currency')})`,
    costBasis: `${t('costBasis')} (${tc('currency')})`,
    previousStock: `${t('previousStock')} (${t('pcs')})`,
    addedToday: `${t('addedToday')} (${t('pcs')})`,
    giveaway: `${t('giveaway')} (${t('pcs')})`,
    closingStock: t('closingStock'),
    soldQty: `${t('soldQty')} (${t('pcs')})`,
    barIncome: `${t('barIncome')} (${tc('currency')})`,
    barProfit: `${t('barProfit')} (${tc('currency')})`,
  };
  const rowSections = useMemo(
    () => (showSections
      ? groupByCategory(filteredRows, (row) => row.product.category)
      : [{ category: '', items: filteredRows }]),
    [showSections, filteredRows],
  );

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
  const savedRows = dayQuery.data.savedRows;
  const writeOffRows = useMemo(() => savedRows.filter((row) => (
    row.product.tracks_inventory !== false && !isReadOnlyClosingStockProduct(row.product)
  )), [savedRows]);
  const canWriteOff = (isOwner || isAdmin) && canSave;

  // Promotions active on the selected date, so staff see what to give away.
  const activePromotions = useMemo(
    () => promotions.filter((promotion) => promotionsForProduct([promotion], promotion.product_id, date).length > 0),
    [promotions, date],
  );
  /** Each product's name in the app's language. Pictures go by `product.name`, the main one. */
  const productNameById = useMemo(() => new Map(rows.map((row) => [row.product.id, productDisplayName(row.product, locale)])), [locale, rows]);

  // KPIs describe the whole day; filters only narrow the table and its footer.
  const totals = useMemo(() => summarizeStockRows(rows.map((row) => (
    closingStockRowTotalsInput(row, purchaseCostsByProduct[row.product.id] ?? 0)
  ))), [rows, purchaseCostsByProduct]);

  const glanceRows = useMemo(() => rows.map((row) => ({
    id: row.product.id,
    name: row.product.name,
    label: productDisplayName(row.product, locale),
    category: productCategory(row.product.category),
    input: closingStockRowTotalsInput(row, purchaseCostsByProduct[row.product.id] ?? 0),
  })), [locale, rows, purchaseCostsByProduct]);
  // A search box or category chips that failed are tried again when the day is read again or the glance picks for them.
  // Failing again, they clear what was picked: nothing stays hidden by a filter that cannot be changed.
  const searchTry = useMemo(() => ({ day: dayQuery.data, query }), [dayQuery.data, query]);
  const categoryTry = useMemo(() => ({ day: dayQuery.data, selectedCategory }), [dayQuery.data, selectedCategory]);
  const findProduct = useCallback((name: string) => {
    setSelectedCategory('');
    setQuery(name);
  }, []);
  const selectCategoryFromGlance = useCallback((category: string) => {
    setQuery('');
    setSelectedCategory(category);
  }, []);

  const filteredTotals = useMemo(() => summarizeStockRows(filteredRows.map((row) => (
    closingStockRowTotalsInput(row, purchaseCostsByProduct[row.product.id] ?? 0)
  ))), [filteredRows, purchaseCostsByProduct]);

  function handleSaveDraft() {
    if (isReadOnly) {
      setError(t('readOnlyBody'));
      return;
    }

    if (rows.length === 0) {
      setError(tc('noData'));
      return;
    }

    if (stopForKeptOffer()) return;
    setError('');

    if (!selectedClubId || !saveClosingStockDraft(getBrowserStorage(), date, rows, undefined, selectedClubId)) {
      setError(t('draftSaveFailed'));
      return;
    }

    setDirty(false);
    forgetKeptCounts();
    keptBase.current = rows;
    showToast(t('draftSaved'));
  }

  function validationMessage(validationError: NonNullable<ReturnType<typeof validateClosingStockRows>>) {
    const product = productNames([validationError.productId]);
    const validationMessages = {
      closing_required: t('closingRequired', { product }),
      sold_required: t('soldRequired', { product }),
      adjustment_reason_required: t('adjustmentReasonRequired', { product }),
      closing_exceeds_available: t('closingExceedsAvailable', {
        product,
        available: formatNumber(validationError.availableStock),
      }),
      negative_available_stock: t('negativeAvailableStock', { product }),
      sold_quantity_mismatch: t('soldQuantityMismatch', { product }),
      ingredient_below_zero: ingredientShortMessage(validationError.productId, validationError.neededStock, validationError.availableStock),
    };
    return validationMessages[validationError.code];
  }

  /** What a product is counted in, in the app's language. */
  function unitLabel(productId: string) {
    return tc(`productUnits.${rows.find((row) => row.product.id === productId)?.product.unit ?? 'pcs'}`);
  }

  function ingredientShortMessage(ingredientId: string, needed: number, available: number) {
    // A purchase can join only the open day; a past day's stock is put right with a correction.
    return t(isHistoricalDate ? 'errorIngredientShortPast' : 'errorIngredientShort', {
      ingredient: productNames([ingredientId]),
      needed: formatNumber(needed),
      available: formatNumber(available),
      unit: unitLabel(ingredientId),
    });
  }

  function saveErrorMessage(saveError: StockWriteErrorLike) {
    switch (classifyStockWriteError(saveError)) {
      case 'ingredientArchived': {
        const ingredientId = archivedIngredientId(saveError);
        return t('errorIngredientArchived', { ingredient: ingredientId ? productNames([ingredientId]) : t('unknownProduct') });
      }
      case 'ingredientShort': {
        const short = ingredientShortage(saveError);
        return short ? ingredientShortMessage(short.ingredientId, short.needed, short.available) : t('errorInvalid');
      }
      case 'shortageCharged': return t('errorShortageCharged');
      case 'permission': return t('errorPermission');
      case 'adminPastDate': return t('errorAdminPastDate');
      case 'adjustmentOwnerOnly': return t('errorAdjustmentOwnerOnly');
      case 'futureDate': return t('errorFutureDate');
      case 'productUnavailable': return t('errorProductUnavailable');
      case 'laterCountInvalid': return t('errorLaterCountInvalid');
      case 'laterStockBelowZero': {
        const day = laterStockBelowZeroDay(saveError);
        return t('errorLaterStockBelowZero', {
          product: day?.productId ? productNames([day.productId]) : t('unknownProduct'),
          date: formatDateOnly(day?.date, locale),
        });
      }
      case 'invalid': return t('errorInvalid');
      default: return t('saveFailed');
    }
  }

  /**
   * Asks before a day with nothing sold is recorded (CLS-R77). True only for an answer about the sheet still on screen:
   * another day, club or reload since then has other counts.
   */
  async function confirmZeroDay(words: 'zeroDay' | 'zeroOthers'): Promise<boolean> {
    const confirmed = await answerToQuestion(() => confirm({
      title: t(`${words}.title`),
      description: t(`${words}.body`, { date: formatDateOnly(date, locale) }),
      confirmLabel: t(`${words}.confirm`),
      tone: 'primary',
    }));
    return confirmed && shownSheet.current.rows === rows && !shownSheet.current.loading;
  }

  async function persistStockCounts(
    nextRows: RowData[],
    successMessage: string,
    { isWriteOff = false, asksZeroDay = false }: { isWriteOff?: boolean; asksZeroDay?: boolean } = {},
  ): Promise<{ ok: boolean; message: string | null; stale?: boolean; cancelled?: boolean }> {
    if (isReadOnly) return { ok: false, message: t('readOnlyBody') };
    // A failed reload leaves stale rows (one may predate a write-off): never re-send them.
    if (loadError) return { ok: false, message: t('loadFailed') };
    if (keptOffer) return { ok: false, message: t('keptCounts.answerFirst') };

    // Every row on screen, as the day's totals count them.
    const sheet = nextRows;
    // Inactive and archived rows stay on screen but the save RPC rejects
    // them; it leaves their saved rows untouched when they are omitted.
    const nextIngredients = nextRows.filter(isIngredientRow);
    nextRows = nextRows.filter((row) => !isReadOnlyClosingStockProduct(row.product));
    if (nextRows.length === 0) return { ok: false, message: tc('noData') };
    if (!selectedClubId) return { ok: false, message: tc('error') };

    // A date with saved counts sends only what was changed (and products not
    // saved yet): an untouched row re-sent from this sheet would overwrite a
    // write-off or sale saved elsewhere since it loaded, and on a past day the
    // RPC recalculates later days for every product it receives. A day with no
    // saved counts is saved whole.
    if (hasSavedCounts) {
      nextRows = closingStockRowsToSave(nextRows, dayQuery.data.rows, dayQuery.data.savedFingerprints, recipes?.refreshIds);
      if (nextRows.length === 0) {
        setError('');
        setDirty(false);
        showToast(t('noChanges'));
        return { ok: true, message: null };
      }
    }

    // An ingredient is worked out by the save itself, so its row may not be among those sent: check it here.
    const usesIngredients = nextRows.some((row) => recipes?.book[row.product.id]);
    const validationError = validateClosingStockRows(nextRows)
      ?? (usesIngredients ? validateClosingStockRows(nextIngredients) : null);
    if (validationError) {
      setInvalidProductId(validationError.productId);
      return { ok: false, message: validationMessage(validationError) };
    }

    // A write-off or a shelf count, which can bring that product's sales, saves one row before the day's sales are entered: the others
    // still get their first count here, so what is sent counts, and the sales already saved only change the words. An ingredient is never sold.
    const firstCounts = nextRows.some((row) => !isIngredientRow(row) && !dayQuery.data.savedFingerprints.has(row.product.id));
    if (asksZeroDay && firstCounts && hasNoSales(nextRows) && !(await confirmZeroDay(hasNoSales(sheet) ? 'zeroDay' : 'zeroOthers'))) {
      return { ok: false, message: null, cancelled: true };
    }

    setSaving(true);
    setError('');
    setStaleProductIds([]);
    try {
      const supabase = createClient();
      // The saved rows of the products being sent must still be the ones this
      // sheet loaded; otherwise the save would undo what was recorded since.
      // The read skips the short browser read cache.
      invalidateReadCache();
      const current = await fetchSavedCountValues(supabase, selectedClubId, date);
      if (current.error || !current.data) return { ok: false, message: t('saveFailed') };
      const staleIds = staleClosingStockProductIds(
        nextRows.map((row) => row.product.id),
        dayQuery.data.savedFingerprints,
        current.data,
      );
      if (staleIds.length > 0) {
        if (isStillShown()) setStaleProductIds(staleIds);
        return { ok: false, stale: true, message: t('staleCounts', { products: productNames(staleIds) }) };
      }

      // save_closing_stock_counts records auth.uid() itself and ignores
      // created_by in the payload, so no session lookup is needed here.
      const { upserts } = buildClosingStockUpserts({
        date,
        rows: nextRows,
        createdBy: null,
      });

      const { error: err } = await supabase.rpc('save_closing_stock_counts', {
        p_club_id: selectedClubId,
        p_date: date,
        p_counts: upserts,
      });

      if (err) return { ok: false, message: saveErrorMessage(err) };

      savedSinceOpened.current = true;
      announceActivity(selectedClubId);
      clearClosingStockDraft(getBrowserStorage(), date, selectedClubId);
      // A write-off is never saved with typed counts on the sheet, so it does not answer for any that are kept.
      if (!isWriteOff) forgetKeptCounts();
      if (shownDay.current === loadedDay) setDirty(false);
      showToast(successMessage);
      void reload({ silent: true });
      return { ok: true, message: null };
    } catch {
      return { ok: false, message: t('saveFailed') };
    } finally {
      setSaving(false);
    }
  }

  async function handleSubmitStockCounts() {
    if (stopForKeptOffer() || submitting.current) return;
    submitting.current = true;
    const result = await persistStockCounts(rows, t('success'), { asksZeroDay: true })
      .finally(() => { submitting.current = false; });
    if (!result.ok && !result.cancelled) {
      const message = result.message ?? tc('error');
      // A stale sheet has its own alert with a Reload action. A sheet opened since has nothing to do with this save.
      if (!result.stale && isStillShown()) setError(message);
      // The alert sits near the top of a long list; the toast is seen from the phone's bottom Save bar too.
      showToast(message, 'error');
    }
  }

  function productNames(ids: readonly string[]): string {
    return ids.map((id) => productNameById.get(id) ?? t('unknownProduct')).join(', ');
  }

  /**
   * Shows the counts saved since the sheet loaded. Only the stale products take
   * them; the edits to every other product are put back on the reloaded sheet.
   */
  function handleReloadStaleDay() {
    pendingEdits.current = { clubId: selectedClubId, date, edited: rows, loaded: dayQuery.data.rows, staleIds: staleProductIds };
    invalidateReadCache();
    setStaleProductIds([]);
    setError('');
    void reload({ silent: true });
  }

  async function handleBulkStockSave(
    items: BulkStockOrderItem[],
    summary: BulkStockOrderSummary,
  ): Promise<string | null> {
    let nextRows: RowData[];
    try {
      nextRows = deriveRecipeRows(applyBulkStockOrder(rows, items), recipes);
    } catch (bulkError) {
      if (bulkError instanceof BulkStockAvailabilityError) {
        return t('bulkInsufficientStock', {
          product: productNames([bulkError.productId]),
          available: formatNumber(bulkError.availableQuantity),
        });
      }
      return tc('error');
    }

    const result = await persistStockCounts(nextRows, t('bulkSuccess', {
      items: formatNumber(summary.totalQuantity),
      total: formatCurrency(summary.totalPrice),
      currency: tc('currency'),
    }));
    return result.ok ? null : result.message ?? tc('error');
  }

  async function handleWriteOffSave(writeOff: StockWriteOffInput): Promise<string | null> {
    const row = savedRows.find((candidate) => candidate.product.id === writeOff.productId);
    if (!row) return tc('error');
    if (loadError) return t('loadFailed');
    // It changes the saved count the offered ones were typed on, or saves a past day whole without them.
    if (keptOffer) return t('keptCounts.answerFirst');
    // The write-off saves this product from its saved count and the day is
    // reloaded, so counts on screen that are not saved yet must be saved first.
    if (hasUnsavedSheetCounts(rows, dayQuery.data.rows, dayQuery.data.draftApplied)) {
      return t('writeOffSaveCountFirst');
    }
    let nextRow: RowData;
    try {
      // A first check against the sheet; the database checks the saved count.
      nextRow = applyStockWriteOff(row, writeOff);
    } catch (writeOffError) {
      if (writeOffError instanceof StockWriteOffError) {
        if (writeOffError.code === 'exceeds_stock') {
          return t('writeOffExceedsStock', {
            product: productNames([writeOff.productId]),
            unit: unitLabel(writeOff.productId),
            available: formatNumber(writeOffError.availableQuantity),
          });
        }
        if (writeOffError.code === 'positive_adjustment') {
          return t('writeOffHasAdjustment', { product: productNames([writeOff.productId]) });
        }
      }
      return tc('error');
    }

    const previous = rowStockAdjustment(row);
    const successMessage = writeOff.count ? t('countSaved', { quantity: formatNumber(writeOff.count.counted), unit: unitLabel(writeOff.productId) })
      : writeOff.quantity > 0 ? t('writeOffSaved') : t('writeOffRemoved');
    const willNotify = Boolean(selectedClubId) && shouldNotifyStockAdjustment(previous, writeOff);
    // Saving starts before the first await, so a second tap on the modal's
    // save button finds it disabled and the write-off is sent and announced once.
    setSaving(true);
    setError('');
    try {
      // What the database held before this save, so one write-off is announced once (WO-R24).
      const before = willNotify && selectedClubId
        ? await readSavedStockAdjustment(createClient(), selectedClubId, date, writeOff.productId)
        : null;
      const notify = () => {
        // Best-effort: the club's group hears about it; a failed notice never undoes the save.
        if (selectedClubId && willNotify) {
          void notifyStockWriteOff(selectedClubId, date, writeOff.productId, before);
        }
      };

      // A past day with nothing saved yet is saved whole as its first count, as
      // before: saving one product alone would turn the day into a snapshot of
      // that product only (the day then lists saved products only). The sheet is
      // clean and loaded, so this sends the defaults that loaded plus the write-off.
      // A count goes with the same sheet through record_stock_count below, which
      // checks that the product then has what was counted.
      const wholeDay = isHistoricalDate && !hasSavedCounts;
      if (wholeDay && !writeOff.count) {
        const result = await persistStockCounts(
          deriveRecipeRows(rows.map((candidate) => (candidate.product.id === writeOff.productId ? nextRow : candidate)), recipes),
          successMessage,
          { isWriteOff: true },
        );
        if (result.ok) notify();
        return result.ok ? null : result.message ?? tc('error');
      }

      if (isReadOnly) return t('readOnlyBody');
      if (!selectedClubId || isReadOnlyClosingStockProduct(row.product)) return tc('error');
      // Only this product: the database applies the count or write-off to its
      // saved row (migrations 188, 269 and 274), so sales saved elsewhere since the sheet
      // loaded are kept and the other products are not re-sent.
      const sheet = wholeDay ? buildClosingStockUpserts({ date, rows, createdBy: null }).upserts : undefined;
      const { error: err } = await saveStockAdjustment(createClient(), selectedClubId, date, writeOff, sheet);
      if (countTakesNoSales(err, writeOff)) {
        setCountsSales(false);
        return t('countTodayUnsaved');
      }
      if (err) {
        switch (classifyStockWriteError(err)) {
          case 'writeOffExceedsStock':
            return t('writeOffExceedsStock', { product: productNames([writeOff.productId]), unit: unitLabel(writeOff.productId), available: formatNumber(writeOffAvailableQuantity(err) ?? 0) });
          case 'writeOffHasAdjustment':
            return t('writeOffHasAdjustment', { product: productNames([writeOff.productId]) });
          case 'countHasWriteOff':
            // Shows the record that stands in the way; the dialog then opens it for editing.
            void reload({ silent: true });
            return t('countHasWriteOff', { product: productNames([writeOff.productId]) });
          case 'stockChangedSinceCount':
            // The sheet is clean, so the reload only shows the numbers the count is checked against.
            void reload({ silent: true });
            return t('countStockChanged', { product: productNames([writeOff.productId]) });
          case 'invalid':
            if (!sheet) return saveErrorMessage(err);
            // The whole day was sent as it loaded and no longer adds up: a product on it changed elsewhere.
            void reload({ silent: true });
            return t('countDayChanged');
          default:
            return saveErrorMessage(err);
        }
      }
      savedSinceOpened.current = true;
      announceActivity(selectedClubId);
      if (sheet) clearClosingStockDraft(getBrowserStorage(), date, selectedClubId);
      showToast(successMessage);
      notify();
      // The sheet is clean, so the reload simply shows the saved day. If it
      // fails, loadError replaces the sheet and blocks every save until a retry lands.
      void reload({ silent: true });
      return null;
    } catch {
      return t('saveFailed');
    } finally {
      setSaving(false);
    }
  }

  /** Opens the details of the write-off a row carries (owners, CLS-R45). */
  function viewWriteOff(row: RowData) {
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
  }

  const day = dayRange(date);
  const dayMoneyHref = moneyDetailsHref('bar', day);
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
    ...(isOwner ? [{ href: reportsHref(day, { view: 'writeOffs' }), label: t('writeOffCost'), value: formatCurrency(totals.writeOffCost), unit: tc('currency'), tone: totals.writeOffCost > 0 ? 'danger' as const : 'default' as const }] : []),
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
  const nothingToSave = shownView === 'table' && tableFailedOn === dayQuery.data
    && !dirty && !hasUnsavedSheetCounts(rows, dayQuery.data.rows, dayQuery.data.draftApplied);
  const submitDisabled = saveDisabled || nothingToSave;
  const draftDisabled = saving || loading || refreshing || isReadOnly || Boolean(loadError) || hasSavedCounts || nothingToSave;
  // The header shows Submit, Write-off and Save draft; bulk update sits behind "more".
  const moreActions: ActionMenuItem[] = [
    {
      label: t('bulkUpdate'),
      icon: <ShoppingCart size={16} aria-hidden="true" />,
      disabled: saving || saveDisabled || bulkRows.length === 0,
      onSelect: () => {
        if (stopForKeptOffer()) return;
        setError('');
        savedSinceOpened.current = false;
        setBulkUpdateOpen(true);
      },
    },
  ];
  const bannerTitle = isReadOnly
    ? (isHistoricalDate ? t('readOnlyTitle') : t('viewerReadOnlyTitle'))
    : t('ownerHistoricalEditTitle');
  const bannerBody = isReadOnly
    ? (isHistoricalDate ? t('readOnlyBody') : t('viewerReadOnlyBody'))
    : t('ownerHistoricalEditBody');

  function openProduct(productId: string) {
    pictureSent.current = false;
    setOpenedProductId(productId);
  }

  const partFailed = <InlineAlert variant="warning" size="sm">{t('sectionFailed.part')}</InlineAlert>;
  /**
   * A dialog that failed is closed, so that it can be opened again. It says so only when it was lost while open:
   * one that fails as it closes, or after its save, has done its work, and "try again" would have that done twice.
   */
  function dialogFailed(open: boolean, close: () => void) {
    close();
    if (open) showToast(t('sectionFailed.dialog'), 'error');
  }

  return (
    <div className="space-y-5">
      <SectionBoundary dialog section="bulk_update" resetKey={bulkUpdateOpen} onError={() => dialogFailed(bulkUpdateOpen && !savedSinceOpened.current, () => setBulkUpdateOpen(false))}>
        {() => (
          <BulkStockUpdateModal
            open={bulkUpdateOpen}
            rows={bulkRows}
            saving={saving}
            onClose={() => setBulkUpdateOpen(false)}
            onSave={handleBulkStockSave}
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
              onSave={handleWriteOffSave}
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
                resetKey={dayQuery.data}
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
                    onClick={() => {
                      if (stopForKeptOffer()) return;
                      setError('');
                      savedSinceOpened.current = false;
                      setWriteOffOpen(true);
                    }}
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
                    onClick={handleSaveDraft}
                    disabled={draftDisabled}
                    icon={<Save size={15} aria-hidden="true" />}
                  >
                    {t('saveDraft')}
                  </Button>
                )}
                {moreActions.length > 0 && (
                  <ActionMenu label={t('moreActions')} variant="outline" items={moreActions} />
                )}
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
        <LoadErrorAlert onRetry={() => void reload()}>
          {t('loadFailed')}
        </LoadErrorAlert>
      ) : (
        <>
          {/* Every boundary stays on the page, with the skeleton inside it: one that arrives with its section cannot catch it (SHELL-R65). */}
          <SectionBoundary
            section="figures"
            resetKey={dayQuery.data}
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
          {error && <InlineAlert variant="danger">{error}</InlineAlert>}
          {staleProductIds.length > 0 && (
            <InlineAlert
              variant="warning"
              action={(
                <Button variant="outline" size="sm" onClick={handleReloadStaleDay} disabled={saving || refreshing}>
                  {t('reloadCounts')}
                </Button>
              )}
            >
              {t('staleCounts', { products: productNames(staleProductIds) })}
            </InlineAlert>
          )}
          {keptOffer && canSave && !loading && (
            <div ref={keptOfferRef} className="space-y-3">
              {keptOffer.answerFirst && <InlineAlert variant="danger">{t('keptCounts.answerFirst')}</InlineAlert>}
              <InlineAlert variant="info" title={t('keptCounts.title', { count: keptOffer.edits.length })}>
                <p>{t('keptCounts.body', { time: formatDateTime(oldestTypedAt(keptOffer.edits), locale) })}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={handleRestoreKept} disabled={saving || refreshing}>{t('keptCounts.restore')}</Button>
                  <Button variant="ghost" size="sm" onClick={handleDeclineKept} disabled={saving || refreshing}>{t('keptCounts.discard')}</Button>
                </div>
              </InlineAlert>
            </div>
          )}
          {notRestoredIds.length > 0 && !loading && (
            <InlineAlert variant="warning">{t('keptCounts.notRestored', { products: productNames(notRestoredIds) })}</InlineAlert>
          )}

          <SectionBoundary
            section="glance"
            resetKey={dayQuery.data}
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
                  sections={gallerySections()}
                  showSectionHeaders={hasCategories}
                  rowNumberById={rowNumberById}
                  query={query}
                  totals={filteredTotals}
                  totalCount={filteredRows.length}
                  rowSummary={rowSummary}
                  rowStockValue={rowStockValue}
                  leftToMake={leftToMake}
                  promotions={promotions}
                  promotionsFailed={promotionsFailed}
                  date={date}
                  canSave={canSave}
                  usesSoldEntry={usesSoldEntry}
                  isOwner={isOwner}
                  busy={refreshing}
                  inputsDisabled={saving || refreshing}
                  invalidProductId={invalidProductId}
                  onClosingStockChange={updateClosingStock}
                  onClosingStockStep={stepClosingStock}
                  onSoldQuantityChange={updateSoldQuantity}
                  onSoldQuantityStep={stepSoldQuantity}
                  onGiveawayChange={updateGiveaway}
                  onPromotionChange={updatePromotion}
                  onOpenProduct={openProduct}
                  onViewWriteOff={viewWriteOff}
                />
              )}
            </SectionBoundary>
            {/* Also what is said when no product is in view, whichever view is chosen. */}
            <SectionBoundary
              section="table"
              resetKey={dayQuery.data}
              loading={loading && shownView === 'table' && <TableSkeleton bare rows={8} columns={10} />}
              fallback={<InlineAlert variant="danger" className="m-3 sm:m-4">{t('sectionFailed.table')}</InlineAlert>}
              onError={() => setTableFailedOn(dayQuery.data)}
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
              <div className="relative isolate">
                <div
                  className={`max-h-[calc(100vh-14rem)] overflow-auto scrollbar-thin transition-opacity motion-reduce:transition-none max-sm:max-h-none max-sm:overflow-visible ${refreshing ? 'opacity-70' : ''}`}
                  aria-busy={refreshing || undefined}
                  aria-label={t('products')}
                  tabIndex={0}
                >
                <table className="stack-table w-full min-w-[960px] text-sm">
                  <thead ref={tableHeadRef}>
                    <tr className="border-b border-gray-100 text-xs font-medium text-gray-500">
                      <th className={`${stickyIndexHeaderCellClass} text-left`}>#</th>
                      <th className={`${stickyProductHeaderCellClass} min-w-[180px] text-left sm:min-w-[240px]`}>{t('product')}</th>
                      <th className={`${stickyHeaderCellClass} text-right`}>{t('salePrice')}<br /><span className="text-gray-500">({tc('currency')})</span></th>
                      <th className={`${stickyHeaderCellClass} text-right`}>{t('costBasis')}<br /><span className="text-gray-500">({tc('currency')})</span></th>
                      <th className={`${stickyHeaderCellClass} text-center`} title={t('openingStockHint')}>{t('previousStock')}<br /><span className="text-gray-500">({t('pcs')})</span></th>
                      <th className={`${addedTodayHeaderCellClass} text-center`}>{t('addedToday')}<br /><span className="text-gray-500">({t('pcs')})</span></th>
                      <th className={`${stickyHeaderCellClass} min-w-[150px] text-center`} title={t('giveawayHint')}>
                        {t('giveaway')}
                        <br />
                        <span className="text-gray-500">({t('pcs')})</span>
                      </th>
                      <th className={`${stickyHeaderCellClass} text-center`}>
                        {t('closingStock')}
                        <br />
                        <Badge variant="primary" size="sm">
                          {isReadOnly ? t('snapshot') : usesSoldEntry ? t('calculated') : t('youEnter')}
                        </Badge>
                      </th>
                      <th className={`${stickyHeaderCellClass} text-center`}>
                        {t('soldQty')}
                        <br />
                        <span className="text-gray-500">({t('pcs')})</span>
                        {canSave && (usesSoldEntry || filteredRows.some((row) => row.product.tracks_inventory === false)) && (
                          <>
                            <br />
                            <Badge variant="primary" size="sm">{t('youEnter')}</Badge>
                          </>
                        )}
                      </th>
                      <th className={`${stickyHeaderCellClass} text-right`}>{t('barIncome')}<br /><span className="text-gray-500">({tc('currency')})</span></th>
                      <th className={`${stickyHeaderCellClass} px-5 text-right`}>{t('barProfit')}<br /><span className="text-gray-500">({tc('currency')})</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-50">
                    {rowSections.map((section) => (
                      <Fragment key={section.category || '__uncategorized'}>
                      {showSections && (
                        <tr data-stack="section" className="bg-gray-50">
                          <th
                            scope="colgroup"
                            colSpan={TABLE_COLUMN_COUNT}
                            style={{ top: stickyOffsetBelow(tableHeadHeight) }}
                            className="sticky z-20 bg-gray-50 p-0 text-left shadow-[inset_0_1px_0_rgb(var(--c-gray-200)),inset_0_-1px_0_rgb(var(--c-gray-200))]"
                          >
                            <span className="sticky left-0 flex w-fit items-center gap-2 px-4 py-2.5 text-sm font-semibold text-gray-900">
                              {section.category || tc('uncategorized')}
                              <span className="font-normal text-gray-500">{tc('productCount', { count: section.items.length })}</span>
                            </span>
                          </th>
                        </tr>
                      )}
                      {section.items.map((row) => {
                      const productId = row.product.id;
                      const rowReadOnly = !canSave || isReadOnlyClosingStockProduct(row.product);
                      const inputsDisabled = saving || refreshing;
                      const summary = rowSummary(row);
                      const tracksInventory = row.product.tracks_inventory !== false;
                      const rowFlagged = invalidProductId === productId;
                      const soldOut = isSoldOutRow(row);
                      const rowPromotions = promotionsForProduct(promotions, productId, date);
                      const giveawayQuantity = parseNum(row.giveawayQuantity);
                      const writeOff = isOwner ? rowStockAdjustment(row) : null;
                      const selectedPromotion = row.promotionId
                        ? promotions.find((promotion) => promotion.id === row.promotionId) ?? null
                        : null;
                      return (
                        <tr key={productId} className="group hover:bg-gray-50">
                          <td data-stack="hidden" className={`${stickyIndexCellClass} text-gray-500 tabular-nums`}>{rowNumberById.get(productId)}</td>
                          <td data-stack="title" className={stickyProductCellClass}>
                            <div className="flex items-center gap-3 sm:gap-4">
                              {/* The pictures may be what failed on the cards. */}
                              {!cardsFailed && <ProductImage name={row.product.name} category={row.product.category} className={cn('max-sm:hidden', soldOut && SOLD_OUT_PICTURE)} />}
                              <div className="min-w-0">
                                <p className={cn('font-semibold', soldOut ? 'text-gray-500' : 'text-gray-900')}>{productNameById.get(productId)}</p>
                                <ProductAlsoNamed product={row.product} query={query} />
                                {!tracksInventory && (
                                  <Badge variant="purple" size="sm" className="mt-1">{t('madeToOrder')}</Badge>
                                )}
                                {rowPromotions.length > 0 && (
                                  <Badge variant="primary" size="sm" className="mt-1" icon={<Gift size={12} aria-hidden="true" />}>
                                    {rowPromotions.map((promotion) => promotion.name).join(', ')}
                                  </Badge>
                                )}
                                {writeOff && writeOff.sign === 1 && (
                                  <Badge
                                    variant={writeOffKindVariant(writeOff.kind)}
                                    size="sm"
                                    className="mt-1"
                                    icon={<PackagePlus size={12} aria-hidden="true" />}
                                    title={writeOff.note || undefined}
                                  >
                                    {t(`writeOffKinds.${writeOff.kind}`)} +{formatNumber(writeOff.quantity)}
                                  </Badge>
                                )}
                                {writeOff && writeOff.sign === -1 && (
                                  <TappableSurface
                                    chevron={false}
                                    fit
                                    className="mt-1 rounded-full max-sm:py-2"
                                    onClick={() => viewWriteOff(row)}
                                  >
                                    <Badge
                                      variant={writeOffKindVariant(writeOff.kind)}
                                      size="sm"
                                      icon={<PackageMinus size={12} aria-hidden="true" />}
                                      title={writeOff.note || undefined}
                                    >
                                      {t(`writeOffKinds.${writeOff.kind}`)} −{formatNumber(writeOff.quantity)}
                                    </Badge>
                                  </TappableSurface>
                                )}
                                <p className="mt-1 text-xs text-gray-500 max-sm:hidden">{t('costLabel')} {formatUnitCurrency(row.product.cost_price)} {tc('currency')}</p>
                              </div>
                            </div>
                          </td>
                          <td data-label={labels.salePrice} className="whitespace-nowrap px-4 py-4 text-right font-medium tabular-nums text-gray-900">{formatCurrency(row.product.sale_price)}</td>
                          <td data-label={labels.costBasis} className="px-4 py-4 text-right">
                            <p className="whitespace-nowrap font-medium tabular-nums text-gray-900">{formatUnitCurrency(row.product.cost_price)}</p>
                            <p className="mt-1 text-xs text-gray-500 max-sm:whitespace-nowrap">
                              {!tracksInventory
                                ? leftToMake.has(productId)
                                  ? t('ingredientsFor', { count: formatNumber(leftToMake.get(productId) ?? 0) })
                                  : t('notIncludedInStockValue')
                                : `${t('valueLabel')} ${formatCurrency(rowStockValue(row))}`}
                            </p>
                          </td>
                          <td data-label={labels.previousStock} className="px-4 py-4 text-center font-medium tabular-nums text-gray-900">
                            {!tracksInventory ? '—' : formatNumber(parseNum(row.previousStock))}
                          </td>
                          <td data-label={labels.addedToday} className="px-4 py-4 text-center font-medium tabular-nums text-success-600">
                            {!tracksInventory ? '—' : (
                              <div className="flex flex-col items-center gap-1">
                                <span>{formatNumber(parseNum(row.addedToday))}</span>
                                {row.hasPurchaseMismatch && (
                                  <Badge
                                    variant="warning"
                                    size="sm"
                                    icon={<Info size={12} aria-hidden="true" />}
                                    title={t('purchaseMismatch', {
                                      purchased: formatNumber(row.purchaseQuantity ?? 0),
                                      saved: formatNumber(parseNum(row.addedToday)),
                                    })}
                                  >
                                    {t('purchasesBadge', { purchased: formatNumber(row.purchaseQuantity ?? 0) })}
                                  </Badge>
                                )}
                              </div>
                            )}
                          </td>
                          <td data-label={labels.giveaway} className="px-4 py-4">
                            {rowPromotions.length === 0 && giveawayQuantity === 0 && !promotionsFailed ? (
                              <p className="text-center font-semibold text-gray-500">—</p>
                            ) : !rowReadOnly ? (
                              <div className="mx-auto w-32 space-y-2">
                                <Input
                                  type="text"
                                  inputMode="numeric"
                                  controlSize="sm"
                                  className="text-center text-base font-semibold sm:text-sm"
                                  value={row.giveawayQuantity ?? '0'}
                                  aria-label={`${t('giveaway')} · ${productNameById.get(productId)}`}
                                  disabled={inputsDisabled}
                                  invalid={rowFlagged && giveawayQuantity > 0}
                                  onKeyDown={preventNonSignedIntegerNumberInput}
                                  onWheel={(event) => event.currentTarget.blur()}
                                  onChange={(event) => updateGiveaway(productId, event.target.value)}
                                />
                                {giveawayQuantity > 0 && rowPromotions.length > 0 && (
                                  <Select
                                    controlSize="sm"
                                    className="text-base sm:text-xs"
                                    value={row.promotionId ?? ''}
                                    aria-label={`${t('promotion')} · ${productNameById.get(productId)}`}
                                    disabled={inputsDisabled}
                                    onChange={(event) => updatePromotion(productId, event.target.value)}
                                  >
                                    <option value="">{t('promotionUnspecified')}</option>
                                    {rowPromotions.map((promotion) => (
                                      <option key={promotion.id} value={promotion.id}>{promotion.name}</option>
                                    ))}
                                  </Select>
                                )}
                              </div>
                            ) : (
                              <div className="text-center">
                                <p className={`font-semibold ${giveawayQuantity > 0 ? 'text-gray-900' : 'text-gray-500'}`}>
                                  {giveawayQuantity > 0 ? formatNumber(giveawayQuantity) : '—'}
                                </p>
                                {selectedPromotion && giveawayQuantity > 0 && (
                                  <p className="mt-1 text-xs text-gray-500">{selectedPromotion.name}</p>
                                )}
                              </div>
                            )}
                          </td>
                          <td data-stack={stepperCell} data-label={labels.closingStock} className="px-4 py-4">
                            {!tracksInventory ? (
                              <p className="text-center font-semibold text-gray-500">—</p>
                            ) : rowReadOnly || usesSoldEntry ? (
                              <p className="text-center font-semibold text-gray-900">{formatNumber(parseNum(row.closingStock))}</p>
                            ) : (
                              <Stepper
                                className="mx-auto flex w-fit"
                                label={`${t('closingStock')} · ${productNameById.get(productId)}`}
                                decreaseLabel={t('decreaseClosingStock')}
                                increaseLabel={t('increaseClosingStock')}
                                value={row.closingStock}
                                disabled={inputsDisabled}
                                invalid={row.closingStock.trim() === '' || rowFlagged}
                                onChange={(value) => updateClosingStock(productId, value)}
                                onStep={(delta) => stepClosingStock(productId, delta)}
                              />
                            )}
                          </td>
                          <td data-stack={stepperCell} data-label={labels.soldQty} className="px-4 py-4">
                            {!rowReadOnly && (usesSoldEntry || !tracksInventory) ? (
                              <Stepper
                                className="mx-auto flex w-fit"
                                label={`${t('soldQty')} · ${productNameById.get(productId)}`}
                                decreaseLabel={t('decreaseSoldQty')}
                                increaseLabel={t('increaseSoldQty')}
                                value={row.soldQuantity}
                                disabled={inputsDisabled}
                                invalid={(tracksInventory && row.soldQuantity.trim() === '') || rowFlagged}
                                onChange={(value) => updateSoldQuantity(productId, value)}
                                onStep={(delta) => stepSoldQuantity(productId, delta)}
                              />
                            ) : (
                              <p className="text-center font-semibold text-gray-900">{formatNumber(summary.soldQuantity)}</p>
                            )}
                          </td>
                          <td data-label={labels.barIncome} className="whitespace-nowrap px-4 py-4 text-right font-medium tabular-nums text-success-600">{formatCurrency(summary.barIncome)}</td>
                          <td data-label={labels.barProfit} className={`whitespace-nowrap px-5 py-4 text-right font-medium tabular-nums ${summary.barProfit < 0 ? 'text-danger-600' : 'text-success-600'}`}>{formatCurrency(summary.barProfit)}</td>
                        </tr>
                      );
                    })}
                      </Fragment>
                    ))}
                    <tr className="group border-t border-gray-200 bg-surface font-semibold tabular-nums text-gray-900">
                      <td className={stickyIndexCellClass} />
                      <td data-stack="title" className={stickyProductCellClass}>{t('totalRow', { count: filteredRows.length })}</td>
                      <td className="px-4 py-4" />
                      <td className="whitespace-nowrap px-4 py-4 text-right">
                        <span className="block text-xs font-medium text-gray-500">{t('stockValue')}</span>
                        {formatCurrency(filteredTotals.stockValue)}
                      </td>
                      <td data-label={labels.previousStock} className="px-4 py-4 text-center">{formatNumber(filteredTotals.previous)}</td>
                      <td data-label={labels.addedToday} className="px-4 py-4 text-center text-success-600">{formatNumber(filteredTotals.added)}</td>
                      <td data-label={labels.giveaway} className="px-4 py-4 text-center">{formatNumber(filteredTotals.giveaways)}</td>
                      <td data-stack="hidden" className="px-4 py-4 text-center">—</td>
                      <td data-label={labels.soldQty} className="px-4 py-4 text-center">{formatNumber(filteredTotals.sold)}</td>
                      <td data-label={labels.barIncome} className="whitespace-nowrap px-4 py-4 text-right text-success-600">{formatCurrency(filteredTotals.income)}</td>
                      <td data-label={labels.barProfit} className={`whitespace-nowrap px-5 py-4 text-right ${filteredTotals.profit < 0 ? 'text-danger-600' : 'text-success-600'}`}>{formatCurrency(filteredTotals.profit)}</td>
                    </tr>
                  </tbody>
                </table>
                </div>
                <div className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-surface max-sm:hidden" aria-hidden="true" />
              </div>
              </>
              ))}
            </SectionBoundary>
            </div>
          </Card>

          {/* Only a club with ingredients has this section, so the page's skeleton does not hold its place. */}
          <SectionBoundary section="ingredients" resetKey={dayQuery.data} fallback={partFailed}>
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
