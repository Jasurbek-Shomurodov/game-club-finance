'use client';

import { memo, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Gift, Info, PackageMinus, PackagePlus } from 'lucide-react';
import {
  Badge,
  Input,
  ProductImage,
  ProductImageSkeleton,
  Select,
  Skeleton,
  Stepper,
  TappableSurface,
  toneClasses,
  type BadgeVariant,
} from '@/components/PresentationFoundation';
import { stockLevel, type StockRowSummary, type StockTotals } from '@/lib/calculations/stock';
import { isReadOnlyClosingStockProduct, isSoldOutRow, normalizeStockCount, type ClosingStockRowData } from '@/lib/closingStock';
import { formatCurrency, formatNumber, formatUnitCurrency } from '@/lib/formatters';
import { productDisplayName } from '@/lib/productNames';
import { promotionsForProduct } from '@/lib/promotions';
import { scrollBehavior } from '@/lib/scroll';
import { rowStockAdjustment, writeOffKindVariant } from '@/lib/stockWriteOffs';
import { ProductAlsoNamed } from '@/components/bar/ProductAlsoNamed';
import { cn } from '@/lib/utils';
import type { Promotion } from '@/types';

type RowData = ClosingStockRowData;

/** One category block: its rows and the figures of its header, worked out by the page. */
export interface ClosingStockGallerySection {
  /** Trimmed category name; an empty string holds uncategorized products. */
  category: string;
  items: RowData[];
  /** `summarizeStockRows` over the block's rows. */
  totals: StockTotals;
  /** `sumStockUnitsLeft` over the block's rows. */
  unitsLeft: number;
}

/** What every product is drawn with besides its own row: a card and a table row are given the same (CLS-R60). */
export interface ProductViewProps {
  /** The page's search, for the name a card was found by when it is not the one shown. */
  query?: string;
  /** The page's per-row figures, the same ones the table cells show. */
  rowSummary: (row: RowData) => StockRowSummary;
  /** A row's closing stock at cost, as under the table's Cost basis. */
  rowStockValue: (row: RowData) => number;
  promotions: Promotion[];
  promotionsFailed: boolean;
  date: string;
  /** The day is editable by this member; otherwise every card is read-only. */
  canSave: boolean;
  /** The club enters sold quantity and closing is calculated (CLS-R26). */
  usesSoldEntry: boolean;
  /** Owners see write-off and correction badges (CLS-R48). */
  isOwner: boolean;
  inputsDisabled: boolean;
  onClosingStockChange: (productId: string, value: string) => void;
  onClosingStockStep: (productId: string, delta: number) => void;
  onSoldQuantityChange: (productId: string, value: string) => void;
  onSoldQuantityStep: (productId: string, delta: number) => void;
  onGiveawayChange: (productId: string, value: string) => void;
  onPromotionChange: (productId: string, value: string) => void;
  /** Opens the details of a row's write-off (owners; corrections are not tappable). */
  onViewWriteOff: (row: RowData) => void;
}

export interface ClosingStockGalleryProps extends ProductViewProps {
  sections: ClosingStockGallerySection[];
  /** Off for a club with no categories at all: one unnamed block. */
  showSectionHeaders: boolean;
  /** The table's row numbers, stable while filtering (CLS-R09). */
  rowNumberById: ReadonlyMap<string, number>;
  /** Totals of the rows in view, the table footer's figures (CLS-R12). */
  totals: StockTotals;
  totalCount: number;
  /** How many more units the ingredients left can make, for products with a tech card (263). */
  leftToMake?: ReadonlyMap<string, number>;
  /** A silent reload is replacing the rows: the grid dims. */
  busy: boolean;
  /** The product a failed save points at. */
  invalidProductId: string | null;
  /** Opens the product behind a card, over the sheet (its picture and name are the tap target). */
  onOpenProduct: (productId: string) => void;
}

/** One product's own part of what the page works out for all of them, so that another product's edit changes none of it. */
export interface ProductRowProps extends ProductViewProps {
  row: RowData;
  rowNumber: number | undefined;
  /** How many more units its ingredients can make; undefined without a tech card. */
  unitsLeftToMake: number | undefined;
  /** A failed save points at this product. */
  flagged: boolean;
}

/** Count fields take whole numbers: these keys never reach them (CLS-R27). */
export function preventNonSignedIntegerNumberInput(event: { key: string; preventDefault: () => void }) {
  if (['.', ',', 'e', 'E', '+'].includes(event.key)) {
    event.preventDefault();
  }
}

