'use client';

import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import type { ClosingStockRowData, ClosingStockValidationError } from '@/lib/closingStock';
import { formatDateOnly, formatNumber, formatYearMonth } from '@/lib/formatters';
import { productDisplayName } from '@/lib/productNames';
import { archivedIngredientId, classifyStockWriteError, closedMonthOf, ingredientShortage, laterStockBelowZeroDay, type StockWriteErrorLike } from '@/lib/stockWriteErrors';

/** What the closing sheet says about its products and its saves, in the app's language. */
export function useSheetMessages(rows: ClosingStockRowData[], isHistoricalDate: boolean) {
  const t = useTranslations('closingStock');
  const tc = useTranslations('common');
  const { locale } = useAppLocale();
  /** Each product's name in the app's language. Pictures go by `product.name`, the main one. */
  const productNameById = useMemo(() => new Map(rows.map((row) => [row.product.id, productDisplayName(row.product, locale)])), [locale, rows]);

  function productNames(ids: readonly string[]): string {
    return ids.map((id) => productNameById.get(id) ?? t('unknownProduct')).join(', ');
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

  function validationMessage(validationError: ClosingStockValidationError) {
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
      // A count of an older day moves the later ones, so the closed month can be another than the day's.
      case 'monthClosed': {
        const month = closedMonthOf(saveError);
        return month ? t('errorMonthClosed', { month: formatYearMonth(month, locale) }) : tc('monthClosed');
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

  return { productNameById, productNames, unitLabel, validationMessage, saveErrorMessage };
}
