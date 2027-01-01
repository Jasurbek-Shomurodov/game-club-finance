'use client';

import { Fragment, useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { Gift, Info, PackageMinus, PackagePlus } from 'lucide-react';
import { ProductAlsoNamed } from '@/components/bar/ProductAlsoNamed';
import {
  Badge,
  Input,
  ProductImage,
  Select,
  Stepper,
  TappableSurface,
  stickyOffsetBelow,
  useElementHeight,
} from '@/components/PresentationFoundation';
import { isReadOnlyClosingStockProduct, isSoldOutRow, normalizeStockCount, type ClosingStockRowData } from '@/lib/closingStock';
import { formatCurrency, formatNumber, formatUnitCurrency } from '@/lib/formatters';
import { groupByCategory } from '@/lib/productSections';
import { promotionsForProduct } from '@/lib/promotions';
import { rowStockAdjustment, writeOffKindVariant } from '@/lib/stockWriteOffs';
import { cn } from '@/lib/utils';
import { SOLD_OUT_PICTURE, preventNonSignedIntegerNumberInput, type ClosingStockGalleryProps } from './ClosingStockGallery';

const stickyHeaderCellClass = 'sticky top-0 z-30 border-b border-gray-100 bg-gray-50 px-4 py-3 align-bottom';
// The row number stays visible next to the product while the wide table scrolls horizontally.
const stickyIndexHeaderCellClass = 'sticky left-0 top-0 z-40 w-12 border-b border-gray-100 bg-gray-50 px-3 py-3 align-bottom';
const stickyIndexCellClass = 'sticky left-0 z-10 w-12 bg-surface px-3 py-4 group-hover:bg-gray-50';
// The product column stays visible while the wide table scrolls horizontally.
const stickyProductHeaderCellClass = 'sticky left-12 top-0 z-40 border-b border-gray-100 bg-gray-50 px-4 py-3 align-bottom shadow-[1px_0_0_0_rgb(var(--c-gray-200))]';
const stickyProductCellClass = 'sticky left-12 z-10 bg-surface px-4 py-4 shadow-[1px_0_0_0_rgb(var(--c-gray-200))] group-hover:bg-gray-50';
const TABLE_COLUMN_COUNT = 11;
const addedTodayHeaderCellClass = stickyHeaderCellClass;

/** What the table takes from the page as the cards do: the same figures, filters and handlers (CLS-R60). */
type SharedWithGallery = Omit<ClosingStockGalleryProps, 'sections' | 'showSectionHeaders' | 'totalCount' | 'onOpenProduct' | 'leftToMake' | 'query'>;

interface ClosingStockTableProps extends SharedWithGallery {
  /** The rows in view. */
  rows: ClosingStockRowData[];
  /** One sticky header per category, with every category in view. */
  showSections: boolean;
  query: string;
  leftToMake: ReadonlyMap<string, number>;
  productNameById: ReadonlyMap<string, string>;
  /** Off when the cards failed: the pictures may be why. */
  withPictures: boolean;
}

/** The count table: the products' other view beside the picture cards (CLS-R08). */
export function ClosingStockTable({
  rows,
  showSections,
  rowNumberById,
  productNameById,
  query,
  totals,
  rowSummary,
  rowStockValue,
  leftToMake,
  promotions,
  promotionsFailed,
  date,
  canSave,
  usesSoldEntry,
  isOwner,
  busy,
  inputsDisabled,
  invalidProductId,
  withPictures,
  onClosingStockChange,
  onClosingStockStep,
  onSoldQuantityChange,
  onSoldQuantityStep,
  onGiveawayChange,
  onPromotionChange,
  onViewWriteOff,
}: ClosingStockTableProps) {
  const t = useTranslations('closingStock');
  const tc = useTranslations('common');
  const [tableHeadRef, tableHeadHeight] = useElementHeight<HTMLTableSectionElement>();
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
  const sections = useMemo(
    () => (showSections ? groupByCategory(rows, (row) => row.product.category) : [{ category: '', items: rows }]),
    [rows, showSections],
  );

  return (
    <div className="relative isolate">
      <div
        className={`max-h-[calc(100vh-14rem)] overflow-auto scrollbar-thin transition-opacity motion-reduce:transition-none max-sm:max-h-none max-sm:overflow-visible ${busy ? 'opacity-70' : ''}`}
        aria-busy={busy || undefined}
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
                {!canSave ? t('snapshot') : usesSoldEntry ? t('calculated') : t('youEnter')}
              </Badge>
            </th>
            <th className={`${stickyHeaderCellClass} text-center`}>
              {t('soldQty')}
              <br />
              <span className="text-gray-500">({t('pcs')})</span>
              {canSave && (usesSoldEntry || rows.some((row) => row.product.tracks_inventory === false)) && (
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
          {sections.map((section) => (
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
                const summary = rowSummary(row);
                const tracksInventory = row.product.tracks_inventory !== false;
                const rowFlagged = invalidProductId === productId;
                const soldOut = isSoldOutRow(row);
                const rowPromotions = promotionsForProduct(promotions, productId, date);
                const giveawayQuantity = normalizeStockCount(row.giveawayQuantity);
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
                        {withPictures && <ProductImage name={row.product.name} category={row.product.category} className={cn('max-sm:hidden', soldOut && SOLD_OUT_PICTURE)} />}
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
                              onClick={() => onViewWriteOff(row)}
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
                      {!tracksInventory ? '—' : formatNumber(normalizeStockCount(row.previousStock))}
                    </td>
                    <td data-label={labels.addedToday} className="px-4 py-4 text-center font-medium tabular-nums text-success-600">
                      {!tracksInventory ? '—' : (
                        <div className="flex flex-col items-center gap-1">
                          <span>{formatNumber(normalizeStockCount(row.addedToday))}</span>
                          {row.hasPurchaseMismatch && (
                            <Badge
                              variant="warning"
                              size="sm"
                              icon={<Info size={12} aria-hidden="true" />}
                              title={t('purchaseMismatch', {
                                purchased: formatNumber(row.purchaseQuantity ?? 0),
                                saved: formatNumber(normalizeStockCount(row.addedToday)),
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
                            onChange={(event) => onGiveawayChange(productId, event.target.value)}
                          />
                          {giveawayQuantity > 0 && rowPromotions.length > 0 && (
                            <Select
                              controlSize="sm"
                              className="text-base sm:text-xs"
                              value={row.promotionId ?? ''}
                              aria-label={`${t('promotion')} · ${productNameById.get(productId)}`}
                              disabled={inputsDisabled}
                              onChange={(event) => onPromotionChange(productId, event.target.value)}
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
                        <p className="text-center font-semibold text-gray-900">{formatNumber(normalizeStockCount(row.closingStock))}</p>
                      ) : (
                        <Stepper
                          className="mx-auto flex w-fit"
                          label={`${t('closingStock')} · ${productNameById.get(productId)}`}
                          decreaseLabel={t('decreaseClosingStock')}
                          increaseLabel={t('increaseClosingStock')}
                          value={row.closingStock}
                          disabled={inputsDisabled}
                          invalid={row.closingStock.trim() === '' || rowFlagged}
                          onChange={(value) => onClosingStockChange(productId, value)}
                          onStep={(delta) => onClosingStockStep(productId, delta)}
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
                          onChange={(value) => onSoldQuantityChange(productId, value)}
                          onStep={(delta) => onSoldQuantityStep(productId, delta)}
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
            <td data-stack="title" className={stickyProductCellClass}>{t('totalRow', { count: rows.length })}</td>
            <td className="px-4 py-4" />
            <td className="whitespace-nowrap px-4 py-4 text-right">
              <span className="block text-xs font-medium text-gray-500">{t('stockValue')}</span>
              {formatCurrency(totals.stockValue)}
            </td>
            <td data-label={labels.previousStock} className="px-4 py-4 text-center">{formatNumber(totals.previous)}</td>
            <td data-label={labels.addedToday} className="px-4 py-4 text-center text-success-600">{formatNumber(totals.added)}</td>
            <td data-label={labels.giveaway} className="px-4 py-4 text-center">{formatNumber(totals.giveaways)}</td>
            <td data-stack="hidden" className="px-4 py-4 text-center">—</td>
            <td data-label={labels.soldQty} className="px-4 py-4 text-center">{formatNumber(totals.sold)}</td>
            <td data-label={labels.barIncome} className="whitespace-nowrap px-4 py-4 text-right text-success-600">{formatCurrency(totals.income)}</td>
            <td data-label={labels.barProfit} className={`whitespace-nowrap px-5 py-4 text-right ${totals.profit < 0 ? 'text-danger-600' : 'text-success-600'}`}>{formatCurrency(totals.profit)}</td>
          </tr>
        </tbody>
      </table>
      </div>
      <div className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-surface max-sm:hidden" aria-hidden="true" />
    </div>
  );
}