/** Two cards to a line on a phone (one below about 350px), then 3, 4, 5 and 6 as the page widens. */
const GALLERY_GRID = 'grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-2 p-3 sm:grid-cols-3 sm:gap-3 sm:p-4 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6';
const CARD_BOX = 'flex min-w-0 flex-col rounded-xl border bg-surface p-2 sm:p-2.5';
/** The picture of a product with nothing left, in both views: gray and faded, so what is in stock stands out (CLS-R64). */
export const SOLD_OUT_PICTURE = 'opacity-40 grayscale';
/** The stock glance's line for "running low": 1 to 3 left (CLS-R19). */
const LOW_STOCK_LINE = 3;
/** Under the top bar: 56px, plus the notch on a phone. */
const STICKY_BELOW_TOP_BAR = 'sticky top-[calc(3.5rem+env(safe-area-inset-top))] z-10 lg:top-14';

function amountTone(amount: number): string {
  if (amount < 0) return toneClasses.danger.text;
  return amount > 0 ? toneClasses.success.text : 'text-gray-900';
}

/** A label and its value, the way the Daily closeout's day rows pair them. */
function Figure({ label, value, valueClassName = 'text-gray-900' }: { label: string; value: ReactNode; valueClassName?: string }) {
  return (
    <div className="inline-flex items-baseline gap-1.5">
      <dt className="text-gray-600">{label}</dt>
      <dd className={cn('whitespace-nowrap tabular-nums', valueClassName)}>{value}</dd>
    </div>
  );
}

interface ProductCardProps extends ProductRowProps {
  boxRef: RefObject<HTMLLIElement> | undefined;
  onOpenProduct: (productId: string) => void;
}

/**
 * One product. Memoised: an edit gives the page a new row for its product only, so the other cards, which are given
 * what they had, are not drawn again (CLS-R79).
 */
