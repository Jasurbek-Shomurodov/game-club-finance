'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useLatestRef } from '@/components/i18n/useLatestRef';
import { useClub } from '@/components/layout/DashboardShell';
import { announceActivity } from '@/lib/activityNotices';
import { planBarDaySave, saveBarDay } from '@/lib/barDaySave';
import { applyBarDayDraft, EMPTY_BAR_DAY, type DraftedBarDay } from '@/lib/calculations/barDayView';
import {
  applyBulkStockOrder,
  BulkStockAvailabilityError,
  changedClosingStockRows,
  clearClosingStockDraft,
  hasUnsavedSheetCounts,
  isWholeNumberInput,
  normalizeStockCount,
  reapplyClosingStockEdits,
  readClosingStockDraft,
  saveClosingStockDraft,
  usesSoldQuantityEntry,
  withClosingStock,
  withGiveaway,
  withSoldQuantity,
  type BulkStockOrderItem,
  type BulkStockOrderSummary,
  type ClosingStockRowData,
} from '@/lib/closingStock';
import {
  clearKeptCounts,
  keptEditsNotOnSheet,
  keptEditsOf,
  keptEditsToOffer,
  readKeptCounts,
  removeOldKeptCounts,
  restoreKeptEdits,
  writeKeptCounts,
  type ClosingStockDayKey,
  type ClosingStockKeptEdit,
  type KeptCountsEntry,
} from '@/lib/closingStockKept';
import { deriveRecipeRows } from '@/lib/closingStockRecipes';
import { formatCurrency, formatNumber } from '@/lib/formatters';
import { promotionsForProduct } from '@/lib/promotions';
import { createClient, invalidateReadCache } from '@/lib/supabase/client';
import { loadBarDay } from '@/lib/usecases/barDay';
import { useBusinessToday } from '@/lib/useBusinessToday';
import { useClosedMonth } from '@/lib/useClosedMonth';
import { useClubQuery } from '@/lib/useClubQuery';
import { getBrowserStorage } from './browserStorage';
import { useSheetMessages } from './useSheetMessages';

type RowData = ClosingStockRowData;

/** One loaded day as the sheet starts from it: the bar day with this browser's draft on its rows. */
export interface ClosingSheetDay extends DraftedBarDay {
  /** The club and date the rows belong to, whatever is picked by now; null before a day has loaded. */
  key: ClosingStockDayKey | null;
}

const EMPTY_DAY: ClosingSheetDay = { ...EMPTY_BAR_DAY, key: null, draftApplied: false };

/** `null` date means "follow the club's current business day". */
interface DateSelection {
  clubId: string | null;
  date: string | null;
}

interface ClosingSheetOptions {
  /** The day asked for in the address, read once; null is the open day. */
  requestedDate: string | null;
  showToast: (message: string, tone?: 'error') => void;
  /** Runs as soon as a save went through, before the page says so. */
  onSaved: () => void;
}

export interface SheetSaveResult {
  ok: boolean;
  /** Why it was not saved; null when it was, or when the member decided against it. */
  message: string | null;
  /** Counts on it were saved elsewhere meanwhile: the sheet has its own alert for that. */
  stale?: boolean;
  cancelled?: boolean;
}

interface SheetSaveOptions {
  isWriteOff?: boolean;
  /** Asks before a first count with nothing sold is recorded (CLS-R77); without it nothing is asked. */
  confirmNoSales?: (noSales: 'day' | 'others') => Promise<boolean>;
}

/**
 * The closing sheet: the day on it, the rows with what was typed, drafts,
 * counts kept and offered back, the reload of a stale sheet, discarding and
 * saving. The page around it is `ClosingStockPage`; a record of the write-off
 * dialog is saved by `useSheetWriteOff`.
 */
