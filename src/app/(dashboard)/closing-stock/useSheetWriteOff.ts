'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { announceActivity } from '@/lib/activityNotices';
import { barDayCounts } from '@/lib/barDaySave';
import { clearClosingStockDraft, isReadOnlyClosingStockProduct, type ClosingStockRowData } from '@/lib/closingStock';
import { deriveRecipeRows } from '@/lib/closingStockRecipes';
import { formatNumber } from '@/lib/formatters';
import { classifyStockWriteError, writeOffAvailableQuantity } from '@/lib/stockWriteErrors';
import { applyStockWriteOff, countTakesNoSales, notifyStockWriteOff, readSavedStockAdjustment, rowStockAdjustment, saveStockAdjustment, shouldNotifyStockAdjustment, StockWriteOffError, type StockWriteOffInput } from '@/lib/stockWriteOffs';
import { createClient } from '@/lib/supabase/client';
import { getBrowserStorage } from './browserStorage';
import type { ClosingSheet } from './useClosingSheet';

/** Saves what the write-off dialog records on the sheet's day: one product, or a past day's first count with it (CLS-R37). */
export function useSheetWriteOff(sheet: ClosingSheet, { showToast, onSaved }: { showToast: (message: string) => void; onSaved: () => void }) {
  const t = useTranslations('closingStock');
  const tc = useTranslations('common');
  // Off once the database turned out to be older than 274: the dialog then works as it did before it.
  const [countsSales, setCountsSales] = useState(true);
  const { clubId, date, day, rows, messages } = sheet;

  /** Gives what the dialog has to say, or null once saved. */
  async function saveWriteOff(writeOff: StockWriteOffInput): Promise<string | null> {
    // Against the day as saved, never against counts on the sheet that are not.
    const row = day.savedRows.find((candidate) => candidate.product.id === writeOff.productId);
    if (!row) return tc('error');
    if (sheet.loadError) return t('loadFailed');
    // It changes the saved count the offered ones were typed on, or saves a past day whole without them.
    if (sheet.keptOffer) return t('keptCounts.answerFirst');
    // The write-off saves this product from its saved count and the day is
    // reloaded, so counts on screen that are not saved yet must be saved first.
    if (sheet.holdsUnsavedCounts()) return t('writeOffSaveCountFirst');
    let nextRow: ClosingStockRowData;
    try {
      // A first check against the sheet; the database checks the saved count.
      nextRow = applyStockWriteOff(row, writeOff);
    } catch (writeOffError) {
      if (writeOffError instanceof StockWriteOffError) {
        if (writeOffError.code === 'exceeds_stock') {
          return t('writeOffExceedsStock', {
            product: messages.productNames([writeOff.productId]),
            unit: messages.unitLabel(writeOff.productId),
            available: formatNumber(writeOffError.availableQuantity),
          });
        }
        if (writeOffError.code === 'positive_adjustment') {
          return t('writeOffHasAdjustment', { product: messages.productNames([writeOff.productId]) });
        }
      }
      return tc('error');
    }

    const previous = rowStockAdjustment(row);
    const successMessage = writeOff.count ? t('countSaved', { quantity: formatNumber(writeOff.count.counted), unit: messages.unitLabel(writeOff.productId) })
      : writeOff.quantity > 0 ? t('writeOffSaved') : t('writeOffRemoved');
    const willNotify = Boolean(clubId) && shouldNotifyStockAdjustment(previous, writeOff);
    // Saving starts before the first await, so a second tap on the modal's
    // save button finds it disabled and the write-off is sent and announced once.
    sheet.setSaving(true);
    sheet.setError('');
    try {
      // What the database held before this save, so one write-off is announced once (WO-R24).
      const before = willNotify && clubId
        ? await readSavedStockAdjustment(createClient(), clubId, date, writeOff.productId)
        : null;
      const notify = () => {
        // Best-effort: the club's group hears about it; a failed notice never undoes the save.
        if (clubId && willNotify) {
          void notifyStockWriteOff(clubId, date, writeOff.productId, before);
        }
      };

      // A past day with nothing saved yet is saved whole as its first count, as
      // before: saving one product alone would turn the day into a snapshot of
      // that product only (the day then lists saved products only). The sheet is
      // clean and loaded, so this sends the defaults that loaded plus the write-off.
      // A count goes with the same sheet through record_stock_count below, which
      // checks that the product then has what was counted.
      const wholeDay = sheet.isHistoricalDate && !day.hasSavedCounts;
      if (wholeDay && !writeOff.count) {
        const result = await sheet.save(
          deriveRecipeRows(rows.map((candidate) => (candidate.product.id === writeOff.productId ? nextRow : candidate)), day.recipes),
          successMessage,
          { isWriteOff: true },
        );
        if (result.ok) notify();
        return result.ok ? null : result.message ?? tc('error');
      }

      if (sheet.isReadOnly) return t('readOnlyBody');
      if (!clubId || isReadOnlyClosingStockProduct(row.product)) return tc('error');
      // Only this product: the database applies the count or write-off to its
      // saved row (migrations 188, 269 and 274), so sales saved elsewhere since the sheet
      // loaded are kept and the other products are not re-sent.
      const wholeSheet = wholeDay ? barDayCounts(date, rows) : undefined;
      const { error } = await saveStockAdjustment(createClient(), clubId, date, writeOff, wholeSheet);
      if (countTakesNoSales(error, writeOff)) {
        setCountsSales(false);
        return t('countTodayUnsaved');
      }
      if (error) {
        switch (classifyStockWriteError(error)) {
          case 'writeOffExceedsStock':
            return t('writeOffExceedsStock', { product: messages.productNames([writeOff.productId]), unit: messages.unitLabel(writeOff.productId), available: formatNumber(writeOffAvailableQuantity(error) ?? 0) });
          case 'writeOffHasAdjustment':
            return t('writeOffHasAdjustment', { product: messages.productNames([writeOff.productId]) });
          case 'countHasWriteOff':
            // Shows the record that stands in the way; the dialog then opens it for editing.
            void sheet.reload({ silent: true });
            return t('countHasWriteOff', { product: messages.productNames([writeOff.productId]) });
          case 'stockChangedSinceCount':
            // The sheet is clean, so the reload only shows the numbers the count is checked against.
            void sheet.reload({ silent: true });
            return t('countStockChanged', { product: messages.productNames([writeOff.productId]) });
          case 'invalid':
            if (!wholeSheet) return messages.saveErrorMessage(error);
            // The whole day was sent as it loaded and no longer adds up: a product on it changed elsewhere.
            void sheet.reload({ silent: true });
            return t('countDayChanged');
          default:
            return messages.saveErrorMessage(error);
        }
      }
      onSaved();
      announceActivity(clubId);
      if (wholeSheet) clearClosingStockDraft(getBrowserStorage(), date, clubId);
      showToast(successMessage);
      notify();
      // The sheet is clean, so the reload simply shows the saved day. If it
      // fails, loadError replaces the sheet and blocks every save until a retry lands.
      void sheet.reload({ silent: true });
      return null;
    } catch {
      return t('saveFailed');
    } finally {
      sheet.setSaving(false);
    }
  }

  return { countsSales, saveWriteOff };
}