const ProductCard = memo(function ProductCard({
  row,
  rowNumber,
  unitsLeftToMake,
  flagged,
  boxRef,
  query = '',
  rowSummary,
  rowStockValue,
  promotions,
  promotionsFailed,
  date,
  canSave,
  usesSoldEntry,
  isOwner,
  inputsDisabled,
  onClosingStockChange,
  onClosingStockStep,
  onSoldQuantityChange,
  onSoldQuantityStep,
  onGiveawayChange,
  onPromotionChange,
  onOpenProduct,
  onViewWriteOff,
}: ProductCardProps) {
  const t = useTranslations('closingStock');
  const tc = useTranslations('common');
  const tg = useTranslations('glance.stock');
  const locale = useLocale();
  const productId = row.product.id;
  const name = productDisplayName(row.product, locale);
  const rowReadOnly = !canSave || isReadOnlyClosingStockProduct(row.product);
  const tracksInventory = row.product.tracks_inventory !== false;
  const summary = rowSummary(row);
  const rowPromotions = promotionsForProduct(promotions, productId, date);
  const giveawayQuantity = normalizeStockCount(row.giveawayQuantity);
  const writeOff = isOwner ? rowStockAdjustment(row) : null;
  const selectedPromotion = row.promotionId
    ? promotions.find((promotion) => promotion.id === row.promotionId) ?? null
    : null;
  const closing = normalizeStockCount(row.closingStock);
  const entersSold = !rowReadOnly && (usesSoldEntry || !tracksInventory);
  const entersClosing = !rowReadOnly && tracksInventory && !usesSoldEntry;
  const showsGiveaway = rowPromotions.length > 0 || giveawayQuantity > 0 || promotionsFailed;
  // Nothing is left to show until a count is typed.
  const level = tracksInventory && row.closingStock.trim() !== '' ? stockLevel(closing, LOW_STOCK_LINE) : null;
  const soldOut = isSoldOutRow(row);
  const levelVariant: BadgeVariant = level === 'out' ? 'danger' : level === 'low' ? 'warning' : 'outline';

  return (
    <li
      ref={boxRef}
      data-sold-out={soldOut || undefined}
      className={cn(CARD_BOX, soldOut && 'bg-gray-50', flagged ? 'border-danger-400 ring-2 ring-danger-500/15' : 'border-gray-200')}
    >
      <TappableSurface chevron={false} className="rounded-xl" label={t('openProduct', { name })} onClick={() => onOpenProduct(productId)}>
        <span className="relative block">
          <ProductImage name={row.product.name} category={row.product.category} size="fill" className={cn('transition motion-reduce:transition-none', soldOut && SOLD_OUT_PICTURE)} />
          {level && (
            <Badge variant={levelVariant} size="sm" className="absolute right-1.5 top-1.5 tabular-nums">
              {tg('left', { count: formatNumber(closing) })}
            </Badge>
          )}
          <Badge variant="outline" size="sm" className="absolute bottom-1.5 left-1.5 tabular-nums">
            {rowNumber}
          </Badge>
        </span>
        <span className={cn('mt-2 line-clamp-2 break-words text-sm font-semibold leading-snug', soldOut ? 'text-gray-500' : 'text-gray-900')} title={name}>{name}</span>
        <ProductAlsoNamed product={row.product} query={query} />
      </TappableSurface>
      <p className={cn('mt-0.5 text-sm font-bold tabular-nums', soldOut ? 'text-gray-500' : 'text-gray-950')}>
        <span className="whitespace-nowrap">{formatCurrency(row.product.sale_price)}</span>{' '}
        <span className="text-xs font-medium text-gray-500">{tc('currency')}</span>
      </p>

      {(!tracksInventory || rowPromotions.length > 0 || writeOff) && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          {!tracksInventory && <Badge variant="purple" size="sm" className="whitespace-normal">{t('madeToOrder')}</Badge>}
          {rowPromotions.length > 0 && (
            <Badge variant="primary" size="sm" className="whitespace-normal" icon={<Gift size={12} className="shrink-0" aria-hidden="true" />}>
              {rowPromotions.map((promotion) => promotion.name).join(', ')}
            </Badge>
          )}
          {writeOff && writeOff.sign === 1 && (
            <Badge
              variant={writeOffKindVariant(writeOff.kind)}
              size="sm"
              icon={<PackagePlus size={12} aria-hidden="true" />}
              title={writeOff.note || undefined}
            >
              {t(`writeOffKinds.${writeOff.kind}`)} +{formatNumber(writeOff.quantity)}
            </Badge>
          )}
          {writeOff && writeOff.sign === -1 && (
            <TappableSurface chevron={false} fit className="rounded-full max-sm:py-2" onClick={() => onViewWriteOff(row)}>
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
        </div>
      )}

      {tracksInventory && (
        <dl className="mt-2 flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 text-xs font-medium">
          <Figure label={t('facts.opening')} value={formatNumber(normalizeStockCount(row.previousStock))} />
          <Figure label={t('facts.added')} value={`+${formatNumber(normalizeStockCount(row.addedToday))}`} valueClassName={toneClasses.success.text} />
          {/* The figure that is worked out, beside the one that is typed in below. */}
          {entersClosing && <Figure label={t('facts.sold')} value={formatNumber(summary.soldQuantity)} />}
          {entersSold && <Figure label={t('facts.closing')} value={formatNumber(closing)} />}
        </dl>
      )}
      {tracksInventory && row.hasPurchaseMismatch && (
        <Badge
          variant="warning"
          size="sm"
          className="mt-1 self-start"
          icon={<Info size={12} aria-hidden="true" />}
          title={t('purchaseMismatch', {
            purchased: formatNumber(row.purchaseQuantity ?? 0),
            saved: formatNumber(normalizeStockCount(row.addedToday)),
          })}
        >
          {t('purchasesBadge', { purchased: formatNumber(row.purchaseQuantity ?? 0) })}
        </Badge>
      )}
      <p className={cn('text-xs text-gray-500', tracksInventory ? 'mt-0.5' : 'mt-2')}>
        {t('costLabel')} <span className="whitespace-nowrap tabular-nums">{formatUnitCurrency(row.product.cost_price)}</span>
        {' · '}
        {tracksInventory
          ? <>{t('valueLabel')} <span className="whitespace-nowrap tabular-nums">{formatCurrency(rowStockValue(row))}</span></>
          : unitsLeftToMake !== undefined
            ? t('ingredientsFor', { count: formatNumber(unitsLeftToMake) })
            : t('notIncludedInStockValue')}
      </p>

      <div className="mt-auto pt-2.5">
        {entersClosing && (
          <>
            <p className="micro-label mb-1">{t('closingStock')}</p>
            <Stepper
              fullWidth
              label={`${t('closingStock')} · ${name}`}
              decreaseLabel={t('decreaseClosingStock')}
              increaseLabel={t('increaseClosingStock')}
              value={row.closingStock}
              disabled={inputsDisabled}
              invalid={row.closingStock.trim() === '' || flagged}
              onChange={(value) => onClosingStockChange(productId, value)}
              onStep={(delta) => onClosingStockStep(productId, delta)}
            />
          </>
        )}
        {entersSold && (
          <>
            <p className="micro-label mb-1">{t('soldQty')}</p>
            <Stepper
              fullWidth
              label={`${t('soldQty')} · ${name}`}
              decreaseLabel={t('decreaseSoldQty')}
              increaseLabel={t('increaseSoldQty')}
              value={row.soldQuantity}
              disabled={inputsDisabled}
              invalid={(tracksInventory && row.soldQuantity.trim() === '') || flagged}
              onChange={(value) => onSoldQuantityChange(productId, value)}
              onStep={(delta) => onSoldQuantityStep(productId, delta)}
            />
          </>
        )}
        {rowReadOnly && (
          <dl className="grid grid-cols-2 gap-2">
            {tracksInventory && (
              <div>
                <dt className="micro-label">{t('facts.closing')}</dt>
                <dd className="text-base font-bold tabular-nums text-gray-900">{formatNumber(closing)}</dd>
              </div>
            )}
            <div>
              <dt className="micro-label">{t('facts.sold')}</dt>
              <dd className="text-base font-bold tabular-nums text-gray-900">{formatNumber(summary.soldQuantity)}</dd>
            </div>
          </dl>
        )}

        {showsGiveaway && (
          <div className="mt-2">
            <p className="micro-label mb-1">{t('giveaway')}</p>
            {!rowReadOnly ? (
              <div className="space-y-2">
                <Input
                  type="text"
                  inputMode="numeric"
                  controlSize="sm"
                  className="text-center text-base font-semibold sm:text-sm"
                  value={row.giveawayQuantity ?? '0'}
                  aria-label={`${t('giveaway')} · ${name}`}
                  disabled={inputsDisabled}
                  invalid={flagged && giveawayQuantity > 0}
                  onKeyDown={preventNonSignedIntegerNumberInput}
                  onWheel={(event) => event.currentTarget.blur()}
                  onChange={(event) => onGiveawayChange(productId, event.target.value)}
                />
                {giveawayQuantity > 0 && rowPromotions.length > 0 && (
                  <Select
                    controlSize="sm"
                    className="text-base sm:text-xs"
                    value={row.promotionId ?? ''}
                    aria-label={`${t('promotion')} · ${name}`}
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
              <>
                <p className={cn('text-sm font-semibold tabular-nums', giveawayQuantity > 0 ? 'text-gray-900' : 'text-gray-500')}>
                  {giveawayQuantity > 0 ? formatNumber(giveawayQuantity) : '—'}
                </p>
                {selectedPromotion && giveawayQuantity > 0 && (
                  <p className="mt-0.5 text-xs text-gray-500">{selectedPromotion.name}</p>
                )}
              </>
            )}
          </div>
        )}

        <dl className="mt-2.5 space-y-0.5 border-t border-gray-100 pt-2 text-xs font-medium">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2">
            <dt className="text-gray-500">{t('barIncome')}</dt>
            <dd className={cn('whitespace-nowrap tabular-nums', toneClasses.success.text)}>{formatCurrency(summary.barIncome)}</dd>
          </div>
          <div className="flex flex-wrap items-baseline justify-between gap-x-2">
            <dt className="text-gray-500">{t('barProfit')}</dt>
            <dd className={cn('whitespace-nowrap tabular-nums', summary.barProfit < 0 ? toneClasses.danger.text : toneClasses.success.text)}>{formatCurrency(summary.barProfit)}</dd>
          </div>
        </dl>
      </div>
    </li>
  );
});

/**
 * Closing Stock as picture cards: one block per category with its figures in
 * the header, a card per product under it, and the totals of what is in view
 * at the foot. It holds no data and no formula of its own: the page hands it
 * the rows, the figures and the handlers its table uses, so both views show
 * and change the same thing.
 */
export function ClosingStockGallery({
  sections,
  showSectionHeaders,
  rowNumberById,
  totals,
  totalCount,
  leftToMake,
  busy,
  invalidProductId,
  ...card
}: ClosingStockGalleryProps) {
  const t = useTranslations('closingStock');
  const tc = useTranslations('common');

  // Cards rise in once when the gallery arrives, not again as a search adds cards back.
  const [arriving, setArriving] = useState(true);
  useEffect(() => {
    const timer = window.setTimeout(() => setArriving(false), 600);
    return () => window.clearTimeout(timer);
  }, []);

  // A save refused for one product brings its card into view.
  const flaggedCard = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (invalidProductId) flaggedCard.current?.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
  }, [invalidProductId]);

  function sectionFigures(section: ClosingStockGallerySection, className: string) {
    return (
      <dl className={cn('flex-wrap items-baseline gap-x-3 gap-y-0.5 text-xs font-medium', className)}>
        <Figure label={t('soldQty')} value={formatNumber(section.totals.sold)} />
        <Figure label={t('barIncome')} value={formatCurrency(section.totals.income)} valueClassName={section.totals.income > 0 ? toneClasses.success.text : undefined} />
        <Figure label={t('barProfit')} value={formatCurrency(section.totals.profit)} valueClassName={amountTone(section.totals.profit)} />
        <Figure label={t('stockValue')} value={formatCurrency(section.totals.stockValue)} />
        <Figure label={t('unitsLeft')} value={formatNumber(section.unitsLeft)} />
      </dl>
    );
  }

  return (
    <div
      className={cn('transition-opacity motion-reduce:transition-none', busy && 'opacity-70')}
      aria-busy={busy || undefined}
      data-view="cards"
    >
      {sections.map((section) => {
        const title = section.category || tc('uncategorized');
        return (
          <section key={section.category || '__uncategorized'} aria-label={showSectionHeaders ? title : t('products')} className="border-t border-gray-200 first:border-t-0">
            {showSectionHeaders && (
              <>
                <div className={cn(STICKY_BELOW_TOP_BAR, 'flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-gray-200 bg-gray-50 px-4 py-2.5 sm:px-5')}>
                  <p className="flex items-center gap-2 text-sm font-semibold text-gray-900">
                    {title}
                    <Badge variant="outline" size="sm" title={tc('productCount', { count: section.items.length })}>{formatNumber(section.items.length)}</Badge>
                  </p>
                  {sectionFigures(section, 'hidden flex-1 sm:flex')}
                </div>
                {/* A phone keeps only the name stuck to the top; the figures scroll with the cards. */}
                {sectionFigures(section, 'flex border-b border-gray-100 px-4 py-2 sm:hidden')}
              </>
            )}
            <ul className={cn(GALLERY_GRID, arriving && 'stagger')}>
              {section.items.map((row) => {
                const productId = row.product.id;
                const flagged = invalidProductId === productId;
                return (
                  <ProductCard
                    key={productId}
                    {...card}
                    row={row}
                    rowNumber={rowNumberById.get(productId)}
                    unitsLeftToMake={leftToMake?.get(productId)}
                    flagged={flagged}
                    boxRef={flagged ? flaggedCard : undefined}
                  />
                );
              })}
            </ul>
          </section>
        );
      })}

      <div className="rounded-b-2xl border-t border-gray-200 bg-gray-50 px-4 py-3 sm:px-5">
        <p className="text-sm font-semibold text-gray-900">{t('totalRow', { count: totalCount })}</p>
        <dl className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-xs font-medium">
          <Figure label={t('stockValue')} value={formatCurrency(totals.stockValue)} />
          <Figure label={t('previousStock')} value={formatNumber(totals.previous)} />
          <Figure label={t('addedToday')} value={formatNumber(totals.added)} valueClassName={toneClasses.success.text} />
          <Figure label={t('giveaway')} value={formatNumber(totals.giveaways)} />
          <Figure label={t('soldQty')} value={formatNumber(totals.sold)} />
          <Figure label={t('barIncome')} value={formatCurrency(totals.income)} valueClassName={toneClasses.success.text} />
          <Figure label={t('barProfit')} value={formatCurrency(totals.profit)} valueClassName={totals.profit < 0 ? toneClasses.danger.text : toneClasses.success.text} />
        </dl>
      </div>
    </div>
  );
}

/**
 * The gallery while the day loads: one category header, then a grid of cards
 * with a square picture, the name and price lines, the count control and the
 * two figures at the foot.
 */
export function ClosingStockGallerySkeleton({ cards = 12 }: { cards?: number }) {
  return (
    <div aria-hidden="true">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-gray-200 bg-gray-50 px-4 py-2.5 sm:px-5">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-5 w-8 rounded-full" />
        {[20, 28, 28, 24, 16].map((width, index) => (
          <Skeleton key={index} className="h-3 bg-gray-100 max-sm:hidden" style={{ width: `${width * 4}px` }} />
        ))}
      </div>
      <div className={GALLERY_GRID}>
        {Array.from({ length: cards }, (_, index) => (
          <div key={index} className={cn(CARD_BOX, 'border-gray-200')}>
            <ProductImageSkeleton size="fill" />
            <Skeleton className="mt-2 h-4 w-4/5" />
            <Skeleton className="mt-1.5 h-4 w-1/2" />
            <Skeleton className="mt-2.5 h-3 w-full bg-gray-100" />
            <Skeleton className="mt-1 h-3 w-2/3 bg-gray-100" />
            <Skeleton className="mt-3 h-10 w-full rounded-xl" />
            <div className="mt-2.5 space-y-1.5 border-t border-gray-100 pt-2">
              <Skeleton className="h-3 w-full bg-gray-100" />
              <Skeleton className="h-3 w-full bg-gray-100" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
