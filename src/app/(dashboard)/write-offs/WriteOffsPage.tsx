'use client';

// Route: /write-offs

import { useCallback, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { PackageMinus } from 'lucide-react';
import { useClub } from '@/components/layout/DashboardShell';
import { useSectionTabs } from '@/components/layout/SectionTabs';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import { ProductNameCell } from '@/components/bar/ProductNameCell';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  DataTable,
  EmptyState,
  InlineAlert,
  LoadErrorAlert,
  MonthPicker,
  PageHeader,
  SectionHeading,
  TableSkeleton,
  useToast,
  type DataTableColumn,
} from '@/components/PresentationFoundation';
import { createClient } from '@/lib/supabase/client';
import { announceActivity } from '@/lib/activityNotices';
import { loadClosingStockDay } from '@/lib/supabase/closingStockQueries';
import {
  buildEditableClosingStockRows,
  isReadOnlyClosingStockProduct,
  type ClosingStockRowData,
} from '@/lib/closingStock';
import {
  applyStockWriteOff,
  countTakesNoSales,
  notifyStockWriteOff,
  readSavedStockAdjustment,
  rowStockAdjustment,
  saveStockAdjustment,
  shouldNotifyStockAdjustment,
  StockWriteOffError,
  writeOffKindVariant,
  type RowStockAdjustment,
  type StockWriteOffInput,
} from '@/lib/stockWriteOffs';
import { classifyStockWriteError, laterStockBelowZeroDay, writeOffAvailableQuantity, type StockWriteErrorLike } from '@/lib/stockWriteErrors';
import { formatDateOnly, formatNumber } from '@/lib/formatters';
import { productDisplayName, productLanguageNames } from '@/lib/productNames';
import { useBusinessToday } from '@/lib/useBusinessToday';
import { useBusinessPeriod } from '@/lib/useBusinessPeriod';
import { monthRange } from '@/lib/utils';
import { AdjustmentCost, AdjustmentQuantity, StockAdjustmentsLedger } from '@/components/stock-adjustments/StockAdjustmentsLedger';
import { WriteOffDetailsModal } from '@/components/stock-adjustments/WriteOffDetailsModal';
import { useClubQuery } from '@/lib/useClubQuery';
import { useLatestRef } from '@/components/i18n/useLatestRef';
import { StockWriteOffModal } from '@/components/stock-adjustments/StockWriteOffModal';

interface RecordedWriteOff {
  row: ClosingStockRowData;
  writeOff: RowStockAdjustment;
}

const EMPTY_ROWS: ClosingStockRowData[] = [];

/**
 * Bar write-offs and corrections. Today's are recorded here, on a page of
 * their own so the staff who find a shortage, an expired item or extra stock
 * can save it without opening the whole count. Owners and admins record; only
 * owners reduce or remove one (migration 164). Below, the chosen month's
 * adjustments are laid out at a glance (units for everyone, value at cost for
 * the owner). Past days are corrected on Closing Stock.
 */