export function useClosingSheet({ requestedDate, showToast, onSaved }: ClosingSheetOptions) {
  const t = useTranslations('closingStock');
  const tRef = useLatestRef(t);
  const tc = useTranslations('common');
  const { selectedClubId, selectedClub, role: currentRole, businessDayStartHour } = useClub();
  const [dirty, setDirty] = useState(false);
  // Unsaved edits are never discarded by a day rollover; the clock catches up
  // once they are saved or discarded.
  const today = useBusinessToday(businessDayStartHour, { paused: dirty });
  const [dateSelection, setDateSelection] = useState<DateSelection>(() => ({ clubId: selectedClubId, date: requestedDate }));
  // Switching clubs resets to that club's business day in the same render, so
  // the page loads once for the new club instead of once per stale date.
  const date = dateSelection.clubId === selectedClubId && dateSelection.date && dateSelection.date <= today
    ? dateSelection.date
    : today;
  const [rows, setRows] = useState<RowData[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // Products whose saved counts changed since the sheet loaded; the save was refused.
  const [staleProductIds, setStaleProductIds] = useState<string[]>([]);
  // Set by Reload after a refused save: the edits to put back on the reloaded sheet.
  const pendingEdits = useRef<{ clubId: string | null; date: string; edited: RowData[]; loaded: RowData[]; staleIds: string[] } | null>(null);
  const [invalidProductId, setInvalidProductId] = useState<string | null>(null);
  // Counts typed before a crash or a reload, offered back: only those of products not edited since (CLS-R75).
  // `answerFirst`: something was to be saved meanwhile, so the page asks for an answer.
  const [keptOffer, setKeptOffer] = useState<{ edits: ClosingStockKeptEdit[]; answerFirst?: boolean } | null>(null);
  const keptOfferBox = useRef<HTMLDivElement | null>(null);
  /** Goes on the offer's box in the page, which `stopForKeptOffer` brings into view. */
  const placeKeptOffer = useCallback((box: HTMLDivElement | null) => { keptOfferBox.current = box; }, []);
  /** The offer as it was made, until it is answered: what stays kept when only this time's typing is discarded. */
  const offerAsMade = useRef<{ edits: ClosingStockKeptEdit[] } | null>(null);
  const [notRestoredIds, setNotRestoredIds] = useState<string[]>([]);
  /** The rows the day would load with again, which the kept counts are told apart from: as it loaded, or as last drafted. */
  const keptBase = useRef<RowData[]>([]);
  /** Something was typed since the day loaded: until then the kept counts are left alone. */
  const typedSinceLoad = useRef(false);
  /** When each product on the sheet was typed, kept with its count. */
  const typedAt = useRef(new Map<string, string>());
  const dirtyRef = useRef(false);
  const isHistoricalDate = date < today;
  const isOwner = currentRole === 'owner';
  const isAdmin = currentRole === 'admin';
  const canEditStockCounts = isOwner || (isAdmin && !isHistoricalDate);
  const usesSoldEntry = canEditStockCounts && usesSoldQuantityEntry(selectedClub);
  const usesClosingEntry = canEditStockCounts && !usesSoldEntry;
  // An owner closed the day's month (278): nobody changes its counts. Today's month never is.
  const isMonthClosed = useClosedMonth(selectedClubId, isHistoricalDate ? date : null);
  const canSave = !isMonthClosed && (usesClosingEntry || usesSoldEntry);
  const isReadOnly = !canSave;
  const readOnlyText = isMonthClosed ? tc('monthClosed') : t('readOnlyBody');

  const loadDay = useCallback(async (): Promise<ClosingSheetDay> => {
    if (!selectedClubId) return EMPTY_DAY;

    const day = await loadBarDay(createClient(), selectedClubId, {
      date,
      today,
      isOwner: currentRole === 'owner',
      canEdit: currentRole === 'owner' || (currentRole === 'admin' && date >= today),
      unknownProductName: tRef.current('unknownProduct'),
    });
    const draft = day.takesDraft ? readClosingStockDraft(getBrowserStorage(), date, selectedClubId) : null;
    return {
      ...applyBarDayDraft(day, draft, { date, businessDayStartHour, entryMode: usesSoldEntry ? 'soldQuantity' : 'closingStock' }),
      key: { clubId: selectedClubId, date },
    };
  }, [businessDayStartHour, currentRole, date, selectedClubId, today, usesSoldEntry, tRef]);
  const dayQuery = useClubQuery(loadDay, EMPTY_DAY);
  const { data: day, loading, refreshing, error: loadError, reload } = dayQuery;
  const { promotions, promotionsFailed, recipes, key: loadedDay } = day;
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
  const messages = useSheetMessages(rows, isHistoricalDate);

  // Each landed load replaces the editable rows. Inputs are hidden while a
  // full load runs and disabled while a silent one runs, so no unsaved edit
  // can be overwritten; a failed silent reload keeps the rows as they are.
  useEffect(() => {
    const pending = pendingEdits.current;
    pendingEdits.current = null;
    keptBase.current = day.rows;
    if (pending && pending.clubId === selectedClubId && pending.date === date) {
      // Only the stale products take the saved values; every other edit stays.
      const next = deriveRecipeRows(
        reapplyClosingStockEdits(day.rows, pending.edited, pending.loaded, pending.staleIds),
        day.recipes,
      );
      setRows(next);
      setDirty(changedClosingStockRows(next, day.rows).length > 0);
      typedSinceLoad.current = true;
    } else {
      setRows(day.rows);
      setDirty(false);
      typedSinceLoad.current = false;
      typedAt.current.clear();
      const kept = loadedDay && canEditStockCounts ? readKeptCounts(getBrowserStorage(), loadedDay) : null;
      const edits = kept ? keptEditsToOffer(kept.edits, day.rows, keptEntry) : [];
      if (kept && loadedDay) {
        const open = keptEditsNotOnSheet(kept.edits, day.rows, keptEntry);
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
  }, [day]);

  useEffect(() => {
    if (selectedClubId) removeOldKeptCounts(getBrowserStorage(), selectedClubId);
  }, [selectedClubId]);

  /** Keeps what is typed on the sheet, together with the counts still offered back (CLS-R74). */
  function keepTypedCounts(sheet: RowData[], offered: ClosingStockKeptEdit[]) {
    if (!loadedDay) return;
    writeKeptCounts(getBrowserStorage(), loadedDay, [
      ...offered,
      ...keptEditsOf(sheet, keptBase.current, day.savedFingerprints, typedAt.current),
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

  function restoreKept() {
    if (!keptOffer) return;
    const restored = restoreKeptEdits(rows, keptOffer.edits, day.savedFingerprints, keptEntry);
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

  function declineKept() {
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
    keptOfferBox.current?.scrollIntoView?.({ block: 'center' });
    return true;
  }

  // A full load (new date, club or role) starts from a clean slate.
  useEffect(() => {
    if (!loading) return;
    pendingEdits.current = null;
    setDirty(false);
    setError('');
  }, [loading]);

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

  /** Whether the sheet on screen by now has unsaved edits, also from a callback made before they were typed. */
  const hasUnsavedEdits = useCallback(() => dirtyRef.current, []);

  /** Another day on the sheet; the page has asked about unsaved edits by now. */
  function openDate(value: string) {
    setDateSelection({ clubId: selectedClubId, date: value === today ? null : value });
    setError('');
    setInvalidProductId(null);
  }

  // The handlers below go to memoised cards and rows (CLS-R79): each takes the sheet as it is when it runs, never as it
  // was when the card was drawn, and becomes a new function only with the day or the way counts are entered.
  const editRow = useCallback((productId: string, transform: (row: RowData) => RowData) => {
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
    setInvalidProductId((current) => (current === productId ? null : current));
  }, [recipes]);

  const updateClosingStock = useCallback((productId: string, value: string) => {
    if (!isWholeNumberInput(value)) return;
    editRow(productId, (row) => withClosingStock(row, value));
  }, [editRow]);

  const stepClosingStock = useCallback((productId: string, amount: number) => {
    editRow(productId, (row) => withClosingStock(row, String(Math.max(0, normalizeStockCount(row.closingStock) + amount))));
  }, [editRow]);

  const updateSoldQuantity = useCallback((productId: string, value: string) => {
    if (!isWholeNumberInput(value)) return;
    editRow(productId, (row) => withSoldQuantity(row, value));
  }, [editRow]);

  const stepSoldQuantity = useCallback((productId: string, amount: number) => {
    editRow(productId, (row) => withSoldQuantity(row, String(Math.max(0, normalizeStockCount(row.soldQuantity) + amount))));
  }, [editRow]);

  const updateGiveaway = useCallback((productId: string, value: string) => {
    if (!isWholeNumberInput(value)) return;
    editRow(productId, (row) => {
      const next = withGiveaway(row, value, usesSoldEntry);
      // One active promotion for this product: label the giveaway with it.
      const candidates = promotionsForProduct(promotions, productId, date);
      if (!next.promotionId && candidates.length === 1 && normalizeStockCount(value) > 0) {
        return { ...next, promotionId: candidates[0].id };
      }
      return next;
    });
  }, [date, editRow, promotions, usesSoldEntry]);

  const updatePromotion = useCallback((productId: string, value: string) => {
    editRow(productId, (row) => ({ ...row, promotionId: value || null }));
  }, [editRow]);

  /** The sheet holds counts the database does not: typed ones, or a draft's. */
  const holdsUnsavedCounts = () => hasUnsavedSheetCounts(rows, day.rows, day.draftApplied);

  function saveDraft() {
    if (isReadOnly) {
      setError(readOnlyText);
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

  /** Saves the day with `nextRows` for its sheet. */
  async function save(nextRows: RowData[], successMessage: string, { isWriteOff = false, confirmNoSales }: SheetSaveOptions = {}): Promise<SheetSaveResult> {
    if (isReadOnly) return { ok: false, message: readOnlyText };
    // A failed reload leaves stale rows (one may predate a write-off): never re-send them.
    if (loadError) return { ok: false, message: t('loadFailed') };
    if (keptOffer) return { ok: false, message: t('keptCounts.answerFirst') };

    const plan = planBarDaySave(nextRows, day);
    if (plan.status === 'no_rows') return { ok: false, message: tc('noData') };
    if (!selectedClubId) return { ok: false, message: tc('error') };
    if (plan.status === 'nothing_to_save') {
      setError('');
      setDirty(false);
      showToast(t('noChanges'));
      return { ok: true, message: null };
    }
    if (plan.status === 'invalid') {
      setInvalidProductId(plan.error.productId);
      return { ok: false, message: messages.validationMessage(plan.error) };
    }

    if (plan.noSales && confirmNoSales) {
      const confirmed = await confirmNoSales(plan.noSales);
      // Only an answer about the sheet still on screen: another day, club or reload since then has other counts.
      if (!confirmed || shownSheet.current.rows !== rows || shownSheet.current.loading) return { ok: false, message: null, cancelled: true };
    }

    setSaving(true);
    setError('');
    setStaleProductIds([]);
    try {
      const result = await saveBarDay(createClient(), selectedClubId, date, { rows: plan.rows, savedFingerprints: day.savedFingerprints });
      if (result.status === 'failed') return { ok: false, message: t('saveFailed') };
      if (result.status === 'stale') {
        if (isStillShown()) setStaleProductIds(result.productIds);
        return { ok: false, stale: true, message: t('staleCounts', { products: messages.productNames(result.productIds) }) };
      }
      if (result.status === 'refused') return { ok: false, message: messages.saveErrorMessage(result.error) };

      onSaved();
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

  /** Bulk Update's sales on top of the sheet, saved with it. Gives what the dialog has to say, or null once saved. */
  async function saveBulkOrder(items: BulkStockOrderItem[], summary: BulkStockOrderSummary): Promise<string | null> {
    let nextRows: RowData[];
    try {
      nextRows = deriveRecipeRows(applyBulkStockOrder(rows, items), recipes);
    } catch (bulkError) {
      if (bulkError instanceof BulkStockAvailabilityError) {
        return t('bulkInsufficientStock', {
          product: messages.productNames([bulkError.productId]),
          available: formatNumber(bulkError.availableQuantity),
        });
      }
      return tc('error');
    }

    const result = await save(nextRows, t('bulkSuccess', {
      items: formatNumber(summary.totalQuantity),
      total: formatCurrency(summary.totalPrice),
      currency: tc('currency'),
    }));
    return result.ok ? null : result.message ?? tc('error');
  }

  /**
   * Shows the counts saved since the sheet loaded. Only the stale products take
   * them; the edits to every other product are put back on the reloaded sheet.
   */
  function reloadStaleDay() {
    pendingEdits.current = { clubId: selectedClubId, date, edited: rows, loaded: day.rows, staleIds: staleProductIds };
    invalidateReadCache();
    setStaleProductIds([]);
    setError('');
    void reload({ silent: true });
  }

  return {
    // The day and who may do what on it.
    clubId: selectedClubId, today, date, openDate, day, loading, refreshing, loadError, reload,
    isOwner, isAdmin, isHistoricalDate, usesSoldEntry, canSave, isReadOnly, isMonthClosed,
    // The rows and what is typed on them.
    rows, dirty, hasUnsavedEdits, holdsUnsavedCounts, invalidProductId, discardTypedCounts,
    updateClosingStock, stepClosingStock, updateSoldQuantity, stepSoldQuantity, updateGiveaway, updatePromotion,
    // Counts typed last time and not saved.
    keptOffer, placeKeptOffer, notRestoredIds, restoreKept, declineKept, stopForKeptOffer,
    // Saving.
    saving, setSaving, error, setError, staleProductIds, reloadStaleDay, isStillShown, saveDraft, save, saveBulkOrder,
    messages,
  };
}

export type ClosingSheet = ReturnType<typeof useClosingSheet>;
