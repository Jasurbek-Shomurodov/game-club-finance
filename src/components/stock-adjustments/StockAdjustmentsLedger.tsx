'use client';

import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { CalendarX, HandCoins, PackageMinus, PackagePlus, PackageX, UserRoundPlus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  DataTable,
  EmptyState,
  InOutChartSkeleton,
  InlineAlert,
  LoadErrorAlert,
  MetricCard,
  Money,
  ProductImage,
  SectionHeading,
  SegmentedControl,
  TableSkeleton,
  metricGridClassName,
  type DataTableColumn,
  focusRingClassName,
  useToast,
  type BadgeVariant,
} from '@/components/PresentationFoundation';
import { ChartCard, ChartEmpty, chartColors } from '@/components/dashboard/ChartCard';
import { ProductNameCell } from '@/components/bar/ProductNameCell';
import { useIngredientUnits } from '@/components/bar/useIngredients';
import { recordedProductName } from '@/lib/productNames';
import { DailyInOutChart } from '@/components/charts/DailyInOutChart';
import { TopProductsSkeleton } from '@/components/stock-adjustments/TopProductsSkeleton';
import { WriteOffDetailsModal } from '@/components/stock-adjustments/WriteOffDetailsModal';
import { ShortageChargeSheet, type ShortageChargeLine } from '@/components/stock-adjustments/ShortageChargeSheet';
import { announceActivity } from '@/lib/activityNotices';
import {
  SHORTAGE_CHARGE_MAX_LINES,
  chargeableUnits,
  shortageChargePartsTotals,
  shortageChargeStatus,
  unitsFoundLater,
  type ShortageChargeStatus,
} from '@/lib/calculations/shortageCharges';
import {
  EMPTY_SHORTAGE_CHARGE_LEDGER,
  fetchShortageChargeLedger,
  shortageChargeRowKey,
  type StockShortageChargeRow,
} from '@/lib/supabase/shortageCharges';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import { createClient } from '@/lib/supabase/client';
import { loadStockAdjustments } from '@/lib/usecases/inventory';
import { useClubQuery } from '@/lib/useClubQuery';
import { cn } from '@/lib/utils';
import type { ProductUnit } from '@/types';
import { formatCurrency, formatDateOnly, formatDateShort, formatNumber } from '@/lib/formatters';
import {
  STOCK_ADJUSTMENT_GROUPS,
  summarizeStockAdjustments,
  writeOffEntryKey,
  writeOffKindVariant,
  type StockAdjustmentEntry,
  type StockAdjustmentGroup,
  type StockWriteOffCountRow,
} from '@/lib/stockWriteOffs';

const EMPTY: StockWriteOffCountRow[] = [];
/** `not_charged`: shortages with units no live charge has taken (215), partly charged ones included. */
type GroupFilter = StockAdjustmentGroup | 'all' | 'not_charged';
/** Charge statuses in the shared status colours: open grey, partly yellow, settled green. */
const CHARGE_STATUS_BADGE: Record<ShortageChargeStatus, BadgeVariant> = { not_charged: 'neutral', partly_charged: 'warning', charged: 'success' };
const TOP_PRODUCTS = 6;
/** A month with this many days of adjustments or fewer draws wider bars. */
const FEW_DAYS = 8;
const FEW_DAYS_BAR_SIZE = 40;

/** An adjustment's units in a table cell: added stock reads green with a plus, removed stock plain with a minus. */
export function AdjustmentQuantity({ sign, children }: { sign: 1 | -1; children: ReactNode }) {
  return (
    <span className={cn('font-semibold tabular-nums', sign === 1 ? 'text-success-600' : 'text-gray-900')}>
      {sign === 1 ? '+' : '−'}{children}
    </span>
  );
}

/** An adjustment's value at cost in a table cell: a loss in the danger tone, stock added back in success. */
export function AdjustmentCost({ sign, amount }: { sign: 1 | -1; amount: number }) {
  return (
    <span className={cn('font-semibold tabular-nums', sign === 1 ? 'text-success-600' : 'text-danger-600')}>
      {sign === 1 ? '+' : '−'}<Money amount={amount} currency={null} />
    </span>
  );
}

/** Stable key of a ledger row: a product can carry one adjustment per day. */
const entryKey = (entry: StockAdjustmentEntry) => writeOffEntryKey(entry);