export default function WriteOffsPage() {
  const t = useTranslations('writeOffs');
  const tcs = useTranslations('closingStock');
  const tcsRef = useLatestRef(tcs);
  const tc = useTranslations('common');
  const { locale } = useAppLocale();
  const sectionTabs = useSectionTabs('bar');
  const { selectedClubId, role, businessDayStartHour } = useClub();
  const today = useBusinessToday(businessDayStartHour);
  const isOwner = role === 'owner';
  const canRecord = role === 'owner' || role === 'admin';
  const [open, setOpen] = useState(false);
  const [viewed, setViewed] = useState<RecordedWriteOff | null>(null);
  const [saving, setSaving] = useState(false);
  // Off once the database turned out to be older than 274: the dialog then works as it did before it.
  const [countsSales, setCountsSales] = useState(true);
  const { showToast, toastElement } = useToast();
  const businessMonth = today.slice(0, 7);
  const [month, setMonth] = useBusinessPeriod(businessMonth, selectedClubId);
  const period = monthRange(month);
  // Bumped after a save so the month below picks the new adjustment up.
  const [savedCount, setSavedCount] = useState(0);

  const load = useCallback(async () => {
    if (!selectedClubId) return EMPTY_ROWS;
    const { data: day } = await loadClosingStockDay(createClient(), {
      clubId: selectedClubId,
      date: today,
      today,
      isOwner,
      unknownProductName: tcsRef.current('unknownProduct'),
    });
    if (!day) throw new Error('Write-off day failed to load');
    return buildEditableClosingStockRows(day)
      .filter((row) => row.product.tracks_inventory !== false && !isReadOnlyClosingStockProduct(row.product));
  }, [isOwner, selectedClubId, tcsRef, today]);
  const query = useClubQuery(selectedClubId ? load : null, EMPTY_ROWS);
  const rows = query.data;

  const recorded = useMemo<RecordedWriteOff[]>(() => rows
    .flatMap((row) => {
      const writeOff = rowStockAdjustment(row);
      return writeOff ? [{ row, writeOff }] : [];
    })
    .sort((a, b) => productDisplayName(a.row.product, locale).localeCompare(productDisplayName(b.row.product, locale))), [locale, rows]);

  const unitLabel = (row: ClosingStockRowData) => tc(`productUnits.${row.product.unit ?? 'pcs'}`);

  function saveErrorMessage(error: StockWriteErrorLike, productName: string, unit: string) {
    switch (classifyStockWriteError(error)) {
      case 'writeOffExceedsStock':
        return tcs('writeOffExceedsStock', { product: productName, unit, available: formatNumber(writeOffAvailableQuantity(error) ?? 0) });
      case 'writeOffHasAdjustment': return tcs('writeOffHasAdjustment', { product: productName });
      case 'countHasWriteOff': return tcs('countHasWriteOff', { product: productName });
      case 'stockChangedSinceCount': return tcs('countStockChanged', { product: productName });
      case 'shortageCharged': return tcs('errorShortageCharged');
      case 'permission': return tcs('errorPermission');
      case 'adminPastDate': return tcs('errorAdminPastDate');
      case 'adjustmentOwnerOnly': return tcs('errorAdjustmentOwnerOnly');
      case 'futureDate': return tcs('errorFutureDate');
      case 'productUnavailable': return tcs('errorProductUnavailable');
      case 'laterCountInvalid': return tcs('errorLaterCountInvalid');
      case 'laterStockBelowZero':
        return tcs('errorLaterStockBelowZero', { product: productName, date: formatDateOnly(laterStockBelowZeroDay(error)?.date, locale) });
      case 'invalid': return tcs('errorInvalid');
      default: return tcs('saveFailed');
    }
  }

  // Records only this product's count or write-off for the day. The database applies
  // it to the saved count (migrations 188, 269 and 274), so sales saved on another device
  // since this page loaded are kept; the other products are left as they are.
  async function handleSave(input: StockWriteOffInput): Promise<string | null> {
    const row = rows.find((candidate) => candidate.product.id === input.productId);
    if (!row || !selectedClubId) return tc('error');
    const shownName = productDisplayName(row.product, locale);
    try {
      // A first check against the loaded copy; the database checks the saved count.
      applyStockWriteOff(row, input);
    } catch (error) {
      if (error instanceof StockWriteOffError) {
        if (error.code === 'exceeds_stock') {
          return tcs('writeOffExceedsStock', { product: shownName, unit: unitLabel(row), available: formatNumber(error.availableQuantity) });
        }
        if (error.code === 'positive_adjustment') return tcs('writeOffHasAdjustment', { product: shownName });
      }
      return tcs('saveFailed');
    }

    setSaving(true);
    try {
      const supabase = createClient();
      // What the database held before this save, so the notice is not sent twice for one write-off (WO-R24).
      const willNotify = shouldNotifyStockAdjustment(rowStockAdjustment(row), input);
      const before = willNotify ? await readSavedStockAdjustment(supabase, selectedClubId, today, input.productId) : null;
      const { error } = await saveStockAdjustment(supabase, selectedClubId, today, input);
      if (countTakesNoSales(error, input)) {
        setCountsSales(false);
        return tcs('countTodayUnsaved');
      }
      if (error) {
        // A refused write-off may mean the day changed elsewhere: show the saved count.
        void query.reload({ silent: true });
        return saveErrorMessage(error, shownName, unitLabel(row));
      }
      // A correction of a saved count is an activity notice; a write-off has its own below.
      announceActivity(selectedClubId);
      showToast(input.count ? tcs('countSaved', { quantity: formatNumber(input.count.counted), unit: unitLabel(row) })
        : input.quantity > 0 ? tcs('writeOffSaved') : tcs('writeOffRemoved'));
      if (willNotify) void notifyStockWriteOff(selectedClubId, today, input.productId, before);
      void query.reload({ silent: true });
      setSavedCount((count) => count + 1);
      return null;
    } catch {
      return tcs('saveFailed');
    } finally {
      setSaving(false);
    }
  }

  const kindLabel = (kind: RowStockAdjustment['kind']) => tcs(`writeOffKinds.${kind}`);
  const columns: DataTableColumn<RecordedWriteOff>[] = [
    {
      key: 'product',
      header: t('product'),
      className: 'min-w-[160px]',
      render: ({ row }) => <ProductNameCell name={row.product.name} names={row.product} category={row.product.category} />,
    },
    {
      key: 'kind',
      header: t('reason'),
      className: 'w-36',
      render: ({ writeOff }) => <Badge variant={writeOffKindVariant(writeOff.kind)} size="sm">{kindLabel(writeOff.kind)}</Badge>,
    },
    {
      key: 'quantity',
      header: t('quantity'),
      align: 'right',
      className: 'w-28 whitespace-nowrap',
      render: ({ row, writeOff }) => (
        <AdjustmentQuantity sign={writeOff.sign}>{formatNumber(writeOff.quantity)} {unitLabel(row)}</AdjustmentQuantity>
      ),
    },
    ...(isOwner ? [{
      key: 'cost',
      header: t('cost'),
      align: 'right' as const,
      className: 'w-40 whitespace-nowrap',
      // A correction adds stock and costs nothing, so it shows no loss.
      render: ({ row, writeOff }: RecordedWriteOff) => (writeOff.sign === 1 ? <span className="text-gray-500">—</span> : (
        <AdjustmentCost sign={-1} amount={writeOff.quantity * Number(row.product.cost_price ?? 0)} />
      )),
    }] : []),
    // Only on a day with a note, as in the month's table below.
    ...(recorded.some(({ writeOff }) => writeOff.note) ? [{
      key: 'note',
      header: t('note'),
      className: 'min-w-[160px]',
      render: ({ writeOff }: RecordedWriteOff) => (writeOff.note ? <span className="text-gray-500">{writeOff.note}</span> : null),
    }] : []),
  ];

  return (
    <div className="space-y-5">
      {toastElement}
      <PageHeader
        title={t('title')}
        tabs={sectionTabs}
        action={canRecord ? (
          <Button
            onClick={() => setOpen(true)}
            disabled={query.loading || query.error || rows.length === 0}
            icon={<PackageMinus size={16} aria-hidden="true" />}
          >
            {t('record')}
          </Button>
        ) : undefined}
      />

      {!canRecord && <InlineAlert variant="info">{t('readOnly')}</InlineAlert>}

      {query.error ? (
        <LoadErrorAlert retrying={query.loading} onRetry={() => void query.reload()}>
          {t('loadError')}
        </LoadErrorAlert>
      ) : (
        <Card as="section" padding="none" className="overflow-hidden">
          <CardHeader>
            <SectionHeading
              title={t('todayTitle', { date: formatDateOnly(today, locale) })}
              description={isOwner ? t('todayOwnerHint') : t('todayHint')}
            />
          </CardHeader>
          {query.loading ? (
            <TableSkeleton bare rows={4} columns={columns.length} />
          ) : (
            <DataTable
              mobileCards
              bare
              label={t('todayTitle', { date: formatDateOnly(today, locale) })}
              minWidth={600}
              columns={columns}
              data={recorded}
              keyExtractor={({ row }) => row.product.id}
              onRowClick={setViewed}
              emptyState={<EmptyState compact icon={PackageMinus} title={t('empty')} />}
            />
          )}
        </Card>
      )}

      <section className="space-y-4 sm:space-y-5" aria-labelledby="write-offs-month">
        <SectionHeading
          size="lg"
          title={<span id="write-offs-month">{t('monthTitle')}</span>}
          description={t('monthDescription')}
          action={<MonthPicker value={month} max={businessMonth} onChange={setMonth} className="sm:w-56" />}
        />
        <StockAdjustmentsLedger
          clubId={selectedClubId}
          from={period.from}
          to={period.to}
          showCost={isOwner}
          refreshKey={savedCount}
          // The owner charges shortages to staff here (215); Reports' Write-offs tab only reads.
          chargeToday={isOwner ? today : null}
        />
      </section>

      <WriteOffDetailsModal
        entry={viewed ? {
          date: today,
          productId: viewed.row.product.id,
          productName: viewed.row.product.name,
          productCategory: viewed.row.product.category,
          productNames: productLanguageNames(viewed.row.product),
          unit: viewed.row.product.unit,
          kind: viewed.writeOff.kind,
          sign: viewed.writeOff.sign,
          note: viewed.writeOff.note,
          quantity: viewed.writeOff.quantity,
          cost: viewed.writeOff.quantity * Number(viewed.row.product.cost_price ?? 0),
        } : null}
        showCost={isOwner}
        onClose={() => setViewed(null)}
      />

      {canRecord && (
        <StockWriteOffModal
          open={open}
          clubId={selectedClubId}
          date={today}
          today={today}
          rows={rows}
          saving={saving}
          canChangeRecorded={isOwner}
          showCost={isOwner}
          countsSales={countsSales}
          onClose={() => setOpen(false)}
          onSave={handleSave}
        />
      )}
    </div>
  );
}