/**
 * Every bar stock adjustment of a period on one screen: what was written off
 * (shortage, expired), what was found and added back (corrections), the days
 * it happened on and the products it keeps happening to. Tapping a card
 * filters the list by reason, a product filters by product, a row opens the
 * adjustment with a link to that day's count.
 *
 * Money (value at cost) is the owner's to see; everyone else reads units.
 * `refreshKey` reloads the period after the caller saves an adjustment.
 *
 * `chargeToday` (the owner only, migration 215) adds who answers for each
 * shortage: a column with the status and the names charged per shortage row, a "Not charged"
 * filter, a "Charged to staff" figure and, unless `chargeReadOnly`, "Charge to
 * employee" actions. It is the club's business date: the latest day a charge
 * can be dated, and the day recoveries are counted through. Write-offs
 * charges; Reports' Write-offs tab passes `chargeReadOnly` and only reads.
 */
export function StockAdjustmentsLedger({ clubId, from, to, showCost, refreshKey = 0, chargeToday = null, chargeReadOnly = false }: {
  clubId: string | null;
  from: string;
  to: string;
  showCost: boolean;
  refreshKey?: number;
  chargeToday?: string | null;
  chargeReadOnly?: boolean;
}) {
  const t = useTranslations('writeOffs');
  const tcs = useTranslations('closingStock');
  const tc = useTranslations('common');
  const { locale } = useAppLocale();
  const [group, setGroup] = useState<GroupFilter>('all');
  const [productId, setProductId] = useState<string | null>(null);
  const [selected, setSelected] = useState<StockAdjustmentEntry | null>(null);
  const [chargeLines, setChargeLines] = useState<ShortageChargeLine[] | null>(null);
  const [chargedCount, setChargedCount] = useState(0);
  const { showToast, toastElement } = useToast();
  // The owner sees who answers for each shortage; only Write-offs (not read-only) charges.
  const showCharges = Boolean(showCost && chargeToday && clubId);
  const canCharge = showCharges && !chargeReadOnly;

  const load = useCallback(async () => {
    if (!clubId) return EMPTY;
    // refreshKey only re-runs the load; the query itself does not use it.
    void refreshKey;
    // The ledger's counts (`loadStockAdjustments`); the saved sale price only where a shortage can be charged.
    return loadStockAdjustments(createClient(), clubId, { from, to, withSalePrice: canCharge });
  }, [clubId, from, to, refreshKey, canCharge]);
  const query = useClubQuery(clubId ? load : null, EMPTY);
  const ingredients = useIngredientUnits(clubId);
  const summary = useMemo(() => summarizeStockAdjustments(query.data, ingredients), [ingredients, query.data]);

  // Who answers for each shortage (215): the owner's only. Before the migration the read says so and nothing shows.
  const loadCharges = useCallback(async () => {
    if (!clubId || !chargeToday) return EMPTY_SHORTAGE_CHARGE_LEDGER;
    void refreshKey;
    void chargedCount;
    return fetchShortageChargeLedger(createClient(), clubId, from, to, chargeToday);
  }, [clubId, from, to, chargeToday, refreshKey, chargedCount]);
  const charges = useClubQuery(showCharges ? loadCharges : null, EMPTY_SHORTAGE_CHARGE_LEDGER);
  const charging = showCharges && charges.data.supported && !charges.error;
  // The figure holds its place while charges load; before 215 (or when they fail) it is left out.
  const showChargedFigure = showCharges && (charges.loading || charging);
  const chargeRows = useMemo(() => new Map<string, StockShortageChargeRow>(
    charges.data.rows.map((row) => [shortageChargeRowKey(row), row]),
  ), [charges.data.rows]);
  const chargeOf = (entry: StockAdjustmentEntry) => (charging && entry.group === 'shortage' ? chargeRows.get(shortageChargeRowKey(entry)) ?? null : null);
  const statusOf = (entry: StockAdjustmentEntry) => (charging && entry.group === 'shortage'
    ? shortageChargeStatus(entry.quantity, chargeOf(entry)?.chargedUnits ?? 0) : null);
  /** The people a shortage row is charged to, each once, in the order they were charged. */
  const chargedNames = (entry: StockAdjustmentEntry) => [...new Set((chargeOf(entry)?.charges ?? []).map((part) => part.employeeName || '—'))];
  const unitsLeft = (entry: StockAdjustmentEntry) => (charging && entry.group === 'shortage'
    ? chargeableUnits(entry.quantity, chargeOf(entry)?.chargedUnits ?? 0) : 0);
  const chargedTotals = useMemo(() => shortageChargePartsTotals(
    charges.data.rows.flatMap((row) => row.charges.map((part) => ({ salaryEntryId: part.salaryEntryId, amount: part.amount, chargeAmount: part.chargeAmount }))),
    charges.data.recovered,
  ), [charges.data]);

  const groupLabel = (value: StockAdjustmentGroup) => tcs(`writeOffKinds.${value}`);
  const units = (count: number) => t('units', { count: formatNumber(count) });
  /** An entry's or a product's own amount, in what it is counted in. */
  const amountOf = ({ unit }: { unit?: ProductUnit }, count: number) => (
    (unit ?? 'pcs') === 'pcs' ? units(count) : `${formatNumber(count)} ${tc(`productUnits.${unit ?? 'pcs'}`)}`
  );
  const productName = (product: Pick<StockAdjustmentEntry, 'productName' | 'productNames'>) => recordedProductName(product, locale) || tcs('unknownProduct');
  const filteredProduct = productId ? summary.byProduct.find((product) => product.productId === productId) ?? null : null;
  const notChargedCount = charging ? summary.entries.filter((entry) => unitsLeft(entry) > 0).length : 0;
  // "Not charged" with nothing left to charge (all charged, or before 215) falls back to everything.
  const activeGroup: GroupFilter = group === 'not_charged' && notChargedCount === 0 ? 'all' : group;
  const entries = summary.entries.filter((entry) => (
    (activeGroup === 'all' || (activeGroup === 'not_charged' ? unitsLeft(entry) > 0 : entry.group === activeGroup))
    && (!filteredProduct || entry.productId === filteredProduct.productId)
  ));
  const toggleGroup = (value: StockAdjustmentGroup) => setGroup((current) => (current === value ? 'all' : value));

  /** The units still to charge of these shortage rows, at their saved prices. */
  const linesOf = (rows: StockAdjustmentEntry[]): ShortageChargeLine[] => rows
    .filter((entry) => unitsLeft(entry) > 0)
    .map((entry) => ({
      date: entry.date,
      productId: entry.productId,
      productName: entry.productName,
      productCategory: entry.productCategory,
      productNames: entry.productNames,
      unit: entry.unit,
      units: unitsLeft(entry),
      salePrice: entry.unitSalePrice,
      costPrice: entry.unitCost,
    }));
  const chargeableShown = charging && canCharge ? linesOf(entries) : [];
  // One save takes at most SHORTAGE_CHARGE_MAX_LINES rows; above it the owner narrows the filter first.
  const tooManyToCharge = chargeableShown.length > SHORTAGE_CHARGE_MAX_LINES;
  const dayLines = (date: string) => linesOf(summary.entries.filter((entry) => entry.date === date));
  function openCharge(lines: ShortageChargeLine[]) {
    setSelected(null);
    if (lines.length > 0) setChargeLines(lines);
  }
  function handleCharged(people: number) {
    setChargeLines(null);
    if (clubId) announceActivity(clubId);
    showToast(people > 0 ? t('charge.saved', { count: people }) : t('charge.savedAlready'));
    setChargedCount((count) => count + 1);
  }

  // The owner reads money, everyone else units; both charts and cards follow.
  const figure = (totals: { quantity: number; cost: number }) => (showCost ? totals.cost : totals.quantity);
  const cardValue = (totals: { quantity: number; cost: number }, sign: '' | '+' = '') => (showCost
    ? <Money amount={totals.cost} currencyClassName="text-sm font-medium tracking-normal text-gray-500" />
    : `${totals.quantity > 0 ? sign : ''}${units(totals.quantity)}`);
  const cardHelper = (totals: { quantity: number }, sign: '' | '+' = '') => (
    showCost ? `${totals.quantity > 0 ? sign : ''}${units(totals.quantity)}` : undefined
  );

  const chartRows = summary.byDay.map((day) => ({
    date: day.date,
    label: formatDateShort(day.date, locale),
    income: showCost ? day.addedCost : day.addedQuantity,
    expenses: showCost ? day.lossCost : day.lossQuantity,
  }));
  const topProducts = summary.byProduct.slice(0, TOP_PRODUCTS);
  const topScale = Math.max(1, ...topProducts.map((product) => (
    showCost ? product.lossCost + product.addedCost : product.lossQuantity + product.addedQuantity
  )));

  const columns: DataTableColumn<StockAdjustmentEntry>[] = [
    {
      key: 'product',
      header: t('product'),
      className: 'min-w-[180px]',
      render: (row) => (
        <ProductNameCell name={row.productName} names={row.productNames} category={row.productCategory} fallback={tcs('unknownProduct')} />
      ),
    },
    {
      key: 'date',
      header: t('date'),
      className: 'w-36 whitespace-nowrap',
      render: (row) => <span className="font-medium text-gray-900">{formatDateOnly(row.date, locale)}</span>,
    },
    {
      key: 'kind',
      header: t('reason'),
      className: 'w-32',
      render: (row) => (
        <Badge variant={writeOffKindVariant(row.kind === 'other' && row.sign === 1 ? 'correction' : row.kind)} size="sm">{groupLabel(row.group)}</Badge>
      ),
    },
    // Who answers for a shortage (215), for the owner; it holds its place while charges load, as the figure does.
    ...(showChargedFigure ? [{
      key: 'charged',
      header: t('charge.statusLabel'),
      className: 'min-w-[180px]',
      mobile: 'full' as const,
      render: (row: StockAdjustmentEntry) => {
        const status = statusOf(row);
        if (!status) return null;
        const names = chargedNames(row);
        return (
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Badge variant={CHARGE_STATUS_BADGE[status]} size="sm">{t(`charge.status.${status}`)}</Badge>
            {names.length > 0 && <span className="min-w-0 break-words text-xs text-gray-500">{names.join(', ')}</span>}
          </span>
        );
      },
    }] : []),
    {
      key: 'quantity',
      header: t('quantity'),
      align: 'right',
      className: 'w-28 whitespace-nowrap',
      render: (row) => <AdjustmentQuantity sign={row.sign}>{amountOf(row, row.quantity)}</AdjustmentQuantity>,
    },
    ...(showCost ? [{
      key: 'cost',
      header: t('valueAtCost'),
      align: 'right' as const,
      className: 'w-36 whitespace-nowrap',
      render: (row: StockAdjustmentEntry) => <AdjustmentCost sign={row.sign} amount={row.cost} />,
    }] : []),
    // Only in a period with a note, whatever the filter, so the columns hold still while filtering.
    ...(summary.entries.some((entry) => entry.note) ? [{
      key: 'note',
      header: t('note'),
      className: showChargedFigure ? 'w-48' : 'min-w-[160px]',
      mobile: 'full' as const,
      render: (row: StockAdjustmentEntry) => (row.note ? <span className="text-gray-500">{row.note}</span> : null),
    }] : []),
  ];

  if (query.error) {
    return (
      <LoadErrorAlert retrying={query.loading} onRetry={() => void query.reload()}>
        {t('ledgerLoadError')}
      </LoadErrorAlert>
    );
  }

  const filterOptions: { value: GroupFilter; label: string }[] = [
    { value: 'all', label: `${t('filterAll')} · ${formatNumber(summary.entries.length)}` },
    ...STOCK_ADJUSTMENT_GROUPS
      .filter((value) => summary.entries.some((entry) => entry.group === value))
      .map((value) => ({ value, label: `${groupLabel(value)} · ${formatNumber(summary.entries.filter((entry) => entry.group === value).length)}` })),
    ...(notChargedCount > 0 ? [{ value: 'not_charged' as const, label: `${t('charge.filterNotCharged')} · ${formatNumber(notChargedCount)}` }] : []),
  ];

  return (
    <div className="space-y-4 sm:space-y-5">
      {toastElement}
      <section className={cn(metricGridClassName, 'stagger', showChargedFigure ? 'lg:grid-cols-5' : 'lg:grid-cols-4')} aria-label={t('ledgerTitle')}>
        <MetricCard
          loading={query.loading}
          label={t('lossesTotal')}
          value={cardValue(summary.losses)}
          helper={cardHelper(summary.losses)}
          tone={summary.losses.quantity + summary.losses.cost > 0 ? 'danger' : 'default'}
          accent="danger"
          icon={PackageMinus}
          onClick={() => { setGroup('all'); setProductId(null); }}
        />
        <MetricCard
          loading={query.loading}
          label={groupLabel('shortage')}
          value={cardValue(summary.byGroup.shortage)}
          helper={cardHelper(summary.byGroup.shortage)}
          accent="danger"
          icon={PackageX}
          selected={activeGroup === 'shortage'}
          onClick={() => toggleGroup('shortage')}
        />
        <MetricCard
          loading={query.loading}
          label={groupLabel('expired')}
          value={cardValue(summary.byGroup.expired)}
          helper={cardHelper(summary.byGroup.expired)}
          accent="warning"
          icon={CalendarX}
          selected={activeGroup === 'expired'}
          onClick={() => toggleGroup('expired')}
        />
        <MetricCard
          loading={query.loading}
          label={t('correctionsTotal')}
          value={cardValue(summary.additions, '+')}
          helper={cardHelper(summary.additions, '+') ?? t('correctionsHint')}
          tone={summary.additions.quantity + summary.additions.cost > 0 ? 'success' : 'default'}
          accent="success"
          icon={PackagePlus}
          selected={activeGroup === 'correction'}
          onClick={() => toggleGroup('correction')}
        />
        {/* The owner's: shortages charged to staff in the period (215) and what came back of them. */}
        {showChargedFigure && (
          <MetricCard
            loading={query.loading || charges.loading}
            label={t('charge.chargedTotal')}
            value={<Money amount={chargedTotals.charged} currencyClassName="text-sm font-medium tracking-normal text-gray-500" />}
            helper={t('charge.recovered', { amount: `${formatCurrency(chargedTotals.recovered)} ${tc('currency')}` })}
            accent="warning"
            icon={HandCoins}
            selected={activeGroup === 'not_charged'}
            onClick={() => { setProductId(null); setGroup((current) => (current === 'not_charged' || notChargedCount === 0 ? 'shortage' : 'not_charged')); }}
          />
        )}
      </section>

      <div className="grid gap-4 sm:gap-5 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <ChartCard title={t('chartTitle')} description={showCost ? t('chartDescription') : t('chartDescriptionUnits')}>
          {query.loading ? (
            <InOutChartSkeleton fill height={280} className="mt-3" />
          ) : chartRows.length === 0 ? (
            <ChartEmpty title={t('ledgerEmpty')} className="mt-3" />
          ) : (
            <div className="mt-3 flex flex-1 flex-col">
              <DailyInOutChart
                data={chartRows}
                incomeLabel={t('chartCorrections')}
                expensesLabel={t('chartLosses')}
                legendLabel={t('chartTitle')}
                currency={showCost ? tc('currency') : tcs('pcs')}
                locale={locale}
                incomeColor={chartColors.success}
                expensesColor={chartColors.danger}
                fill
                height={280}
                maxBarSize={chartRows.length <= FEW_DAYS ? FEW_DAYS_BAR_SIZE : undefined}
              />
            </div>
          )}
        </ChartCard>

        <ChartCard title={t('topProductsTitle')} description={t('topProductsDescription')}>
          {query.loading ? (
            <TopProductsSkeleton />
          ) : topProducts.length === 0 ? (
            <ChartEmpty title={t('ledgerEmpty')} className="mt-3" />
          ) : (
            <ul className="stagger mt-3 space-y-1">
              {topProducts.map((product) => {
                const lost = figure({ quantity: product.lossQuantity, cost: product.lossCost });
                const added = figure({ quantity: product.addedQuantity, cost: product.addedCost });
                const active = productId === product.productId;
                // Units under the owner's money (everyone else reads units as the figure), then the days when it kept happening.
                const details = [
                  showCost && product.lossQuantity > 0 && `−${amountOf(product, product.lossQuantity)}`,
                  showCost && product.addedQuantity > 0 && `+${amountOf(product, product.addedQuantity)}`,
                  product.days > 1 && t('productDays', { count: product.days }),
                ].filter(Boolean).join(' · ');
                return (
                  <li key={product.productId}>
                    <button
                      type="button"
                      onClick={() => setProductId(active ? null : product.productId)}
                      aria-pressed={active}
                      className={cn(
                        'tappable flex w-full items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left',
                        focusRingClassName,
                        active ? 'border-primary-300 bg-primary-50/60' : 'border-transparent hover:bg-gray-50',
                      )}
                    >
                      <ProductImage name={product.productName} category={product.productCategory} size="sm" />
                      <span className="block min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-3">
                          <span className="min-w-0 truncate text-sm font-semibold text-gray-900">{productName(product)}</span>
                          <span className="shrink-0 text-xs tabular-nums">
                            {product.lossQuantity > 0 && (
                              <span className="font-semibold text-danger-600">−{showCost ? formatCurrency(product.lossCost) : amountOf(product, product.lossQuantity)}</span>
                            )}
                            {product.lossQuantity > 0 && product.addedQuantity > 0 && <span className="text-gray-300"> · </span>}
                            {product.addedQuantity > 0 && (
                              <span className="font-semibold text-success-600">+{showCost ? formatCurrency(product.addedCost) : amountOf(product, product.addedQuantity)}</span>
                            )}
                          </span>
                        </span>
                        <span className="mt-1.5 flex h-1.5 gap-0.5 overflow-hidden rounded-full bg-gray-100" aria-hidden="true">
                          {lost > 0 && <span className="grow-x h-full rounded-full bg-danger-500" style={{ width: `${(lost / topScale) * 100}%` }} />}
                          {added > 0 && <span className="grow-x h-full rounded-full bg-success-500" style={{ width: `${(added / topScale) * 100}%` }} />}
                        </span>
                        {details && <span className="mt-1 block text-xs tabular-nums text-gray-500">{details}</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </ChartCard>
      </div>

      <Card as="section" padding="none" className="overflow-hidden">
        <CardHeader className="space-y-3">
          <SectionHeading
            title={t('ledgerTitle')}
            description={showCost ? t('ledgerDescription') : t('ledgerDescriptionUnits')}
            action={chargeableShown.length > 0 ? (
              <Button
                size="sm"
                variant="secondary"
                icon={<UserRoundPlus size={15} aria-hidden="true" />}
                disabled={tooManyToCharge}
                aria-describedby={tooManyToCharge ? 'shortage-charge-too-many' : undefined}
                onClick={() => openCharge(chargeableShown)}
              >
                {t('charge.action')}
              </Button>
            ) : undefined}
          />
          {tooManyToCharge && (
            <div id="shortage-charge-too-many">
              <InlineAlert variant="info" size="sm">
                {t('charge.tooManyLines', { count: formatNumber(chargeableShown.length), max: formatNumber(SHORTAGE_CHARGE_MAX_LINES) })}
              </InlineAlert>
            </div>
          )}
          {!query.loading && summary.entries.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <SegmentedControl variant="chips" size="sm" label={t('reason')} options={filterOptions} value={activeGroup} onChange={setGroup} />
              {filteredProduct && (
                <Button variant="secondary" size="sm" onClick={() => setProductId(null)} iconRight={<X size={14} aria-hidden="true" />}>
                  {productName(filteredProduct)}
                </Button>
              )}
            </div>
          )}
        </CardHeader>
        {query.loading ? (
          <TableSkeleton bare rows={5} columns={columns.length} />
        ) : (
          <DataTable
            mobileCards
            bare
            label={t('ledgerTitle')}
            minWidth={600}
            columns={columns}
            data={entries}
            keyExtractor={entryKey}
            onRowClick={setSelected}
            emptyState={<EmptyState compact icon={PackageMinus} title={summary.entries.length === 0 ? t('ledgerEmpty') : t('ledgerEmptyFiltered')} />}
          />
        )}
      </Card>
      <WriteOffDetailsModal
        entry={selected}
        showCost={showCost}
        onClose={() => setSelected(null)}
        charge={selected && charging && selected.group === 'shortage' ? {
          status: statusOf(selected),
          parts: chargeOf(selected)?.charges ?? [],
          foundLater: unitsFoundLater(summary.entries, selected),
          onCharge: canCharge && unitsLeft(selected) > 0 ? () => openCharge(linesOf([selected])) : undefined,
          dayCount: dayLines(selected.date).length,
          onChargeDay: canCharge && dayLines(selected.date).length > 1 ? () => openCharge(dayLines(selected.date)) : undefined,
        } : undefined}
      />
      {canCharge && clubId && chargeToday && (
        <ShortageChargeSheet
          open={chargeLines !== null}
          clubId={clubId}
          today={chargeToday}
          lines={chargeLines ?? []}
          onClose={() => setChargeLines(null)}
          onCharged={handleCharged}
        />
      )}
    </div>
  );
}
